import { lazy, Suspense, useEffect, useRef, useState, type FormEvent } from 'react';
import { Rss } from 'lucide-react';
import { ArrowUpRight, BookOpen, Boxes, ChevronDown, Clock3, FilePenLine, Globe, History, House, LogOut, Menu, Monitor, Moon, PanelLeft, Paperclip, Plus, RefreshCw, Search, Star, Sun, Trash2, Upload, X } from 'lucide-react';
import { ApiError, errorMessage, formatBytes, request, uploadFile, vaultsPath, type NoteFile, type Theme, type User, type Workspace } from './api';
import { Brand } from './App';
import { Security } from './Security';
import { importedPath, mediaExtensions, readNotes } from './files';
import { mediaLimits } from './importRules';
import { ReleaseHistory } from './ReleaseHistory';
import { Overview, WorkspaceSearch, type Item } from './Overview';

type Dialog = 'workspace' | 'vault' | 'import';
const FeedReader=lazy(()=>import('./FeedReader'));
const sections = [
  ['home', 'Home', House], ['vaults', 'My vaults', Boxes], ['recent', 'Recent', Clock3],
  ['favorites', 'Favorites', Star], ['unpublished', 'Unpublished', FilePenLine], ['media', 'Media', Paperclip],
  ['rss', 'RSS Reader', Rss], ['websites', 'Websites', Globe], ['releases', 'Imported releases', History], ['trash', 'Trash', Trash2],
] as const;

function CreateDialog({ mode, close, create }: {
  mode: Dialog; close: () => void; create: (name: string, notes: NoteFile[], resources: NoteFile[]) => Promise<{ route: string; endpoint: string } | undefined>;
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
      const vault = await create(String(data.get('name')), files?.notes ?? [], files?.resources ?? []);
      if (!vault) return;
      const media = files?.media ?? [];
      let revision = 1;
      for (const [index, file] of media.entries()) {
        setProgress(`Uploading ${index + 1} of ${media.length} · ${file.name}`);
        try {
          revision = (await uploadFile(vault.endpoint, revision, file,importedPath.get(file))).revision;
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
        <p>Import up to 300 Markdown notes (2 MiB) and 50 Canvas or Base files (512 KiB). Hidden and underscore-prefixed paths and plugins are skipped.</p>
        {mediaLimits.backend==='disabled'?<small>Media uploads are disabled. Import Markdown, Canvas and Base files.</small>:
        <label className="check"><input type="checkbox" checked={includeMedia} disabled={busy}
          onChange={(e) => { setIncludeMedia(e.target.checked); setFiles(undefined); setError(''); }} />
          Include supported media in the private library</label>}
        {includeMedia && <small>Choose unique attachment names. Folder and ZIP imports retain their paths.
          {' '}Up to {mediaLimits.countLimit} files, {formatBytes(mediaLimits.fileLimit)} each and {formatBytes(mediaLimits.vaultLimit)} per vault.</small>}
        <div className="actions">
          <label className="btn secondary">Files or ZIP<input className="file-picker" type="file" multiple accept={`.md,.markdown,.canvas,.base,.zip${includeMedia ? ',' + mediaExtensions : ''}`} disabled={busy} onChange={(e) => select(e.target)} /></label>
          <label className="btn secondary">Choose folder<input className="file-picker" type="file" multiple {...{ webkitdirectory: '' }} disabled={busy} onChange={(e) => select(e.target)} /></label>
        </div>
        {files && <details open><summary>{files.notes.length} notes selected · {files.media.length} media · {files.skipped} skipped · {files.resources.length} Canvas/Base</summary>
          <ul className="file-list">{[...files.notes, ...files.resources].map(({ path }) => <li key={path}>{path}</li>)}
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

export function Dashboard({ user, initialWorkspace, section, onSessionEnd, onTheme }: {
  user: User; initialWorkspace?: string; section?: string; onSessionEnd: () => void; onTheme: (theme: Theme) => void;
}) {
  const [workspaces, setWorkspaces] = useState<Workspace[]>();
  const [items, setItems] = useState<Item[]>();
  const [error, setError] = useState('');
  const [mode, setMode] = useState<Dialog>();
  const [collapsed, setCollapsed] = useState(false);
  const [mobileMenu, setMobileMenu] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const [refreshing, setRefreshing] = useState(false);
  const menuButton = useRef<HTMLButtonElement>(null);
  const closeButton = useRef<HTMLButtonElement>(null);
  const overviewRequest = useRef<AbortController | undefined>(undefined);
  const [search, setSearch] = useState(false);
  const [security, setSecurity] = useState(false);
  const [savingTheme, setSavingTheme] = useState(false);
  const [view, label, Icon] = sections.find(([name]) => name === section) ?? sections[0];
  const workspace = workspaces?.find((item) => item.id === initialWorkspace) ?? workspaces?.[0];
  const id = workspace?.id;
  const theme = user.theme ?? 'system';
  const Appearance = theme === 'system' ? Monitor : theme === 'light' ? Sun : Moon;
  const home = `#/dashboard/${id}`;
  useEffect(() => {
    if (!mobileMenu) return;
    closeButton.current?.focus();
    const desktop = matchMedia('(min-width: 851px)');
    const close = () => setMobileMenu(false);
    desktop.addEventListener('change', close);
    return () => {
      desktop.removeEventListener('change', close);
      menuButton.current?.focus();
    };
  }, [mobileMenu]);
  useEffect(() => {
    function shortcut(event: KeyboardEvent) {
      if (document.querySelector('dialog[open]')) return;
      if (event.key === 'Escape') setMobileMenu(false);
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        if (items) setSearch(true);
      }
    }
    window.addEventListener('keydown', shortcut);
    return () => window.removeEventListener('keydown', shortcut);
  }, [items]);
  useEffect(() => { setMobileMenu(false); window.scrollTo(0, 0); }, [view]);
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
    async function load(workspaceId: string) {
      overviewRequest.current?.abort();
      const controller = new AbortController();
      overviewRequest.current = controller;
      setRefreshing(true);
      try {
        const data = await request<{ vaults: Item[] }>(`${vaultsPath(workspaceId)}?overview=1`, { signal: controller.signal });
        if (!controller.signal.aborted) setItems(data.vaults);
      } catch (cause) {
        if (controller.signal.aborted) return;
        if (cause instanceof ApiError && cause.status === 401) onSessionEnd();
        else setError(errorMessage(cause));
      } finally {
        if (!controller.signal.aborted) setRefreshing(false);
      }
    }
    const visible = () => { if (!document.hidden) void load(id); };
    void load(id);
    document.addEventListener('visibilitychange', visible);
    return () => {
      overviewRequest.current?.abort();
      document.removeEventListener('visibilitychange', visible);
    };
  }, [id, onSessionEnd, refresh]);

  async function create(name: string, notes: NoteFile[], resources: NoteFile[]) {
    if (mode === 'workspace') {
      const { workspace } = await request<{ workspace: Workspace }>('/workspaces', { method: 'POST', body: JSON.stringify({ name }) });
      location.hash = `/dashboard/${workspace.id}`;
      setMode(undefined);
    } else if (id) {
      const vault = await request<{ id: string }>(vaultsPath(id), { method: 'POST', body: JSON.stringify({ name, notes, resources }) });
      return { route: `/vault/${id}/${vault.id}`, endpoint: `${vaultsPath(id)}/${vault.id}` };
    }
  }

  async function signOut(everywhere: boolean) {
    if (everywhere && !confirm('Sign out on all devices, including this one? Save any open notes first.')) return;
    try {
      await request(everywhere ? '/auth/logout-all' : '/auth/logout', { method: 'POST' });
      onSessionEnd();
    } catch (cause) {
      if (cause instanceof ApiError && cause.status === 401) onSessionEnd();
      else setError(errorMessage(cause));
    }
  }

  async function saveTheme(theme: Theme) {
    setSavingTheme(true);
    try {
      await request('/auth/appearance', { method: 'PATCH', body: JSON.stringify({ theme }) });
      onTheme(theme);
    } catch (cause) {
      if (cause instanceof ApiError && cause.status === 401) onSessionEnd();
      else setError(errorMessage(cause));
    } finally { setSavingTheme(false); }
  }

  function favorite(vaultId: string, noteId: string, active: boolean) {
    overviewRequest.current?.abort();
    setRefreshing(false);
    setItems((current) => current?.map((item) => {
      if (item.id !== vaultId) return item;
      const ids = (item.favoriteIds ?? []).filter((id) => id !== noteId);
      return { ...item, favoriteIds: active ? [...ids, noteId] : ids };
    }));
  }

  return <div className={`dashboard${collapsed ? ' compact' : ''}${mobileMenu ? ' menu-open' : ''}`}>
    <aside className="sidebar" id="sidebar">
      <div className="row"><Brand /><button ref={closeButton} className="icon mobile-menu" aria-label="Close navigation" onClick={() => setMobileMenu(false)}><X /></button></div>
      {workspace && <div className="switch-space">
        <label>Workspace<select value={workspace.id} onChange={(event) => { location.hash = `/dashboard/${event.target.value}`; }}>
          {workspaces?.map((item) => <option value={item.id} key={item.id}>{item.name}</option>)}
        </select></label>
        <button className="icon" title="New workspace" aria-label="New workspace" onClick={() => setMode('workspace')}><Plus /></button>
      </div>}
      {id && <nav aria-label="Workspace navigation">
        {sections.map(([key, title, Glyph]) => <button key={key} aria-current={view === key ? 'page' : undefined}
          onClick={() => { setMobileMenu(false); location.hash = `${home}/${key}`; }}>
          <Glyph />{title}
          {key === 'favorites' && !!items && <span>{items.reduce((n, v) => n + v.notes.filter((note) => v.favoriteIds?.includes(note.id)).length, 0)}</span>}
        </button>)}
      </nav>}
      <div className="space-info"><BookOpen />{items?.length ?? 0} {items?.length===1?'vault':'vaults'} · {formatBytes(items?.reduce((sum, v) => sum + v.mediaBytes, 0) ?? 0)} media</div>
    </aside>
    <div className="desk" inert={mobileMenu}>
      <header className="desk-bar">
        <button className="icon desktop-menu" aria-label="Toggle navigation" aria-expanded={!collapsed} aria-controls="sidebar" onClick={() => setCollapsed(!collapsed)}><PanelLeft /></button>
        <button ref={menuButton} className="icon mobile-menu" aria-label="Open navigation" aria-expanded={mobileMenu} aria-controls="sidebar" onClick={() => setMobileMenu(!mobileMenu)}><Menu /></button>
        <span className="crumb"><Icon />{label}</span>
        <button className="plain find" aria-label="Search workspace" disabled={!items} onClick={() => setSearch(true)}>
          <Search /><span>Search workspace</span><kbd>Ctrl K</kbd>
        </button>
        {view !== 'releases' && view !== 'rss' && <button className="icon reload" aria-label="Refresh overview" aria-busy={refreshing} title="Refresh overview"
          disabled={refreshing || !id} onClick={() => { setError(''); setRefresh((n) => n + 1); }}><RefreshCw /></button>}
        <label className="appearance" title={`Appearance: ${theme}`}><Appearance />
          <select aria-label="Appearance" disabled={savingTheme} value={theme} onChange={(event) => saveTheme(event.target.value as Theme)}>
            <option value="system">System</option><option value="light">Light</option><option value="dark">Dark</option>
          </select>
        </label>
        <details className="identity" onBlur={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget)) event.currentTarget.open = false;
        }} onKeyDown={(event) => { if (event.key === 'Escape') event.currentTarget.open = false; }}>
          <summary aria-label="Account menu"><b>{user.email.slice(0, 2).toUpperCase()}</b><ChevronDown /></summary>
          <div><strong>{user.email}</strong>
            <button className="plain" onClick={() => setSecurity(true)}>Account security</button>
            <button className="plain" onClick={() => signOut(false)}><LogOut /> Sign out</button>
            <button className="plain" onClick={() => signOut(true)}>Sign out everywhere</button>
          </div>
        </details>
      </header>
      <main className="collection">
      {error && <p className="error" role="alert">{error} <button onClick={() => location.reload()}>Retry</button></p>}
      {!workspaces && !error && <p role="status">Loading workspaces…</p>}
      {workspaces && !workspace && <button onClick={() => setMode('workspace')}>Create workspace</button>}
      {workspace && (view === 'rss' ? <Suspense fallback={<p>Loading reader…</p>}>
        <FeedReader key={workspace.id} workspace={workspace} vaults={items ?? []} saved={()=>setRefresh(n=>n+1)} onSessionEnd={onSessionEnd} />
      </Suspense> : view === 'releases' ? <ReleaseHistory key={workspace.id} workspace={workspace} onSessionEnd={onSessionEnd} /> : <>
        <div className="row heading">
          <div><p className="eyebrow">{workspace.name} / Workspace</p><h1>{view === 'home' ? 'Workspace overview' : label}</h1></div>
          <div className="actions">
            <button className="secondary" onClick={() => setMode('import')}><Upload /> Import vault</button>
            <button onClick={() => setMode('vault')}><Plus /> Create vault</button>
          </div>
        </div>
        {!items && !error && <div className="overview-loading" role="status">
          <small>Loading vaults…</small><div aria-hidden="true"><i/><i/><i/><i/></div>
        </div>}
        {items && <Overview key={view} items={items} workspace={workspace.id} view={view} favorite={favorite} />}
      </>)}
      </main>
    </div>
    {search && workspace && items && <WorkspaceSearch items={items} workspace={workspace.id} close={() => setSearch(false)} />}
    {mode && <CreateDialog mode={mode} close={() => setMode(undefined)} create={create} />}
    {security && <Security close={() => setSecurity(false)} />}
  </div>;
}
