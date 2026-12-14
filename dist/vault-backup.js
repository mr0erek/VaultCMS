import { legacyNamespace } from './legacy-namespace.js';
import { attachmentBlob, attachmentSize, attachmentType, equalAttachments } from './obsidian-media.js';
import { vaultPath } from './obsidian-paths.js';
import { strFromU8, strToU8, unzipSync, zipSync } from './vendor/fflate.js';
import { canvasExport, cleanBoard } from './canvas-data.js';
import { noteMarkdown, notePath } from './markdown.js';
import { cleanProjects, cleanSiteConfig } from './site-profile.js';
import { legacyCanvasMeta } from './architecture.js';

export const collections = [
  ['notes','Notes'], ['boards','Canvases'], ['layouts','Saved layouts'], ['projects','Projects']
];
const groups = ['notes','boards','projects','assets','bases'];
const format = 'obsidian-vault-workspace';
const legacyFormat = legacyNamespace+'-vault';
const snapshotFile = 'vault.json';
const maxSnapshot = 150 * 1024 * 1024;
const maxArchive = 160 * 1024 * 1024;
const maxBackupAssets = 128 * 1024 * 1024;
const isRecord = value => value && typeof value === 'object' && !Array.isArray(value);
const isText = value => typeof value === 'string';
const nonempty = value => isText(value) && value.trim().length > 0;
const textList = value => Array.isArray(value) && value.every(isText);

export function publicationSelection(value) {
  return Object.fromEntries(groups.map(key => {
    const list = Array.isArray(value?.[key]) ? value[key].filter(nonempty) : [];
    return [key, [...new Set(list)]];
  }));
}

function checkCollection(raw, key, label) {
  const ids = new Set();
  if (!Array.isArray(raw)) throw Error(`The backup is missing its ${label.toLowerCase()} list.`);
  const checked=raw.map(item=>{
    if (!isRecord(item) || !nonempty(item.id) || !nonempty(item.title) || ids.has(item.id)) {
      throw Error(`The backup contains an invalid or duplicate entry in ${label.toLowerCase()}.`);
    }
    ids.add(item.id);
    if (key === 'notes') {
      if (![item.body,item.summary,item.date,item.folder].every(isText) ||
          !textList(item.tags) || (item.aliases !== undefined && !textList(item.aliases)) ||
          (item.path !== undefined && !isText(item.path))) throw Error('The backup contains an incomplete note.');
    } else if (key!=='projects') {
      if (!Array.isArray(item.nodes) || !Array.isArray(item.edges) ||
          (item.summary !== undefined && !isText(item.summary))) throw Error(`The backup contains an incomplete ${key==='boards'?'canvas':'layout'}.`);
      const converted={...item,...cleanBoard(item)};
      delete converted[legacyCanvasMeta];
      return converted;
    }
    return item;
  });
  return key==='projects'?cleanProjects(checked):checked;
}

function safePathPart(name) {
  const cleaned=name.replace(/[<>:"/\\|?*\x00-\x1f]/g,'_').trim().slice(0,140).replace(/[. ]+$/g,'');
  if (/^(?:CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\.|$)/i.test(cleaned)) return '_' + cleaned;
  return cleaned || 'untitled';
}

function standaloneCopy(files, prefix, path, text) {
  const parts=String(path).split(/[\\/]/).map(safePathPart);
  const empty=parts.pop() || 'untitled';
  const extension=empty.lastIndexOf('.');
  const stem=extension>0 ? empty.slice(0,extension) : empty;
  const ending=extension>0 ? empty.slice(extension) : '';
  const directory=prefix + (parts.length ? parts.join('/') + '/' : '');
  let name=directory+empty;
  for (let i=2;Object.hasOwn(files,name);i++) name=`${directory}${stem} (${i})${ending}`;
  files[name]=strToU8(text);
}

export async function makeBackup(state, at = new Date()) {
  const assets=(state.assets??[]).filter(asset=>vaultPath(asset.path)===asset.path&&attachmentSize(asset)!==undefined);
  if(assets.reduce((total,asset)=>total+attachmentSize(asset),0)>maxBackupAssets)
    throw Error('This vault has more than 128 MiB of attachments. Keep the original source as your media backup.');
  const workspace={notes:state.notes,boards:state.boards,layouts:state.layouts??[],publication:publicationSelection(state.publication),
    assets:assets.map(({data,blob,...asset})=>asset),bases:state.bases??[],unavailable:state.unavailable??[],
    ...(state.site?{site:cleanSiteConfig(state.site)}:{}),
    ...(Array.isArray(state.projects)?{projects:state.projects}:{})};
  const savedAt=at.toISOString();
  const contents=strToU8(JSON.stringify({format,version:2,exportedAt:savedAt,workspace}));
  if (contents.length>maxSnapshot) throw Error('This vault is too large for a single backup.');
  const files=Object.assign(Object.create(null),{
    [snapshotFile]:contents,
    'README.txt':strToU8('Obsidian vault backup\n\nThe notes and canvases folders contain individual Markdown and extended JSON Canvas copies.\nThis archive contains your private vault and publishing selections.\n')
  });
  for (const note of workspace.notes) {
    const path=notePath(note);
    standaloneCopy(files,'notes/',/\.md$/i.test(path)?path:path+'.md',noteMarkdown(note));
  }
  for (const board of workspace.boards) {
    standaloneCopy(files,'canvases/',safePathPart(board.title)+'.canvas',JSON.stringify(canvasExport(board,true),null,2));
  }
  for (const asset of assets) files['attachments/'+asset.path]=new Uint8Array(await attachmentBlob(asset).arrayBuffer());
  const result=zipSync(files,{level:3});
  if (result.length>maxArchive) throw Error('This vault is too large for a single backup.');
  return result;
}

export function readBackup(bytes) {
  if (bytes.byteLength>maxArchive) throw Error('Choose a backup ZIP under 160 MB.');
  let entries;
  let found=false;
  try {
    entries=unzipSync(bytes,{filter: file => {
      if (file.name!==snapshotFile) return false;
      if (found || file.originalSize>maxSnapshot || file.size>maxArchive) throw Error();
      found=true;
      return true;
    }});
  } catch { throw Error('This ZIP is unreadable or its vault snapshot exceeds the size limit.'); }
  let data;
  if (!found || !entries[snapshotFile]) throw Error('This ZIP has no workspace vault snapshot.');
  try { data=JSON.parse(strFromU8(entries[snapshotFile])); }
  catch { throw Error('The saved vault snapshot is unreadable.'); }
  if (!isRecord(data) || ![format,legacyFormat].includes(data.format) || ![1,2].includes(data.version) || !isRecord(data.workspace) ||
      !isText(data.exportedAt) || !Number.isFinite(Date.parse(data.exportedAt))) throw Error('This is not a supported workspace backup.');
  const workspace=Object.fromEntries(collections.filter(([key])=>key!=='projects'||Object.hasOwn(data.workspace,key))
    .map(([key,label])=>[key,checkCollection(data.workspace[key],key,label)]));
  if (isRecord(data.workspace.site)) workspace.site=cleanSiteConfig(data.workspace.site);
  workspace.publication=publicationSelection(data.workspace.publication);
  if(data.version===2) {
    const wanted=new Map();
    if(!Array.isArray(data.workspace.assets)||!Array.isArray(data.workspace.bases)) throw Error('The vault asset manifest is invalid.');
    for(const asset of data.workspace.assets) {
      if(!asset || !nonempty(asset.path) || vaultPath(asset.path)!==asset.path
          || wanted.has('attachments/'+asset.path)) throw Error('The vault attachment index is invalid.');
      wanted.set('attachments/'+asset.path,asset);
    }
    let size=0;
    const extracted=unzipSync(bytes,{filter:entry=>{
      if(!wanted.has(entry.name)) return false;
      if((size+=entry.originalSize)>maxBackupAssets) throw Error('Vault attachments exceed the restore limit.');
      return true;
    }});
    workspace.assets=[...wanted].map(([name,asset])=>{
      if (!extracted[name]) throw Error('An attachment is missing from the backup.');
      const value=extracted[name];
      if(asset.sourceFile===true || value.byteLength>2*1024*1024) {
        const blob=new Blob([value],{type:attachmentType(asset.path)??'application/octet-stream'});
        return {path:asset.path,blob,sourceFile:asset.sourceFile===true||Boolean(asset.sourceHash)};
      }
      return {path:asset.path,sourceHash:asset.sourceHash,data:base64(value)};
    });
    if (Array.isArray(data.workspace.unavailable)) {
      workspace.unavailable=data.workspace.unavailable.filter(item=>item && typeof item.path==='string' &&
        item.path && item.path===vaultPath(item.path) && Number.isSafeInteger(item.size) && item.size>=0 &&
        typeof item.reason==='string').map(({path,size,reason})=>({path,size,reason}));
    }
    const paths=new Set();
    workspace.bases=data.workspace.bases.map(base=>{
      if(!base || !nonempty(base.path) || vaultPath(base.path)!==base.path || !/\.base$/i.test(base.path)
          || !isText(base.text) || paths.has(base.path)) throw Error('The Base file index is invalid.');
      paths.add(base.path);
      return base;
    });
  }
  return {exportedAt:data.exportedAt,workspace};
}

const backupGroups=[...collections,['assets','Attachments'],['bases','Bases']];
const entryId=item=>item.id??item.path;
const display=item=>item.title?item:{...item,id:item.path,title:item.path};

export async function compareBackups(current, incoming) {
  const rows=[];
  for(const [key,label] of backupGroups) {
    if(!Object.hasOwn(incoming,key)) continue;
    const previous=new Map((current[key]??[]).map(entry=>[entryId(entry),entry]));
    const fresh=new Map(incoming[key].map(entry=>[entryId(entry),entry]));
    const added=[],changed=[],currentOnly=[];
    let identical=0;
    for (const [id,entry] of fresh) {
      const prior=previous.get(id);
      if (!prior) { added.push(display(entry)); continue; }
      const same=key==='assets'?await equalAttachments(prior,entry):JSON.stringify(prior)===JSON.stringify(entry);
      if(same) identical++;
      else changed.push(display(entry));
    }
    for (const [id,entry] of previous) if (!fresh.has(id)) currentOnly.push(display(entry));
    rows.push({key,label,added,changed,currentOnly,identical});
  }
  return rows;
}

export function mergeBackup(current, incoming, strategy) {
  if (strategy==='replace') return {...current,assets:[],bases:[],unavailable:[],...incoming};
  const merged={...current};
  for (const [key] of backupGroups) {
    if (!Object.hasOwn(incoming,key)) continue;
    const entries=new Map((current[key]??[]).map(entry=>[entryId(entry),entry]));
    for (const entry of incoming[key]) {
      if (!entries.has(entryId(entry)) || strategy==='incoming') entries.set(entryId(entry),entry);
    }
    merged[key]=[...entries.values()];
  }
  if(incoming.unavailable?.length) {
    const unavailable=new Map((current.unavailable??[]).map(item=>[item.path,item]));
    for(const item of incoming.unavailable) unavailable.set(item.path,item);
    merged.unavailable=[...unavailable.values()];
  }
  return merged;
}


function base64(bytes) {
  let text='';
  for(let i=0;i<bytes.length;i+=16384) text+=String.fromCharCode(...bytes.subarray(i,i+16384));
  return btoa(text);
}

export async function exportObsidianFiles(workspace) {
  if((workspace.assets??[]).reduce((total,item)=>total+(attachmentSize(item)??0),0)>maxBackupAssets)
    throw Error('This vault has more than 128 MiB of attachments. Download individual files from Files.');
  const files=Object.create(null);
  for(const item of [...(workspace.assets??[]),...(workspace.bases??[])]) {
    if(vaultPath(item.path)!==item.path) continue;
    const blob=item.text===undefined?attachmentBlob(item):undefined;
    if(blob) files[item.path]=new Uint8Array(await blob.arrayBuffer());
    else if(typeof item.text==='string') files[item.path]=strToU8(item.text);
  }
  for(const note of workspace.notes) {
    const path=vaultPath(notePath(note));
    if(path && !Object.hasOwn(files,path)) files[path]=strToU8(noteMarkdown(note));
    else standaloneCopy(files,'',path||note.title+'.md',noteMarkdown(note));
  }
  for(const board of workspace.boards) {
    const path=vaultPath(board.path||board.title+'.canvas');
    const value=JSON.stringify(canvasExport(board,false),null,2)+'\n';
    if(path && !Object.hasOwn(files,path)) files[path]=strToU8(value);
    else standaloneCopy(files,'',path||board.title+'.canvas',value);
  }
  return zipSync(files,{level:3});
}
