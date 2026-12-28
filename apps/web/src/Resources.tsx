import { useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { ArrowLeft, Code2, FolderOpen, History, Maximize2, Minimize2, Share2, Trash2, Workflow } from 'lucide-react';
import { errorMessage, request, type NoteFile, type Vault } from './api';
import { Modal } from './Picker';
import CanvasBoard from './CanvasBoard';
import { baseDocument, BaseEditor } from './BaseEditor';
import { readBoard } from './canvasModel';
import { useCanvasFiles } from './useCanvasFiles';
import './resources.css';

type Version = NoteFile & { id: string; at: string; revision: number };
type Props = { endpoint: string; dirty: RefObject<boolean>; vault?: Vault; home?: string };
const panels = { history: 'File history', trash: 'File trash', share: 'Share canvas' };
const timestamp = (at: string) => new Date(at).toLocaleString();

function Conflicts({ store }: { store: ReturnType<typeof useCanvasFiles> }) {
  const { paths, remote } = store.conflict!;
  const [choices, choose] = useState<Record<string, 'local' | 'remote'>>({});
  return <Modal title="Review conflicting edits" wide busy close={() => {}}>
    <div className="resource-panel">
      <p>Content or editing access changed. Choose a version for each affected file. Copy any text you need before continuing. Other files merge automatically.</p>
      {paths.map(path => <fieldset key={path}><legend>{path}</legend>
        {remote.editors?.some(editor => editor.path === path) && <p>Editors with access: {remote.editors.filter(editor => editor.path === path).map(editor => editor.label).join(', ')}</p>}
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

export default function Resources({ endpoint, dirty, vault, home }: Props) {
  const store = useCanvasFiles(endpoint, dirty);
  const { files, saved, busy, error, setError, change, sync, closed, conflict } = store;
  const [path, setPath] = useState('');
  const [name, setName] = useState('');
  const [source, setSource] = useState(false);
  const [focus, setFocus] = useState(false);
  const [panel, setPanel] = useState<keyof typeof panels>();
  const [versions, setVersions] = useState<Version[]>();
  const [choicesOpen, setChoicesOpen] = useState(true);
  const file = files.find(item => item.path === path) ?? files[0];
  const canvas = /\.canvas$/i.test(file?.path);
  const board = useMemo(() => file && canvas && readBoard(file.text), [file, canvas]);
  const base = useMemo(() => file && !canvas && baseDocument(file.text), [file, canvas]);
  const editors = saved?.editors?.filter(item => item.path === file?.path) ?? [];
  // A remote deletion can switch the selected file. Never carry a pending
  // recipient code or a history selection over to the replacement.
  useEffect(() => { setPanel(undefined); }, [file?.path]);
  const stack = useMemo(() => ({ past: [] as string[], future: [] as string[], group: '', last: 0 }), [file?.path, store.epoch]);
  const editor = useRef<HTMLElement>(null);
  const back = home ?? '#/dashboard';
  const pending = dirty.current;
  const locked = busy || pending;
  function select(value: string) {
    setPath(value); setSource(false); setPanel(undefined);
    if (matchMedia('(max-width: 760px)').matches) setChoicesOpen(false);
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
      setError('Enter a valid, unique vault path.'); return;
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
  if (!saved || closed) return <main className="center">
    <a href={back}><ArrowLeft /> Back</a><p role="status">{error || 'Opening Canvas…'}</p>
    {closed && pending && <p>Access ended. Copy your unsaved source before leaving.</p>}
    {closed && pending && files.map(item => <label key={item.path}>{item.path}<textarea readOnly value={item.text} /></label>)}
    {error && !closed && <button onClick={() => void sync()}>Retry</button>}
  </main>;
  return <main className={`resource-editor${focus ? ' focused' : ''}`} ref={editor} inert={store.deleting}>
    <header className="canvas-bar">
      {!focus && <a href={back} title={vault?.name ?? 'Dashboard'} aria-label="Back"><ArrowLeft /></a>}
      <button className="icon" aria-label="File tools" title="File tools" aria-pressed={choicesOpen && !focus} onClick={() => {
        if (focus) void fullscreen();
        setChoicesOpen(!choicesOpen || focus);
      }}><FolderOpen /></button>
      {file ? <select aria-label="Open file" value={file.path} onChange={e => select(e.target.value)}>
        {files.map(item => <option key={item.path}>{item.path}</option>)}
      </select> : <strong>Canvas &amp; Bases</strong>}
      <small className="canvas-status" role="status">{pending ? busy ? 'Saving…' : 'Unsaved' : 'Saved'}</small>
      {!focus && <>
        {vault && canvas && <button className="secondary" disabled={locked} onClick={() => setPanel('share')} aria-label="Share"><Share2 /><span>Share{editors.length ? ` (${editors.length})` : ''}</span></button>}
        <button disabled={busy || !!conflict} onClick={async () => {
          if (await sync('save')) location.hash = home ? `${home}/canvas-saved` : back;
        }}>Save files</button>
      </>}
      <button className="icon" aria-label={focus ? 'Exit fullscreen' : 'Fullscreen'} title="Toggle fullscreen" onClick={fullscreen}>
        {focus ? <Minimize2 /> : <Maximize2 />}
      </button>
    </header>
    {!focus && (choicesOpen || !file) && <div className="canvas-bar file-tools">
      {vault ? <>
        <input aria-label="New file path" placeholder="Folder / file name" maxLength={240} value={name} onChange={e => setName(e.target.value)} />
        <button className="secondary" disabled={!name.trim() || files.length >= 50} onClick={() => create('.canvas')}>New Canvas</button>
        <button className="secondary" disabled={!name.trim() || files.length >= 50} onClick={() => create('.base')}>New Base</button>
        {file && <button className="plain" disabled={locked} onClick={() => setPanel('history')}><History /> File history</button>}
        <button className="plain" disabled={locked} onClick={() => setPanel('trash')}><Trash2 /> File trash ({saved.trash?.length ?? 0})</button>
        {file && <button className="plain danger" disabled={locked} onClick={async () => {
          if (confirm(`Move ${file.path} to trash? This revokes editing access. The live site keeps its snapshot.`)) {
            if (await sync({ action: 'delete', path: file.path })) select('');
          }
        }}>Delete file</button>}
      </> : <small>Shared canvas · Editing access to this file only</small>}
      {file && <button className="plain" aria-pressed={source} onClick={() => setSource(!source)}><Code2 /> Edit source</button>}
    </div>}
    {error && !panel && <div className="error" role="alert">{error} <button className="plain" onClick={() => {
      setError(''); void sync(pending ? 'save' : undefined);
    }}>Retry</button>
      {pending && <button className="plain" disabled={busy} onClick={() => {
        if (confirm('Discard all unsaved Canvas and Base changes?')) { dirty.current = false; location.reload(); }
      }}>Discard unsaved edits</button>}
    </div>}
    {!file ? <div className="empty"><Workflow /><h2>Create your first canvas</h2>
      <p>Enter a file name above and choose New Canvas. Add notes, media and connections on the board.</p></div>
      : source || (!board && !base) ? <div className="file-source">
        {!board && !base && <small>Visual editing unavailable. Check the file format. Source edits still autosave.</small>}
        <label>{canvas ? 'Canvas JSON' : 'Base YAML'}<textarea spellCheck={false} value={file.text} onChange={e => update(e.target.value, 'source')} /></label>
      </div> : board ? <CanvasBoard key={file.path} board={board} update={(value, group) => update(JSON.stringify(value), group)}
        vault={vault} endpoint={endpoint.replace(/\/canvas$/, '')} openNote={home ? id => { location.hash = `${home}/${id}`; } : undefined}
        undo={stack.past.length ? () => step(stack.past, stack.future) : undefined}
        redo={stack.future.length ? () => step(stack.future, stack.past) : undefined}
        paths={vault ? [...vault.notes.map(item => item.path), ...vault.media.map(item => `Media/${item.name}`),
          ...files.filter(item => /\.base$/i.test(item.path)).map(item => item.path)] : []} />
        : base && <div className="base-editor"><BaseEditor key={`${file.path}:${store.epoch}`} data={base} update={update} /></div>}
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
              if (confirm(`Restore this version? The change will autosave${editors.length ? ' and be visible to current editors' : ''}.`)) { update(item.text); setPanel(undefined); }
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
