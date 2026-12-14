import { cleanAppearance, defaultAppearance } from './appearance.js';

export const pageLabels={projects:'Projects',writeups:'Examples',notes:'Notes',canvas:'Canvas',graph:'Graph view',about:'About'};
export const neutralProfile={
  title:'Vault Template',name:'Vault Template',role:'Obsidian publishing',location:'',tagline:'',
  headline:'Publish your Obsidian vault',headlineAccent:'',
  intro:'Browse Markdown notes, interactive canvases, and a linked note graph.',
  bio:'An editable Obsidian vault with a static website reader.',
  description:'A reusable template for Obsidian notes and interactive canvases.',
  logo:'',favicon:'',hero:'',credit:'',links:[],
  pages:Object.keys(pageLabels),home:['examples','canvas','notes','projects','graph','diff']
};
const textLimits={title:60,name:80,role:100,location:100,tagline:100,headline:90,headlineAccent:90,intro:350,bio:1300,description:200,credit:110};
const limits = (value,max) => typeof value==='string'?value.trim().slice(0,max):'';
export const rasterPattern=/^data:image\/(?:png|jpeg|webp|gif|x-icon|vnd\.microsoft\.icon);base64,[a-z0-9+/]+={0,2}$/i;

export function imageRef(value) {
  if (typeof value!=='string') return '';
  if (value.length<=1_400_000 && rasterPattern.test(value)) return value;
  if (/^(?:\.\/)?assets\/(?:[\w-]+\/)*[\w.-]+\.(?:svg|png|jpg|jpeg|webp|gif|ico)$/i.test(value)) return './'+value.replace(/^\.\//,'');
  return '';
}
export function externalUrl(value) {
  if (typeof value!=='string' || value.length>1000) return '';
  try {
    const url=new URL(value);
    if (['https:','http:'].includes(url.protocol)&&!url.username&&!url.password) return url.href;
    if (url.protocol==='mailto:'&&!/[\r\n]/.test(value)) return url.href;
  } catch { /* A plain or malformed value is not an external link. */ }
  return '';
}
function readLinks(value) {
  return (Array.isArray(value)?value:[]).slice(0,12).flatMap(item=>{
    const label=limits(item?.label,55);
    const url=externalUrl(item?.url);
    return label&&url?[{label,url}]:[];
  });
}
const layout = (input,available) => Array.isArray(input)
  ? [...new Set(input.filter(key=>available.includes(key)))] : [...available];

export function cleanProfile(raw={},fallback=neutralProfile) {
  const source={...fallback,...raw};
  const profile=Object.fromEntries(Object.entries(textLimits).map(([key,max])=>[key,limits(source[key],max)]));
  return {
    ...profile,title:profile.title||fallback.title,name:profile.name||fallback.name,
    ...Object.fromEntries(['logo','favicon','hero'].map(key=>[key,imageRef(source[key])])),
    links:readLinks(source.links),pages:layout(source.pages,Object.keys(pageLabels)),
    home:layout(source.home,neutralProfile.home)
  };
}

export function cleanProjects(input) {
  const seen=new Set();
  return (Array.isArray(input)?input:[]).flatMap(entry=>{
    const id=limits(entry?.id,175);
    const title=limits(entry?.title,150);
    if (!id||!title||seen.has(id)) return [];
    seen.add(id);
    const image=imageRef(entry.image)||(/^(?:lab|bench|terminal)$/.test(entry.image)?entry.image:'');
    return [{id,title,summary:limits(entry.summary,550),type:limits(entry.type,85),status:limits(entry.status,70),image,
      tags:(Array.isArray(entry.tags)?entry.tags:[]).map(tag=>limits(tag,70)).filter(Boolean).slice(0,16),
      sections:(Array.isArray(entry.sections)?entry.sections:[]).flatMap(pair=>
        Array.isArray(pair)&&limits(pair[0],90)?[[limits(pair[0],90),limits(pair[1],10000)]]:[]).slice(0,18),
      note:limits(entry.note,175),board:limits(entry.board,175),links:readLinks(entry.links)}];
  });
}

export function cleanSiteConfig(raw={},defaults={profile:neutralProfile,appearance:defaultAppearance}) {
  return {version:1,...(raw?.layout?.version===1&&Array.isArray(raw.layout.nav)&&Array.isArray(raw.layout.sections)?{layout:raw.layout}:{}),profile:cleanProfile(raw?.profile,defaults.profile),
    appearance:cleanAppearance(raw?.appearance??defaults.appearance),
    ...(Array.isArray(raw?.projects)?{projects:cleanProjects(raw.projects)}:{})};
}

export function projectImage(project) {
  return /^(?:lab|bench|terminal)$/.test(project?.image)
    ? `./assets/${project.image}.webp` : imageRef(project?.image);
}

export async function loadSiteConfig() {
  try {
    const result=await fetch(new URL('./site-config.json',import.meta.url),{signal:AbortSignal.timeout(4500)});
    if (!result.ok) return cleanSiteConfig();
    return cleanSiteConfig(await result.json());
  } catch { return cleanSiteConfig(); }
}

export async function readImage(file) {
  if (file.size>1024*1024) throw Error('Choose an image under 1 MB.');
  const bytes=new Uint8Array(await file.arrayBuffer());
  const starts=(...signature)=>signature.every((byte,index)=>bytes[index]===byte);
  let mime;
  if (starts(137,80,78,71,13,10,26,10)) mime='png';
  else if (starts(255,216,255)) mime='jpeg';
  else if (starts(71,73,70,56)) mime='gif';
  else if (starts(0,0,1,0)) mime='x-icon';
  else if (starts(82,73,70,70)&&String.fromCharCode(...bytes.slice(8,12))==='WEBP') mime='webp';
  else throw Error('Choose a PNG, JPEG, WebP, GIF, or ICO image.');
  return asDataUrl(bytes,`image/${mime}`);
}

export function asDataUrl(bytes,mime) {
  let binary='';
  for (let offset=0;offset<bytes.length;offset+=8192) binary+=String.fromCharCode(...bytes.subarray(offset,offset+8192));
  return `data:${mime};base64,${btoa(binary)}`;
}
