import { esc } from './text.js';

export const attachmentTypes = Object.freeze({
  png:'image/png', jpeg:'image/jpeg', jpg:'image/jpeg', gif:'image/gif', webp:'image/webp', avif:'image/avif', svg:'image/svg+xml',
  pdf:'application/pdf', mp3:'audio/mpeg', m4a:'audio/mp4', wav:'audio/wav', ogg:'audio/ogg', flac:'audio/flac',
  mp4:'video/mp4', webm:'video/webm', mov:'video/quicktime', aac:'audio/aac', ogv:'video/ogg'
});
export const attachmentType = path => {
  const suffix=path.split('.').at(-1)?.toLowerCase();
  return Object.hasOwn(attachmentTypes,suffix)?attachmentTypes[suffix]:undefined;
};
export const validAttachmentData = asset => typeof asset.data === 'string' &&
  asset.data.length%4===0 && /^[a-z0-9+/]*={0,2}$/i.test(asset.data);

export const attachmentBytes = asset => Uint8Array.from(atob(asset.data),char=>char.charCodeAt(0));

export function publishedAssetUrl(value) {
  return typeof value==='string' && /^\.\/published\/[0-9a-f]{32}\.[a-z0-9]{2,5}$/.test(value) ? value : '';
}

export function attachmentSize(asset) {
  if(publishedAssetUrl(asset.url)) return Number.isSafeInteger(asset.size)?asset.size:undefined;
  if(asset.blob instanceof Blob) return asset.blob.size;
  if(!validAttachmentData(asset)) return undefined;
  return asset.data.length/4*3-(asset.data.endsWith('==')?2:asset.data.endsWith('=')?1:0);
}

export function attachmentBlob(asset) {
  const type=attachmentType(asset.path)??'application/octet-stream';
  if(asset.blob instanceof Blob) return asset.blob.type===type?asset.blob:asset.blob.slice(0,asset.blob.size,type);
  if(validAttachmentData(asset)) return new Blob([attachmentBytes(asset)],{type});
}

export async function equalAttachments(left,right) {
  if(left===right) return true;
  if(!(left.blob instanceof Blob)&&!(right.blob instanceof Blob)) return left.data===right.data;
  if(attachmentSize(left)!==attachmentSize(right)) return false;
  const a=attachmentBlob(left), b=attachmentBlob(right);
  if(!a||!b) return false;
  const chunk=1024*1024;
  for(let offset=0;offset<a.size;offset+=chunk) {
    const [first,second]=await Promise.all([a,b].map(blob=>blob.slice(offset,offset+chunk).arrayBuffer()));
    const bytes=new Uint8Array(second);
    if(!new Uint8Array(first).every((value,index)=>value===bytes[index])) return false;
  }
  return true;
}

const attachmentUrls=new Map();
export function releaseAttachmentUrls() {
  for(const url of attachmentUrls.values()) URL.revokeObjectURL(url);
  attachmentUrls.clear();
}

export function attachmentUrl(asset) {
  const type=attachmentType(asset.path);
  if(!type) return '';
  const published=publishedAssetUrl(asset.url);
  if(published) return published.endsWith('.bin')?'':published;
  if(asset.blob instanceof Blob && asset.blob.size) {
    if(!attachmentUrls.has(asset)) attachmentUrls.set(asset,URL.createObjectURL(attachmentBlob(asset)));
    return attachmentUrls.get(asset);
  }
  return asset.data && validAttachmentData(asset) ? `data:${type};base64,${asset.data}` : '';
}

export async function inlineAttachments(assets, limit) {
  const size=assets.reduce((total,item)=>total+(attachmentSize(item)??0),0);
  if(size>limit) throw Error(`This export includes more than ${limit/(1024*1024)} MiB of attachments. Select fewer files or export the original vault files.`);
  const result=[];
  for(const asset of assets) {
    if(!(asset.blob instanceof Blob)) { result.push(asset); continue; }
    const {blob,...metadata}=asset;
    const bytes=new Uint8Array(await blob.arrayBuffer());
    let text='';
    for(let offset=0;offset<bytes.length;offset+=8192) text+=String.fromCharCode(...bytes.subarray(offset,offset+8192));
    result.push({...metadata,data:btoa(text)});
  }
  return result;
}

export function webUrl(value) {
  try {
    const url = new URL(value);
    return /^https?:$/.test(url.protocol) && !url.username && !url.password ? url : undefined;
  } catch { return undefined; }
}

export function youtubeUrl(value) {
  const url = webUrl(value);
  if (!url) return '';
  const host = url.hostname.replace(/^(www|m)\./, '');
  const [, first, second] = url.pathname.split('/');
  const id = host === 'youtu.be' ? first
    : ['youtube.com','youtube-nocookie.com'].includes(host)
      && (first === 'watch' ? url.searchParams.get('v') : ['embed','shorts','live'].includes(first) ? second : '');
  if (!id || !/^[\w-]{11}$/.test(id)) return '';
  const time = url.searchParams.get('start') ?? url.searchParams.get('t') ?? '';
  const units = /^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?$/.exec(time);
  const seconds = /^\d+$/.test(time) ? Number(time) : units && (Number(units[1] ?? 0)*3600 + Number(units[2] ?? 0)*60 + Number(units[3] ?? 0));
  return `https://www.youtube-nocookie.com/embed/${id}${seconds > 0 && seconds <= 86400 ? '?start='+seconds : ''}`;
}

export function bilibiliUrl(value) {
  const url=webUrl(value);
  if(!url) return '';
  const page=/^(?:www\.)?bilibili\.com$/.test(url.hostname);
  const player=url.hostname==='player.bilibili.com'&&url.pathname==='/player.html';
  if(!page&&!player) return '';
  const match=page?/^\/video\/(BV[a-z0-9]{10}|av\d{1,16})\/?$/i.exec(url.pathname):null;
  const bvid=player?url.searchParams.get('bvid'):match?.[1];
  const aid=player?url.searchParams.get('aid'):match?.[1]?.replace(/^av/i,'');
  const id=/^BV[a-z0-9]{10}$/i.test(bvid??'')?'bvid='+bvid:/^\d{1,16}$/.test(aid??'')?'aid='+aid:'';
  if(!id) return '';
  const part=url.searchParams.get('p')??'';
  return 'https://player.bilibili.com/player.html?'+id+(/^\d{1,4}$/.test(part)?'&p='+part:'')+'&autoplay=0';
}

export function videoEmbed(value) {
  const youtube=youtubeUrl(value);
  if(youtube) return {name:'YouTube',src:youtube};
  const bilibili=bilibiliUrl(value);
  return bilibili?{name:'Bilibili',src:bilibili}:undefined;
}

export function webPreview(value, label) {
  const url = webUrl(value);
  if (!url) return '<span class="missing">Website unavailable</span>';
  const video=videoEmbed(url.href);
  const destination=video?.name??'website';
  return `<div class="web-preview">${video
    ? `<button type="button" class="play-video" data-video-src="${esc(video.src)}">Load ${video.name} video</button>`
    : `<strong>${esc(label || url.hostname)}</strong>`}
    <a href="${esc(url.href)}" target="_blank" rel="noopener noreferrer">${video?'Open on ': 'Open '}${destination}</a></div>`;
}

function pdfSource(controls) {
  const source=controls.dataset.pdfSrc??'';
  if(publishedAssetUrl(source)?.endsWith('.pdf')) return {url:source,owned:false};
  if(source.startsWith('blob:'+location.origin+'/')) return {url:source,owned:false};
  if(!/^data:application\/pdf;base64,[\w+/]+=*$/i.test(source)) return {};
  const base64=source.slice(source.indexOf(',')+1);
  const bytes=Uint8Array.fromBase64
    ? Uint8Array.fromBase64(base64)
    : Uint8Array.from(atob(base64),char=>char.charCodeAt(0));
  return {url:URL.createObjectURL(new Blob([bytes],{type:'application/pdf'})),owned:true};
}

function openPdfPreview(controls, button) {
  const {url,owned}=pdfSource(controls);
  if(!url) return;
  const frame=document.createElement('iframe');
  const page=controls.dataset.pdfPage??'';
  const height=controls.dataset.pdfHeight??'';
  frame.title=controls.dataset.pdfTitle||'PDF preview';
  frame.loading='lazy';
  frame.src=/^[1-9]\d{0,5}$/.test(page)?url+'#page='+page:url;
  if (/^[1-9]\d{0,3}$/.test(height)) frame.style.height=Math.max(120,Math.min(1200,Number(height)))+'px';
  if(owned) frame.addEventListener('load',()=>URL.revokeObjectURL(url),{once:true});
  controls.append(frame);
  button.remove();
}

// Reader embeds are visible directly, and offscreen PDFs are constructed as they approach the viewport.
export function showNotePdfs(root,expanded=[]) {
  const restored=new Set(expanded);
  const previews=[...root.querySelectorAll('.pdf-preview')].flatMap((controls,index)=>{
    const button=controls.querySelector(':scope > button[data-open-pdf]');
    if(!button) return [];
    if(restored.has(index)) openPdfPreview(controls,button);
    return button.isConnected?[button]:[];
  });
  if(!previews.length) return;
  if(!globalThis.IntersectionObserver) return;
  const observer=new IntersectionObserver(items=>{
    for(const item of items) if(item.isIntersecting) {
      const button=item.target;
      observer.unobserve(button);
      const controls=button.closest('.pdf-preview');
      if(controls) openPdfPreview(controls,button);
    }
  },{rootMargin:'200px'});
  for(const button of previews) observer.observe(button);
  return ()=>observer.disconnect();
}

async function loadRepository(button) {
  const repo=button.dataset.loadRepository??'';
  if(button.disabled||!(/^[A-Za-z0-9][A-Za-z0-9-]{0,38}\/[A-Za-z0-9_][A-Za-z0-9_.-]{0,99}$/).test(repo)) return;
  const card=button.closest('.repository-card');
  if(!card) return;
  const status=card.querySelector('.repository-status');
  const description=card.querySelector('.repository-description');
  button.disabled=true;
  status.textContent='Loading repository…';
  try {
    const response=await fetch('https://api.github.com/repos/'+repo,{
      signal:AbortSignal.timeout(6500),credentials:'omit',redirect:'error',referrerPolicy:'no-referrer'
    });
    if(!response.ok) throw Error();
    const data=await response.json();
    description.textContent=typeof data.description==='string'?data.description.slice(0,350):'';
    description.hidden=!description.textContent;
    const labels=[typeof data.language==='string'?data.language.slice(0,50):''];
    const format=new Intl.NumberFormat();
    if(Number.isSafeInteger(data.stargazers_count)) labels.push(format.format(data.stargazers_count)+' stars');
    if(Number.isSafeInteger(data.forks_count)) labels.push(format.format(data.forks_count)+' forks');
    status.textContent=labels.filter(Boolean).join(' · ')||'Repository details loaded';
    button.hidden=true;
  } catch {
    status.textContent='Details unavailable. The repository link is still available.';
    button.disabled=false;
  }
}

export async function handleMedia(event) {
    const repository=event.target.closest('button[data-load-repository]');
    if(repository) return loadRepository(repository);
    const video = event.target.closest('button[data-video-src]');
    if (video) {
      const player=videoEmbed(video.dataset.videoSrc);
      if(!player||player.src!==video.dataset.videoSrc) return;
      const frame = document.createElement('iframe');
      frame.title = player.name+' video';
      frame.allowFullscreen = true;
      frame.referrerPolicy = 'strict-origin-when-cross-origin';
      frame.src = player.src;
      video.replaceWith(frame);
      return;
    }
    const pdf = event.target.closest('button[data-pdf]');
    const openPdf=event.target.closest('button[data-open-pdf]');
    if (pdf||openPdf) {
      const controls=(pdf??openPdf).closest('.pdf-preview');
      if(!controls) return;
      if(openPdf) {
        openPdfPreview(controls,openPdf);
        return;
      }
      const {url,owned}=pdfSource(controls);
      if(!url) return;
      const link=document.createElement('a');
      link.href=url;
      link.download=controls.dataset.pdfTitle||'attachment.pdf';
      link.click();
      if(owned) setTimeout(()=>URL.revokeObjectURL(url),30000);
      return;
    }
    const copy = event.target.closest('button[data-copy-code]');
    if (!copy) return;
    const value = [...copy.closest('.code-frame').querySelectorAll('.code-line')].map(line => (line.querySelector('.code-text')??line).textContent).join('\n');
    try {
      await navigator.clipboard.writeText(value);
      copy.textContent = 'Copied';
    } catch {
      const area = document.createElement('textarea');
      area.value = value;
      area.readOnly = true;
      area.style.cssText = 'position:fixed;opacity:0';
      copy.after(area);
      area.select();
      try { copy.textContent = document.execCommand('copy') ? 'Copied' : 'Select and copy'; }
      catch { copy.textContent = 'Select and copy'; }
      area.remove();
    }
    setTimeout(() => { copy.textContent = 'Copy'; }, 1600);
}

export const mediaScript = [webUrl,youtubeUrl,bilibiliUrl,videoEmbed,publishedAssetUrl,pdfSource,openPdfPreview,loadRepository]
  .map(fn=>fn.toString()).join('\n')+`\ndocument.addEventListener('click', ${handleMedia.toString()});`;
