import { useState } from 'react';
import { Download } from 'lucide-react';
import { parse, stringify } from 'yaml';
import { z } from 'zod';
import { themes, type Design, type ShortcutTarget, type StudioProject, type StudioSettings, type VisibilityRule } from './api';
import type { Entry } from './Studio';
import { pruneDesign } from './SiteStudio';
import { restoreSelection, matchRules, visibility } from './StudioVisibility';
import { available, blockTargets } from './StudioBlocks';

const color=z.string().regex(/^#[0-9a-f]{6}$/i).optional();
const font=z.enum(['system','inter','atkinson','serif','mono','jetbrains']).optional();
const appearance=z.object({
  theme:z.enum(Object.keys(themes) as [keyof typeof themes,...(keyof typeof themes)[]]),
  size:z.number().int().min(13).max(24).optional(),
  width:z.number().int().min(45).max(105).optional(),
  lineHeight:z.number().min(1.3).max(2.1).optional(),
  bodyFont:font,headingFont:font,codeFont:z.enum(['mono','jetbrains','ibm','sourceCode']).optional(),
  motion:z.boolean().optional(),colors:z.object({bg:color,rail:color,surface:color,text:color,accent:color}).optional(),
});
const text=(n:number)=>z.string().trim().max(n).optional();
const profile=z.object({
  hero:text(240),
  title:z.string().trim().min(1).max(80),name:text(80),role:text(100),headline:text(90),headlineAccent:text(90),
  intro:text(350),description:text(200),location:text(100),tagline:text(100),credit:text(110),bio:text(1300),
  links:z.array(z.object({label:z.string().trim().min(1).max(55),url:z.string().max(1000)})).max(12).optional(),
});
const studio=z.object({
  version:z.literal(1),tags:z.boolean().optional(),footer:text(160),home:text(32),start:text(240),
  mode:z.enum(['automatic','hybrid','manual']).optional(),folders:z.boolean().optional(),about:z.boolean().optional(),
  showMeta:z.boolean().optional(),showGraph:z.boolean().optional(),diagrams:z.boolean().optional(),autoGuide:z.boolean().optional(),
  language:text(35),featured:text(240),
  nav:z.array(z.object({kind:text(32),target:text(1000),label:text(150),hidden:z.boolean().optional(),
    position:z.enum(['sidebar','header','footer']).optional()})).max(200).optional(),
  aliases:z.array(z.object({path:z.string().min(1).max(240),label:text(120),hidden:z.boolean().optional()})).max(100).optional(),
  sections:z.array(z.object({kind:z.string(),target:text(1000),label:text(120),text:z.string().max(12000).optional(),hidden:z.boolean().optional()})).max(100).optional(),
  visibility:z.array(z.object({path:z.string().min(1).max(240).normalize().refine(p=>p==='/' ||
    (!/[\\\x00-\x1f]/.test(p) && p.split('/').every(part=>part && !/^[_.]/.test(part) && part!=='__MACOSX'))),
    state:z.enum(['published','private','unlisted'])})).max(2000),
});
const kinds=['hero','notes','graph','canvas','diff','paths','search','links','projects','examples'];
const pages=['portfolio','notes','canvas','graph','files','bookmarks'];
const project=z.object({
  id:text(175),title:z.string().trim().min(1).max(150),summary:text(550),type:text(85),status:text(70),
  tags:z.array(z.string().trim().max(70)).max(16).optional(),
  sections:z.array(z.tuple([z.string().trim().max(90),z.string().max(2000)])).max(4).optional(),
  links:z.array(z.object({label:z.string().trim().min(1).max(55),url:z.string().max(1000)})).max(6).optional(),
  note:text(175),notePath:text(240),board:text(175),coverPath:text(240),
});
const boardInfo=z.object({
  id:text(175),title:text(160),summary:text(600),guide:z.enum(['inherit','off','cards']).optional(),
  draft:z.union([z.string(),z.boolean()]).optional(),publish:z.union([z.string(),z.boolean()]).optional(),
});
const site=z.object({profile,appearance:appearance.optional(),studio:studio.optional(),
  projects:z.array(z.unknown()).max(100).optional(),canvases:z.record(z.string(),z.unknown()).optional()});
type Import={title?:string;theme?:StudioSettings['theme'];design:Design;projects?:StudioProject[];selected?:Entry[];unlisted?:Entry[];rules?:VisibilityRule[];start?:string;warnings:string[]};
function safeUrl(value:string) {
  const url=URL.parse(value);
  return url && /^https?:$/.test(url.protocol) && !url.username && !url.password;
}

function readPreset(raw:unknown,files:Entry[]):Import {
  const record=z.object({format:z.string().optional(),data:z.unknown().optional(),appearance:z.unknown().optional()}).parse(raw);
  const themeOnly=record.format==='portfolio-theme';
  const data=themeOnly?undefined:site.parse(record.format==='vault-studio-v1'?record.data:raw);
  const look=themeOnly?appearance.parse(record.appearance):data?.appearance;
  const design:Design={};
  if(look) {
    const {colors,theme,bodyFont,...reading}=look;
    const {accent,...palette}=colors ?? {};
    Object.assign(design,reading,{font:bodyFont,accent,palette});
  }
  const result:Import={design,theme:look?.theme,warnings:[]};
  if(!data) return result;
  const {title,links,hero,...identity}=data.profile;
  if(hero==='') {design.cover=false;design.coverId=undefined;}
  else if(hero?.endsWith('assets/alpine-dusk.webp')) {design.cover=true;design.coverId=undefined;}
  result.title=title;
  Object.assign(design,identity,{role:identity.role?.slice(0,80),bio:identity.bio?.slice(0,800),description:identity.description?.slice(0,160)});
  design.links=(links ?? []).filter(item=>safeUrl(item.url)).map(link=>({...link,position:'profile'}));
  const layout=data.studio;
  if(!layout) return result;
  design.tags=layout.tags;
  design.footer=layout.footer;
  const rules=new Map(layout.visibility.map(rule=>[rule.path,rule.state]));
  if(rules.size!==layout.visibility.length) throw Error('Duplicate visibility rule');
  const boardData=new Map<string,z.infer<typeof boardInfo>>();
  const canvases=new Map(files.filter(f=>f.group==='resourcePaths' && /\.canvas$/i.test(f.path)).map(f=>[f.path.normalize(),f.path]));
  for(const [raw,value] of Object.entries(data.canvases ?? {})) {
    const path=canvases.get(raw.normalize());
    if(!path) continue;
    const info=boardInfo.safeParse(value);
    if(!info.success || info.data.draft!==undefined && !/^false$/i.test(String(info.data.draft).trim()) ||
        info.data.publish!==undefined && !/^true$/i.test(String(info.data.publish).trim())) {
      rules.set(path.normalize(),'private');
      result.warnings.push(`Excluded disabled or unsupported board: ${path}`);
    } else boardData.set(path,info.data);
  }
  result.rules=[...rules].map(([path,state])=>({path,state}));
  const matches=matchRules(files,result.rules);
  result.selected=matches.filter(m=>m.state==='published').map(m=>m.file);
  result.unlisted=matches.filter(m=>m.state==='unlisted').map(m=>m.file);
  const listed=result.selected;
  const find=(path?:string)=>listed.find(f=>f.path.normalize()===path?.normalize());
  const note=(path?:string)=>{const f=find(path);return f?.group==='included'?f.id:undefined;};
  const canvas=(path?:string)=>{const f=find(path);return f && /\.canvas$/i.test(f.path)?f.path:undefined;};
  const boards=[...boardData].filter(([path])=>canvas(path));
  if(boards.length) design.boards=boards.map(([path,b])=>({path,title:b.title ?? '',summary:b.summary ?? '',guide:b.guide ?? 'inherit'}));
  if(data.projects?.length) {
    const projects:StudioProject[]=[];
    for(const raw of data.projects) {
      const item=project.safeParse(raw);
      if(!item.success || projects.length>=10 || item.data.links?.some(l=>!safeUrl(l.url))) {
        result.warnings.push('Skipped an unsupported project. Check section lengths, links and project limits.');continue;
      }
      const p=item.data;
      const notes=p.note?listed.filter(f=>f.group==='included' && f.desktopId===p.note):[];
      const targets=p.board?boards.filter(([,value])=>value.id===p.board):[];
      const related=p.notePath?note(p.notePath):notes.length===1?notes[0].id:undefined;
      const board=targets.length===1?canvas(targets[0][0]):undefined;
      const cover=find(p.coverPath);
      const imageId=cover?.image?cover.id:undefined;
      if(p.coverPath && !imageId) result.warnings.push(`Check the cover for ${p.title}.`);
      if((p.note || p.notePath) && !related || p.board && !board) result.warnings.push(`Check related files for ${p.title}.`);
      const id=p.id && /^project-[a-z0-9-]{1,70}$/.test(p.id) && !projects.some(it=>it.id===p.id)?p.id:`project-${crypto.randomUUID()}`;
      projects.push({id,enabled:false,title:p.title,type:p.type ?? '',status:p.status ?? '',summary:p.summary ?? '',
        tags:p.tags ?? [],sections:p.sections ?? [],links:p.links ?? [],note:related,board,imageId});
    }
    if(projects.length) result.projects=projects;
  }
  design.showMeta=layout.showMeta;
  design.graph=layout.showGraph;
  design.diagrams=layout.diagrams;
  design.autoGuide=layout.autoGuide;
  if(layout.language && /^[A-Za-z]{2,3}(?:-[A-Za-z0-9]{2,8})*$/.test(layout.language)) design.language=layout.language;
  design.featuredCanvas=canvas(layout.featured);
  if(layout.mode) design.menuMode=layout.mode;
  if(layout.folders!==undefined) design.folders=layout.folders;
  if(layout.about!==undefined) design.about=layout.about;
  if(layout.aliases) {
    const aliases=new Map<string,NonNullable<Design['aliases']>[number]>();
    for(const a of layout.aliases) {
      if(!listed.some(f=>f.path===a.path || f.path.startsWith(a.path+'/'))) continue;
      aliases.set(a.path,{path:a.path,label:a.hidden?'':a.label?.slice(0,80) ?? '',hidden:!!a.hidden});
    }
    design.aliases=[...aliases.values()];
  }
  if(layout.nav) {
    const navigation=new Set<string>();
    const {tags,folders}=blockTargets(listed);
    let group='',skip=false;
    design.shortcuts=[];
    for(const item of layout.nav) {
      if(item.kind==='group') {skip=!!item.hidden;group=item.label?.slice(0,50) ?? '';continue;}
      if(skip || item.hidden || !item.target) continue;
      const position=item.position ?? 'sidebar';
      if(item.kind==='page' && pages.includes(item.target)) navigation.add(item.target);
      if(item.kind==='url' && item.label && safeUrl(item.target) && design.links.length<12)
        design.links.push({position,url:item.target,label:item.label.slice(0,55)});
      if(!layout.mode || layout.mode==='automatic' || design.shortcuts.length>=30) continue;
      let dest:ShortcutTarget|undefined;
      if(item.kind==='file') {
        const file=find(item.target);
        if(file) dest=file.group==='included'?{note:file.id}:{kind:file.group==='mediaIds'?'media':'resource',target:file.id};
      } else if(item.kind==='tag' && tags.has(item.target)) dest={kind:'tag',target:item.target};
      else if(item.kind==='folder' && folders.has(item.target)) dest={kind:'folder',target:item.target};
      if(dest) design.shortcuts.push({position,...dest,
        label:(item.label || item.target.split('/').pop()!).slice(0,80),group:position==='sidebar'?group:undefined});
    }
    if(navigation.size) design.navigation=[...navigation];
  }
  const presets:Record<string,string[]>={blog:['hero','search','notes','folders'],documentation:['hero','search','folders','notes','paths'],
    portfolio:['hero','projects','canvas','notes','links'],automatic:['hero','notes','graph','canvas','folders']};
  if(layout.home==='custom' || layout.home && Object.hasOwn(presets,layout.home)) {
    const sections=new Set<string>();
    const targets=blockTargets(listed);
    design.customBlocks=[];design.homeBlocks=[];design.customBlock=undefined;design.featuredNote=undefined;
    const parts:typeof layout.sections=layout.home==='custom'?layout.sections:presets[layout.home].map(kind=>({kind}));
    for(const item of parts ?? []) {
      if(item.hidden) continue;
      if(kinds.includes(item.kind)) {
        if(item.kind==='canvas' && item.target) design.featuredCanvas=canvas(item.target);
        sections.add(item.kind);
      } else if(item.kind==='folder' || item.kind==='folders' || item.kind==='tag' || item.kind==='pdf' || item.kind==='button') {
        const target=item.kind==='pdf'?find(item.target)?.id:item.kind==='folders'?'':item.target;
        const key=`block${design.homeBlocks.length+1}`;
        const block={kind:item.kind,key,label:item.label?.slice(0,90) ?? '',target:target ?? ''} as const;
        if(design.homeBlocks.length>=8 || !available(block,targets)) {
          if(layout.home==='custom') result.warnings.push(`Skipped unavailable ${item.kind} block. Check the selection and block limits.`);
          continue;
        }
        design.homeBlocks.push(block);sections.add(key);
      } else if(item.kind==='note' && note(item.target) && !design.featuredNote) {
        design.featuredNote=note(item.target);sections.add('note');
      } else if(item.kind==='markdown' && item.text?.trim()) {
        if(item.text.length>8000 || design.customBlocks.length>=5) {
          result.warnings.push('Skipped a Markdown block exceeding the six-block or 8,000-character limit.');continue;
        }
        const block={label:item.label?.slice(0,90) ?? '',text:item.text};
        if(!design.customBlock) {design.customBlock=block;sections.add('markdown');}
        else {
          const key=`markdown${design.customBlocks.length+2}`;
          design.customBlocks.push({...block,key});sections.add(key);
        }
      }
    }
    design.sections=sections.size?[...sections]:undefined;
  }
  if(layout.home==='note' || layout.home==='canvas') result.start=layout.start;
  if(result.rules.length>600) result.warnings.push('More than 600 rules. Only the current file selection can be imported.');
  return result;
}

function exportPreset(settings:StudioSettings,files:Entry[],format:'theme'|'json'|'md') {
  const d=settings.design ?? {};
  const appearance={theme:settings.theme==='forest'?'midnight':settings.theme,bodyFont:d.font,headingFont:d.headingFont,
    codeFont:d.codeFont,width:d.width,lineHeight:d.lineHeight,motion:d.motion,size:d.size,
    colors:{...(settings.theme==='forest' && {bg:'#0a1b19',rail:'#102722',surface:'#18312b',text:'#e7fff3',accent:'#78e0b7'}),
      ...d.palette,...(d.accent && {accent:d.accent})}};
  const listed=files.filter(f=>!f.locked && visibility(settings,f)==='published');
  const path=(id?:string)=>listed.find(f=>f.id===id)?.path;
  const start=path(d.homeCanvas) || path(d.homeNote);
  const nav:Record<string,string>[]=(d.navigation ?? pages).map(target=>({kind:'page',target}));
  if(d.menuMode!=='manual' && d.folders!==false) nav.push({kind:'tree'});
  for(const link of d.links ?? []) if(link.position!=='profile') nav.push({kind:'url',label:link.label,position:link.position,target:link.url});
  const shortcuts=d.menuMode && d.menuMode!=='automatic'?d.shortcuts ?? []:[];
  const targets=blockTargets(listed);
  for(const group of new Set(['',...shortcuts.map(s=>s.group || '')])) {
    const members=shortcuts.flatMap(s=>{
      if((s.group || '')!==group) return [];
      const target=s.kind==='folder'?(targets.folders.has(s.target)?s.target:undefined):
        s.kind==='tag'?(targets.tags.has(s.target)?s.target:undefined):path(s.target ?? s.note);
      if(!target) return [];
      const kind=s.kind==='folder' || s.kind==='tag'?s.kind:'file';
      return [{kind,target,position:s.position,label:s.label}];
    });
    if(group && members.length) nav.push({kind:'group',label:group});
    nav.push(...members);
  }
  const sections:Record<string,string>[]=[];
  for(const kind of start?[]:d.sections ?? []) {
    if(kinds.includes(kind)) sections.push({kind});
    else if(kind==='note' && path(d.featuredNote)) sections.push({kind,target:path(d.featuredNote)!});
    else {
      const extra=d.homeBlocks?.find(b=>b.key===kind);
      if(extra && available(extra,targets)) {
        sections.push({kind:extra.kind,label:extra.label,target:extra.kind==='pdf'?path(extra.target)!:extra.target});continue;
      }
      const block=kind==='markdown'?d.customBlock:d.customBlocks?.find(item=>item.key===kind);
      if(block?.text.trim()) sections.push({kind:'markdown',label:block.label,text:block.text});
    }
  }
  const canvases=new Map<string,{id:string;title?:string;summary?:string;guide?:string}>();
  for(const board of d.boards ?? []) if(path(board.path)) {
    canvases.set(board.path,{id:`board-${canvases.size+1}`,title:board.title,summary:board.summary,guide:board.guide});
  }
  const projects=(d.projects ?? []).filter(p=>p.enabled && p.title.trim()).map(p=>{
    const boardPath=path(p.board);
    if(boardPath && !canvases.has(boardPath)) canvases.set(boardPath,{id:`board-${canvases.size+1}`});
    return {id:p.id,title:p.title,type:p.type,status:p.status,summary:p.summary,tags:p.tags,links:p.links,
      sections:p.sections.filter(([heading])=>heading.trim()),notePath:path(p.note),coverPath:path(p.imageId),
      board:boardPath?canvases.get(boardPath)?.id:undefined};
  });
  const data={
    profile:{title:settings.title,name:d.name,role:d.role,location:d.location,tagline:d.tagline,headline:d.headline,
      headlineAccent:d.headlineAccent,intro:d.intro,description:d.description,credit:d.credit,bio:d.bio,
      hero:d.cover===false?'':'assets/alpine-dusk.webp',
      links:d.links?.filter(l=>l.position==='profile').map(({label,url})=>({label,url})) ?? []},
    projects,canvases:Object.fromEntries(canvases),appearance,
    studio:{version:1,mode:d.menuMode ?? 'automatic',nav,tags:d.tags ?? true,footer:d.footer,
      language:d.language,diagrams:d.diagrams,showMeta:d.showMeta,showGraph:d.graph,autoGuide:d.autoGuide,featured:path(d.featuredCanvas),folders:d.folders,about:d.about,
      aliases:d.aliases?.filter(a=>listed.some(f=>f.path===a.path || f.path.startsWith(a.path+'/'))),
      home:start?(d.homeCanvas?'canvas':'note'):d.sections?'custom':'automatic',start,
      sections,
      visibility:files.filter(f=>!f.locked && settings[f.group]?.includes(f.id))
        .map(f=>({path:f.path,state:visibility(settings,f)}))},
  };
  const value=format==='md'?`---\n${stringify(data)}---\n`:JSON.stringify(format==='theme'?
    {format:'portfolio-theme',version:1,appearance}:{format:'vault-studio-v1',data},null,2);
  const anchor=document.createElement('a');
  anchor.href=URL.createObjectURL(new Blob([value],{type:format==='md'?'text/markdown':'application/json'}));
  anchor.download=format==='md'?'_Site.md':format==='theme'?'vault-theme.json':'site-settings.json';
  anchor.click();
  setTimeout(()=>URL.revokeObjectURL(anchor.href),30000);
}

export default function StudioTransfer({settings,files,apply}:{settings:StudioSettings;files:Entry[];apply:(next:StudioSettings)=>void}) {
  const [pending,review]=useState<Import>();
  const [replace,include]=useState(false);
  const [includeUnlisted,setIncludeUnlisted]=useState(false);
  const [remember,setRemember]=useState(false);
  const [replaceProjects,setProjects]=useState(false);
  const [error,warn]=useState('');
  const [reading,wait]=useState(false);
  async function load(file:File) {
    review(undefined);warn('');include(false);setIncludeUnlisted(false);setRemember(false);setProjects(false);wait(true);
    try {
      if(file.size>512*1024) throw Error('Too large');
      const text=await file.text();
      const header=/^---[ \t]*\r?\n([\s\S]*?)^---[ \t]*\r?$/m.exec(text);
      const raw=header?.index===0?parse(header[1],{maxAliasCount:0}):JSON.parse(text);
      review(readPreset(raw,files));
    } catch {
      warn('Could not read this preset. Choose a compatible _Site.md, Studio v1 settings or theme JSON under 512 KiB.');
    } finally {wait(false);}
  }
  function accept(value:Import) {
    const selected=replace?value.selected:undefined;
    let next:StudioSettings={...settings,title:value.title ?? settings.title,theme:value.theme ?? settings.theme,
      design:{...settings.design,...value.design}};
    // Importing display text must never re-enable a guide or authored answers
    // that the owner explicitly turned off, including on unrelated boards.
    if(value.design.boards) {
      const boards=new Map(settings.design?.boards?.map(b=>[b.path,b]));
      for(const board of value.design.boards) {
        const existing=boards.get(board.path);
        const guide=existing?.guide==='off' || board.guide==='off'?'off':
          existing?.guide==='cards' || board.guide==='cards'?'cards':'inherit';
        boards.set(board.path,{...board,guide,steps:existing?.steps});
      }
      next.design={...next.design,boards:[...boards.values()]};
    }
    if(remember && value.rules && value.rules.length<=600) next.visibilityRules=value.rules;
    if(replaceProjects && value.projects) next.design={...next.design,projects:value.projects};
    if(selected) {
      next=restoreSelection(settings,next,[...selected.map(file=>({file,state:'published' as const})),
        ...(includeUnlisted?value.unlisted ?? []:[]).map(file=>({file,state:'unlisted' as const}))]);
      next.design={...next.design,homeNote:selected.find(f=>f.group==='included' && f.path===value.start)?.id,
        homeCanvas:selected.find(f=>f.path===value.start && /\.canvas$/i.test(f.path))?.path};
    }
    apply(pruneDesign(next));
  }
  return <>
    <strong>Obsidian Site Studio</strong>
    <small>Transfer appearance, profile, supported homepage blocks, directory labels, grouped shortcuts, projects and visibility. Custom CSS, note bodies, image data and authored lessons are omitted.</small>
    <label>Import settings or theme<input type="file" accept=".md,.json" disabled={reading} onChange={e=>{
      const file=e.target.files?.[0];if(file) void load(file);e.target.value='';
    }}/></label>
    {error && <small role="alert" className="danger">{error}</small>}
    {pending && <div className="studio-address">
      <strong>Review import</strong>
      <small>{pending.title || 'Theme only'} · {themes[pending.theme ?? settings.theme]}</small>
      <pre>{JSON.stringify(pending.design,null,2)}</pre>
      {pending.warnings.map((message,i)=><small key={i}>{message}</small>)}
      {pending.projects && <>
        <details><summary>{pending.projects.length} projects</summary><pre>{JSON.stringify(pending.projects,null,2)}</pre></details>
        <label className="check"><input type="checkbox" checked={replaceProjects} onChange={e=>setProjects(e.target.checked)}/>Replace projects with private drafts</label>
        <small>Review each project in Projects and enable it separately. Only listed files can be linked.</small>
      </>}
      {pending.selected && <>
        <small>Check the listed files before replacing your selection. Private and locked files stay excluded. Newly selected boards start with guides off.</small>
        <details><summary>{pending.selected.length} matching files</summary>{pending.selected.map(f=><p key={f.id}>{f.path}</p>)}</details>
        <label className="check"><input type="checkbox" checked={replace} onChange={e=>include(e.target.checked)}/>Replace selection and start page</label>
        {replace && !!pending.unlisted?.length && <>
          <details><summary>{pending.unlisted.length} unlisted matches</summary>{pending.unlisted.map(f=><p key={f.path}>{f.path}</p>)}</details>
          <label className="check"><input type="checkbox" checked={includeUnlisted} onChange={e=>setIncludeUnlisted(e.target.checked)}/>Include unlisted matches (public by link and API)</label>
        </>}
        {!!pending.rules?.length && pending.rules.length<=600 && <>
          <details><summary>{pending.rules.length} visibility rules</summary>{pending.rules.map(r=><p key={r.path}>{r.path} · {r.state}</p>)}</details>
          <label className="check"><input type="checkbox" checked={remember} onChange={e=>setRemember(e.target.checked)}/>Replace saved rules for future review</label>
        </>}
      </>}
      <button onClick={()=>accept(pending)}>Apply to private draft</button>
      <button className="plain" onClick={()=>review(undefined)}>Cancel import</button>
    </div>}
    <strong>Download a preset</strong>
    <small>Keep settings files private. They include branding, selected paths, active blocks and included projects. Theme exports only contain appearance settings.</small>
    {(['theme','json','md'] as const).map(format=><button className="secondary" key={format} onClick={()=>exportPreset(settings,files,format)}>
      <Download/>{format==='theme'?'Export theme JSON':format==='md'?'Export _Site.md':'Export settings JSON'}
    </button>)}
  </>;
}
