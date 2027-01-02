import { lazy, Suspense, useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import CodeMirror from '@uiw/react-codemirror';
import { EditorView } from '@codemirror/view';
import { markdown } from '@codemirror/lang-markdown';
import { ArrowLeft, Cloud, Command, Download, ExternalLink, FilePlus2, FileText, History as HistoryIcon, Maximize2, Minimize2, PanelLeft, PanelRight, PanelsTopLeft, Pencil, Search, Trash2, X } from 'lucide-react';
import { ApiError, errorMessage, request, siteLink, vaultsPath, type Media, type Note, type Site, type StudioSettings, type TrashedNote, type Vault } from './api';
import { Article, noteName } from './Reader';
import { privatePath, pruneDesign } from './SiteStudio';
import Studio, { validStudio } from './Studio';
import { downloadVault } from './files';
import { Divider, Explorer, Inspector, readingOrder, type Organization } from './Explorer';
import {mediaPath,childOf,leaf,parentOf} from '../../vault-paths.mjs';
import {uploadFile,mediaUrl} from './api';
import './note-pager.css';
import {mountMap} from '../reader/floating-map.js';
import '../reader/floating-map.css';
import {readBoard} from './canvasModel';
import { connections, today } from './knowledge';
import { History, PathForm, Trash } from './WorkspaceDialogs';
import { Modal, Picker, type Command as Action } from './Picker';
import { MediaLibrary } from './MediaLibrary';
import { Favorite } from './Favorite';
import { Formatting, SavedItems, slashCommands } from './WritingTools';
import { Workflow } from 'lucide-react';
import { loadCanvas } from './useCanvasFiles';
import { CanvasLoading } from './CanvasLoading';

const Resources = lazy(() => import('./Resources'));
const ImportFiles = lazy(() => import('./ImportFiles'));
const Graph = lazy(() => import('./Graph').then(({ Graph }) => ({ default: Graph })));
const titles = {
  import:'Import files',
  saved: 'Searches & bookmarks', vaultName: 'Rename vault',
  new: 'New note', rename: 'Rename or move', graph: 'Graph view', history: 'Revision history',
  trash: 'Trash', commands: 'Command palette', switcher: 'Quick switcher', media: 'Media library',
};

type Props = {
  id: string; workspaceId: string; dirty: RefObject<boolean>; onSessionEnd: () => void;
  theme: 'light' | 'dark'; target?: string;
};
type Change = { action: 'preview'|'saveStudio'; settings: StudioSettings } | { action: 'publish'; deployment?: number } | { action: 'unpublish' }
  | {action:'organize';command:Organization}
  | { action: 'reviewDeployment'; deployment: number }
  | { action: 'rename'; name: string }
  | { action: 'delete' | 'purge'; id: string } | { action: 'restore'; id: string; path: string }
  | { action: 'create'; note: { path: string; text: string } }
  | { action: 'edit'; id: string; note: { path: string; text: string } };
interface Result {
  livePaths?:string[];
  revision: number; noteId?: string; preview?: Site; publishedAt?: string | null; publicSlug?:string;
  restored?: Note; trash?: TrashedNote[];
}
const extensions = [markdown(), slashCommands, EditorView.lineWrapping, EditorView.contentAttributes.of({ 'aria-label': 'Markdown editor' })];

export default function Workspace(props: Props) {
  const [vault, setVault] = useState<Vault>();
  const [boards, setBoards] = useState<Awaited<ReturnType<typeof loadCanvas>>>();
  const canvas = props.target === 'canvas'||!!props.target?.startsWith('canvas/');
  const [error, setError] = useState('');
  const endpoint = `${vaultsPath(props.workspaceId)}/${props.id}`;
  const { onSessionEnd } = props;
  useEffect(() => {
    const controller = new AbortController();
    if (canvas) void import('./Resources').catch(()=>{ /* Suspense handles the module load. */ });
    const signal = AbortSignal.any([controller.signal,AbortSignal.timeout(30000)]);
    Promise.all([request<Vault>(endpoint, { signal }), canvas ? loadCanvas(`${endpoint}/canvas`,signal) : undefined])
    .then(([data,files])=>{ if(!controller.signal.aborted) { setBoards(files); setVault(data); } }).catch((cause) => {
      if (controller.signal.aborted) return;
      if (cause instanceof ApiError && cause.status === 401) onSessionEnd();
      else setError(cause instanceof DOMException && cause.name==='TimeoutError'?'The connection timed out.':errorMessage(cause));
    });
    return () => controller.abort();
  }, [endpoint, onSessionEnd,canvas]);
  if (!vault && canvas && !error) return <CanvasLoading />;
  if (!vault) return <main className="center"><a href="#/dashboard"><ArrowLeft /> My vaults</a><p>{error || 'Opening vault…'}</p>
    {error && <button onClick={()=>location.reload()}>Retry</button>}</main>;
  if (canvas) return <Suspense fallback={<CanvasLoading />}>
    <Resources initial={boards} openPath={vault.resources?.find(f=>props.target==='canvas/'+encodeURIComponent(f.path))?.path}
      endpoint={`${endpoint}/canvas`} dirty={props.dirty} vault={vault} home={`#/vault/${props.workspaceId}/${props.id}`} />
  </Suspense>;
  return <Editor initial={vault} endpoint={endpoint} {...props} />;
}

function Editor({ initial, endpoint, dirty, workspaceId, target, theme }: Props & { initial: Vault; endpoint: string }) {
  const [vault, setVault] = useState(initial);
  const [favorites, setFavorites] = useState(() => new Set(initial.favoriteIds));
  const [current, setCurrent] = useState<string | undefined>(() =>
    initial.notes.find((item) => item.id === target)?.id ?? initial.notes[0]?.id);
  const [tabs, setTabs] = useState(() => current ? [current] : []);
  const [hideLeft, setHideLeft] = useState(() => !!initial.notes.length && matchMedia('(max-width: 850px)').matches);
  const [hideRight, setHideRight] = useState(false);
  const activeTab = useRef<HTMLButtonElement>(null);
  const [focus, setFocus] = useState(false);
  const [left, setLeft] = useState(240);
  const [right, setRight] = useState(235);
  const editor = useRef<EditorView | null>(null);
  const [line, setLine] = useState<number>();
  const [dropped, setDropped] = useState<File[]>([]);
  const [mediaId,setMediaId]=useState<string>();
  const [exporting, setExporting] = useState(false);
  const [draft, setDraft] = useState<Note>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [query, setQuery] = useState('');
  const [dialog, setDialog] = useState<keyof typeof titles | undefined>(() =>
    target === 'new' || target === 'import' || target === 'media' || target === 'trash' || (target === 'graph' && initial.notes.length) ? target : undefined);
  const [mode, setMode] = useState<'write' | 'split' | 'read' | 'studio'>(target === 'studio' ? 'studio' : 'write');
  const [settings, setSettings] = useState(vault.settings);
  const [preview, setPreview] = useState<{site:Site;revision:number;reviewed:boolean}>();
  const [savingStudio,setSavingStudio]=useState(false);
  const inFlight=useRef(false);
  const [rollback, setRollback] = useState<number>();
  const [notice, setNotice] = useState(target === 'canvas-saved' ? 'Files saved privately. Review changes in Site Studio before publishing.'
    : target?.length === 36 && target !== current ? 'This note is no longer available.' : '');
  const note = draft ?? vault.notes.find(({ id }) => id === current) ?? vault.notes[0];
  const links = useMemo(() => connections(vault.notes), [vault.notes]);
  const words = note?.text.match(/\S+/g)?.length ?? 0;
  const locked = busy || !!draft;
  const order = useMemo(() => readingOrder(vault.notes,vault.order), [vault.notes,vault.order]);
  const position = order.findIndex(item => item.id === note?.id);
  const unsavedSettings = JSON.stringify(settings) !== JSON.stringify(vault.settings);
  useEffect(() => {
    activeTab.current?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [current]);
  useEffect(() => { dirty.current = locked || unsavedSettings; }, [dirty, locked, unsavedSettings]);
  useEffect(() => {
    if (!line || mode === 'read' || mode === 'studio') return;
    const frame = requestAnimationFrame(() => {
      const view = editor.current;
      if (view && line <= view.state.doc.lines) {
        const anchor = view.state.doc.line(line).from;
        view.dispatch({ selection: { anchor }, effects: EditorView.scrollIntoView(anchor, { y: 'center' }) });
        view.focus();
      }
      setLine(undefined);
    });
    return () => cancelAnimationFrame(frame);
  }, [mode, line]);

  function activate(id: string) {
    setTabs((previous) => previous.includes(id) ? previous : [...previous, id]);
    setCurrent(id);
  }
  function closeTab(id: string, remaining = vault.notes) {
    const index = tabs.indexOf(id);
    const next = tabs.filter((item) => item !== id);
    if (!next.length && remaining.length) next.push(remaining[0].id);
    setTabs(next);
    if (current === id) setCurrent(next[index] ?? next.at(-1));
  }

  async function change(change: Change) {
    if (inFlight.current) return;
    inFlight.current=true;
    setSavingStudio(change.action==='saveStudio');
    setBusy(true);
    setError('');
    setNotice('');
    try {
      if(change.action==='organize'&&change.command.operation==='copy'&&change.command.paths.length===1) {
        const {paths,name,destination}=change.command;
        const source=vault.media.find(m=>mediaPath(m)===paths[0]);
        if(source&&name) {
          const response=await fetch(mediaUrl(endpoint,source));
          if(!response.ok)throw Error('Could not read this attachment.');
          const blob=await response.blob();
          if(blob.size!==source.size)throw Error('Incomplete attachment.');
          const copy=await uploadFile(endpoint,vault.revision,new File([blob],name),childOf(destination,name));
          mediaChanged(copy.revision,[...vault.media,copy.file]);return;
        }
      }
      const result = await request<Result & Partial<Vault>>(endpoint, {
        method: 'PATCH', body: JSON.stringify({ ...change, revision: vault.revision }),
      });
      const next = { ...vault, revision: result.revision };
      next.draftAvailable=change.action==='publish' && !change.deployment;
      if (result.publicSlug) next.publicSlug=result.publicSlug;
      if (result.livePaths){next.livePaths=result.livePaths;next.changedPaths=[];}
      else if(vault.livePaths?.length){
        const previous=new Map([...vault.notes,...vault.resources??[]].map(f=>[f.path,f.text]));
        const changes=new Set(vault.changedPaths);
        if(change.action==='edit')changes.add(change.note.path);
        for(const f of [...result.notes??[],...result.resources??[]])if(previous.get(f.path)!==f.text)changes.add(f.path);
        next.changedPaths=[...changes];
      }
      if (result.trash) next.trash = result.trash;
      if (result.publishedAt !== undefined) next.publishedAt = result.publishedAt;
      if (change.action === 'delete' || (change.action === 'edit' && privatePath(change.note.path))) {
        const exclude = (previous: StudioSettings) => pruneDesign({
          ...previous, included: previous.included.filter((id) => id !== change.id),
        });
        next.settings = exclude(vault.settings);
        setSettings(exclude);
      }
      if (result.preview) setPreview({site:result.preview,revision:result.revision,reviewed:change.action!=='saveStudio'});
      else if (change.action!=='saveStudio') setPreview(undefined);
      setRollback(change.action === 'reviewDeployment' ? change.deployment : undefined);
      switch (change.action) {
        case 'organize': {
          const {notes,settings,media,resources,folders,order}=result;
          Object.assign(next,{notes,settings,media,resources,folders,order});
          setSettings(settings!);
          const ids=new Set(notes!.map(n=>n.id));
          const keep=tabs.filter(id=>ids.has(id));
          if(!keep.length&&notes!.length)keep.push(notes![0].id);
          setTabs(keep);
          if(!current||!ids.has(current))setCurrent(keep[0]);
          if(!notes!.length)setFocus(false);
          setNotice('Explorer saved privately. Review changes in Site Studio before publishing.');
          break;
        }
        case 'rename': next.name = change.name.trim(); break;
        case 'create':
        case 'restore': {
          const created = change.action === 'restore' ? result.restored! : { ...change.note, id: result.noteId! };
          next.notes = [...vault.notes, created];
          activate(created.id);
          setMode('write');
          setQuery('');
          break;
        }
        case 'edit':
          next.notes = vault.notes.map((item) => item.id === change.id ? { ...change.note, id: item.id } : item);
          // More typing during this request must be saved against the new revision.
          setDraft((latest) => latest?.text === change.note.text ? undefined : latest);
          break;
        case 'delete':
          next.notes = vault.notes.filter((item) => item.id !== change.id);
          closeTab(change.id, next.notes);
          if (!next.notes.length) setFocus(false);
          setNotice('Moved to trash. Published sites keep their last snapshot.');
          break;
        case 'saveStudio':
        case 'preview':
          next.settings = { ...change.settings, title: change.settings.title.trim() };
          setSettings(latest=>latest===change.settings?next.settings:latest);
          break;
        case 'publish': setNotice('Website published. Open View site to see your live notes.'); break;
        case 'reviewDeployment': setNotice(`Reviewing archived deployment #${change.deployment}. Check all files before making it public again.`); break;
        case 'unpublish': setNotice('Site unpublished on this server. External sites and downloaded copies are unchanged.'); break;
      }
      setVault(next);
      setDialog(undefined);
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      inFlight.current=false;
      setSavingStudio(false);
      setBusy(false);
    }
  }

  function save() {
    if (draft) void change({ action: 'edit', id: draft.id, note: { text: draft.text, path: draft.path } });
  }
  useEffect(() => {
    if (!draft || busy || error) return;
    const timeout = window.setTimeout(save, 650);
    return () => window.clearTimeout(timeout);
  }, [draft, busy, error]);

  function open(id: string) {
    if (!locked) { activate(id); setError(''); setDialog(undefined); setNotice(''); }
  }
  function show(name: keyof typeof titles) {
    setMediaId(undefined);
    if (!locked) { setError(''); setDialog(name); setNotice(''); setDropped([]); }
  }
  function edit(item: Note, path: string, text = item.text) {
    if(path!==item.path&&!privatePath(path)&&!privatePath(item.path)){
      void change({action:'organize',command:{operation:'move',paths:[item.path],destination:parentOf(path),name:leaf(path)}});
      return;
    }
    void change({ action: 'edit', id: item.id, note: { path, text } });
  }
  function daily() {
    const date = today();
    const path = `Daily/${date}.md`;
    const existing = vault.notes.find((item) => item.path.toLowerCase() === path.toLowerCase());
    if (existing) return open(existing.id);
    const template = vault.notes.find((item) => item.path.toLowerCase() === 'templates/daily.md');
    const text = template?.text.replaceAll('{{date}}', date).replaceAll('{{title}}', date) ?? `# ${date}\n\n`;
    void change({ action: 'create', note: { path, text } });
  }
  function mediaChanged(revision: number, media: Media[]) {
    function prune(previous: StudioSettings) {
      if (!previous.mediaIds) return previous;
      return pruneDesign({ ...previous, mediaIds: previous.mediaIds.filter((id) => media.some((item) => item.id === id)) });
    }
    setVault((previous) => ({ ...previous, media, revision, settings: prune(previous.settings) }));
    setSettings(prune);
    setPreview(undefined);
  }
  function insert(file: Media, page?:number) {
    const embed = `![[${mediaPath(file)}${page?`#page=${page}`:''}]]`;
    const view = editor.current;
    setDialog(undefined);
    setPreview(undefined);
    if (mode !== 'read' && view?.dom.isConnected) {
      view.dispatch(view.state.replaceSelection(embed));
      view.focus();
    } else {
      setDraft({ ...note, text: note.text + '\n\n' + embed });
    }
  }
  async function exportNotes() {
    if (exporting) return;
    setExporting(true);
    const copy = { ...vault, notes: vault.notes.map((item) => item.id === draft?.id ? draft : item) };
    try {
      await downloadVault(copy, endpoint);
    } catch {
      if ((copy.notes.length || copy.resources?.length) && copy.media.length && confirm('Some attachments are unavailable. Export without media instead?')) {
        await downloadVault({ ...copy, media: [] }, endpoint);
      } else setNotice('Could not export the vault. Check your connection and try again.');
    } finally {
      setExporting(false);
    }
  }
  const isStudio = mode === 'studio';
  const mapState=useRef({});
  const blocked=useRef(false);
  blocked.current=locked;
  useEffect(()=>{
    if(!note || isStudio || focus) return;
    const boards=(vault.resources??[]).filter(f=>/\.canvas$/i.test(f.path) &&
      readBoard(f.text)?.nodes.some(n=>n.type==='file'&&n.file===note.path)).map(f=>f.path);
    return mountMap(document.body,vault.notes.map(n=>({
      id:n.id,path:n.path,title:noteName(n.path),targets:[...links.get(n.id)!.outgoing].map(t=>t.id),
    })),note.id,id=>{
      if(blocked.current){setNotice('Save the current note before navigating.');return false;}
      activate(id);setNotice('');
    },mapState.current,{gaps:true,boards,
      scroll:()=>[window.scrollY,editor.current?.scrollDOM.scrollTop??0,document.querySelector('.panes .prose')?.scrollTop??0],
      restore:([top,code,read])=>{
        window.scrollTo({top,behavior:'instant'});
        editor.current?.scrollDOM.scrollTo({top:code,behavior:'instant'});
        document.querySelector('.panes .prose')?.scrollTo({top:read,behavior:'instant'});
      },
    });
  },[note?.id,isStudio,focus,vault.notes,vault.resources,links]);
  useEffect(()=>{
    // Reopen a valid saved selection without issuing a write or restoring
    // approval. An archived deployment always requires a new review.
    if (!isStudio || !vault.draftAvailable || preview || busy || unsavedSettings) return;
    const controller=new AbortController();
    request<Site>(`${endpoint}/preview/${vault.revision}`,{signal:controller.signal}).then(site=>{
      if (!controller.signal.aborted) setPreview({site,revision:vault.revision,reviewed:false});
    }).catch(()=>{ /* The explicit preview action reports expired revisions. */ });
    return ()=>controller.abort();
  },[isStudio,vault,preview,busy,unsavedSettings,endpoint]);
  useEffect(()=>{
    if (!isStudio || busy || error || !unsavedSettings || !validStudio(settings,vault.storage.countLimit)) return;
    const timer=window.setTimeout(()=>void change({action:'saveStudio',settings}),900);
    return ()=>window.clearTimeout(timer);
  },[isStudio,busy,error,settings,unsavedSettings,vault.revision]);
  function studioEdit(next:StudioSettings) {
    setError('');setNotice('');setSettings(next);
  }
  const canvas = () => { if (!locked) location.hash = `/vault/${workspaceId}/${initial.id}/canvas`; };
  useEffect(() => {
    // Keep refresh on the active note without adding a history entry for each tab.
    // A quick action such as /new is consumed once, after its dialog closes.
    const base = `#/vault/${workspaceId}/${initial.id}`;
    if (dialog || (location.hash !== base && !location.hash.startsWith(`${base}/`))) return;
    const suffix = isStudio ? 'studio' : current;
    history.replaceState(null, '', suffix ? `${base}/${suffix}` : base);
  }, [workspaceId, initial.id, current, dialog, isStudio]);
  const showLeft = !focus && !hideLeft;
  const showRight = !focus && !hideRight && !!note;
  const commands: Action[] = [
    { label: 'New note from blank or template', run: () => show('new') },
    { label: 'Quick switcher', run: () => show('switcher'), shortcut: 'Ctrl O' },
    { label: 'Open today’s daily note', run: daily },
    { label: 'Open trash', run: () => show('trash') },
    { label: 'Media library', run: () => show('media') },
    { label: 'Import files into this vault', run: () => show('import') },
    { label: 'Edit Canvas & Bases', run: canvas },
    { label: 'Searches & bookmarks', run: () => show('saved') },
    { label: 'Rename vault', run: () => show('vaultName') },
    { label: 'Open Site Studio', run: () => setMode('studio') },
  ];
  if (note) commands.push(
    { label: 'Graph view', run: () => show('graph') },
    { label: 'Revision history', run: () => show('history') },
    { label: 'Rename or move note', run: () => show('rename') },
    { label: 'Toggle focus mode', run: () => setFocus(!focus) },
    { label: 'Export vault ZIP', run: exportNotes },
  );
  useEffect(() => {
    function keydown(event: KeyboardEvent) {
      if (isStudio || dialog || document.querySelector('dialog[open]')) return;
      if (event.key === 'Escape') setFocus(false);
      if ((!event.ctrlKey && !event.metaKey) || event.altKey || event.shiftKey) return;
      const key = event.key.toLowerCase();
      if (!['k', 'o', 's'].includes(key)) return;
      event.preventDefault();
      event.stopPropagation();
      if (key === 's') save();
      else show(key === 'k' ? 'commands' : 'switcher');
    }
    window.addEventListener('keydown', keydown, true);
    return () => window.removeEventListener('keydown', keydown, true);
  });
  const alert = error && <div className="error" role="alert">{error} {draft && <button onClick={save} disabled={busy}>Retry save</button>}</div>;

  return <div className={`workspace${isStudio?' in-studio':''}`}>
    <header className="bar">
      <div className="actions"><a href={`#/dashboard/${workspaceId}`}><ArrowLeft /> My vaults</a>
        <strong>{isStudio?'Site Studio':vault.name}</strong>
        {isStudio && <span className="studio-vault">{vault.name}</span>}
        {!isStudio && <>
          <button className="icon" aria-label="Toggle explorer" title="Toggle explorer" disabled={focus}
            aria-pressed={showLeft} onClick={() => setHideLeft(!hideLeft)}><PanelLeft /></button>
          <button className="icon" aria-label="Toggle note details" title="Toggle note details" disabled={focus || !note}
            aria-pressed={showRight} onClick={() => setHideRight(!hideRight)}><PanelRight /></button>
          <button className="icon" title="Quick switcher (Ctrl+O)" aria-label="Quick switcher" disabled={locked} onClick={() => show('switcher')}><Search /></button>
          <button className="icon" title="Command palette (Ctrl+K)" aria-label="Command palette" disabled={locked} onClick={() => show('commands')}><Command /></button>
        </>}
      </div>
      <div className="actions">
        <small aria-live="polite"><Cloud /> {busy ? 'Saving…' : draft || unsavedSettings ? 'Unsaved' : isStudio?'Draft saved':'Saved'}</small>
        {!isStudio && <button className="icon" title="Export vault ZIP" aria-label="Export vault" onClick={exportNotes} disabled={exporting || (!note && !vault.media.length && !vault.resources?.length)}><Download />{exporting && 'Exporting…'}</button>}
        {vault.publishedAt && <a href={siteLink(vault.id,vault.publicSlug)} target="_blank" rel="noopener">View site <ExternalLink /></a>}
        <button className="secondary" disabled={locked} onClick={canvas}><Workflow /> Canvas</button>
        <button disabled={locked || isStudio && unsavedSettings} onClick={() => { setError(''); setNotice(''); setMode(isStudio ? 'write' : 'studio'); }}>
          {isStudio ? <><Pencil /> Editor</> : <><PanelsTopLeft /> Site Studio</>}
        </button>
      </div>
    </header>
    {!dialog && alert}
    {notice && <p className="notice" role="status">{notice}</p>}
    {isStudio ? <Studio {...{vault,workspaceId,settings,endpoint,busy,preview,rollback,savingStudio,unsavedSettings}}
      update={studioEdit} review={()=>void change({action:'preview',settings})}
      save={()=>void change({action:'saveStudio',settings})}
      restore={deployment=>void change({action:'reviewDeployment',deployment})}
      publish={()=>{
        if (!rollback || confirm(`Make the reviewed deployment #${rollback} public again?`)) void change({action:'publish',deployment:rollback});
      }}
      unpublish={()=>{if(confirm('Take this server site offline? External sites and downloaded copies will remain available.')) void change({action:'unpublish'});}}
    /> : <main className={`editor-layout${focus ? ' focused' : ''}${showLeft ? '' : ' no-left'}${showRight ? '' : ' no-right'}`}
      style={{ '--left': `${left}px`, '--right': `${right}px` } as React.CSSProperties}>
      {showLeft && <>
        <Explorer vault={vault} endpoint={endpoint} active={note?.id} locked={locked} query={query} search={setQuery}
          links={links} favorites={favorites} saved={() => show('saved')} resources={path=>{
            if(path)location.hash=`/vault/${workspaceId}/${initial.id}/canvas/${encodeURIComponent(path)}`;else canvas();
          }} upload={files=>{show('import');setDropped(files??[]);}}
          create={() => show('new')} daily={daily} graph={() => show('graph')} trash={() => show('trash')} media={id=>{show('media');setMediaId(id);}}
          trashCount={vault.trash?.length ?? 0} open={open} organize={command=>void change({action:'organize',command})} />
        <Divider side="left" size={left} resize={setLeft} />
      </>}
      {note ? <section className="writing">
        <nav className="tabs" aria-label="Open notes">
          {tabs.map((id) => {
            const item = vault.notes.find((entry) => entry.id === id)!;
            return <div className="tab" key={id}>
              <button disabled={locked} title={item.path} aria-label={`Open tab ${item.path}`} aria-pressed={id === note.id}
                ref={id === note.id ? activeTab : undefined}
                onClick={() => open(id)}>{noteName(item.path)}</button>
              {tabs.length > 1 && <button className="icon" aria-label={`Close tab ${item.path}`} disabled={locked} onClick={() => closeTab(id)}><X /></button>}
            </div>;
          })}
          <button className="icon" aria-label="Add note" disabled={locked} onClick={() => show('new')}><FilePlus2 /></button>
        </nav>
        <div className="row toolbar">
          <div className="actions"><strong>{note.path}</strong>
            <Favorite key={note.id} endpoint={endpoint} id={note.id} path={note.path} active={favorites.has(note.id)}
              failed={setNotice} changed={(active) => setFavorites((previous) => {
                const next = new Set(previous);
                if (active) next.add(note.id);
                else next.delete(note.id);
                return next;
              })} />
            <button className="icon" aria-label="Rename or move note" title="Rename or move" disabled={locked} onClick={() => show('rename')}><Pencil /></button>
            <button className="icon" aria-label="Revision history" title="Revision history" disabled={locked} onClick={() => show('history')}><HistoryIcon /></button>
            <button className="icon danger" aria-label="Delete note" disabled={locked} onClick={() => {
              if (confirm(`Move ${note.path} to trash? The live website will not change.`)) void change({ action: 'delete', id: note.id });
            }}><Trash2 /></button>
          </div>
          <div className="modes">{(['write', 'split', 'read'] as const).map((item) =>
            <button key={item} aria-pressed={mode === item} onClick={() => setMode(item)}>{item}</button>)}
            <button className="icon" aria-label="Focus mode" title="Focus mode" aria-pressed={focus} onClick={() => setFocus(!focus)}>
              {focus ? <Minimize2 /> : <Maximize2 />}
            </button></div>
        </div>
        {mode !== 'read' && !focus && <Formatting editor={editor} />}
        <div className={`panes ${mode}`} onDragOverCapture={(event) => {
          if (event.dataTransfer.types.includes('Files')) event.preventDefault();
        }} onDropCapture={(event) => {
          if (!event.dataTransfer.files.length) return;
          event.stopPropagation();
          event.preventDefault();
          if (locked) { setNotice('Wait for the note to finish saving, then drop the files again.'); return; }
          show([...event.dataTransfer.files].some(f=>/\.(md|markdown|canvas|base|zip)$/i.test(f.name))?'import':'media');
          setDropped([...event.dataTransfer.files]);
        }}>
          {mode !== 'read' && <CodeMirror key={note.id} value={note.text} extensions={extensions} theme={theme} readOnly={busy && !draft}
            onCreateEditor={(view) => { editor.current = view; }}
            basicSetup={{ lineNumbers: false, foldGutter: false, highlightActiveLine: false, autocompletion: false }}
            onChange={(text) => {
              dirty.current = true;
              setDraft({ ...note, text });
              setPreview(undefined);
              setError('');
            }} />}
          {mode !== 'write' && <Article key={'preview:'+note.id} reading note={note} notes={vault.notes} media={vault.media} endpoint={endpoint} open={open}>
            {position >= 0 && order.length > 1 && <nav className="note-pager" aria-label="Note navigation">
              <small>Note {position+1} of {order.length}<progress aria-label="Position in note explorer" value={position+1} max={order.length}/></small>
              {[order[position-1], order[position+1]].map((item,i) => item && <button key={item.id}
                className={i ? 'next' : 'prev'} title={item.path} disabled={locked} onClick={event=>{
                  const panes=event.currentTarget.closest('.panes');
                  open(item.id);
                  requestAnimationFrame(()=>{
                    const article=panes?.querySelector<HTMLElement>('.prose');
                    article?.focus({preventScroll:true});
                    article?.scrollIntoView({block:'start'});
                  });
                }}>
                <span>{i ? 'Next' : 'Previous'}</span><strong>{noteName(item.path)}</strong>
              </button>)}
            </nav>}
          </Article>}
        </div>
        <footer><small>Markdown</small><small>{words} words · {Math.ceil(words / 220)} min read</small></footer>
      </section> : <div className="empty"><FileText size={36} /><h2>Write your first note</h2>
        <button disabled={busy} onClick={() => { setError(''); setDialog('new'); }}><FilePlus2 /> Create note</button></div>}
      {note && showRight && <>
        <Divider side="right" size={right} resize={setRight} />
        <Inspector note={note} links={links} locked={locked} open={open} tag={(tag) => setQuery('#' + tag)}
          jump={(value) => { if (mode === 'read') setMode('write'); setLine(value); }} />
      </>}
    </main>}
    {dialog && <Modal key={dialog} title={titles[dialog]} busy={busy} wide={['graph','history','media','import'].includes(dialog)}
      close={() => {
        setError(''); setDialog(undefined); setDropped([]);
      }}>
      {alert}
      {dialog==='import' && <Suspense fallback={<p>Opening import…</p>}>
        <ImportFiles {...{vault,endpoint,dropped,busy}} working={setBusy} done={(next,message)=>{
          setVault(next);setSettings(next.settings);setPreview(undefined);setRollback(undefined);
          if(!current && next.notes.length) activate(next.notes[0].id);
          setDialog(undefined);setDropped([]);setNotice(message);setQuery('');
        }}/>
      </Suspense>}
      {dialog === 'vaultName' && <form onSubmit={event => {
        event.preventDefault();
        void change({ action: 'rename', name: String(new FormData(event.currentTarget).get('name')) });
      }}>
        <label>Vault name<input name="name" defaultValue={vault.name} maxLength={80} required /></label>
        <small>The website title and link stay the same.</small><button disabled={busy}>Rename vault</button>
      </form>}
      {dialog === 'saved' && <SavedItems endpoint={endpoint} note={note} notes={vault.notes} query={query} library={vault.library}
        changed={library => setVault(previous => previous.id===vault.id && library.version>=previous.library.version
          ? { ...previous, library } : previous)} open={open}
        search={value => { setQuery(value); setHideLeft(false); setFocus(false); setDialog(undefined); }} />}
      {dialog === 'media' && <MediaLibrary endpoint={endpoint} vault={vault} dropped={dropped} initialId={mediaId}
        busy={busy} working={setBusy} changed={mediaChanged} insert={note ? insert : undefined} />}
      {(dialog === 'new' || dialog === 'rename') && <PathForm existing={dialog === 'rename' ? note.path : undefined}
        templates={vault.notes.filter((item) => /^templates\//i.test(item.path))} busy={busy}
        submit={(path, text) => dialog === 'rename' ? edit(note, path) : void change({ action: 'create', note: { path, text } })} />}
      {dialog === 'commands' && <Picker label="Find a command" items={commands.map((command) => ({
        ...command, run: () => { setDialog(undefined); command.run(); },
      }))} />}
      {dialog === 'switcher' && <Picker label="Find a note" items={vault.notes.map((item) => ({ label: item.path, run: () => open(item.id) }))} />}
      {dialog === 'history' && <History endpoint={endpoint} note={note} busy={busy} restore={(text) => edit(note, note.path, text)} />}
      {dialog === 'trash' && <Trash items={vault.trash ?? []} busy={busy}
        restore={(id, path) => void change({ action: 'restore', id, path })} purge={(id) => void change({ action: 'purge', id })} />}
      {dialog === 'graph' && <Suspense fallback={<p>Opening graph…</p>}><Graph notes={vault.notes} current={note} links={links} favorites={favorites} open={open} /></Suspense>}
    </Modal>}
  </div>;
}
