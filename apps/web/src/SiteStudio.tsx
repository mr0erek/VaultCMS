import { useEffect, useRef, useState } from 'react';
import { ArrowDown, ArrowUp, ExternalLink, Globe, Maximize2, Minimize2, Monitor, Smartphone, Tablet } from 'lucide-react';
import { errorMessage, request, themes, type Design, type Site, type StudioSettings, type Vault } from './api';

export const privatePath = (path: string) => path.split('/').some(part => /^[._]/.test(part)) ||
  /(^|\/)session-[^/]+\.(md|markdown)$/i.test(path);

export function pruneDesign(settings: StudioSettings): StudioSettings {
  if (!settings.design) return settings;
  const design = { ...settings.design };
  for (const key of ['homeNote', 'diffNote'] as const) {
    if (design[key] && !settings.included.includes(design[key])) delete design[key];
  }
  for (const key of ['coverId', 'logoId'] as const) {
    if (design[key] && !settings.mediaIds?.includes(design[key])) delete design[key];
  }
  return { ...settings, design };
}

const homeSections = { hero: 'Headline', notes: 'Notes', graph: 'Graph', canvas: 'Canvas', diff: 'Code comparison', paths: 'Learning paths', search: 'Search' };
const primaryLinks = { portfolio: 'Home', notes: 'Notes', canvas: 'Canvas', graph: 'Graph view', files: 'Files', bookmarks: 'Bookmarks' };

function Order({ labels, items, change }: { labels: Record<string,string>; items: string[]; change: (values: string[]) => void }) {
  function move(index: number, offset: number) {
    const next = items.slice();
    next.splice(index + offset, 0, ...next.splice(index, 1));
    change(next);
  }
  return <div>{[...items, ...Object.keys(labels).filter(item => !items.includes(item))].map((item,index) => {
    const active = index < items.length;
    return <div className="actions" key={item}>
      <label className="check" style={{ flex: 1 }}><input type="checkbox" checked={active} disabled={active && items.length === 1}
        onChange={() => change(active ? items.filter(key => key !== item) : [...items, item])} />{labels[item]}</label>
      {active && <>
        <button type="button" className="icon" aria-label={`Move ${labels[item]} up`} disabled={!index} onClick={() => move(index,-1)}><ArrowUp /></button>
        <button type="button" className="icon" aria-label={`Move ${labels[item]} down`} disabled={index === items.length-1} onClick={() => move(index,1)}><ArrowDown /></button>
      </>}
    </div>;
  })}</div>;
}

export function SiteOptions({ vault, settings, update, busy }: {
  vault: Vault; settings: StudioSettings; update: (settings: StudioSettings) => void; busy: boolean;
}) {
  const { design = {}, resourcePaths = [] } = settings;
  const selected = vault.notes.filter(note => settings.included.includes(note.id));
  const images = vault.media.filter(file => file.mime.startsWith('image/') && settings.mediaIds?.includes(file.id));
  const change = (patch: Design) => update({ ...settings, design: { ...design, ...patch } });
  const toggle = (name: 'cover' | 'folders' | 'tags' | 'graph' | 'about' | 'walkthrough' | 'metadata' | 'lessons', label: string, enabled = true) =>
    <label className="check"><input type="checkbox" checked={design[name] ?? enabled}
      onChange={event => change({ [name]: event.target.checked })} />{label}</label>;
  const choose = (name: 'homeNote' | 'diffNote', label: string, fallback: string) =>
    <label>{label}<select value={design[name] ?? ''} onChange={event => change({ [name]: event.target.value || undefined })}>
      <option value="">{fallback}</option>
      {selected.map(note => <option key={note.id} value={note.id}>{note.path}</option>)}
    </select></label>;
  return <>
    <label>Theme<select value={settings.theme} disabled={busy}
      onChange={event => update({ ...settings, theme: event.target.value as Site['theme'] })}>
      {Object.entries(themes).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
    </select></label>
    <details className="studio-options"><summary>Branding &amp; typography</summary>
      <fieldset disabled={busy}>
        <label>Headline<input placeholder={settings.title} value={design.headline ?? ''} maxLength={90}
          onChange={event => change({ headline: event.target.value })} /></label>
        <label>Introduction<textarea rows={3} maxLength={350} value={design.intro ?? ''}
          onChange={event => change({ intro: event.target.value })} /></label>
        <label>Cover image<select value={design.cover === false ? 'none' : design.coverId ?? ''}
          onChange={event => change({ cover: event.target.value !== 'none',
            coverId: event.target.value === 'none' ? undefined : event.target.value || undefined })}>
          <option value="">Alpine dusk</option><option value="none">No cover</option>
          {images.map(file => <option key={file.id} value={file.id}>{file.name}</option>)}
        </select></label>
        <label>Logo and favicon<select value={design.logoId ?? ''} onChange={event => change({ logoId: event.target.value || undefined })}>
          <option value="">Default icon</option>
          {images.map(file => <option key={file.id} value={file.id}>{file.name}</option>)}
        </select></label>
        <small>Select images under Public attachments to use them here.</small>
        <label>Body font<select value={design.font ?? 'inter'} onChange={event => change({ font: event.target.value })}>
          {Object.entries({ inter: 'Inter', system: 'System', serif: 'Source Serif', atkinson: 'Atkinson Hyperlegible',
            mono: 'Monospace', jetbrains: 'JetBrains Mono' }).map(([key, name]) => <option key={key} value={key}>{name}</option>)}
        </select></label>
        <label>Text size · {design.size ?? 17}px<input type="range" min={13} max={24} value={design.size ?? 17}
          onChange={event => change({ size: event.target.valueAsNumber })} /></label>
        <label>Accent color<input type="color" value={design.accent ?? '#967aff'}
          onChange={event => change({ accent: event.target.value })} /></label>
        {design.accent && <button type="button" className="secondary" onClick={() => change({ accent: undefined })}>Use theme accent</button>}
      </fieldset>
    </details>
    <details className="studio-options"><summary>Identity &amp; colors</summary>
      <fieldset disabled={busy}>
        <label>Display name<input maxLength={80} value={design.name ?? ''} onChange={e => change({ name: e.target.value })} /></label>
        <label>Role<input maxLength={80} value={design.role ?? ''} onChange={e => change({ role: e.target.value })} /></label>
        <label>About text<textarea maxLength={800} value={design.bio ?? ''} onChange={e => change({ bio: e.target.value })} /></label>
        <label>Site description<textarea maxLength={160} value={design.description ?? ''} onChange={e => change({ description: e.target.value })} /></label>
        <label>Footer<input maxLength={160} value={design.footer ?? ''} onChange={e => change({ footer: e.target.value })} /></label>
        {Object.entries({ bg: 'Background', rail: 'Sidebar', surface: 'Panels', text: 'Body text' }).map(([key,label]) =>
          <label key={key}>{label} · {design.palette?.[key] ?? 'Theme default'}<input type="color" value={design.palette?.[key] ?? (key === 'text' ? '#ffffff' : '#141720')}
            onChange={e => change({ palette: { ...design.palette, [key]: e.target.value } })} /></label>)}
        <button type="button" className="plain" onClick={() => change({ palette: undefined })}>Reset palette</button>
      </fieldset>
    </details>
    <details className="studio-options"><summary>Homepage &amp; navigation</summary>
      <fieldset disabled={busy}>
        {choose('homeNote', 'Start page', 'Knowledge Explorer overview')}
        {choose('diffNote', 'Code comparison example links to', 'Hide example')}
        {toggle('folders', 'Vault folders')}
        {toggle('tags', 'Tag list')}
        {toggle('graph', 'Graph navigation and overview')}
        {toggle('about', 'About page link')}
        <details><summary>Order homepage sections</summary>
          <Order labels={homeSections} items={design.sections ?? Object.keys(homeSections).slice(0,-1)} change={sections => change({ sections })} />
        </details>
        <details><summary>Order primary links</summary>
          <Order labels={primaryLinks} items={design.navigation ?? Object.keys(primaryLinks)} change={navigation => change({ navigation })} />
        </details>
        <small>Unavailable sections are skipped. Hiding a link keeps its content accessible.</small>
      </fieldset>
    </details>
    <fieldset disabled={busy}>
      {toggle('metadata', 'Publish reader metadata', false)}
      <small>Includes titles, tags, aliases, dates, summaries, write-ups, categories, projects and learning links with headings and explanations.</small>
    </fieldset>
    {!!vault.resources?.length && <fieldset disabled={busy}><legend>Canvas &amp; Bases</legend>
      <small>Selected cards and view definitions will be public. Include all referenced files.</small>
      {vault.resources.map(({ path }) => <label className="check" key={path}>
        <input type="checkbox" checked={resourcePaths.includes(path)}
          onChange={event => update({ ...settings, resourcePaths: event.target.checked
            ? [...resourcePaths, path] : resourcePaths.filter(value => value !== path) })} />{path}</label>)}
      {resourcePaths.some(path => /\.canvas$/i.test(path)) && toggle('walkthrough', 'Guide readers through cards in file order', false)}
      {resourcePaths.some(path => /\.canvas$/i.test(path)) && design.walkthrough && <>
        {toggle('lessons', 'Publish authored lessons', false)}
        <small>Includes step titles, descriptions, questions, answers and branch choices in all selected boards.</small>
      </>}
    </fieldset>}
  </>;
}

const checks = { issues: 'Unresolved references', orphans: 'Unlinked notes', duplicates: 'Duplicate notes', unused: 'Unused attachments' };
type Deployment = { revision: number; publishedAt: string; title: string; notes: number; media: number };
export function Deployments({ endpoint, busy, review }: { endpoint: string; busy: boolean; review: (revision: number) => void }) {
  const [items, setItems] = useState<Deployment[]>();
  const [error, setError] = useState('');
  useEffect(() => {
    const controller = new AbortController();
    request<{ items: Deployment[] }>(`${endpoint}/deployments`, { signal: controller.signal })
      .then(result => setItems(result.items)).catch(cause => { if (!controller.signal.aborted) setError(errorMessage(cause)); });
    return () => controller.abort();
  }, [endpoint]);
  return <details className="studio-options">
    <summary>Deployment history</summary>
    <small>Up to five previous sites for 30 days. Republishing a snapshot leaves your private files and design settings unchanged.</small>
    {error ? <p role="alert">{error}</p> : !items ? <p>Loading…</p> : !items.length ? <p>No previous deployments.</p>
      : items.map(item => <fieldset key={item.revision}>
        <strong>{item.title}</strong><small>{new Date(item.publishedAt).toLocaleString()} · {item.notes} notes · {item.media} attachments</small>
        <button className="secondary" disabled={busy} onClick={() => review(item.revision)}>Review deployment #{item.revision}</button>
      </fieldset>)}
  </details>;
}
type Health = Record<keyof typeof checks, string[]>;
const devices = [['Desktop', Monitor, 1280], ['Tablet', Tablet, 768], ['Mobile', Smartphone, 390]] as const;

export function SitePreview({ workspaceId, vault, preview, busy, publish, rollback }: {
  workspaceId: string; vault: Vault; preview: Site; busy: boolean; publish: () => void; rollback?: number;
}) {
  const query = `?preview=${workspaceId}.${vault.id}.${vault.revision}`;
  const src = `/reader/index.html${query}`;
  const frame = useRef<HTMLIFrameElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const [health, setHealth] = useState<Health>();
  const [device, setDevice] = useState(() => window.innerWidth <= 850 ? 2 : 0);
  const [full, setFull] = useState(false);
  const [available, setAvailable] = useState(0);
  const width = devices[device][2];
  const scale = Math.min(1, (available || width) / width);
  useEffect(() => {
    const resize = new ResizeObserver(([entry]) => setAvailable(entry.contentRect.width));
    resize.observe(stage.current!);
    const receive = (event: MessageEvent) => {
      if (event.origin !== location.origin || event.source !== frame.current?.contentWindow ||
          event.data?.type !== 'vaultcms-preview' || event.data.query !== query) return;
      setHealth(event.data);
    };
    window.addEventListener('message', receive);
    return () => { resize.disconnect(); window.removeEventListener('message', receive); };
  }, [query]);
  return <div className={`site-review${full ? ' expanded' : ''}`}>
    <div className="row">
      <small>Private preview · {preview.notes.length} notes · {(preview.media?.length ?? 0) + (preview.resources?.length ?? 0)} files.
        Publishing makes their paths and contents public.</small>
      <button disabled={busy || !health} onClick={publish}><Globe /> {rollback ? `Republish deployment #${rollback}` : vault.publishedAt ? 'Publish update' : 'Publish website'}</button>
    </div>
    <div className="row">
      <div className="actions" role="group" aria-label="Preview size">
        {devices.map(([name, Icon, size], index) => <button key={name} className="icon" title={`${name} · ${size}px`}
          aria-label={name} aria-pressed={index === device} onClick={() => setDevice(index)}><Icon /></button>)}
        <small>{width}px · {Math.round(scale * 100)}%</small>
        <button className="icon" aria-label={full ? 'Exit fullscreen preview' : 'Fullscreen preview'} onClick={() => setFull(!full)}>
          {full ? <Minimize2 /> : <Maximize2 />}</button>
        <a href={src} target="_blank" rel="noreferrer" aria-label="Open private preview"><ExternalLink /></a>
      </div>
      <details className="site-health">
        <summary>{health ? `Publishing health · ${Object.keys(checks).reduce((n, key) => n + health[key as keyof Health].length, 0)} to review` : 'Checking selection…'}</summary>
        {health && (Object.keys(checks) as (keyof Health)[]).map(key => <div key={key}>
          <strong>{checks[key]} · {health[key].length}</strong>
          {health[key].map((item, i) => <div key={i}>{item}</div>)}
        </div>)}
      </details>
      <details className="site-health">
        <summary>Review public content</summary>
        <p>Anyone with the link can read these files, settings and paths. Expand each entry to inspect the exact text.</p>
        <details><summary>Site settings</summary><pre>{JSON.stringify({ ...preview, notes: undefined, media: undefined, resources: undefined }, null, 2)}</pre></details>
        {[...preview.notes, ...(preview.resources ?? [])].map(file => <details key={file.path}>
          <summary>{file.path}</summary><pre>{JSON.stringify(file, null, 2)}</pre>
        </details>)}
        {preview.media?.map(file => <div key={file.id}>Media/{file.name} · {file.mime} · {file.size} bytes</div>)}
      </details>
    </div>
    <div className="site-stage" ref={stage}>
      <iframe title="Private website preview" src={src} ref={frame} referrerPolicy="no-referrer"
        style={{ width, height: `${100 / scale}%`, transform: `scale(${scale})` }} />
    </div>
  </div>;
}
