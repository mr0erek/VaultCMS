import { icon } from './icons.js';
import { esc } from './text.js';
import { noteDisplayTitle } from './markdown.js';
import { directory, fileHref, notePath } from './obsidian-paths.js';
import { attachmentBlob, attachmentSize, attachmentType, publishedAssetUrl } from './obsidian-media.js';

const basename = path => path.split('/').at(-1);
const order = (a,b) => a.localeCompare(b,undefined,{numeric:true});

export function fileIndex(state) {
  const files=new Map();
  const folders=new Map([['',{folders:[],files:[]}]]);
  for(const item of state.unavailable??[]) files.set(item.path,{...item,kind:'unavailable'});
  for(const item of state.assets??[]) {
    const size=attachmentSize(item);
    files.set(item.path,{path:item.path,kind:'attachment',item,size});
  }
  for(const item of state.bases??[]) files.set(item.path,{path:item.path,kind:'base',item});
  for(const item of state.notes) {
    const path=notePath(item);
    files.set(path,{path,kind:'note',item});
  }
  for(const item of state.boards) {
    const path=item.path||item.title+'.canvas';
    files.set(path,{path,kind:'canvas',item});
  }
  for(const path of files.keys()) {
    let parent='';
    for(const name of path.split('/').slice(0,-1)) {
      const child=parent?parent+'/'+name:name;
      if(!folders.has(child)) {
        folders.get(parent).folders.push(child);
        folders.set(child,{folders:[],files:[]});
      }
      parent=child;
    }
    folders.get(parent).files.push(path);
  }
  for(const folder of folders.values()) {
    folder.folders.sort(order);
    folder.files.sort(order);
  }
  return {files,folders};
}

function sizeLabel(size) {
  if (size===undefined) return '';
  if (size<1024) return size+' B';
  if (size<1024*1024) return (size/1024).toFixed(1)+' KiB';
  return (size/1024/1024).toFixed(1)+' MiB';
}

const fileType = entry => ({
  note:'Markdown',canvas:'Canvas',base:'Base',unavailable:'Unavailable'
})[entry.kind] ?? (basename(entry.path).match(/\.([^.]+)$/)?.[1].toUpperCase() || 'File');

function tree(folders,current,openFolders) {
  // Build from the leaves to avoid a recursive call per level in a deep vault.
  const branches=new Map();
  for(const path of [...folders.keys()].reverse()) {
    const selected=path===current?' aria-current="page"':'';
    const active=openFolders?openFolders.has(path):path===current||current.startsWith(path+'/');
    const children=folders.get(path).folders.map(child=>branches.get(child)).join('');
    const link=`<a href="${fileHref(path)}"${selected}>${icon('folder',15)}<span>${esc(basename(path))}</span></a>`;
    if(path) {
      branches.set(path,children
        ? `<li class="file-tree-branch">${link}<details data-file-folder="${esc(path)}" ${active?'open':''}><summary>${icon('chevron',12)}<span class="sr-only">Toggle subfolders of ${esc(basename(path))}</span></summary><ul>${children}</ul></details></li>`
        : `<li class="file-tree-leaf">${link}</li>`);
    } else return children?`<ul>${children}</ul>`:'';
  }
  return '';
}

function breadcrumbs(path,vaultName) {
  let fullPath='';
  const parts=path?path.split('/'):[];
  return `<nav class="file-crumbs" aria-label="File path">
    <a href="#files" ${parts.length?'':'aria-current="page"'}>${esc(vaultName)}</a>
    ${parts.map((part,index)=>{
      fullPath=fullPath?fullPath+'/'+part:part;
      return `<span aria-hidden="true">/</span><a href="${fileHref(fullPath)}" ${index===parts.length-1?'aria-current="page"':''}>${esc(part)}</a>`;
    }).join('')}</nav>`;
}

function csvPreview(text,delimiter) {
  const lines=[[]];
  let cell='',quoted=false;
  for(let i=0;i<text.length&&lines.length<=31;i++) {
    const char=text[i];
    if(char==='"') {
      if(quoted && text[i+1]==='"') { cell+='"'; i++; }
      else if(quoted || !cell) quoted=!quoted;
      else cell+=char;
    } else if(!quoted&&(char===delimiter||char==='\n'||char==='\r')) {
      if(lines.at(-1).length<20) lines.at(-1).push(cell);
      cell='';
      if(char!==delimiter) lines.push([]);
      if(char==='\r' && text[i+1]==='\n') i++;
    } else cell+=char;
  }
  if(cell||lines.at(-1).length) lines.at(-1).push(cell);
  const [head,...body]=lines.filter(row=>row.length);
  if (!head) return '<p class="empty">This file is empty.</p>';
  return `<div class="file-table" tabindex="0" aria-label="Delimited file preview"><table>
    <thead><tr>${head.slice(0,20).map(cell=>`<th scope="col">${esc(cell)}</th>`).join('')}</tr></thead>
    <tbody>${body.slice(0,30).map(row=>`<tr>${row.slice(0,20).map(cell=>`<td>${esc(cell)}</td>`).join('')}</tr>`).join('')}</tbody>
  </table></div><p class="file-meta">Preview shows up to 30 rows and 20 columns.</p>`;
}

const previewLimit=65536;
const previewableText=/\.(?:csv|tsv|txt|log|json)$/i;

async function readPreview(blob,url,signal) {
  if(blob) return blob.slice(0,previewLimit).arrayBuffer();
  const response=await fetch(url,{signal,headers:{Range:`bytes=0-${previewLimit-1}`}});
  if(!response.ok||!response.body) throw Error('File unavailable');
  const reader=response.body.getReader();
  const bytes=new Uint8Array(previewLimit);
  let filled=0;
  try {
    while(filled<bytes.length) {
      const {done,value}=await reader.read();
      if(done) break;
      const part=value.subarray(0,bytes.length-filled);
      bytes.set(part,filled);
      filled+=part.length;
    }
    return bytes.subarray(0,filled);
  } finally { reader.cancel().catch(()=>{}); }
}

function mountPreview(root,entry,anchor) {
  const {path,item,kind}=entry;
  const name=basename(path);
  const type=kind==='attachment'?attachmentType(path):undefined;
  root.innerHTML=`<header class="file-preview-head"><div><h2>${esc(name)}</h2>
    <p class="file-meta">${esc(fileType(entry))}${entry.size===undefined?'':' · '+sizeLabel(entry.size)}</p></div></header>
    <div class="file-preview-body"></div>`;
  const head=root.querySelector('.file-preview-head');
  const body=root.querySelector('.file-preview-body');

  if(kind==='note'||kind==='canvas') {
    const link=document.createElement('a');
    link.className='btn primary';
    link.href=(kind==='note'?'#notes/':'#canvas/')+encodeURIComponent(item.id);
    link.textContent=kind==='note'?'Open in Notes':'Open in Canvas';
    head.append(link);
    body.innerHTML=`<strong>${esc(kind==='note'?noteDisplayTitle(item):item.title)}</strong>${item.summary?`<p>${esc(item.summary)}</p>`:''}`;
    return;
  }
  const publishedUrl=kind==='attachment'?publishedAssetUrl(item.url):'';
  const blob=kind==='base'?new Blob([item.text],{type:'text/plain'}):kind==='attachment'?attachmentBlob(item):undefined;
  if (!blob&&!publishedUrl) {
    body.textContent=entry.reason||'This file could not be read.';
    return;
  }
  const isPdf=type==='application/pdf';
  const url=publishedUrl||URL.createObjectURL(blob);
  const size=blob?.size??entry.size;
  const preview=new AbortController();
  const download=document.createElement('a');
  download.className='btn';
  download.textContent='Download original';
  download.href=url;
  download.download=name;
  const actions=document.createElement('div');
  actions.className='button-row';
  actions.append(download);
  head.append(actions);
  const source=isPdf&&/^page=[1-9]\d{0,5}$/.test(anchor)?url+'#'+anchor:url;

  const mediaTag=isPdf?'iframe':type?.startsWith('image/')?'img':type?.startsWith('audio/')?'audio':type?.startsWith('video/')?'video':'';
  if(mediaTag&&size&&!publishedUrl.endsWith('.bin')) {
    const media=document.createElement(mediaTag);
    media.title=name;
    if(mediaTag==='img') media.alt=name;
    if(mediaTag==='audio'||mediaTag==='video') {
      media.controls=true;
      media.preload='metadata';
    }
    media.addEventListener('error',()=>{
      body.textContent='The browser could not display this file. Use Download original.';
    },{once:true});
    media.src=source;
    body.append(media);
    if(isPdf) {
      const open=document.createElement('a');
      open.className='btn';
      open.href=source;
      open.target='_blank';
      open.rel='noopener';
      open.textContent='Open PDF in new tab';
      actions.prepend(open);
      const hint=document.createElement('p');
      hint.className='file-meta';
      hint.textContent='If the preview is unavailable, open the PDF in a new tab or download it.';
      body.append(hint);
    }
  } else if(size===0) body.textContent='This file is empty.';
  else if((blob&&!type)||previewableText.test(path)) {
    body.textContent='Loading preview…';
    readPreview(blob,publishedUrl,preview.signal).then(buffer=>{
      if(preview.signal.aborted) return;
      const limited=size>previewLimit;
      const text=new TextDecoder('utf-8',{fatal:true}).decode(buffer,{stream:limited});
      if(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(text)) throw Error('Binary file');
      body.replaceChildren();
      if(/\.(csv|tsv)$/i.test(path)) body.innerHTML=csvPreview(text,/\.tsv$/i.test(path)?'\t':',');
      else {
        const pre=document.createElement('pre');
        pre.textContent=text;
        body.append(pre);
      }
      if(limited) {
        const hint=document.createElement('p');
        hint.className='file-meta';
        hint.textContent='Preview reads the first 64 KiB.';
        body.append(hint);
      }
    }).catch(()=>{
      if(!preview.signal.aborted) body.textContent='Preview unavailable for this file. Use Download original.';
    });
  } else body.textContent='Download the original to open this format.';
  return ()=>{
    preview.abort();
    if(!publishedUrl) setTimeout(()=>URL.revokeObjectURL(url),30000);
  };
}

export function mountFiles(root,{files,folders},vaultName,path,anchor,previous) {
  const openFolders=previous?new Set(previous.folders):null;
  const selected=files.get(path);
  const current=selected?directory(path):folders.has(path)?path:'';
  const folder=folders.get(current);
  root.innerHTML=`<div class="file-layout">
    <aside class="panel file-tree" aria-label="Vault folders">
      <a class="file-tree-root" href="#files" ${path?'':'aria-current="page"'}>${icon('folder',17)}<strong>${esc(vaultName)}</strong></a>
      ${tree(folders,current,openFolders)}
    </aside>
    <section class="panel file-browser" aria-label="Vault files">
      ${breadcrumbs(path,vaultName)}
      <label class="file-search"><span class="sr-only">Find files by name or path</span>${icon('search',17)}
        <input class="field" type="search" autocomplete="off" placeholder="Find files by name or path" value="${esc(previous?.query??'')}">
      </label>
      <div class="file-results"></div>
    </section>
  </div>`;
  const input=root.querySelector('input');
  const results=root.querySelector('.file-results');
  let release;
  function showResults() {
    release?.();
    release=undefined;
    const query=input.value.trim().normalize('NFC').toLowerCase();
    if(selected&&!query) {
      release=mountPreview(results,selected,anchor);
      return;
    }
    const paths=query?[...files.keys()].filter(path=>path.toLowerCase().includes(query)).sort(order):folder.files;
    const list=query?paths:[...folder.folders,...paths];
    results.innerHTML=`<div class="file-list-head"><h2>${query?'Search results':esc(basename(current)||'Vault contents')}</h2>
      <span class="file-meta" aria-live="polite">${list.length} ${list.length===1?'entry':'entries'}</span></div>
      ${list.length?`<ul class="file-items">${list.map(path=>{
        const entry=files.get(path);
        const symbol=!entry?'folder':entry.kind==='canvas'?'canvas':'file';
        return `<li><a href="${fileHref(path)}">${icon(symbol,17)}<span><strong>${esc(basename(path))}</strong>
          ${query&&directory(path)?`<small>${esc(directory(path))}</small>`:''}</span>
          <small class="file-row-type">${entry?esc(fileType(entry)):'Folder'}</small>
          <small class="file-row-size">${entry?sizeLabel(entry.size):''}</small></a></li>`;
      }).join('')}</ul>`:`<p class="empty">${query?'No matching files.':'This folder is empty.'}</p>`}`;
  }
  input.addEventListener('input',showResults);
  root.addEventListener('click',event=>{
    const link=event.target.closest('a[href^="#files"]');
    if(!link||event.metaKey||event.ctrlKey||event.shiftKey||event.altKey) return;
    if(location.hash===link.getAttribute('href')&&input.value) {
      input.value='';
      showResults();
    }
  });
  showResults();
  return {
    cleanup:()=>release?.(),
    snapshot:()=>({query:input.value,folders:[...root.querySelectorAll('details[data-file-folder][open]')]
      .map(item=>item.dataset.fileFolder)})
  };
}
