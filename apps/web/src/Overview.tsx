import { useEffect, useState } from 'react';
import { ArrowRight, ArrowUpRight, BookOpen, Boxes, Clock3, FilePlus2, FileText, Globe, LockKeyhole, Network, PanelsTopLeft, Paperclip, Star, Trash2, Zap } from 'lucide-react';
import { formatBytes, siteLink, vaultsPath, type VaultItem } from './api';
import { Favorite } from './Favorite';
import { Modal, Picker } from './Picker';

export type Item = VaultItem & {
  count: number; mediaBytes: number; mediaCount: number; trashCount: number;
  notes: { id: string; path: string }[];
  favoriteIds?: string[]; editedAt?: Record<string, string>;
  siteTitle: string; publishedIds: string[];
};

type Collection = { items: Item[]; workspace: string };
const vaultLink = (workspace: string, item: Item) => `#/vault/${workspace}/${item.id}`;
const count = (n: number, noun: string) => `${n} ${noun}${n === 1 ? '' : 's'}`;
const date = (iso: string) => new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });

// The dashboard has one latest edit per note, not a history of every edit.
function useWeek() {
  const [today,setToday]=useState(()=>new Date());
  useEffect(()=>{
    const now=new Date();
    const midnight=new Date(now.getFullYear(),now.getMonth(),now.getDate()+1);
    const timer=window.setTimeout(()=>setToday(new Date()),+midnight-+now+100);
    return ()=>window.clearTimeout(timer);
  },[today]);
  return Array.from({length:7},(_,i)=>{
    const day=new Date(today.getFullYear(),today.getMonth(),today.getDate()+i-6);
    return {key:day.toDateString(),label:day.toLocaleDateString(undefined,{weekday:'short'}),day,count:0};
  });
}

export function WorkspaceSearch({ workspace, items, close }: Collection & { close: () => void }) {
  function link(label: string, href: string) {
    return { label, run: () => { close(); location.hash = href; } };
  }
  return <Modal title="Search workspace" busy={false} close={close}>
    <Picker label="Find a vault, note path or website" items={items.flatMap((item) => {
      const href = vaultLink(workspace, item);
      return [
        link(`Vault · ${item.name}`, href),
        link(`Studio · ${item.name} / ${item.siteTitle}`, `${href}/studio`),
        ...item.notes.map((note) => link(`Note · ${item.name} / ${note.path}`, `${href}/${note.id}`)),
      ];
    })} />
  </Modal>;
}

function QuickActions({ workspace, items }: Collection) {
  const [selected, setSelected] = useState(items[0].id);
  const item = items.find((v) => v.id === selected) ?? items[0];
  const path = vaultLink(workspace, item);
  return <section className="block quick">
    <h2><Zap /> Quick actions</h2>
    <select aria-label="Quick action vault" value={item.id} onChange={(e) => setSelected(e.target.value)}>
      {items.map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}
    </select>
    <a href={`${path}/new`}><FilePlus2 /> New note <ArrowRight /></a>
    <a href={`${path}/media`}><Paperclip /> Media library <ArrowRight /></a>
    {!!item.count && <a href={`${path}/graph`}><Network /> Graph view <ArrowRight /></a>}
    <a href={`${path}/studio`}><PanelsTopLeft /> Site Studio <ArrowRight /></a>
  </section>;
}

function FirstVault() {
  return <section className="block first-vault">
    <div><span className="eyebrow"><LockKeyhole size={15} /> Private by default</span>
      <h2>Start with a vault</h2>
      <p>Create a vault for your notes and files, or import a Markdown folder or ZIP. You choose what goes on your website.</p>
    </div>
    <svg viewBox="0 0 280 200" fill="none" aria-hidden="true">
      <ellipse cx="140" cy="114" rx="133" ry="55" stroke="currentColor" strokeDasharray="4 5" opacity=".48" transform="rotate(-15 140 114)" />
      <path d="m50 125 89-41 92 41v12l-92 43-89-43z" fill="#5a40b8" />
      <path d="m50 125 89-42 92 42-92 43z" fill="#8768eb" />
      <path d="m50 101 89-41 92 41v12l-92 43-89-43z" fill="#8871dd" />
      <path d="m50 101 89-42 92 42-92 43z" fill="#bcaaff" />
      <path d="m50 77 89-41 92 41v12l-92 43-89-43z" fill="#ab99f6" />
      <path d="m50 77 89-42 92 42-92 43z" fill="#efeaff" stroke="#c1b2ff" />
      <path d="m106 76 37-17m-23 24 37-17m-23 24 19-9" stroke="#8768eb" strokeWidth="5" strokeLinecap="round" />
      <circle cx="19" cy="123" r="6" fill="#33c6ac" /><circle cx="252" cy="66" r="5" fill="#9070ef" />
      <path d="M70 27v18M61 36h18m135 118v14m-7-7h14" stroke="currentColor" strokeWidth="3" strokeLinecap="round" />
    </svg>
  </section>;
}

function VaultList({ workspace, items, view }: Collection & { view: string }) {
  const media = view === 'media';
  const trash = view === 'trash';
  const site = view === 'websites';
  const Icon = media ? Paperclip : trash ? Trash2 : site ? Globe : BookOpen;
  return <div className="vault-grid">{items.map((v) => {
    const path = vaultLink(workspace, v);
    return <article key={v.id} className="block vault-card">
      <div className="row"><span className="tile"><Icon /></span>
        {!media && !trash && (v.publishedAt ? <a className="live" href={siteLink(v.id,v.publicSlug)} target="_blank" rel="noopener">View site <ArrowUpRight /></a>
          : <small><LockKeyhole /> {site ? 'Not published' : 'Private vault'}</small>)}
      </div>
      <h2>{site ? v.siteTitle : v.name}</h2>
      <p>{site ? `${v.name} · ${count(v.publishedIds.length, 'live note')}` : trash ? count(v.trashCount, 'deleted note')
        : media ? `${count(v.mediaCount, 'file')} · ${formatBytes(v.mediaBytes)}` : `${count(v.count, 'note')} · ${formatBytes(v.mediaBytes)} media`}</p>
      <small>{site && v.publishedAt ? `Published ${date(v.publishedAt)}` : `Updated ${date(v.updatedAt)}`}</small>
      <div className="row">
        {media || trash ? <a href={`${path}/${view}`}>{media ? 'Media library' : 'Review trash'} <ArrowRight /></a> : <>
          <a href={path}>Open vault <ArrowRight /></a>
          {!site && <a href={`${path}/import`}>Import files</a>}
          <a href={`${path}/studio`}><PanelsTopLeft /> Site Studio</a>
        </>}
      </div>
    </article>;
  })}</div>;
}

export function Overview({ items, workspace, view, favorite }: Collection & {
  view: string; favorite: (vaultId: string, noteId: string, active: boolean) => void;
}) {
  const [error, setError] = useState('');
  const [selectedDay,chooseDay]=useState('');
  const week=useWeek();
  if (!items.length) return <FirstVault />;
  const base = `#/dashboard/${workspace}`;
  const home = view === 'home';
  if (['vaults', 'media', 'trash', 'websites'].includes(view)) {
    return <VaultList items={items} workspace={workspace} view={view} />;
  }
  const sites = items.filter((item) => item.publishedAt);
  const notes = items.flatMap((vault) => {
    const favorites = new Set(vault.favoriteIds);
    const published = new Set(vault.publishedIds);
    return vault.notes.map((note) => ({
      ...note, vault, starred: favorites.has(note.id), live: published.has(note.id), edited: vault.editedAt?.[note.id],
    }));
  }).filter((note) => view === 'favorites' ? note.starred : view === 'unpublished' ? !note.live : true)
    .sort((a, b) => (b.edited ?? '').localeCompare(a.edited ?? ''));
  const calendar=home || view==='recent';
  const days=new Map(week.map(day=>[day.key,day]));
  if(calendar) for(const note of notes) {
    const day=note.edited && days.get(new Date(note.edited).toDateString());
    if(day) day.count++;
  }
  const selected=calendar && days.get(selectedDay);
  const peak=Math.max(...week.map(d=>d.count));
  const visible=selected ? notes.filter(n=>n.edited && new Date(n.edited).toDateString()===selected.key)
    : home ? notes.slice(0,5) : notes;
  const metrics = [
    ['My vaults', items.length, Boxes, 'vaults'], ['Notes', notes.length, FileText, 'recent'],
    ['Live sites', sites.length, Globe, 'websites'], ['Media', formatBytes(items.reduce((n, v) => n + v.mediaBytes, 0)), Paperclip, 'media'],
  ] as const;
  return <>
    {home && <div className="metrics">{metrics.map(([label, value, Icon, route]) =>
      <a key={route} href={`${base}/${route}`}><span className="tile"><Icon /></span>
        <span><small>{label}</small><strong>{value}</strong></span></a>)}</div>}
    <div className="overview">
      <div className="stack">
        <section className="block note-list">
          <div className="row"><h2>{view === 'favorites' ? <Star /> : <Clock3 />}
            {view === 'favorites' ? 'Starred notes' : view === 'unpublished' ? 'Outside the live site' : 'Recent notes'}</h2>
            {home && <a href={`${base}/recent`}>View all <ArrowRight /></a>}
          </div>
          {view === 'unpublished' && <p>Notes absent from the current public snapshot, including drafts and private files.</p>}
          {error && <p role="alert" className="error">{error}</p>}
          {calendar && !!notes.length && <div className="edit-week">
            <div className="row">
              <small aria-live="polite">{selected?`${count(selected.count,'note')} last updated ${date(selected.day.toISOString())}`:'Last updated · Past 7 days'}</small>
              {selected && <button className="plain" onClick={()=>chooseDay('')}>Clear day</button>}
            </div>
            <div role="group" aria-label="Filter notes by last update">
              {week.map(({day,key,label,count:n})=>{
                const description=`${date(day.toISOString())}: ${count(n,'note')} last updated`;
                return <button key={key} title={description} aria-label={description} aria-pressed={selectedDay===key}
                  disabled={!n && selectedDay!==key} onClick={()=>chooseDay(selectedDay===key?'':key)}>
                  <span>{label}</span><b>{n}</b>
                  <i aria-hidden="true"><i style={{transform:`scaleX(${n/(peak || 1)})`}}/></i>
                </button>;
              })}
            </div>
          </div>}
          {visible.map(({ id, path, vault, starred, edited }) =>
            <div className="note-row" key={id}>
              <a href={`${vaultLink(workspace, vault)}/${id}`}>
                <FileText /><span><strong>{path.split('/').pop()!.replace(/\.(markdown|md)$/i, '')}</strong>
                  <small>{vault.name}{path.includes('/') && ` / ${path.slice(0, path.lastIndexOf('/'))}`}</small>
                </span>
                {edited && <time dateTime={edited} title={new Date(edited).toLocaleString()}>{date(edited)}</time>}
              </a>
              <Favorite id={id} path={path} endpoint={`${vaultsPath(workspace)}/${vault.id}`} active={starred}
                failed={setError} changed={(value) => { setError(''); favorite(vault.id, id, value); }} />
            </div>)}
          {selected && !visible.length && <p>No notes last updated on this day.</p>}
          {!notes.length && <div className="no-notes"><FileText />
            <p>{view === 'favorites' ? 'Star a note in the editor or Recent to find it here.' : view === 'unpublished'
              ? 'No unpublished notes.' : 'Your recent notes will appear here.'}</p>
            <a href={view === 'favorites' ? `${base}/recent` : `${vaultLink(workspace, items[0])}/new`}>
              {view === 'favorites' ? 'Browse notes' : `Write in ${items[0].name}`} <ArrowRight /></a>
          </div>}
        </section>
        {home && <section className="vaults-home">
          <div className="row"><h2>My vaults</h2><a href={`${base}/vaults`}>View all <ArrowRight /></a></div>
          <VaultList items={items.slice(0, 4)} workspace={workspace} view={view} />
        </section>}
      </div>
      <div className="stack">
        <QuickActions items={items} workspace={workspace} />
        {home && <section className="block sites-home">
          <h2><Globe /> Websites</h2>
          {sites.slice(0, 3).map((v) => <a key={v.id} href={`${vaultLink(workspace, v)}/studio`}>{v.siteTitle}<small className="live">Live</small></a>)}
          {!sites.length && <p>No sites are live. Preview a selection of notes in Site Studio before publishing.</p>}
          <a href={`${base}/websites`}>Manage websites <ArrowRight /></a>
        </section>}
      </div>
    </div>
  </>;
}
