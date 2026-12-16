import { useEffect, useRef, useState, type FormEvent } from 'react';
import { ArrowUpRight, BookOpen, Boxes, Globe, History, LockKeyhole, LogOut, Plus, Upload, X } from 'lucide-react';
import { ApiError, errorMessage, formatBytes, request, siteLink, uploadFile, vaultsPath, type NoteFile, type User, type VaultItem, type Workspace } from './api';
import { Brand } from './App';
import { mediaExtensions, readNotes } from './files';
import { ReleaseHistory } from './ReleaseHistory';

type Dialog = 'workspace' | 'vault' | 'import';
type Item = VaultItem & { count: number; mediaBytes: number };

function CreateDialog({ mode, close, create }: {
  mode: Dialog; close: () => void; create: (name: string, notes: NoteFile[]) => Promise<{ route: string; endpoint: string } | undefined>;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [includeMedia, setIncludeMedia] = useState(false);
  const [files, setFiles] = useState<Awaited<ReturnType<typeof readNotes>>>();
  const [progress, setProgress] = useState('');
  const [created, setCreated] = useState('');
  useEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);

  async function select(input: HTMLInputElement) {
    if (!input.files?.length) return;
    setBusy(true);
    setError('');
    setFiles(undefined);
    try {
      setFiles(await readNotes([...input.files], includeMedia));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not read the selected files.');
    } finally {
      input.value = '';
      setBusy(false);
    }
  }
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    setBusy(true);
    setError('');
    try {
      const vault = await create(String(data.get('name')), files?.notes ?? []);
      if (!vault) return;
      const media = files?.media ?? [];
      let revision = 1;
      for (const [index, file] of media.entries()) {
        setProgress(`Uploading ${index + 1} of ${media.length} · ${file.name}`);
        try {
          revision = (await uploadFile(vault.endpoint, revision, file)).revision;
        } catch (cause) {
          setError(`Vault created with ${index} of ${media.length} attachments. ${file.name}: ${errorMessage(cause)} Add remaining files in the media library.`);
          setCreated(vault.route);
          return;
        }
      }
      location.hash = vault.route;
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setBusy(false);
    }
  }
  const title = mode === 'import' ? 'Import vault' : mode === 'vault' ? 'Create vault' : 'Create workspace';
  if (created) return <dialog ref={ref} aria-label={title} onCancel={(event) => { event.preventDefault(); location.hash = created; }}>
    <p className="error" role="alert">{error}</p>
    <a href={`#${created}`}>Open vault <ArrowUpRight /></a>
  </dialog>;
  return <dialog ref={ref} aria-label={title} onCancel={(event) => { event.preventDefault(); if (!busy) close(); }}>
    <div className="row"><h2>{title}</h2><button className="icon" aria-label="Close" disabled={busy} onClick={close}><X /></button></div>
    <form onSubmit={submit}>
      <label>{mode === 'workspace' ? 'Workspace' : 'Vault'} name<input name="name" autoFocus required maxLength={80} /></label>
      {mode === 'import' && <>
        <p>Import UTF-8 Markdown, up to 300 notes / 2 MiB. Hidden and underscore-prefixed paths and plugins are skipped.</p>
        <label className="check"><input type="checkbox" checked={includeMedia} disabled={busy}
          onChange={(e) => { setIncludeMedia(e.target.checked); setFiles(undefined); setError(''); }} />
          Include supported media in the private library</label>
        {includeMedia && <small>Choose files with unique names. Attachments are collected under Media/ on export.</small>}
        <div className="actions">
          <label className="btn secondary">Files or ZIP<input className="file-picker" type="file" multiple accept={`.md,.markdown,.zip${includeMedia ? ',' + mediaExtensions : ''}`} disabled={busy} onChange={(e) => select(e.target)} /></label>
          <label className="btn secondary">Choose folder<input className="file-picker" type="file" multiple {...{ webkitdirectory: '' }} disabled={busy} onChange={(e) => select(e.target)} /></label>
        </div>
        {files && <details open><summary>{files.notes.length} notes selected · {files.media.length} media · {files.skipped} skipped</summary>
          <ul className="file-list">{files.notes.map(({ path }) => <li key={path}>{path}</li>)}
            {files.media.map((file) => <li key={file.name}>{file.name} · {formatBytes(file.size)}</li>)}</ul>
        </details>}
        {progress && <small role="status">{progress}</small>}
      </>}
      {mode !== 'workspace' && <small>Only you can access this vault.</small>}
      {error && <p className="error" role="alert">{error}</p>}
      <button disabled={busy || (mode === 'import' && !files)}>{busy ? 'Working…' : title}</button>
    </form>
  </dialog>;
}

export function Dashboard({ user, initialWorkspace, onSessionEnd }: {
  user: User; initialWorkspace?: string; onSessionEnd: () => void;
}) {
  const [workspaces, setWorkspaces] = useState<Workspace[]>();
  const [selected, setSelected] = useState(initialWorkspace);
  const [items, setItems] = useState<Item[]>();
  const [error, setError] = useState('');
  const [mode, setMode] = useState<Dialog>();
  const [history, setHistory] = useState(false);
  const workspace = workspaces?.find((item) => item.id === selected) ?? workspaces?.[0];
  const id = workspace?.id;
  useEffect(() => {
    const controller = new AbortController();
    request<{ workspaces: Workspace[] }>('/workspaces', { signal: controller.signal })
      .then((data) => setWorkspaces(data.workspaces)).catch((cause) => {
        if (controller.signal.aborted) return;
        if (cause instanceof ApiError && cause.status === 401) onSessionEnd();
        else setError(errorMessage(cause));
      });
    return () => controller.abort();
  }, [onSessionEnd]);
  useEffect(() => {
    if (!id) return;
    const controller = new AbortController();
    setItems(undefined);
    request<{ vaults: Item[] }>(vaultsPath(id), { signal: controller.signal })
      .then(({ vaults }) => setItems(vaults)).catch((cause) => {
        if (controller.signal.aborted) return;
        if (cause instanceof ApiError && cause.status === 401) onSessionEnd();
        else setError(errorMessage(cause));
      });
    return () => controller.abort();
  }, [id, onSessionEnd]);

  async function create(name: string, notes: NoteFile[]) {
    if (mode === 'workspace') {
      const { workspace } = await request<{ workspace: Workspace }>('/workspaces', { method: 'POST', body: JSON.stringify({ name }) });
      setWorkspaces((current) => [...(current ?? []), workspace]);
      setSelected(workspace.id);
      setMode(undefined);
    } else if (id) {
      const vault = await request<{ id: string }>(vaultsPath(id), { method: 'POST', body: JSON.stringify({ name, notes }) });
      return { route: `/vault/${id}/${vault.id}`, endpoint: `${vaultsPath(id)}/${vault.id}` };
    }
  }

  return <div className="dashboard">
    <aside className="sidebar">
      <Brand />
      {workspace && <label>Workspace<select value={workspace.id} onChange={(event) => setSelected(event.target.value)}>
        {workspaces?.map((item) => <option value={item.id} key={item.id}>{item.name}</option>)}
      </select></label>}
      <button className="plain" onClick={() => setMode('workspace')}><Plus /> New workspace</button>
      <nav>
        <button aria-pressed={!history} onClick={() => setHistory(false)}><Boxes /> My vaults</button>
        <button aria-pressed={history} onClick={() => setHistory(true)}><History /> Imported releases</button>
      </nav>
      <div className="identity"><span>{user.email}</span><button aria-label="Sign out" className="icon" onClick={async () => {
        try { await request('/auth/logout', { method: 'POST' }); onSessionEnd(); }
        catch (cause) { setError(errorMessage(cause)); }
      }}><LogOut /></button></div>
    </aside>
    <main className="collection">
      {error && <p className="error" role="alert">{error} <button onClick={() => location.reload()}>Retry</button></p>}
      {!workspaces && !error && <p role="status">Loading workspaces…</p>}
      {workspaces && !workspace && <button onClick={() => setMode('workspace')}>Create workspace</button>}
      {workspace && (history ? <ReleaseHistory key={workspace.id} workspace={workspace} onSessionEnd={onSessionEnd} /> : <>
        <p className="eyebrow">{workspace.name} / Workspace</p>
        <div className="row">
          <h1>My vaults</h1>
          <div className="actions">
            <button className="secondary" onClick={() => setMode('import')}><Upload /> Import vault</button>
            <button onClick={() => setMode('vault')}><Plus /> Create vault</button>
          </div>
        </div>
        {items && <p>{items.length} vaults &nbsp; / &nbsp; {items.reduce((sum, item) => sum + item.count, 0)} notes &nbsp; / &nbsp; {items.filter((item) => item.publishedAt).length} sites live &nbsp; / &nbsp; {formatBytes(items.reduce((sum, item) => sum + item.mediaBytes, 0))} media</p>}
        {!items && !error && <p role="status">Loading vaults…</p>}
        {items?.length === 0 && <div className="empty"><BookOpen size={36} /><h2>A space for your notes</h2>
          <p>Start a new vault or bring your Markdown files from Obsidian.</p></div>}
        <div className="cards">{items?.map((item) => <article className="panel card" key={item.id}>
          <div className="row"><span className="badge"><BookOpen /></span>
            {item.publishedAt ? <a href={siteLink(item.id)} target="_blank" rel="noopener"><Globe /> View site</a> : <small><LockKeyhole /> Private</small>}</div>
          <h2>{item.name}</h2>
          <p>{item.count} notes · {formatBytes(item.mediaBytes)} media<br />Updated {new Date(item.updatedAt).toLocaleDateString()}</p>
          <a href={`#/vault/${workspace.id}/${item.id}`}>Open vault <ArrowUpRight /></a>
        </article>)}</div>
      </>)}
    </main>
    {mode && <CreateDialog mode={mode} close={() => setMode(undefined)} create={create} />}
  </div>;
}
