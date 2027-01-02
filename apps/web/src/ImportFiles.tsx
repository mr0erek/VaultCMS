import { useEffect, useMemo, useRef, useState } from 'react';
import { FileUp, FolderOpen } from 'lucide-react';
import { request, uploadFile, type NoteFile, type Vault } from './api';
import { batchLimit, importedPath, mediaExtensions, readNotes } from './files';
import {childOf,mediaPath,treeIndex} from '../../vault-paths.mjs';
import { readBoard } from './canvasModel';
import { parse } from 'yaml';
import { diffLines } from 'diff';
import { metadata } from './knowledge';
import './import-files.css';

type Row={file:NoteFile; old?:NoteFile; action:'add'|'skip'|'replace'|'copy'; path:string; warning?:string;embeds:string[]};
const key=(name:string)=>name.normalize().toLowerCase();
const resource=(name:string)=>/\.(base|canvas)$/i.test(name);
function check(file:NoteFile) {
  if(file.text.length>256*1024) return 'This file exceeds the 256K character limit. Split it before importing.';
  if(/\.canvas$/i.test(file.path) && !readBoard(file.text)) return 'Cannot display this board. Import as source to repair it.';
  if(/\.base$/i.test(file.path)) {
    try { if(Array.isArray(parse(file.text,{maxAliasCount:20})?.views)) return; } catch { /* Keep raw text. */ }
    return 'Check the Base YAML. You can import it as source.';
  }
}

function compareText(file:NoteFile) {
  if(/\.canvas$/i.test(file.path)) {
    const board=readBoard(file.text);
    if(board)return JSON.stringify(board,null,2);
  }
  return file.text;
}
export function Compare({old,file}:{old?:NoteFile;file:NoteFile}) {
  const [expanded,expand]=useState(false);
  const changes=useMemo(()=>expanded&&old?diffLines(compareText(old),compareText(file),{timeout:80,maxEditLength:1000}):undefined,[old,file,expanded]);
  return <details onToggle={e=>expand(e.currentTarget.open)}><summary>{old?'Compare source':'Preview source'}</summary>
    {expanded && <>
      {changes && <pre className="import-diff">{changes.map((part,i)=>part.added?<ins key={i}>{part.value}</ins>:
        part.removed?<del key={i}>{part.value}</del>:<span key={i}>{part.value}</span>)}</pre>}
      <div>{old && <label>Current · {old.path}<textarea readOnly value={old.text}/></label>}
        <label>Incoming<textarea readOnly value={file.text}/></label></div>
    </>}
  </details>;
}
function unresolved(rows:Row[],vault:Vault,uploads:File[]) {
  const paths=new Set([...vault.notes,...vault.resources??[]].map(f=>key(f.path)));
  const media=new Set([...vault.media,...uploads].map(f=>key(f.name)));
  const missing=new Set<string>();
  for(const row of rows) if(row.action!=='skip')paths.add(key(row.action==='copy'?row.path.trim():row.file.path));
  for(const {file,action,embeds} of rows) {
    if(action==='skip')continue;
    if(/\.canvas$/i.test(file.path)) {
      for(const n of readBoard(file.text)?.nodes??[]) {
        const path=n.type==='file'?n.file:n.type==='group'?n.background:undefined;
        if(path&&!paths.has(key(path))&&!media.has(key(path.split('/').at(-1)!)))missing.add(path);
      }
    } else {
      for(const ref of embeds) {
        let path:string;
        try{path=decodeURIComponent(ref.replace(/^#wiki\//,'').split('#')[0]);}catch{continue;}
        if(!/\.[a-z0-9]+$/i.test(path)||paths.has(key(path))||media.has(key(path.split('/').at(-1)!)))continue;
        if(![...paths].some(p=>p.endsWith('/'+key(path))))missing.add(path);
      }
    }
  }
  return [...missing];
}

export default function ImportFiles({vault,endpoint,dropped,busy,working,done}:{
  vault:Vault; endpoint:string; dropped:File[]; busy:boolean; working:(value:boolean)=>void;
  done:(next:Vault,message:string)=>void;
}) {
  const [rows,setRows]=useState<Row[]>([]);
  const [media,setMedia]=useState<File[]>([]);
  const [scanMedia,scan]=useState(vault.storage.backend!=='disabled');
  const [include,setInclude]=useState(false);
  const [skipped,setSkipped]=useState(0);
  const [error,setError]=useState('');
  const [status,setStatus]=useState('');
  const [confirmed,confirmShared]=useState(false);
  const [destination,setDestination]=useState('');
  const [remote,setRemote]=useState('');
  const started=useRef(false);
  const existing=new Map([...vault.notes,...vault.resources??[]].map(f=>[key(f.path),f]));
  const folders=new Set(treeIndex(vault.media.map(mediaPath),vault.folders).children.keys());
  folders.delete('');
  for(const item of existing.values()) {
    const parts=item.path.split('/');
    parts.pop();
    while(parts.length) {
      if(!parts.some(p=>/^[._]/.test(p)))folders.add(parts.join('/'));
      parts.pop();
    }
  }
  async function select(files:File[],github=false) {
    if((!files.length && !github) || busy) return;
    working(true); setStatus('Reading files…'); setError(''); confirmShared(false);
    setRows([]);setMedia([]);setSkipped(0);setInclude(false);setRemote('');
    try {
      const result=github?await request<{files:NoteFile[];head:string;branch:string}>(endpoint+'/github',
        {method:'POST',body:JSON.stringify({action:'read',revision:vault.revision})}):undefined;
      if(result) setRemote(`${result.branch} · ${result.head.slice(0,12)} · ${result.files.length} files`);
      const input=result?{notes:result.files,resources:[],media:[],skipped:0}:await readNotes(files,scanMedia);
      const uploads=input.media.filter(file=>!vault.media.some(m=>key(m.name)===key(file.name)));
      setMedia(uploads);
      setSkipped(input.skipped+input.media.length-uploads.length);
      setRows([...input.notes,...input.resources].map(original=>{
        const file=destination?{...original,path:`${destination}/${original.path}`}:original;
        const old=existing.get(key(file.path)), warning=check(file);
        const embeds=!resource(file.path)&&file.text.length<=256*1024&&file.text.includes('![')
          ?metadata({...file,id:file.path}).embeds:[];
        return {file,old,warning,embeds,action:github||old||warning?'skip':'add',
          path:file.path.replace(/(\.[^.]+)$/,' copy$1')};
      }));
    } catch(cause) {setError(cause instanceof Error?cause.message:'Could not read files.');}
    finally {working(false);setStatus('');}
  }
  useEffect(()=>{
    if(!started.current && dropped.length){started.current=true;void select(dropped);}
  },[dropped]);
  const picked=rows.filter(row=>row.action!=='skip');
  const replacements=picked.flatMap(r=>r.action==='replace'?[r.old!.path]:[]);
  const shared=replacements.filter(p=>vault.sharedPaths?.includes(p));
  const uploads=include?media:[];
  const limit=batchLimit(vault,uploads);
  const missing=useMemo(()=>unresolved(rows,vault,include?media:[]),[rows,vault,include,media]);
  function edit(index:number,patch:Partial<Row>) {
    confirmShared(false);
    setRows(prev=>prev.map((r,i)=>i===index?{...r,...patch}:r));
  }
  async function save() {
    const names=new Set<string>();
    const notes:NoteFile[]=[], resources:NoteFile[]=[];
    for(const row of picked) {
      const path=row.action==='copy'?row.path.trim():row.old?.path??row.file.path;
      if(!key(path).endsWith('.'+key(row.file.path).split('.').at(-1)) ||
        (row.action!=='replace' && existing.has(key(path))) || names.has(key(path))) {
        setError('Choose a unique path with the original extension for '+row.file.path);return;
      }
      names.add(key(path));
      (resource(path)?resources:notes).push({path,text:row.file.text});
    }
    working(true);setError('');setStatus('Saving reviewed files…');
    let next={...vault,media:[...vault.media]};
    let uploaded=0;
    try {
      if(picked.length) {
        const result=await request<Pick<Vault,'revision'|'notes'|'resources'|'settings'>>(endpoint,{
          method:'PATCH',body:JSON.stringify({action:'import',revision:vault.revision,notes,resources,replace:replacements,shared}),
        });
        next={...next,...result,draftAvailable:false};
        if(vault.livePaths?.length) {
          const changed=new Set(vault.changedPaths);
          for(const item of [...notes,...resources]) {
            if(existing.get(key(item.path))?.text!==item.text) changed.add(item.path);
          }
          next.changedPaths=[...changed];
        }
      }
      for(const file of uploads) {
        setStatus(`Uploading ${uploaded+1} of ${uploads.length} · ${file.name}`);
        const path=importedPath.get(file);
        const result=await uploadFile(endpoint,next.revision,file,destination?childOf(destination,path??file.name):path);
        next.media.push(result.file); next.revision=result.revision; next.draftAvailable=false; uploaded++;
      }
      const count=picked.length+uploaded;
      done(next,`Imported ${count} ${count===1?'file':'files'} privately. Review changes in Site Studio before publishing.`);
    } catch(cause) {
      const message=cause instanceof Error?cause.message:'Check your connection.';
      if(next.revision!==vault.revision) done(next,`Saved ${picked.length} ${picked.length===1?'document':'documents'} and ${uploaded} of ${uploads.length} attachments. ${message} Check ${uploads[uploaded]?.name} in Media library before retrying.`);
      else setError(message+' Reload and compare before retrying if the connection was interrupted.');
    } finally {working(false);setStatus('');}
  }
  return <div className="import-files">
    <p>Import into <strong>{vault.name}</strong>. Choose the Obsidian vault folder to keep its paths, or choose a destination before selecting individual files.</p>
    {!!folders.size && <label>Destination folder<select value={destination} disabled={busy} onChange={e=>{
      setDestination(e.target.value);setRows([]);setMedia([]);setSkipped(0);setError('');setRemote('');
    }}>
      <option value="">Vault root</option>
      {[...folders].sort().map(path=><option key={path} value={path}>{path}</option>)}
    </select>{!!rows.length && <small>Changing folders clears the selection.</small>}</label>}
    <div className="import-drop" onDragOver={e=>e.preventDefault()} onDrop={e=>{e.preventDefault();void select([...e.dataTransfer.files]);}}>
      <strong>Drop files or a ZIP here</strong>
      <small>Markdown · Canvas · Base{scanMedia?' · Media':''}</small>
      {vault.storage.backend!=='disabled'&&<label className="check"><input type="checkbox" disabled={busy} checked={scanMedia}
        onChange={e=>{scan(e.target.checked);setRows([]);setMedia([]);setSkipped(0);setError('');setRemote('');}}/>Check for attachments</label>}
      <div className="actions">
        <label className="btn secondary"><FileUp/>Files or ZIP<input className="file-picker" type="file" multiple disabled={busy}
          accept={`.md,.markdown,.base,.canvas,.zip${scanMedia?','+mediaExtensions:''}`} onChange={e=>{void select([...e.target.files??[]]);e.target.value='';}}/></label>
        <label className="btn secondary"><FolderOpen/>Choose folder<input className="file-picker" type="file" multiple disabled={busy}
          {...{webkitdirectory:''}} onChange={e=>{void select([...e.target.files??[]]);e.target.value='';}}/></label>
      </div>
    </div>
    {vault.github && <button className="secondary" disabled={busy} onClick={()=>void select([],true)}>
      Compare GitHub files · {vault.github}</button>}
    {remote && <small>{remote}. Choose files to import privately. Replacing a file also replaces its frontmatter and private Canvas fields. Keep both to preserve the original.</small>}
    {!!(rows.length+media.length+skipped) && <>
      <small>{rows.filter(r=>!r.old).length} new · {rows.filter(r=>r.old&&r.old.text!==r.file.text).length} modified · {rows.filter(r=>r.old?.text===r.file.text).length} unchanged · {skipped} excluded (unsupported, private or existing media)</small>
      <div className="import-list">{rows.map(({old,file,action,path,warning},i)=>{
        const same=old?.text===file.text;
        return <section key={file.path}>
          <div className="row"><strong>{file.path}</strong>
            {same?<small>Unchanged</small>:<select disabled={busy||file.text.length>256*1024} aria-label={`Action for ${file.path}`} value={action} onChange={e=>edit(i,{action:e.target.value as Row['action']})}>
              <option value="skip">Skip</option>{old?<><option value="replace">Replace</option><option value="copy">Keep both</option></>:<option value="add">Add</option>}
            </select>}
          </div>
          {warning && <small className="danger">{warning}</small>}
          {action==='copy' && <label>Save copy as<input disabled={busy} value={path} maxLength={240} onChange={e=>edit(i,{path:e.target.value})}/></label>}
          {!same && <Compare old={old} file={file}/>}
        </section>;
      })}</div>
      {!!media.length && <details open><summary>Attachments ({media.length})</summary>
        <label className="check"><input type="checkbox" checked={include} disabled={busy||vault.storage.backend==='disabled'} onChange={e=>setInclude(e.target.checked)}/>
          {vault.storage.backend==='disabled'?'Media storage is disabled':'Upload after documents'}</label>
        <small>{media.map(f=>f.name).join(' · ')}</small></details>}
      {!!replacements.length && <small>{replacements.length} replacements will keep their paths and save previous versions in history. Existing publication selections remain in your draft.</small>}
      {!!missing.length && <details><summary>Check {missing.length} unresolved {missing.length===1?'reference':'references'}</summary>
        <small>These Canvas files or Markdown embeds may need additional files: {missing.slice(0,50).join(' · ')}</small></details>}
      {!!shared.length && <label className="check"><input type="checkbox" checked={confirmed} disabled={busy} onChange={e=>confirmShared(e.target.checked)}/>Allow linked Obsidian devices to access the updated source for {shared.join(', ')}</label>}
      {limit && <p role="alert" className="error">{limit}</p>}
      <button disabled={busy||!!limit||!(picked.length+uploads.length)||!!shared.length&&!confirmed} onClick={save}>Import selected ({picked.length+uploads.length})</button>
    </>}
    {status && <small role="status">{status}</small>}
    {error && <p className="error" role="alert">{error}</p>}
  </div>;
}
