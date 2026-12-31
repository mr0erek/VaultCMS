import { useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { ArrowLeft, Check, ChevronDown, Code2, FileX2, FolderOpen, History, Maximize2, Minimize2, Share2, Trash2, Workflow, Table2, X } from 'lucide-react';
import { errorMessage, request, type NoteFile, type Vault } from './api';
import { Modal } from './Picker';
import CanvasBoard from './CanvasBoard';
import { baseDocument, BaseEditor } from './BaseEditor';
import { readBoard, repairDimensions } from './canvasModel';
import { CanvasLoading } from './CanvasLoading';
import { useCanvasFiles } from './useCanvasFiles';
import './resources.css';
import { CanvasIllustration } from './CanvasChrome';
import {mediaPath} from '../../vault-paths.mjs';

type Version = NoteFile & { id: string; at: string; revision: number };
type Props = { endpoint: string; dirty: RefObject<boolean>; vault?: Vault; home?: string; initial?: Parameters<typeof useCanvasFiles>[2];openPath?:string };
const panels = { history: 'File history', trash: 'File trash', share: 'Share canvas' };
const timestamp = (at: string) => new Date(at).toLocaleString();

function ObsidianAccess({endpoint,path,store}:{endpoint:string;path:string;store:ReturnType<typeof useCanvasFiles>}) {
  const [token,setToken]=useState('');
  const [pending,setPending]=useState(false);
  const [error,fail]=useState('');
  const device=store.saved?.devices?.find(d=>d.path===path);
  async function change(enable:boolean) {
    setPending(true);fail('');setToken('');
    try {
      const result=await request<{token?:string}>(endpoint+'/obsidian',{
        method:'POST',body:JSON.stringify({enable,revision:store.revision(),path}),
      });
      setToken(result.token??'');
      await store.sync();
    } catch(e){fail(errorMessage(e));}
    finally{setPending(false);}
  }
  return <fieldset><legend>Obsidian Canvas</legend>
    <small>Allow the companion plugin to pull and replace this board for one hour. Keep the access code private. Generating another code revokes the previous one.</small>
    {device && <small>Access expires {timestamp(device.expires)}</small>}
    {error && <small role="alert">{error}</small>}
    <button className="secondary" disabled={pending||store.busy} onClick={()=>change(true)}>Generate Obsidian code</button>
    {token && <><small>Server: {location.origin}</small>
      <label>Temporary access code<input type="password" readOnly value={token} onFocus={e=>e.target.select()}/></label>
      <button onClick={()=>navigator.clipboard.writeText(token).catch(()=>fail('Select and copy the code manually.'))}>Copy code</button></>}
    {(device||token) && <button className="plain danger" disabled={pending||store.busy} onClick={()=>change(false)}>Disconnect Obsidian</button>}
  </fieldset>;
}

function Conflicts({ store }: { store: ReturnType<typeof useCanvasFiles> }) {
  const { paths, remote } = store.conflict!;
  const [choices, choose] = useState<Record<string, 'local' | 'remote'>>({});
  return <Modal title="Review conflicting edits" wide busy close={() => {}}>
    <div className="resource-panel">
      <p>Content or editing access changed. Choose a version for each affected file. Copy any text you need before continuing. Other files merge automatically.</p>
      {paths.map(path => <fieldset key={path}><legend>{path}</legend>
        {remote.editors?.some(editor => editor.path === path) && <p>Editors with access: {remote.editors.filter(editor => editor.path === path).map(editor => editor.label).join(', ')}</p>}
        {remote.devices?.filter(d=>d.path===path).map(d=><p key={path}>Obsidian can read and replace this board until {timestamp(d.expires)}.</p>)}
        <div className="base-controls">{(['local','remote'] as const).map(side => <div key={side}>
          <label>{side === 'local' ? 'Your edits' : 'Latest saved version'}
            <textarea readOnly rows={8} value={(side === 'local' ? store.files : remote.files).find(item => item.path === path)?.text ?? '(Deleted)'} />
          </label>
          <button className="secondary" aria-pressed={choices[path] === side} onClick={() => choose({ ...choices, [path]: side })}>
            {side === 'local' ? 'Keep mine' : 'Use saved'}
          </button>
        </div>)}</div>
      </fieldset>)}
      <button disabled={paths.some(path => !choices[path])} onClick={() => store.resolve(choices)}>Apply choices</button>
    </div>
  </Modal>;
}

function recentFiles(key: string): string[] {
  try {
    const data = JSON.parse(sessionStorage.getItem(key) ?? '[]');
    if (Array.isArray(data)) return data.filter(path=>typeof path==='string').slice(0,4);
  } catch { /* Optional per-tab preference. */ }
  return [];
}

function SwitchFile({files, recent, select, close}:{
  files: NoteFile[]; recent: string[]; select:(path:string)=>void; close:()=>void;
}) {
  const [query,search] = useState('');
  const paths = files.map(f=>f.path).filter(path=>path.toLowerCase().includes(query.trim().toLowerCase())).sort();
  const groups = new Map<string,string[]>();
  for (const path of paths) {
    const folder = path.split('/').slice(0,-1).join('/') || 'Vault root';
    groups.set(folder,[...(groups.get(folder)??[]),path]);
  }
  const item=(path:string,full=false)=><button type="button" className="plain" key={path} title={path} onClick={()=>select(path)}>
    {/\.base$/i.test(path)?<Table2 />:<Workflow />}{full?path:path.split('/').pop()}</button>;
  return <Modal title="Open file" busy={false} close={close}>
    <input type="search" aria-label="Search Canvas and Base files" placeholder="Search by file or folder" value={query}
      onChange={e=>search(e.target.value)} onKeyDown={e=>{if(e.key==='Enter' && paths.length) select(paths[0]);}} />
    <div className="resource-results">
      {!query && recent.length>1 && <><small>Recently opened</small>{recent.slice(1).map(path=>item(path,true))}</>}
      {Array.from(groups,([folder,list])=><section key={folder}><small>{folder}</small>{list.map(path=>item(path))}</section>)}
      {!paths.length && <p>No matching files.</p>}
    </div>
  </Modal>;
}

export default function Resources({ endpoint, dirty, vault, home, initial,openPath }: Props) {
  const store = useCanvasFiles(endpoint, dirty, initial);
  const { files, saved, busy, error, setError, change, sync, closed, conflict } = store;
  const recentKey = `vaultcms:recent:${endpoint}`;
  const [path, setPath] = useState(()=>openPath??recentFiles(recentKey)[0] ?? '');
  const [switching,setSwitching] = useState(false);
  const [destination, setDestination] = useState('');
  const [name, setName] = useState('');
  const [nameError,setNameError]=useState('');
  const [source, setSource] = useState(false);
  const [focus, setFocus] = useState(false);
  const [panel, setPanel] = useState<keyof typeof panels>();
  const [versions, setVersions] = useState<Version[]>();
  const [choicesOpen, setChoicesOpen] = useState(false);
  const fileTrigger = useRef<HTMLButtonElement>(null);
  const filePanel = useRef<HTMLDivElement>(null);
  useEffect(()=>{
    if (!choicesOpen) return;
    const dismiss = (e:PointerEvent) => {
      const el=e.target as Node;
      if (!filePanel.current?.contains(el) && !fileTrigger.current?.contains(el)) setChoicesOpen(false);
    };
    const escape = (e:KeyboardEvent) => {
      if (e.key==='Escape' && !document.querySelector('dialog[open]')) {
        setChoicesOpen(false);
        fileTrigger.current?.focus();
      }
    };
    document.addEventListener('pointerdown',dismiss);
    document.addEventListener('keydown',escape);
    return ()=>{ document.removeEventListener('pointerdown',dismiss);document.removeEventListener('keydown',escape); };
  },[choicesOpen]);
  const [converting, setConverting] = useState(false);
  const [addedNotes, setAddedNotes] = useState<Vault['notes']>([]);
  const currentVault = useMemo(() => vault && addedNotes.length ? { ...vault, notes: [...vault.notes, ...addedNotes] } : vault, [vault, addedNotes]);
  const file = files.find(item => item.path === path) ?? files[0];
  const canvas = /\.canvas$/i.test(file?.path);
  const board = useMemo(() => file && canvas && readBoard(file.text), [file, canvas]);
  const repair = useMemo(()=>file && canvas && !board ? repairDimensions(file.text) : undefined,[file,canvas,board]);
  const base = useMemo(() => file && !canvas && baseDocument(file.text), [file, canvas]);
  const editors = saved?.editors?.filter(item => item.path === file?.path) ?? [];
  const linked = saved?.devices?.some(item=>item.path===file?.path&&Date.parse(item.expires)>Date.now());
  // A remote deletion can switch the selected file. Never carry a pending
  // recipient code or a history selection over to the replacement.
  useEffect(() => {
    setPanel(undefined);
    if (!file) return;
    setPath(file.path);
    const next = [file.path,...recentFiles(recentKey).filter(p=>p!==file.path && files.some(f=>f.path===p))].slice(0,4);
    try { sessionStorage.setItem(recentKey,JSON.stringify(next)); } catch { /* Optional. */ }
  }, [file?.path,recentKey]);
  const stack = useMemo(() => ({ past: [] as string[], future: [] as string[], group: '', last: 0 }), [file?.path, store.epoch]);
  const editor = useRef<HTMLElement>(null);
  const back = home ?? '#/dashboard';
  const pending = dirty.current;
  const locked = busy || pending;
  useEffect(()=>{
    if (!destination) return;
    if (closed || (error && pending) || conflict) { setDestination(''); return; }
    if (busy) return;
    if (pending) { void sync('save'); return; }
    location.hash=destination;
  },[destination,busy,pending,error,closed,conflict]);
  function leave(target:string) {
    if (closed || conflict) return;
    setDestination(target);
    if (pending && !busy) { setError(''); void sync('save'); }
  }
  function select(value: string) {
    setSwitching(false);
    setPath(value); setSource(false); setPanel(undefined); setNameError('');
    setChoicesOpen(false);
  }
  function replace(text: string) { change(files.map(item => item === file ? { ...item, text } : item)); }
  function update(text: string, group = '') {
    if (text === file.text) return;
    const now = performance.now();
    if (!group || group !== stack.group || now - stack.last > 600) {
      stack.past.push(file.text);
      if (stack.past.length > 60) stack.past.shift();
    }
    stack.group = group; stack.last = now; stack.future = [];
    replace(text);
  }
  function step(from: string[], to: string[]) {
    if (!from.length) return;
    stack.group = '';
    to.push(file.text);
    replace(from.pop()!);
  }
  function create(ext: string) {
    const next = name.trim().replace(/\.(canvas|base)$/i, '') + ext;
    if (next === ext || next.length > 240 || next.split('/').some(part => !part || /^[._]|[. ]$|[\\:*?"<>|\x00-\x1f]/.test(part)) ||
      files.some(item => item.path.normalize().toLowerCase() === next.normalize().toLowerCase())) {
      setNameError('Enter a valid, unique vault path.'); return;
    }
    const text = ext === '.canvas' ? '{"nodes":[],"edges":[]}' : 'views:\n  - name: Notes\n    type: table\n    order: [file.name, file.tags]\n';
    change([...files, { path: next, text }]); select(next); setName('');
  }
  async function fullscreen() {
    if (focus) {
      if (document.fullscreenElement) await document.exitFullscreen();
      setFocus(false);
    } else {
      setFocus(true);
      try { await editor.current?.requestFullscreen(); } catch { /* Keep the in-page focus layout. */ }
    }
  }
  useEffect(() => {
    const exit = () => { if (!document.fullscreenElement) setFocus(false); };
    document.addEventListener('fullscreenchange', exit);
    return () => document.removeEventListener('fullscreenchange', exit);
  }, []);
  useEffect(() => {
    function shortcut(e: KeyboardEvent) {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        if (!panel && !conflict) void sync('save');
      }
      if (e.key === 'Escape' && !panel && !document.fullscreenElement) setFocus(false);
    }
    window.addEventListener('keydown', shortcut);
    return () => window.removeEventListener('keydown', shortcut);
  });
  useEffect(() => {
    if (panel !== 'history' || !file) return;
    const controller = new AbortController();
    setVersions(undefined);
    request<{ entries: Version[] }>(`${endpoint}/history?path=${encodeURIComponent(file.path)}`, { signal: controller.signal })
      .then(data => setVersions(data.entries)).catch(cause => { if (!controller.signal.aborted) setError(errorMessage(cause)); });
    return () => controller.abort();
  }, [endpoint, panel, file?.path, saved?.revision]);
  if (!saved && !error && !closed) return <CanvasLoading />;
  if (!saved || closed) return <main className="center">
    <a href={back}><ArrowLeft /> Back</a><p role="status">{error || 'Opening Canvas…'}</p>
    {closed && pending && <p>Access ended. Copy your unsaved source before leaving.</p>}
    {closed && pending && files.map(item => <label key={item.path}>{item.path}<textarea readOnly value={item.text} /></label>)}
    {error && !closed && <button onClick={() => void sync()}>Retry</button>}
  </main>;
  const newFile = vault && <form className="create-resource" onSubmit={e=>{e.preventDefault();if(name.trim() && files.length<50) create('.canvas');}}>
    <label>File name<input aria-label="New file path" aria-invalid={!!nameError} placeholder="e.g. Projects/Research" maxLength={240} value={name} onChange={e=>{setName(e.target.value);setNameError('');}} /></label>
    {nameError && <small className="danger" role="alert">{nameError}</small>}
    {files.length>=50 && <small>This vault has reached the 50-file limit.</small>}
    <div>
      <button type="submit" disabled={!name.trim() || files.length>=50}><Workflow />New Canvas</button>
      <button type="button" className="secondary" disabled={!name.trim() || files.length>=50} onClick={()=>create('.base')}><Table2 />New Base</button>
    </div>
    {home && <button type="button" className="plain" disabled={!!destination || !!conflict} onClick={()=>leave(`${home}/import`)}><FolderOpen/>Import files</button>}
  </form>;
  const trashButton = vault && <button className="plain" disabled={locked} onClick={()=>{setChoicesOpen(false);setPanel('trash');}}><Trash2 /> File trash ({saved.trash?.length ?? 0})</button>;
  return <main className={`resource-editor${focus ? ' focused' : ''}`} ref={editor} inert={store.deleting || converting}>
    <header className="canvas-bar">
      {!focus && <a href={back} title={vault?.name ?? 'Dashboard'} aria-label="Back" onClick={e=>{
        if(e.metaKey || e.ctrlKey || e.shiftKey) return;
        e.preventDefault();
        leave(back);
      }}><ArrowLeft /></a>}
      {file && <button ref={fileTrigger} className="plain file-trigger" aria-label="File tools" title="Create, manage or restore files" aria-expanded={choicesOpen && !focus} onClick={() => {
        if (focus) void fullscreen();
        setChoicesOpen(!choicesOpen || focus);
      }}><FolderOpen /><span>Files</span></button>}
      {file ? <button className="plain resource-picker" aria-label="Open file" title={file.path} onClick={()=>setSwitching(true)}>
        {canvas?<Workflow />:<Table2 />}<b>{file.path.split('/').pop()}</b><ChevronDown /></button> : <strong>Canvas &amp; Bases</strong>}
      {file && !vault && <small className="shared-status">Shared board</small>}
      <small className="canvas-status" role="status" aria-label={error?'Save needs attention':pending?'Changes pending':'All changes saved'} title={error?'Save needs attention':pending?'Changes pending':'All changes saved'}>
        {file && <><i className={error?'failed':pending?'pending':''} /><span>{error?'Check save':pending ? store.saving ? 'Saving…' : 'Unsaved' : 'Saved'}</span></>}
      </small>
      {!focus && file && <>
        {vault && canvas && <button className="secondary" disabled={locked} onClick={() => setPanel('share')} aria-label="Share"><Share2 /><span>Share{editors.length ? ` (${editors.length})` : linked?' · Obsidian':''}</span></button>}
        <button aria-label="Done" title="Save and return" disabled={!!destination || !!conflict} onClick={()=>leave(home ? `${home}/canvas-saved` : back)}>
          <Check /><span>Done</span></button>
      </>}
      <button className="icon" aria-label={focus ? 'Exit fullscreen' : 'Fullscreen'} title="Toggle fullscreen" onClick={fullscreen}>
        {focus ? <Minimize2 /> : <Maximize2 />}
      </button>
    </header>
    {switching && !conflict && <SwitchFile files={files} recent={recentFiles(recentKey).filter(p=>files.some(f=>f.path===p))} select={select} close={()=>setSwitching(false)} />}
    {!focus && choicesOpen && file && <div className="file-tools" ref={filePanel}>
      <div className="row"><strong>{vault?'Files':'Shared canvas'}</strong><button className="icon" aria-label="Close file tools" onClick={()=>setChoicesOpen(false)}><X /></button></div>
      {newFile}
      {vault ? <>
        <button className="plain" disabled={locked} onClick={() => {setChoicesOpen(false);setPanel('history');}}><History /> File history</button>
        {trashButton}
        {file && <button className="plain danger" disabled={locked} onClick={async () => {
          if (confirm(`Move ${file.path} to trash? This revokes editing access. The live site keeps its snapshot.`)) {
            if (await sync({ action: 'delete', path: file.path })) select('');
          }
        }}><FileX2 />Delete file</button>}
      </> : <small>Shared canvas · Editing access to this file only</small>}
      <button className="plain" aria-pressed={source} onClick={() => {setChoicesOpen(false);setSource(!source);}}><Code2 />{source?'Visual editor':'Edit source'}</button>
    </div>}
    {source && (board || base) && <button className="plain source-return" onClick={()=>setSource(false)}><Workflow />Visual editor</button>}
    {error && !panel && <div className="error" role="alert">{error} <button className="plain" onClick={() => {
      setError(''); void sync(pending ? 'save' : undefined);
    }}>Retry</button>
      {pending && <button className="plain" disabled={busy} onClick={() => {
        if (confirm('Discard all unsaved Canvas and Base changes?')) { dirty.current = false; location.reload(); }
      }}>Discard unsaved edits</button>}
    </div>}
    {!file ? <div className="resource-welcome"><section>
      <CanvasIllustration /><h2>Create your first canvas</h2>
      <p>Connect notes and ideas on a canvas, or create a Base to organize them in a table.</p>
      {newFile}{!!saved.trash?.length && trashButton}
    </section></div>
      : source || (!board && !base) ? <div className="file-source">
        {repair ? <div className="repair-banner"><div><strong>Invalid size on {repair.count} {repair.count===1?'card':'cards'}</strong>
          <p>Repair sizes and reopen the board. Cards, connections and custom fields are kept. The repair will autosave.</p></div>
          <button disabled={busy} onClick={()=>{update(repair.text);setSource(false);}}>Repair sizes</button></div>
          : !board && !base && <small>Visual editing unavailable. Check the file format. Source edits still autosave.</small>}
        <label>{canvas ? 'Canvas JSON' : 'Base YAML'}<textarea spellCheck={false} value={file.text} onChange={e => update(e.target.value, 'source')} /></label>
      </div> : board ? <CanvasBoard key={file.path} viewKey={`${recentKey}:viewport:${file.path}`} board={board} update={(value, group) => {
        const text = JSON.stringify(value);
        if (!readBoard(text)) return setError('That edit exceeds the board limits. Your previous board is intact.');
        update(text, group);
      }}
        vault={currentVault} endpoint={endpoint.replace(/\/canvas$/, '')} openNote={home ? id => leave(`${home}/${id}`) : undefined}
        convert={vault ? async card => {
          const name = prompt('New Markdown path (visible to board editors)', 'Untitled.md')?.trim();
          if (!name) return;
          const path = /\.(md|markdown)$/i.test(name) ? name : name + '.md';
          const note = { path, text: card.text ?? '' };
          const text = JSON.stringify({ ...board, nodes: board.nodes.map(n => n === card ? { ...n, type:'file', file:path, text:undefined, architecture:undefined } : n) });
          setConverting(true);
          try {
            if (!await sync('save')) return setError('Wait for saving to finish, then convert again.');
            const resources = files.map(item=>item===file ? { ...file, text } : item);
            const result = await request<{noteId:string}>(endpoint.replace(/\/canvas$/, ''), {
              method:'PATCH', body:JSON.stringify({ action:'create', note, resources, revision:store.revision() }),
            });
            setAddedNotes(old=>[...old,{...note,id:result.noteId}]);
            await sync();
          } catch (err) { setError(errorMessage(err)); }
          finally { setConverting(false); }
        } : undefined}
        undo={stack.past.length ? () => step(stack.past, stack.future) : undefined}
        redo={stack.future.length ? () => step(stack.future, stack.past) : undefined}
        paths={currentVault ? [...currentVault.notes.map(item => item.path), ...currentVault.media.map(mediaPath),
          ...files.filter(item => /\.base$/i.test(item.path)).map(item => item.path)] : []} />
        : base && <div className="base-editor"><BaseEditor key={`${file.path}:${store.epoch}`} data={base} update={update}
          notes={currentVault?.notes} home={home} leave={leave} /></div>}
    {conflict ? <Conflicts store={store} /> : panel && <Modal title={panels[panel]} busy={busy} close={() => setPanel(undefined)}>
      <div className="resource-panel">
        {error && <p className="error" role="alert">{error}</p>}
        {panel === 'history' && <>
          <strong>{file?.path}</strong>
          {!versions ? <p>Loading versions…</p> : !versions.length && <p>No previous versions yet.</p>}
          {versions?.map(item => <details key={item.id}>
            <summary>{timestamp(item.at)} · revision {item.revision}</summary>
            <textarea readOnly rows={8} value={item.text} aria-label="Saved source" />
            <button disabled={locked || item.path !== file?.path} onClick={() => {
              if (confirm(`Restore this version? The change will autosave${editors.length || linked ? ' and be visible to current editors or linked devices' : ''}.`)) { update(item.text); setPanel(undefined); }
            }}>Restore version</button>
          </details>)}
        </>}
        {panel === 'trash' && <>
          {!saved.trash?.length && <p>File trash is empty.</p>}
          {saved.trash?.map(item => <fieldset key={item.id}><legend>{item.path}</legend>
            <small>{timestamp(item.at)}</small>
            <button disabled={locked} onClick={async () => { if (await sync({ action: 'restore', id: item.id })) select(item.path); }}>Restore file</button>
            <button className="plain danger" disabled={locked} onClick={() => {
              if (confirm(`Permanently delete ${item.path} and its previous versions?`)) void sync({ action: 'purge', id: item.id });
            }}>Delete forever</button>
          </fieldset>)}
        </>}
        {panel === 'share' && file && <>
          <strong>{file.path}</strong>
          {!editors.length && <ObsidianAccess key={file.path} {...{endpoint,path:file.path,store}}/>}
          {linked && <small>Granting another editor access will disconnect Obsidian.</small>}
          <p>Editors can read and change the entire Canvas source, including file paths, plugin fields and lesson answers. Linked notes, media and publishing controls stay private.</p>
          {editors.map(item => <div className="row" key={item.id}>{item.label}
            <button className="secondary danger" disabled={locked} onClick={() => void sync({ action: 'revoke', id: item.id })}>Revoke</button></div>)}
          <form onSubmit={async e => {
            e.preventDefault();
            const form = e.currentTarget, data = new FormData(form);
            if (await sync({ action: 'share', path: file.path, code: String(data.get('code')).trim(), label: String(data.get('label')) })) form.reset();
          }}>
            <label>Private label<input name="label" required maxLength={60} placeholder="Editor name" /></label>
            <label>Recipient code<input name="code" required placeholder="From Account menu → Shared canvases" /></label>
            <button disabled={locked}>Grant edit access</button>
          </form>
        </>}
      </div>
    </Modal>}
  </main>;
}
