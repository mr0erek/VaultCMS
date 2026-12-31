import { useEffect, useRef, useState } from 'react';
import { ArrowUpRight, Check, ChevronDown, Circle, FilePlus2, Folder, FolderInput, Plus, RefreshCw, Rss, Search, Star, Trash2, X } from 'lucide-react';
import { ApiError, errorMessage, request, vaultsPath, type Workspace, type VaultItem } from './api';
import { Modal } from './Picker';
import './feeds.css';

type Article={id:string;title:string;summary:string;date:string;received:string;url:string;read:boolean;starred:boolean};
type Feed={id:string;url:string;title:string;folder:string;refreshed:string;entries:Article[]};
type Inbox={version:number;feeds:Feed[]};
type Mark={action:'mark';id:string;article:string;field:'starred'|'read';value:boolean};
type Dialog={kind:'add'} | {kind:'move';feed:Feed} | {kind:'save';article:Article};
const interval=15*60000;
const timestamp=(article:Article)=>Date.parse(article.date || article.received);
const clean=(value:string)=>value.replace(/[\x00-\x1f\\/:*?"<>|]/g,' ').trim().slice(0,100);
const markdown=(value:string)=>value.replace(/[\\`*_{}[\]()<>#!|~&]/g,'\\$&');

export default function FeedReader({workspace,vaults,saved,onSessionEnd}:{
  workspace:Workspace;vaults:VaultItem[];saved:()=>void;onSessionEnd:()=>void;
}) {
  const endpoint=`/workspaces/${workspace.id}/rss`;
  const [inbox,setInbox]=useState<Inbox>();
  const current=useRef<Inbox|undefined>(undefined);
  const [view,filter]=useState('All articles');
  const [scope,select]=useState('');
  const [showSources,toggleSources]=useState(()=>!matchMedia('(max-width: 960px)').matches);
  const [query,search]=useState('');
  const [oldest,setOldest]=useState(false);
  const [progress,setProgress]=useState({done:0,total:0});
  const [pending,setPending]=useState<Mark[]>([]);
  const marks=useRef<Mark[]>([]);
  const [dialog,show]=useState<Dialog>();
  const [busy,setBusy]=useState('');
  const [error,fail]=useState('');
  const [note,setNote]=useState('');
  const [notice,say]=useState('');
  const [limit,expand]=useState(30);
  const active=useRef<AbortController|undefined>(undefined);
  const feeds=(inbox?.feeds ?? []).map(feed=>{
    const flags=pending.filter(mark=>mark.id===feed.id);
    if(!flags.length) return feed;
    return {...feed,entries:feed.entries.map(entry=>{
      const changes=flags.filter(flag=>flag.article===entry.id);
      return changes.reduce((item,flag)=>({...item,[flag.field]:flag.value}),entry);
    })};
  });
  const folders=[...new Set(feeds.map(feed=>feed.folder))].sort();
  const chosen=feeds.find(f=>f.id===scope);
  const term=query.trim().toLocaleLowerCase();
  const syncing=busy==='Refreshing…';
  const articles=feeds.filter(f=>!scope || scope===f.id || scope==='folder:'+f.folder)
    .flatMap(feed=>feed.entries.map(article=>({feed,article})))
    .filter(({feed,article})=>!term || [feed.title,article.title,article.summary].some(text=>text.toLocaleLowerCase().includes(term)))
    .sort((a,b)=>(oldest?1:-1)*(timestamp(a.article)-timestamp(b.article)));
  const views:Record<string,typeof articles>={
    'All articles':articles,Unread:articles.filter(a=>!a.article.read),Starred:articles.filter(a=>a.article.starred),
  };

  function update(data:Inbox) {
    data.feeds.sort((a,b)=>a.title.localeCompare(b.title));
    select(previous=>data.feeds.some(f=>f.id===previous || 'folder:'+f.folder===previous)?previous:'');
    current.current=data;
    setInbox(data);
  }
  async function change(body:{action:string;id?:string;[key:string]:unknown},signal:AbortSignal) {
    const data=current.current!;
    const {version,feed}=await request<{version:number;feed?:Feed}>(endpoint,{
      method:'PATCH',signal,body:JSON.stringify({...body,version:data.version}),
    });
    const feeds=data.feeds.filter(f=>f.id!==body.id);
    if(feed) feeds.push(feed);
    update({version,feeds});
  }
  // A refresh and all article changes share a workspace revision. Drain clicks
  // between network requests so they cannot race or get lost during a refresh.
  async function flushMarks(signal:AbortSignal) {
    while(marks.current.length && !signal.aborted) {
      const next=marks.current[0];
      await change(next,signal);
      marks.current.shift();
      setPending([...marks.current]);
    }
  }
  async function run(label:string,task:(signal:AbortSignal)=>Promise<void>) {
    if(active.current) return;
    const controller=new AbortController();
    active.current=controller;
    setBusy(label);fail('');
    if(label!=='Refreshing…') {say('');setNote('');}
    try {
      await task(controller.signal);
      while(marks.current.length && !controller.signal.aborted) await flushMarks(controller.signal);
    }
    catch(cause) {
      if(!controller.signal.aborted) {
        if(cause instanceof ApiError && cause.status===401) return onSessionEnd();
        if((marks.current.length || cause instanceof ApiError && cause.status===409) && dialog?.kind!=='save')
          await request<Inbox>(endpoint,{signal:controller.signal}).then(update).catch(()=>{});
        fail(errorMessage(cause)+(marks.current.length?' Check your latest read and star changes.':''));
        marks.current=[];
        setPending([]);
      }
    } finally {
      if(active.current===controller) {active.current=undefined;setBusy('');}
    }
  }
  function sync(automatic:boolean) {
    if(automatic && (document.hidden || document.querySelector('dialog[open]'))) return;
    void run('Refreshing…',async signal=>{
      setProgress({done:0,total:0});
      const data=await request<Inbox>(endpoint,{signal});
      update(data);
      const failures:string[]=[];
      const due=data.feeds.filter(f=>!automatic || Date.now()-Date.parse(f.refreshed)>=interval);
      setProgress({done:0,total:due.length});
      for(const feed of due) {
        if(signal.aborted || (automatic && document.hidden)) return;
        await flushMarks(signal);
        try { await change({action:'refresh',id:feed.id},signal); }
        catch(cause) {
          if(!(cause instanceof ApiError) || cause.status!==422) throw cause;
          failures.push(feed.title);
        }
        setProgress(p=>({...p,done:p.done+1}));
      }
      if(failures.length) fail(`Could not refresh: ${failures.join(', ')}. Showing saved articles.`);
      else if(!automatic) {say('Feeds refreshed.');setNote('');}
    });
  }
  useEffect(()=>{
    sync(true);
    const timer=setInterval(()=>sync(true),interval);
    const visible=()=>{if(!document.hidden) sync(true);};
    document.addEventListener('visibilitychange',visible);
    return ()=>{
      active.current?.abort();active.current=undefined;
      clearInterval(timer);
      document.removeEventListener('visibilitychange',visible);
    };
  },[workspace.id]);
  useEffect(()=>expand(30),[view,scope,term,oldest]);

  function submit(form:FormData) {
    if(!dialog) return;
    const get=(name:string)=>String(form.get(name) ?? '').trim();
    void run('Saving…',async signal=>{
      if(dialog.kind==='save') {
        const {article}=dialog;
        const id=get('vault');
        if(!get('name') || /[\\/:*?"<>|\x00-\x1f]|^\./.test(get('name')))
          throw Error('Use a file name without folders or reserved characters.');
        const path=`RSS/${get('name')}.md`;
        const url=article.url.replaceAll('(','%28').replaceAll(')','%29');
        const text=`# ${markdown(article.title)}\n\n[Original article](<${url}>)\n\n${markdown(article.summary)}\n`;
        const target=`${vaultsPath(workspace.id)}/${id}`;
        const {revision}=await request<VaultItem>(target,{signal});
        const {noteId}=await request<{noteId:string}>(target,{method:'PATCH',signal,
          body:JSON.stringify({revision,action:'create',note:{path,text}})});
        setNote(`#/vault/${workspace.id}/${id}/${noteId}`);
        say(`Saved privately to ${path}.`);
        saved();
      } else {
        const folder=get('folder');
        if(dialog.kind==='move') await change({action:'move',id:dialog.feed.id,folder},signal);
        else {
          await change({action:'add',url:get('url'),folder},signal);
          filter('All articles');select('');search('');setOldest(false);
        }
      }
      show(undefined);
    });
  }
  function mark(feed:Feed,article:Article,field:'starred'|'read') {
    const next:Mark={action:'mark',id:feed.id,article:article.id,field,value:!article[field]};
    marks.current.push(next);
    setPending([...marks.current]);
    if(!active.current) void run('Saving…',flushMarks);
  }
  const close=()=>{show(undefined);fail('');};
  return <section className="feeds">
    <div className="row heading">
      <div><p className="eyebrow">{workspace.name} / Private</p><h1>RSS Reader</h1></div>
      <div className="actions">
        <button className="secondary" aria-busy={syncing} disabled={!!busy} onClick={()=>sync(false)}><RefreshCw/>Refresh feeds</button>
        <button disabled={!!busy || !inbox} onClick={()=>{fail('');show({kind:'add'});}}><Plus/>Add feed</button>
      </div>
    </div>
    {error && !dialog && <p className="error" role="alert">{error}</p>}
    {syncing && !!progress.total && <div className="feed-progress" role="status">
      <progress max={progress.total} value={progress.done} aria-label="Feeds checked"/>
      <small>{progress.done} of {progress.total} checked</small>
    </div>}
    {(notice || busy) && !dialog && <p role="status" className={busy==='Saving…' || (syncing && inbox)?'feed-saving':''}>{busy || notice} {!busy && note && <a href={note}>Open note <ArrowUpRight/></a>}</p>}
    {inbox && !feeds.length && <div className="block feed-empty">
      <span className="tile"><Rss/></span><h2>Follow your favorite publications</h2>
      <p>Add a website or RSS or Atom link. Read summaries, star articles, and save a copy in a private Markdown note.</p>
      <button disabled={!!busy} onClick={()=>{fail('');show({kind:'add'});}}>Follow your first feed</button>
    </div>}
    {!!feeds.length && <div className="feed-layout">
      <button className="secondary feed-picker" aria-expanded={showSources} aria-controls="rss-sources" onClick={()=>toggleSources(!showSources)}>
        <Rss/><span>{chosen?.title || (scope?scope.slice(7) || 'Unfiled':'All feeds')}</span>
        <small>{feeds.length} {feeds.length===1?'subscription':'subscriptions'}</small><ChevronDown/>
      </button>
      <nav className="block sources" id="rss-sources" data-expanded={showSources} aria-label="Subscriptions">
        <button aria-pressed={!scope} onClick={()=>select('')}><Rss/>All feeds <small>{feeds.length}</small></button>
        {folders.map(folder=><div key={folder}>
          <button aria-pressed={scope==='folder:'+folder} onClick={()=>select('folder:'+folder)}><Folder/>{folder || 'Unfiled'}</button>
          {feeds.filter(f=>f.folder===folder).map(f=><button className="source" key={f.id} title={f.url}
            aria-pressed={scope===f.id} onClick={()=>select(f.id)}>{f.title}<small>{f.entries.filter(a=>!a.read).length}</small></button>)}
        </div>)}
        <small>Refreshes every 15 minutes while open. Keeps 30 recent articles per feed plus stars.</small>
      </nav>
      <div className="block feed-list">
        {chosen && <div className="row feed-details">
          <div><h2>{chosen.title}</h2><small>{new URL(chosen.url).hostname} · Updated {new Date(chosen.refreshed).toLocaleTimeString()}</small></div>
          <div className="actions">
            <button className="plain" disabled={!!busy} onClick={()=>{fail('');show({kind:'move',feed:chosen});}}><FolderInput/>Move</button>
            <button className="plain danger" disabled={!!busy} onClick={()=>{
              if(confirm('Unsubscribe and remove cached articles and stars? Saved Markdown notes will stay.'))
                void run('Removing…',async signal=>{await change({action:'remove',id:chosen.id},signal);select('');});
            }}><Trash2/>Unsubscribe</button>
          </div>
        </div>}
        <div className="feed-controls">
          <label className="search"><Search/><input type="search" aria-label="Search articles" placeholder="Search articles and feeds"
            value={query} onChange={event=>search(event.target.value)} maxLength={160}/></label>
          <select aria-label="Article order" value={oldest?'oldest':'newest'} onChange={event=>setOldest(event.target.value==='oldest')}>
            <option value="newest">Newest first</option><option value="oldest">Oldest first</option>
          </select>
        </div>
        <div className="actions feed-tabs">{Object.entries(views).map(([name,list])=>
          <button className="plain" key={name} aria-pressed={view===name} onClick={()=>filter(name)}>{name} <small key={list.length}>{list.length}</small></button>)}</div>
        {!views[view].length && (term?<div className="no-notes"><p role="status">No matching articles in this view.</p>
          <button className="secondary" onClick={()=>search('')}><X/>Clear search</button></div>:
          <p className="no-notes">{view==='Starred'?'Star articles to keep them here.':view==='Unread'?'You’re all caught up.':'No articles yet.'}</p>)}
        {views[view].slice(0,limit).map(({feed,article:a})=>
          <article className="feed-article" key={feed.id+a.id} data-unread={!a.read}>
            <div className="row"><small><b>{feed.title}</b> · {new Date(timestamp(a)).toLocaleDateString()}</small>
              <button className="icon star" aria-label="Star article" aria-pressed={a.starred}
                onClick={()=>mark(feed,a,'starred')}><Star fill={a.starred?'currentColor':'none'}/></button></div>
            <h2><a href={a.url} target="_blank" rel="noreferrer" onClick={()=>{if(!a.read) mark(feed,a,'read');}}>{a.title}<ArrowUpRight/></a></h2>
            {a.summary.length>300?<details className="feed-summary"><summary><span>{a.summary.slice(0,260)}… </span><b>Read summary</b><b>Collapse summary</b></summary>
              <p>{a.summary}</p></details>:a.summary && <p>{a.summary}</p>}
            <div className="actions">
              <button className="plain" onClick={()=>mark(feed,a,'read')}>
                {a.read?<Check/>:<Circle/>}{a.read?'Mark unread':'Mark read'}</button>
              <button className="plain" disabled={!!busy || !vaults.length} onClick={()=>{fail('');show({kind:'save',article:a});}}>
                <FilePlus2/>Save as note</button>
              {!vaults.length && <small>Create a vault to save notes.</small>}
            </div>
          </article>)}
        {views[view].length>limit && <button className="plain" onClick={()=>expand(limit+30)}>Show more articles</button>}
      </div>
    </div>}
    {dialog && <Modal title={dialog.kind==='add'?'Add feed':dialog.kind==='move'?'Move subscription':'Save as note'} close={close} busy={!!busy}>
      <form onSubmit={e=>{e.preventDefault();submit(new FormData(e.currentTarget));}}>
        {dialog.kind==='save'?<>
          <label>Destination vault<select name="vault">{vaults.map(v=><option value={v.id} key={v.id}>{v.name}</option>)}</select></label>
          <label>Note name<input name="name" required maxLength={150} defaultValue={clean(dialog.article.title).replace(/^\.+/,'') || 'Article'}/></label>
          <small>Stores the title, original link and summary in the RSS folder. The new note starts private.</small>
        </>:<>
          {dialog.kind==='add' && <label>Website or feed URL<input type="url" name="url" placeholder="https://example.org/rss.xml" required maxLength={2048}/></label>}
          <label>Folder (optional)<input name="folder" list="feed-folders" maxLength={60} placeholder="Unfiled"
            defaultValue={dialog.kind==='move'?dialog.feed.folder:''}/></label>
          <datalist id="feed-folders">{folders.filter(Boolean).map(f=><option key={f} value={f}/>)}</datalist>
          {dialog.kind==='add' && <small>Use a public HTTPS address. Your server will request it periodically. Avoid links with passwords or private tokens.</small>}
        </>}
        {error && <p role="alert" className="error">{error}</p>}
        <button disabled={!!busy}>{busy || (dialog.kind==='add'?'Subscribe':dialog.kind==='move'?'Save folder':'Save private note')}</button>
      </form>
    </Modal>}
  </section>;
}
