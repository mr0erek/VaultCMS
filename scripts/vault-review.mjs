import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { esc, headingKey, markdownStructure, renderMarkdown } from '../dist/markdown.js';
import { decodePath, fileHref, findCanvasFile, findNote, notePath, noteUrl, vaultPath, withoutMarkdown } from '../dist/obsidian-paths.js';
import { writeupCanvas } from '../dist/writeups.js';
import { graphIndex, filterConnections } from '../dist/graph.js';
import { listed } from '../dist/site-layout.js';

export async function fileChecksum(filename) {
  const hash=createHash('sha256');
  for await(const chunk of createReadStream(filename)) hash.update(chunk);
  return hash.digest('hex');
}

function fileCard(node,board,all) {
  const asset=findCanvasFile(all.assets,node.file,board.path,file=>file.path);
  if(asset) return {kind:'file',key:node.file,item:asset,anchor:node.subpath};
  const base=findCanvasFile(all.bases,node.file,board.path,file=>file.path);
  if(base) return {kind:'base',key:node.file,item:base};
  const note=findCanvasFile(all.notes,node.file,board.path,notePath,withoutMarkdown)??findNote(all.notes,node.file,board.path);
  return {kind:'note',key:node.file,item:note,anchor:headingKey(node.subpath)};
}

export function inspectRelease(state,drafts,settings) {
  const all={...state,notes:[...state.notes,...drafts.notes],boards:[...state.boards,...drafts.boards]};
  const draftItems=new Set([...drafts.notes,...drafts.boards]);
  const explicitlyIncluded=new Set((Array.isArray(settings.publishAttachments)?settings.publishAttachments:[]).map(vaultPath));
  const draftUsage=new Map(),releaseUsage=new Set(),references=[];
  const issues=[];
  const assetByPath=new Map(state.assets.map(file=>[file.path,file]));
  const record=(source,draft,ref)=>{
    const file=ref.kind==='file'?ref.item:ref.kind==='route'&&/^#files\//.test(ref.key)
      ?assetByPath.get(decodePath(ref.key.split('/')[1])):null;
    if(file) {
      if(draft) draftUsage.set(file.path,source);
      else releaseUsage.add(file.path);
    }
    if(!draft) references.push({...ref,source});
  };
  // Resolve normal reader links against the published vault first. Use the full index to explain excluded targets.
  for(const note of all.notes) {
    const draft=draftItems.has(note);
    const options=draft?all:state;
    const canvas=writeupCanvas(note,options.boards);
    if(canvas) record(note.path,draft,canvas);
    renderMarkdown(note.body,options.notes,note,{...options,metadataOnly:true,graphOnly:true,
      trace:ref=>record(note.path,draft,ref)});
  }
  for(const board of all.boards) {
    const draft=draftItems.has(board);
    const options=draft?all:state;
    for(const node of board.nodes) {
      const source=board.path+' · card '+node.id;
      if(node.type==='file') record(source,draft,fileCard(node,board,options));
      if(node.type==='text') renderMarkdown(node.text??'',options.notes,undefined,{...options,source:board.path,
        metadataOnly:true,graphOnly:true,trace:ref=>record(source,draft,ref)});
      if(node.type==='group'&&node.background) {
        const asset=findCanvasFile(options.assets,node.background,board.path,file=>file.path);
        record(source,draft,{kind:'file',key:node.background,item:asset});
      }
    }
  }
  for(const board of all.boards) {
    const draft=draftItems.has(board);
    const info=Object.hasOwn(settings.canvases??{},board.path)?settings.canvases[board.path]:null;
    for(const step of Array.isArray(info?.walkthrough)?info.walkthrough:[]) {
      for(const evidence of Array.isArray(step?.evidence)?step.evidence:[]) {
        const file=assetByPath.get(vaultPath(evidence?.file));
        if(!file) continue;
        if(draft) draftUsage.set(file.path,board.path);
        else releaseUsage.add(file.path);
      }
    }
  }
  const excludedAssets=state.assets.filter(file=>draftUsage.has(file.path)&&!releaseUsage.has(file.path)&&!explicitlyIncluded.has(file.path));
  const blocked=new Set(excludedAssets.map(file=>file.path));
  state.assets=state.assets.filter(file=>!blocked.has(file.path));
  const liveFiles=new Set([...state.notes,...state.boards,...state.assets,...state.bases].map(item=>item.path));
  const draftPaths=new Set([...draftItems].map(item=>item.path));
  const draftNames=new Set([...draftPaths].map(file=>withoutMarkdown(path.posix.basename(file)).toLowerCase()));
  const noteIds=new Map(state.notes.map(note=>[note.id,note]));
  const boardIds=new Map(state.boards.map(board=>[board.id,board]));
  const anchors=note=>markdownStructure(note.body).anchors;
  function routeIssue(key) {
    const [view,encoded,fragment]=key.slice(1).split('/');
    if(!encoded) return '';
    const id=decodePath(encoded),anchor=decodePath(fragment??'');
    if(view==='notes'||view==='graph') {
      const note=noteIds.get(id);
      if(!note) return 'Note route unavailable';
      if(view==='graph') return anchor&&anchor!=='path'?'Graph route unavailable':'';
      return anchor&&!anchors(note).has(anchor)?'Heading unavailable':'';
    }
    if(view==='canvas'&&!boardIds.has(id)) return 'Canvas route unavailable';
    if(view==='files'&&!liveFiles.has(id)&&![...liveFiles].some(file=>file.startsWith(id+'/'))) return 'File route unavailable';
    if(view==='projects'&&!settings.projects.some(item=>item?.id===id)) return 'Project route unavailable';
    return '';
  }
  for(const {kind,key,item,anchor,source} of references) {
    let problem='';
    if(kind==='route') problem=routeIssue(key);
    else if(!item) {
      const decoded=vaultPath(decodePath(key));
      const name=withoutMarkdown(path.posix.basename(decoded)).toLowerCase();
      const excluded=draftPaths.has(decoded)||draftNames.has(name)||decoded.split('/').some(piece=>piece.startsWith('_')||piece.startsWith('.'));
      problem=excluded?'Reference points to an excluded vault item':kind==='note'&&key.startsWith('#')?'Heading has no source note':'Reference unavailable or ambiguous';
    } else if(kind==='note'&&anchor&&!anchors(item).has(anchor)) problem='Heading unavailable';
    else if(blocked.has(item.path)) problem='Attachment was excluded';
    if(problem) issues.push({source,reference:key+(anchor?' #'+anchor:''),message:problem});
  }
  const deduplicated=[...new Map(issues.map(item=>[JSON.stringify(item),item])).values()];
  const excluded=excludedAssets.map(file=>({path:file.path,reason:'Referenced only by drafts',source:draftUsage.get(file.path)}));
  return {issues:deduplicated,excluded,releaseUsage};
}

// All diagnostics stay in the local review, outside the exported reader.
export function publishingHealth(state,inspection,bytes) {
  const visible=listed(state);
  const graph=graphIndex(visible.notes,note=>
    renderMarkdown(note.body,visible.notes,note,{metadataOnly:true,graphOnly:true}).targets,visible.graphRelations);
  const orphans=filterConnections(visible.notes,graph,'orphan').notes;
  const duplicates=new Map();
  function add(key,item) {
    if(!duplicates.has(key)) duplicates.set(key,[]);
    duplicates.get(key).push(item.path);
  }
  for(const note of state.notes) {
    const body=note.body.trim().replace(/\r\n/g,'\n');
    if(body) add('note:'+createHash('sha256').update(body).digest('hex'),note);
  }
  for(const file of state.assets) if(file.checksum) add('file:'+file.checksum,file);
  return {
    bytes,notes:state.notes.length,attachments:state.assets.length,
    orphans:orphans.map(note=>note.path),
    unreferenced:state.assets.filter(file=>!inspection.releaseUsage.has(file.path)).map(file=>file.path),
    duplicates:[...duplicates.values()].filter(group=>group.length>1)
  };
}

function records(state) {
  return [
    ...(state?.notes??[]).map(item=>({...item,type:'Note',href:noteUrl(item)})),
    ...(state?.boards??[]).map(item=>({...item,type:'Canvas',href:'#canvas/'+encodeURIComponent(item.id)})),
    ...(state?.bases??[]).map(item=>({...item,type:'Base',href:fileHref(item.path)})),
    ...(state?.assets??[]).map(item=>({...item,type:'Attachment',href:fileHref(item.path)}))
  ];
}

const compact=item=>({path:item.path,type:item.type,href:item.href});
function signature(item) {
  const {path:filename,type,href,...data}=item;
  return JSON.stringify(data);
}
function identity(item) {
  if(item.id) return item.type+':'+item.id;
  return item.checksum?'file:'+item.checksum:'';
}

export function releaseDiff(previous,current) {
  const before=new Map(records(previous).map(item=>[item.path,item]));
  const after=new Map(records(current).map(item=>[item.path,item]));
  const groups={added:[],changed:[],removed:[],renamed:[]};
  const removed=[...before.values()].filter(item=>!after.has(item.path));
  const added=[...after.values()].filter(item=>!before.has(item.path));
  const used=new Set();
  for(const item of added) {
    const key=identity(item);
    const match=key&&removed.filter(old=>identity(old)===key);
    if(match?.length===1&&added.filter(value=>identity(value)===key).length===1) {
      groups.renamed.push({...compact(item),from:match[0].path});
      used.add(match[0].path);
    } else groups.added.push(compact(item));
  }
  groups.removed=removed.filter(item=>!used.has(item.path)).map(compact);
  for(const item of after.values()) {
    const old=before.get(item.path);
    if(old&&signature(old)!==signature(item)) groups.changed.push(compact(item));
  }
  return groups;
}

export async function readBaseline(filename) {
  try { return JSON.parse(await readFile(filename,'utf8')); }
  catch(error) { if(error.code==='ENOENT') return null; throw error; }
}

export function reviewPage(report) {
  const itemLink=item=>item.href?`<a href="./site/${esc(item.href)}">${esc(item.path)}</a>`:esc(item.path);
  const listing=(label,items,format)=>`<details ${items.length&&items.length<12?'open':''}><summary>${esc(label)} <span>${items.length}</span></summary>
    ${items.length?`<ul>${items.map(format).join('')}</ul>`:'<p>None</p>'}</details>`;
  const entries=(label,items,old=false)=>listing(label,items,item=>
    `<li>${old?esc(item.path):itemLink(item)} <small>${esc(item.type)}${item.from?' · from '+esc(item.from):''}</small></li>`);
  const warnings=listing('Broken references',report.issues,item=>
    `<li><strong>${esc(item.message)}</strong><br>${esc(item.source)} <small>${esc(item.reference)}</small></li>`);
  const excluded=listing('Excluded from this release',report.excluded,item=>
    `<li>${esc(item.path)} <small>${esc(item.reason)}${item.source?' · '+esc(item.source):''}</small></li>`);
  const {health}=report;
  const byPath=new Map(report.files.map(item=>[item.path,item]));
  const pathLink=path=>itemLink(byPath.get(path));
  const healthList=(label,paths)=>listing(label,paths,path=>`<li>${pathLink(path)}</li>`);
  const metrics=[
    ['Notes',health.notes],['Attachments',health.attachments],['Unlisted',report.unlisted.length],
    ['Broken references',report.issues.length],['Build errors',report.blocking.length],
    ['Site size',(health.bytes/1048576).toFixed(2)+' MiB']
  ];
  return `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
  <title>Vault Publish Review</title><link rel="stylesheet" href="./site/appearance-default.css">
  <style>
    :root{color-scheme:dark light}*{box-sizing:border-box}body{margin:0;background:var(--theme-bg,#101721);color:var(--theme-text,#eef2f7);font:1rem/1.55 system-ui,sans-serif}
    main{max-width:960px;margin:auto;padding:clamp(18px,5vw,54px)}h1{margin:.25em 0;line-height:1.1}h2{font-size:1.15rem;margin-top:2em}
    p,li{overflow-wrap:anywhere}a{color:var(--theme-accent,#79e6e3)}small{display:block;color:var(--theme-soft,#aebccc)}
    .actions{display:flex;flex-wrap:wrap;gap:12px;align-items:center;margin:1.25rem 0}.actions a{border:1px solid var(--theme-line,#4a596a);border-radius:6px;padding:.45em .75em}
    details{padding:10px 14px;margin:8px 0;background:var(--theme-surface,#172231);border:1px solid var(--theme-line,#4a596a);border-radius:8px}
    summary{cursor:pointer;font-weight:650}summary span{color:var(--theme-accent,#79e6e3);margin-inline-start:.4em}
    ul{display:grid;gap:8px;padding-inline-start:22px}code{white-space:nowrap;padding:.25em .4em;background:var(--theme-surface,#172231);border-radius:4px}
    .metrics{display:grid;grid-template-columns:repeat(auto-fit,minmax(130px,1fr));gap:10px}
    .metrics div{padding:12px;background:var(--theme-surface,#172231);border-radius:8px}
    .metrics dt{font-size:.85rem;color:var(--theme-soft,#aebccc)}
    .metrics dd{margin:0;font-size:1.25rem;font-weight:650;font-variant-numeric:tabular-nums}
  </style><main><h1>Vault Publish Review</h1>
  <p>Candidate built ${esc(report.createdAt)}. Compare it with ${esc(report.baseline)} before publishing.</p>
  <div class="actions"><a href="./site/">Open private preview</a><a href="./report.json" download>Download report</a></div>
  ${report.blocking.length?`<p role="alert">Resolve ${report.blocking.length} build error(s) before approving this release.</p>
    ${listing('Build errors',report.blocking,item=>`<li>${esc(item)}</li>`)}`
  :'<p>After review, run <code>npm run approve:vault</code> to promote this exact build to <code>dist/</code>.</p>'}
  <h2>Publishing health</h2>
  <dl class="metrics">${metrics.map(([label,value])=>`<div><dt>${label}</dt><dd>${value}</dd></div>`).join('')}</dl>
  <p>Orphans have no connections in the listed graph. Attachments without note or Canvas references may still be shared directly. These findings are advisory.</p>
  ${healthList('Orphan notes',health.orphans)}
  ${healthList('Attachments without references',health.unreferenced)}
  ${listing('Duplicate groups',health.duplicates,paths=>`<li>${paths.map(pathLink).join(' · ')}</li>`)}
  ${healthList('Unlisted files (public by link)',report.unlisted)}
  <h2>Release changes</h2>${entries('Added',report.diff.added)}${entries('Changed',report.diff.changed)}
  ${entries('Renamed',report.diff.renamed)}${entries('Removed',report.diff.removed,true)}
  <h2>Checks</h2>${warnings}${excluded}
  <h2>Files in the candidate</h2>${entries('Included files',report.files)}
  </main></html>`;
}

export function candidateFiles(state) { return records(state).map(compact); }
