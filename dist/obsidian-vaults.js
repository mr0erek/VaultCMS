import { strToU8 } from './vendor/fflate.js';
import { cleanBoard, canvasExport } from './canvas-data.js';
import { parseNote, noteMarkdown } from './markdown.js';
import { directory, vaultPath } from './obsidian-paths.js';
import { attachmentType, equalAttachments } from './obsidian-media.js';
import { vaultArchive } from './vault-archive.js';

export const homeVault={id:'workspace',name:'Workspace'};
const zipFileLimit=128*1024*1024;
const zipExpansionLimit=1024*1024*1024;
const textLimit=2*1024*1024;
let connection;
const stores=['catalog','documents','attachments'];

function database() {
  if (!connection) connection = new Promise((resolve,reject)=>{
    const request=indexedDB.open('portfolio-obsidian-vaults',1);
    request.onupgradeneeded=()=>stores.forEach(store=>request.result.createObjectStore(store));
    request.onsuccess=()=>resolve(request.result);
    request.onerror=()=>reject(request.error);
    request.onblocked=()=>reject(Error('Vault storage is blocked by another tab.'));
  });
  return connection;
}

const requestValue = request => new Promise((resolve,reject)=>{
  request.onsuccess=()=>resolve(request.result);
  request.onerror=()=>reject(request.error);
});

export async function listVaults() {
  const db=await database();
  return [homeVault,...await requestValue(db.transaction('catalog').objectStore('catalog').getAll())];
}

export async function readVault(id) {
  const db=await database();
  const tx=db.transaction(['documents','attachments']);
  const [workspace,assets]=await Promise.all([
    requestValue(tx.objectStore('documents').get(id)),
    requestValue(tx.objectStore('attachments').get(id))
  ]);
  if (!workspace) throw Error('The vault could not be found.');
  return {...workspace,assets:assets??[]};
}

export async function writeVault(vault, state, writeAssets=false) {
  const db=await database();
  const tx=db.transaction(stores,'readwrite');
  const result=new Promise((resolve,reject)=>{
    tx.oncomplete=resolve;
    tx.onabort=tx.onerror=()=>reject(tx.error??Error('The vault could not be saved.'));
  });
  const {assets,...data}=state;
  tx.objectStore('catalog').put(vault,vault.id);
  tx.objectStore('documents').put(data,vault.id);
  if(writeAssets) tx.objectStore('attachments').put(assets??[],vault.id);
  return result;
}

function kindOf(path) {
  if (/\.(md|markdown)$/i.test(path)) return 'notes';
  if (/\.canvas$/i.test(path)) return 'boards';
  if (/\.base$/i.test(path)) return 'bases';
  return 'assets';
}

function importPath(value) {
  return /^(?:\/|[A-Za-z]:)|\\|(?:^|\/)\.\.(?:\/|$)/.test(value) ? '' : vaultPath(value);
}

function accepted(path) {
  return path && !path.split('/').some(part=>part.startsWith('.')||part==='__MACOSX')
    && !path.endsWith('/');
}

const readerType = path => attachmentType(path)??'application/octet-stream';

async function entriesFromZip(file) {
  const archive=await vaultArchive(file);
  const entries=archive.entries.filter(entry=>!entry.name.endsWith('/') && accepted(importPath(entry.name)));
  const first=entries[0]?.name.split('/')[0];
  const stem=file.name.replace(/\.zip$/i,'');
  const wrapped=first?.toLowerCase()===stem.toLowerCase()&&entries.every(entry=>entry.name.startsWith(first+'/'));
  let decoded=0;
  return entries.map(entry=>{
    const path=wrapped?entry.name.slice(first.length+1):entry.name;
    return {path,size:entry.size,async read() {
      if(entry.method && entry.size>zipFileLimit) throw Error('This compressed entry exceeds 128 MiB. Import the extracted folder to use it.');
      if(entry.method && decoded+entry.size>zipExpansionLimit) throw Error('This ZIP exceeds the decompression budget. Import the extracted folder to use this file.');
      const blob=await archive.read(entry,readerType(path));
      if(entry.method) decoded+=blob.size;
      return blob;
    }};
  });
}

function entriesFromFolder(files) {
  return files.map(file=>{
    const path=file.webkitRelativePath.split('/').slice(1).join('/');
    return {path,size:file.size,read:()=>file.slice(0,file.size,readerType(path))};
  });
}

const normalizedJson = value => JSON.stringify(value);
function fingerprintValue(kind,item) {
  if (kind==='notes') return noteMarkdown(item);
  if (kind==='boards') return normalizedJson([item.title,item.summary,canvasExport(item,true)]);
  if (kind==='bases') return item.text;
  return item.data;
}

async function digest(value) {
  const bytes=await crypto.subtle.digest('SHA-256',strToU8(value));
  return Array.from(new Uint8Array(bytes),byte=>byte.toString(16).padStart(2,'0')).join('');
}

export async function loadObsidianVault(files, isZip, {progress=()=>{},signal}={}) {
  if (!globalThis.crypto?.subtle || !globalThis.crypto?.randomUUID) throw Error('Vault import requires HTTPS or localhost. Open a trusted HTTPS address when using another device on your LAN.');
  const entries=(isZip ? await entriesFromZip(files[0]) : entriesFromFolder(files)).filter(entry=>accepted(importPath(entry.path)));
  const name=isZip?files[0].name.replace(/\.zip$/i,''):files[0].webkitRelativePath.split('/')[0];
  const state={notes:[],boards:[],assets:[],bases:[],unavailable:[]};
  const errors=[];
  const paths=new Set();
  for (const [index,{path:raw,size,read}] of entries.entries()) {
    signal?.throwIfAborted();
    const path=importPath(raw);
    if (paths.has(path)) throw Error(`The vault has more than one copy of ${path}.`);
    paths.add(path);
    const kind=kindOf(path);
    if (index%25===0 || index+1===entries.length) progress(index+1,entries.length);
    let reason;
    let source;
    if(kind!=='assets'&&size>textLimit) reason='Exceeds the 2 MiB Markdown, Canvas, or Base import limit.';
    else {
      try { source=await read(); }
      catch(error) { reason=error instanceof Error&&error.message || 'The file could not be read.'; }
    }
    if (source) {
      try {
        const file=path.split('/').at(-1);
        const text=kind==='assets'?undefined:await source.text();
        let item;
        if(kind==='assets') item={path,blob:source,sourceFile:true};
        else if(kind==='notes') {
          const note={...parseNote(text,file),id:crypto.randomUUID(),path};
          note.folder=directory(path)||'Vault root';
          note.importedFields={...note.importedFields,folder:note.folder};
          item=note;
        } else if (kind==='boards') {
          const data=cleanBoard(JSON.parse(text));
          item={...data,id:crypto.randomUUID(),path,title:file.replace(/\.canvas$/i,''),summary:''};
        } else item={path,text};
        if(kind!=='assets') item.sourceHash=await digest(fingerprintValue(kind,item));
        state[kind].push(item);
        continue;
      } catch { reason='The file could not be parsed.'; }
    }
    state.unavailable.push({path,size,reason});
    errors.push(`${path} · ${reason}`);
  }
  if (!paths.size) throw Error('No vault files were found.');
  return {name, state, errors, paths};
}

async function matchesSource(kind,item) {
  if(kind==='assets'&&item.sourceFile) return true;
  return Boolean(item.sourceHash) && item.sourceHash===await digest(fingerprintValue(kind,item));
}

export async function reviewVault(current,incoming,presentPaths) {
  const rows=[];
  for (const kind of ['notes','boards','bases','assets']) {
    const old=new Map((current[kind]??[]).filter(item=>item.path).map(item=>[item.path,item]));
    const added=[],changed=[],conflict=[],missing=[];
    for (const item of incoming[kind]) {
      const previous=old.get(item.path);
      old.delete(item.path);
      if (!previous) added.push(item.path);
      else if (kind==='assets' ? !await equalAttachments(previous,item) : previous.sourceHash!==item.sourceHash) {
        const locallyEdited=!await matchesSource(kind,previous);
        (locallyEdited?conflict:changed).push(item.path);
      }
    }
    for (const [path,previous] of old) {
      if (presentPaths.has(path)||(!previous.sourceHash&&!previous.sourceFile)) continue;
      const clean=await matchesSource(kind,previous);
      missing.push({path,clean});
    }
    rows.push({kind,added,changed,conflict,missing});
  }
  return rows;
}

export function applyVaultUpdate(current,incoming,rows,{replaceConflicts=false,removeMissing=false}={}) {
  const next={...current};
  for (const {kind,added,changed,conflict,missing} of rows) {
    const incomingByPath=new Map(incoming[kind].map(item=>[item.path,item]));
    const updates=new Set([...changed,...(replaceConflicts?conflict:[])]);
    const removed=new Set(removeMissing?missing.filter(item=>item.clean).map(item=>item.path):[]);
    next[kind]=[...(current[kind]??[]).filter(item=>!removed.has(item.path)).map(item=>{
      if(!updates.has(item.path)) return item;
      const newItem=incomingByPath.get(item.path);
      return item.id?{...newItem,id:item.id}:newItem;
    }),...added.map(path=>incomingByPath.get(path))];
    if (next.publication?.[kind] && (removed.size||updates.size)) {
      const review=new Set((current[kind]??[]).filter(item=>removed.has(item.path)||updates.has(item.path)).map(item=>item.id??item.path));
      next.publication={...next.publication,[kind]:next.publication[kind].filter(id=>!review.has(id))};
    }
  }
  const unavailable=new Map((current.unavailable??[]).map(item=>[item.path,item]));
  if(removeMissing) unavailable.clear();
  for(const item of incoming.unavailable??[]) unavailable.set(item.path,item);
  for(const kind of ['notes','boards','bases','assets']) {
    for(const item of next[kind]) unavailable.delete(item.path);
  }
  next.unavailable=[...unavailable.values()];
  return next;
}
