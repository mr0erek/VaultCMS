import { useMemo, useRef, useState, type DragEvent, type PointerEvent } from 'react';
import { CalendarDays, ChevronDown, ChevronRight, FilePlus2, FileText, Folder, FolderOpen, Network, Paperclip, Search, Trash2, Upload,
  FolderPlus, Ellipsis, Workflow, Table2, Headphones, Film, PenLine, CheckSquare, X, ArrowUp, ArrowDown, ClipboardPaste, Globe, Lock, Clock,
  BookMarked,ChevronsDownUp,ChevronsUpDown } from 'lucide-react';
import {mediaUrl,type Note,type Vault} from './api';
import {leaf,mediaPath,parentOf,treeIndex} from '../../vault-paths.mjs';
import {Modal} from './Picker';
import './explorer.css';
import { metadata, noteFilter, type Connections } from './knowledge';

export function readingOrder(notes: Note[],order?:string[]) {
  const byPath=new Map(notes.map(n=>[n.path,n]));
  return treeIndex([...byPath.keys()],[],order).flat.flatMap(p=>byPath.get(p)??[]);
}

export type Organization={operation:'move'|'copy'|'folder'|'trash';paths:string[];destination:string;name?:string;before?:string};
interface ExplorerProps {
  links: Connections; favorites: Set<string>; saved: () => void; resources: (path?:string) => void;
  vault: Vault; endpoint:string;active?: string; locked: boolean; query: string; trashCount: number;
  search: (query: string) => void; open: (id: string) => void; organize:(command:Organization)=>void;
  create: () => void; daily: () => void; graph: () => void; trash: () => void;
  media: (id?:string) => void; upload: (files?:File[])=>void;
}

const dragType='application/x-vault-path';
function kind(p:string) {
  return /\.canvas$/i.test(p)?'Canvas':/\.base$/i.test(p)?'Base':/\.(md|markdown)$/i.test(p)?'Notes':'Media';
}
export function Explorer({ vault, endpoint,active, locked, query, trashCount, search, open, organize, create, daily, graph, trash, media, saved, resources, links, favorites, upload }: ExplorerProps) {
  const key=`vaultcms:closed:${vault.id}`;
  const [closed,setClosed]=useState<Set<string>>(()=>{
    try{return new Set(JSON.parse(sessionStorage.getItem(key)??'[]'));}catch{return new Set();}
  });
  const [target,hover]=useState<{path:string;position:string}>();
  const [filter,filterBy]=useState('All');
  const [selected,select]=useState<string[]>([]);
  const [multiple,multi]=useState(false);
  const [menu,show]=useState<string[]>();
  const [clipboard,clip]=useState<Organization>();
  const [destination,setFolder]=useState('');
  const [name,rename]=useState('');
  const touch=useRef<number>(undefined);
  const {notes,settings}=vault;
  const {byPath,assets,children,flat}=useMemo(()=>{
    const byPath=new Map(notes.map(n=>[n.path,n]));
    const assets=new Map(vault.media.map(m=>[mediaPath(m),m]));
    return {byPath,assets,...treeIndex([...byPath.keys(),...(vault.resources??[]).map(f=>f.path),...assets.keys()],vault.folders,vault.order)};
  },[notes,vault.resources,vault.media,vault.folders,vault.order]);
  const term=query.trim().toLowerCase(),filtering=!!term||filter!=='All';
  const matches=noteFilter(term,links,favorites);
  const visible=new Set<string>();
  for(const p of flat) {
    if(filter!=='All'&&(children.has(p)||kind(p)!==filter))continue;
    const n=byPath.get(p);
    if(n ? !matches(n) : !p.toLowerCase().includes(term.replace(/^path:/,'')))continue;
    for(let item=p;item;item=parentOf(item))visible.add(item);
  }
  function remember(next:Set<string>) {
    setClosed(next);
    try{sessionStorage.setItem(key,JSON.stringify([...next]));}catch{/* Optional. */}
  }
  function expand(path:string,collapse=false) {
    const next=new Set(closed);
    if(collapse)next.add(path);else for(let p=path;p;p=parentOf(p))next.delete(p);
    remember(next);
  }
  const folders=[...children.keys()].filter(Boolean);
  const collapsed=folders.every(p=>closed.has(p));
  function pick(p:string) {
    multi(true);
    select(selected.includes(p)?selected.filter(s=>s!==p):[...selected.filter(s=>!s.startsWith(p+'/')&&!p.startsWith(s+'/')),p]);
  }
  function actions(paths:string[],folder=parentOf(paths[0]??'')) {
    show(paths);setFolder(folder);rename(paths.length===1?leaf(paths[0]):'');
  }
  function apply(cmd:Organization) {
    show(undefined);select([]);multi(false);clip(undefined);expand(cmd.destination);
    organize(cmd);
  }
  function dropZone(path:string) {
    function position(e:DragEvent) {
      if(!path)return 'inside';
      const box=e.currentTarget.getBoundingClientRect(),y=(e.clientY-box.top)/box.height;
      return children.has(path)&&y>.22&&y<.78?'inside':y<.5?'before':'after';
    }
    return {
      'data-over':target?.path===path?target.position:undefined,
      onDragOver(e:DragEvent){
        if(locked||!e.dataTransfer.types.includes(dragType))return;
        e.preventDefault();e.dataTransfer.dropEffect='move';hover({path,position:position(e)});
      },
      onDrop(e:DragEvent){
        const from=e.dataTransfer.getData(dragType);
        if(!from||locked||!flat.includes(from))return;
        e.preventDefault();hover(undefined);
        const paths=selected.includes(from)?selected:[from];
        if(paths.includes(path))return;
        const place=position(e),folder=place==='inside'?path:parentOf(path);
        const siblings=children.get(folder)!.filter(p=>!paths.includes(p));
        const before=place==='before'?path:place==='after'?siblings[siblings.indexOf(path)+1]:undefined;
        apply({operation:'move',paths,destination:folder,before});
      }
    };
  }
  function render(parent=''):React.ReactNode {
    return children.get(parent)?.filter(p=>visible.has(p)).map(p=>{
      const folder=children.has(p),expanded=filtering||!closed.has(p);
      const note=byPath.get(p),file=assets.get(p);
      const chosen=selected.includes(p),paths=chosen?selected:[p];
      const included=note?settings.included.includes(note.id):file?settings.mediaIds?.includes(file.id):settings.resourcePaths?.includes(p);
      const live=vault.livePaths?.includes(p);
      const changed=vault.changedPaths?.includes(p);
      const State=live&&!changed&&included?Globe:included||live?Clock:Lock;
      const status=live?!included?'Live path · omitted from draft':changed?'Live path · unpublished changes':'Live path · selected':
        included?'Selected · awaiting publication':'Private';
      const Icon=folder?expanded?FolderOpen:Folder:note?FileText:!file?kind(p)==='Base'?Table2:Workflow:
        file.mime.startsWith('audio/')?Headphones:file.mime.startsWith('video/')?Film:/\.sdocx$/i.test(p)?PenLine:Paperclip;
      const cancel=()=>clearTimeout(touch.current);
      return <div key={p}>
        <div className="vault-row" data-kind={folder?'Folder':kind(p)} data-chosen={chosen||undefined} {...dropZone(p)}
          onContextMenu={e=>{e.preventDefault();if(!locked)actions(paths);}}>
          {multiple&&<input type="checkbox" aria-label={`Select ${p}`} checked={chosen} onChange={()=>pick(p)}/>}
          <button className={folder?'folder':''} disabled={locked} title={p} aria-expanded={folder?expanded:undefined}
            aria-pressed={note?note.id===active:undefined} draggable={!locked}
            onPointerDown={e=>{if(e.pointerType==='touch')touch.current=window.setTimeout(()=>actions(paths),550);}}
            onPointerUp={cancel} onPointerCancel={cancel} onPointerMove={cancel}
            onDragStart={e=>{cancel();e.dataTransfer.setData(dragType,p);e.dataTransfer.effectAllowed='move';}}
            onDragEnd={()=>hover(undefined)} onClick={e=>{
              if(e.ctrlKey||e.metaKey||multiple&&!folder)return pick(p);
              if(folder)expand(p,expanded);
              else if(note)open(note.id);
              else if(file)media(file.id);
              else resources(p);
            }}>
            {folder&&(expanded?<ChevronDown/>:<ChevronRight/>)}
            {file?.mime.startsWith('image/')?<img loading="lazy" draggable={false} alt="" src={mediaUrl(endpoint,file)}/>:<Icon/>}
            <span>{leaf(p)}</span>
          </button>
          {!folder&&<span className="file-state" data-status={State===Globe?'live':State===Clock?'draft':'private'} title={status} aria-label={status}><State/></span>}
          <button className="icon" aria-label={`Actions for ${p}`} disabled={locked} onClick={()=>actions(paths)}><Ellipsis/></button>
        </div>
        {folder&&expanded&&<div className="branch">{render(p)}</div>}
      </div>;
    });
  }
  const single=menu?.length===1?menu[0]:undefined;
  const siblings=single?children.get(parentOf(single))??[]:[];
  const index=single?siblings.indexOf(single):-1;
  const containsMedia=menu?.some(path=>[...assets.keys()].some(p=>p===path||p.startsWith(path+'/')));
  const mixedMedia=containsMedia&&!(single&&assets.has(single));
  const paste=(folder:string)=>{
    if(!clipboard)return;
    const first=clipboard.paths[0],same=parentOf(first)===folder;
    const duplicate=clipboard.operation==='copy'&&clipboard.paths.length===1&&(same||assets.has(first));
    apply({...clipboard,destination:folder,name:duplicate?copyName(first):undefined});
  };
  function copyName(path:string) {
    const name=leaf(path);
    return children.has(path)?name+' copy':name.replace(/(\.[^.]+)$/,' copy$1');
  }
  return <aside className="tools explorer" onDragOver={e=>{if(e.dataTransfer.types.includes('Files')) e.preventDefault();}}
    onDrop={e=>{if(e.dataTransfer.files.length){e.preventDefault();if(!locked) upload([...e.dataTransfer.files]);}}}>
    <div className="row" {...dropZone('')} title="Drop here to move to vault root">
      <h2>Explorer</h2>
      <button className="icon" aria-label="New folder" title="New folder" disabled={locked} onClick={()=>actions([])}><FolderPlus/></button>
      <button className="icon" aria-label="Import files" title="Import files" disabled={locked} onClick={()=>upload()}><Upload/></button>
      <button className="icon" aria-label="New note" title="New note" disabled={locked} onClick={create}><FilePlus2 /></button>
    </div>
    <label className="search"><Search /><input type="search" aria-label="Search notes" maxLength={240} placeholder="Files, folders or #tag" value={query} onChange={(e) => search(e.target.value)} /></label>
    <div className="vault-filter">
      <select aria-label="Filter file type" value={filter} onChange={e=>filterBy(e.target.value)}>
        {['All','Notes','Canvas','Base','Media'].map(k=><option key={k} value={k}>{k==='All'?'All files':k}</option>)}
      </select>
      {!!folders.length&&!filtering&&<button className="icon" title={collapsed?'Expand all folders':'Collapse all folders'}
        aria-label={collapsed?'Expand all folders':'Collapse all folders'} onClick={()=>remember(new Set(collapsed?[]:folders))}>
        {collapsed?<ChevronsUpDown/>:<ChevronsDownUp/>}</button>}
      <button className="icon" aria-label="Select files" aria-pressed={multiple} onClick={()=>{multi(!multiple);select([]);}}>{multiple?<X/>:<CheckSquare/>}</button>
      {!!selected.length&&<button className="plain" disabled={locked} onClick={()=>actions(selected)}>{selected.length} selected</button>}
    </div>
    {clipboard&&<div className="vault-filter"><button className="plain" disabled={locked} onClick={()=>paste('')}><ClipboardPaste/>Paste at root</button>
      <button className="icon" aria-label="Clear clipboard" onClick={()=>clip(undefined)}><X/></button></div>}
    <nav aria-label="Vault files">{render()}
      {!visible.size && <small>{filtering ? 'No matching files' : 'No files yet'}</small>}
    </nav>
    <div className="utilities">
      <button className="plain" disabled={locked} onClick={daily} aria-label="Daily note" title="Daily note"><CalendarDays />Daily</button>
      <button className="plain" disabled={locked} onClick={saved} aria-label="Searches & bookmarks" title="Searches & bookmarks"><BookMarked/>Bookmarks</button>
      <button className="plain" disabled={locked} onClick={()=>media()} aria-label="Media library" title="Media library"><Paperclip />Media</button>
      <button className="plain" disabled={locked} onClick={()=>resources()} aria-label="Canvas & Bases" title="Canvas & Bases"><Workflow/>Boards</button>
      <button className="plain" disabled={locked || !notes.length} onClick={graph} aria-label="Graph view" title="Graph view"><Network />Graph</button>
      <button className="plain" disabled={locked} onClick={trash}><Trash2 /> Trash ({trashCount})</button>
    </div>
    {menu&&<Modal title={!menu.length?'New folder':single?leaf(single):`${menu.length} selected`} busy={locked} close={()=>show(undefined)}>
      <form className="file-actions" onSubmit={e=>{e.preventDefault();apply({operation:menu.length?'move':'folder',paths:menu,destination,name:menu.length>1?undefined:name.trim()});}}>
        {menu.length<=1&&<label>Name<input required maxLength={240} value={name} onChange={e=>rename(e.target.value)}/></label>}
        <label>Destination<select value={destination} onChange={e=>setFolder(e.target.value)}>
          {[...children.keys()].filter(p=>!menu.some(q=>p===q||p.startsWith(q+'/'))).map(p=><option key={p} value={p}>{p||'Vault root'}</option>)}
        </select></label>
        <button disabled={locked}>{menu.length?'Apply move or rename':'Create folder'}</button>
        {single&&<div className="file-actions-grid">
          {[-1,1].map(direction=><button key={direction} className="secondary" type="button" disabled={locked||!siblings[index+direction]}
            onClick={()=>apply({operation:'move',paths:menu,destination:parentOf(single),before:siblings[index+(direction<0?-1:2)]})}>
            {direction<0?<><ArrowUp/>Move up</>:<><ArrowDown/>Move down</>}</button>)}
        </div>}
        {!!menu.length&&<div className="file-actions-grid">
          {(['move','copy'] as const).map(operation=><button type="button" className="plain" key={operation} disabled={mixedMedia&&operation==='copy'} onClick={()=>{
            clip({operation,paths:menu,destination:''});show(undefined);multi(false);select([]);
          }}>{operation==='move'?'Cut':'Copy'}</button>)}
          {single&&!mixedMedia&&<button type="button" className="plain" onClick={()=>apply({operation:'copy',paths:menu,destination:parentOf(single),name:copyName(single)})}>Duplicate</button>}
          {single&&children.has(single)&&<>
            <button type="button" className="plain" onClick={()=>actions([],single)}>New subfolder</button>
            {clipboard&&<button type="button" className="plain" onClick={()=>paste(single)}>Paste here</button>}
          </>}
          {single&&assets.has(single)?<button type="button" className="plain" onClick={()=>{show(undefined);media(assets.get(single)!.id);}}>Manage media</button>:
            <button type="button" className="plain danger" disabled={mixedMedia} onClick={()=>{
              if(confirm(`Move ${menu.length} selected items and their contents to trash? Empty folders will be removed.`))
                apply({operation:'trash',paths:menu,destination:''});
            }}>Move to trash</button>}
        </div>}
        {mixedMedia&&<small>You can move all these items together. Copy or delete attachments individually.</small>}
        <small>Drag to a folder to move, or between rows to reorder. Website changes require review and publication.</small>
      </form>
    </Modal>}
  </aside>;
}

export function Inspector({ note, links, open, jump, tag, locked }: {
  note: Note; links: Connections; open: (id: string) => void; jump: (line: number) => void;
  tag: (name: string) => void; locked: boolean;
}) {
  const info = metadata(note);
  const { incoming, outgoing } = links.get(note.id)!;
  return <aside className="tools inspector">
    <h2>Note details</h2>
    <details open><summary>Properties</summary>
      {info.properties.length ? <dl>{info.properties.map(([key, value]) => <div key={key}>
        <dt>{key}</dt><dd>{value}</dd>
      </div>)}</dl> : <small>Add YAML frontmatter to your note.</small>}
    </details>
    <details open><summary>Tags</summary>
      {info.tags.map((name) => <button key={name} className="tag" onClick={() => tag(name)}>#{name}</button>)}
      {!info.tags.length && <small>No tags</small>}
    </details>
    {[{ name: 'Backlinks', items: incoming }, { name: 'Outgoing links', items: outgoing }].map(({ name, items }) =>
      <details key={name} open><summary>{name} · {items.size}</summary>
        {[...items].map((item) => <button className="plain" key={item.id} disabled={locked} onClick={() => open(item.id)}>{item.path}</button>)}
      </details>)}
    <details open><summary>Outline</summary>
      {info.headings.map(({ title, line, depth }) => <button key={line} className="plain"
        style={{ paddingLeft: `${(depth - 1) * .7}rem` }} onClick={() => jump(line)}>{title}</button>)}
    </details>
  </aside>;
}

export function Divider({ side, size, resize }: { side: 'left' | 'right'; size: number; resize: (size: number) => void }) {
  const sign = side === 'left' ? 1 : -1;
  function setSize(value: number) { resize(Math.max(180, Math.min(value, 380))); }
  function drag(event: PointerEvent<HTMLDivElement>) {
    if (!event.currentTarget.hasPointerCapture(event.pointerId)) return;
    const rect = event.currentTarget.parentElement!.getBoundingClientRect();
    setSize(side === 'left' ? event.clientX - rect.left : rect.right - event.clientX);
  }
  return <div className="divider" role="separator" aria-label={`Resize ${side} sidebar`} aria-orientation="vertical"
    tabIndex={0} aria-valuemin={180} aria-valuemax={380} aria-valuenow={size}
    onPointerDown={(e) => e.currentTarget.setPointerCapture(e.pointerId)} onPointerMove={drag}
    onKeyDown={(e) => {
      if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
        e.preventDefault();
        setSize(size + sign * (e.key === 'ArrowLeft' ? -12 : 12));
      }
    }} />;
}
