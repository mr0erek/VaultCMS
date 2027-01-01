import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowRight, BriefcaseBusiness, Check, ChevronRight, Copy, Eye, FileText, Folder, FolderTree, Globe, History,
  Image, LayoutTemplate, Link2, Lock, Palette, PanelLeft, PanelsTopLeft, Plus, Redo2, Search, Table2,
  Trash2, Undo2, UserRound, Workflow, ArrowLeftRight, ListTree, Layers } from 'lucide-react';
import { siteLink, themes, type Design, type Site, type StudioSettings, type Vault } from './api';
import { Deployments, privatePath, pruneDesign, SiteOptions, SitePreview } from './SiteStudio';
import { metadata } from './knowledge';
import { findNote } from './Reader';
import { findMedia } from './MediaPreview';
import { FolderRules, UnlistedFiles, visibility } from './StudioVisibility';
import { readerTags } from '../../reader-tags.mjs';
import './studio.css';
import {Rss} from 'lucide-react';
import StudioFeeds from './StudioFeeds';
import {attachment,mediaPath} from '../../vault-paths.mjs';

const Transfer=lazy(()=>import('./StudioTransfer'));
const Projects=lazy(()=>import('./StudioProjects'));
const Presets=lazy(()=>import('./StudioPresets'));
const Publishing=lazy(()=>import('./StudioPublishing'));
const panels={Content:FolderTree,Design:Palette,Homepage:LayoutTemplate,Navigation:ListTree,Projects:BriefcaseBusiness,Identity:UserRound,Links:Link2,'RSS & Feeds':Rss,Address:Globe,Presets:Layers,History,Transfer:ArrowLeftRight};
type Panel=keyof typeof panels;
type Update=(next:StudioSettings)=>void;
type Props={
  vault:Vault;workspaceId:string;endpoint:string;settings:StudioSettings;update:Update;
  busy:boolean;savingStudio:boolean;unsavedSettings:boolean;
  preview?:{site:Site;revision:number;reviewed:boolean};rollback?:number;
  review:()=>void;save:()=>void;publish:()=>void;unpublish:()=>void;restore:(revision:number)=>void;
};
export type Entry={path:string;id:string;group:'included'|'resourcePaths'|'mediaIds';locked:boolean;desktopId?:string;tags?:string[];pdf?:boolean;image?:boolean};
const validSlug=(value:string)=>value.length>=3 && value.length<=48 && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(value);
function selectionTooLarge(settings:StudioSettings,limit:number) {
  return Math.max(settings.mediaIds?.length??0,settings.unlistedMedia?.length??0)>limit;
}
export function validStudio(settings:StudioSettings,limit:number) {
  return !selectionTooLarge(settings,limit) && !!settings.title.trim() && (!settings.slug || validSlug(settings.slug));
}

function content(vault:Vault,includeMetadata:boolean) {
  const files:Entry[]=[];
  for(const note of vault.notes) {
    const {properties,propertyTags}=metadata(note);
    const locked=privatePath(note.path) || properties.some(([key,value])=>
      key==='draft' && value.trim().toLowerCase()!=='false' ||
      key==='publish' && value.trim().toLowerCase()!=='true' ||
      key==='Frontmatter' && value==='Check YAML syntax and length');
    const text=note.text.replace(/^\uFEFF/,'').replaceAll('\r\n','\n');
    const body=text.replace(/^---[ \t]*\n[\s\S]*?\n---[ \t]*(?:\n|$)/,'');
    files.push({path:note.path,id:note.id,group:'included',locked,desktopId:properties.find(([key])=>key==='id')?.[1],
      tags:locked?[]:readerTags(body,includeMetadata?propertyTags:[])});
  }
  for(const {path} of vault.resources ?? []) files.push({path,id:path,group:'resourcePaths',locked:privatePath(path)});
  for(const {id,name,mime,path} of vault.media) if(!/\.sdocx$/i.test(name)) {
    files.push({path:mediaPath({path,name}),id,group:'mediaIds',locked:false,pdf:mime==='application/pdf',image:mime.startsWith('image/')});
  }
  return files.sort((a,b)=>a.path.localeCompare(b.path,undefined,{numeric:true}));
}

function dependencies(vault:Vault,settings:StudioSettings,files:Entry[]) {
  const paths=new Map(files.map(f=>[f.path,f]));
  const references=new Map<string,Entry>();
  function suggest(path:string) {
    const file=paths.get(path);
    if(file && !settings[file.group]?.includes(file.id)) references.set(path,file);
  }
  for(const note of vault.notes) if(settings.included.includes(note.id)) {
    const {links,embeds}=metadata(note);
    for(const href of new Set([...links,...embeds])) {
      const target=findNote(vault.notes,href,note.path);
      if(target) {suggest(target.path);continue;}
      const ref=href.replace(/^#wiki\//,'');
      const media=findMedia(vault.media,ref);
      if(media) suggest(mediaPath(media));
      else {
        try {suggest(decodeURIComponent(ref.split('#')[0]));} catch { /* malformed reference */ }
      }
    }
  }
  const boards:string[]=[];
  for(const file of vault.resources ?? []) if(settings.resourcePaths?.includes(file.path) && /\.canvas$/i.test(file.path)) {
    try {
      const board=JSON.parse(file.text);
      const missing=new Set<string>();
      let count=0;
      for(const node of board.nodes) {
        const ref=node?.type==='file'?node.file:node?.type==='group'?node.background:undefined;
        if(!ref)continue;
        const match=attachment(vault.media,ref);
        const target=match?mediaPath(match):ref;
        const entry=paths.get(target);
        if(!entry||entry.locked||/\.canvas$/i.test(target)||!settings[entry.group]?.includes(entry.id)){
          missing.add(target);suggest(target);
        }else count++;
      }
      boards.push(`${file.path} · ${board.nodes.length} ${board.nodes.length===1?'card':'cards'} · ${count} ${count===1?'reference':'references'} resolved`+
        (missing.size?`. Check path or selection: ${[...missing].join(', ')}`:''));
    } catch {boards.push(`${file.path} · Check Canvas source`);}
  }
  return {suggestions:[...references.values()],boards};
}

function PublicationTree({vault,files,settings,update}:{vault:Vault;files:Entry[];settings:StudioSettings;update:Update}) {
  const [query,search]=useState('');
  const [filter,show]=useState('All');
  const {suggestions,boards}=useMemo(()=>dependencies(vault,settings,files),[vault,settings.included,settings.resourcePaths,settings.mediaIds,files]);
  const selected=(file:Entry)=>settings[file.group]?.includes(file.id) ?? false;
  const included=new Set(files.filter(selected).map(f=>f.path));
  const omitted=vault.livePaths?.filter(p=>!included.has(p))??[];
  const matches=files.filter(file=>file.path.toLowerCase().includes(query.trim().toLowerCase()) &&
    (filter==='All' || (filter==='Selected'?selected(file):!selected(file))));
  function toggle(items:Entry[],on:boolean) {
    const next={...settings};
    for (const group of ['included','mediaIds','resourcePaths'] as const) {
      const ids=new Set(settings[group] ?? []);
      for (const file of items) if(file.group===group) {
        if (!on) ids.delete(file.id);
        else if (!file.locked) ids.add(file.id);
      }
      next[group]=[...ids];
    }
    update(pruneDesign(next));
  }
  function branch(entries:Entry[],prefix=''):React.ReactNode {
    const folders=new Map<string,Entry[]>();
    const leaves:Entry[]=[];
    for(const item of entries) {
      const rest=item.path.slice(prefix.length);
      const slash=rest.indexOf('/');
      if(slash<0) {leaves.push(item);continue;}
      const folder=rest.slice(0,slash);
      if (!folders.has(folder)) folders.set(folder,[]);
      folders.get(folder)!.push(item);
    }
    return <>
      {[...folders].map(([folder,items])=>{
        const active=items.filter(selected).length;
        const eligible=items.filter(item=>!item.locked || selected(item)).length;
        const path=`${prefix}${folder}/`;
        return <details open key={path}>
          <summary><ChevronRight/><Folder/><span title={path}>{folder}</span><small>{active}/{eligible}</small>
            <input type="checkbox" aria-label={`Select visible files in ${path}`} disabled={!eligible} checked={!!eligible && active===eligible}
              ref={el=>{if(el)el.indeterminate=active>0 && active<eligible;}} onChange={e=>toggle(items,e.target.checked)} />
          </summary>
          <div>{branch(items,path)}</div>
        </details>;
      })}
      {leaves.map(file=>{
        const Icon=file.locked?Lock:file.group==='included'?FileText:file.group==='mediaIds'?Image:/\.base$/i.test(file.path)?Table2:Workflow;
        return <label className="check" title={file.locked?'Draft or private path':file.path} key={file.id}>
          <Icon/><span>{file.path.slice(prefix.length)}</span>
          {file.locked && <small>Private</small>}
          {visibility(settings,file)==='unlisted' && <small>Unlisted</small>}
          <input type="checkbox" aria-label={file.path} checked={selected(file)} disabled={file.locked && !selected(file)}
            onChange={e=>toggle([file],e.target.checked)}/>
        </label>;
      })}
    </>;
  }
  return <>
    <div className="studio-pick">
      <div className="row"><strong>Include in website</strong><small>{files.filter(selected).length} selected</small></div>
      <div className="studio-find"><Search/><input aria-label="Filter paths" placeholder="Find notes, media, boards…" type="search"
        value={query} onChange={e=>search(e.target.value)}/></div>
      <div className="studio-filter">{['All','Selected','Excluded'].map(name=><button className="plain" key={name}
        aria-pressed={name===filter} onClick={()=>show(name)}>{name}</button>)}</div>
      <div className="studio-tree" key={query+filter}>
        {matches.length?branch(matches):<small>{files.length?'No matching files.':'Create a note in the editor to get started.'}</small>}
      </div>
      <small>Folder checkboxes select the visible files now. New files stay private.</small>
      {!!(boards.length||omitted.length)&&<section className="studio-options" style={{overflowWrap:'anywhere'}}>
        <strong>Publication check</strong>
        {boards.map(message=><p key={message}>{message}</p>)}
        {!!omitted.length&&<details open><summary>Live paths omitted · {omitted.length}</summary>
          <small>These paths will disappear from the site on publication. Check moved files and exclusions.</small>
          {omitted.map(path=><div key={path}>{path}</div>)}</details>}
      </section>}
      <FolderRules files={files} settings={settings} update={update}/>
      {!!suggestions.length && <details className="studio-options">
        <summary>Excluded references · {suggestions.length}</summary>
        <small>Check each file before including it. Canvas file cards and backgrounds require their targets.</small>
        {suggestions.map(file=><button className="plain" key={file.id} disabled={file.locked} onClick={()=>toggle([file],true)}>
          {file.locked?<Lock/>:<Plus/>}{file.path}
        </button>)}
      </details>}
      <UnlistedFiles files={files} settings={settings} update={update} notes/>
      <UnlistedFiles files={files} settings={settings} update={update} notes={false}/>
      {files.some(selected) && <button className="plain" onClick={()=>toggle(files,false)}><Lock/>Clear selection</button>}
    </div>
  </>;
}

const colors:Record<Site['theme'],string[]>={
  dusk:['#101115','#b39aff','#72d9cc'],daylight:['#f8f8fc','#6948c1','#146e68'],midnight:['#0a0f15','#69ebed','#b4a2ed'],
  paper:['#f9f7f2','#225859','#694083'],forest:['#0a1b19','#78e0b7','#18312b'],contrast:['#000','#ffed67','#aef5b5'],
  'noir-dark':['#0b1219','#67cbd5','#d9e4e9'],'noir-light':['#f2f6f7','#126470','#62488e'],
  synthwave:['#170f24','#ff82cf','#87f8e3'],system:['#fff','#101115','#9570e8'],
};
function ThemeGrid({value,choose}:{value:Site['theme'];choose:(key:Site['theme'])=>void}) {
  return <div className="studio-themes">{(Object.keys(themes) as Site['theme'][]).map(key=>
    <button key={key} className="secondary" aria-pressed={value===key} onClick={()=>choose(key)}>
      <span>{colors[key].map(c=><i key={c} style={{background:c}}/>)}</span>{themes[key]}
    </button>)}</div>;
}

function Links({links=[],change}:{links:Design['links'];change:(links:Design['links'])=>void}) {
  const [label,name]=useState(''),[url,address]=useState('');
  const [position,place]=useState<NonNullable<Design['links']>[number]['position']>('header');
  const parsed=URL.parse(url);
  const safe=parsed && ['https:','http:'].includes(parsed.protocol) && !parsed.username && !parsed.password;
  return <>
    <small>Add public links to your profile, sidebar, header or footer.</small>
    {links.map((item,i)=><div className="studio-link" key={i}><div><strong>{item.label}</strong>
      <small>{item.position} · {item.url}</small></div>
      <button className="icon danger" aria-label={`Remove ${item.label}`} onClick={()=>change(links.filter((_,j)=>i!==j))}><Trash2/></button></div>)}
    <form onSubmit={e=>{
      e.preventDefault();
      if(safe && label.trim() && links.length<12) {
        change([...links,{label:label.trim(),url:url.trim(),position}]);name('');address('');
      }
    }}>
      <label>Link label<input maxLength={55} placeholder="My portfolio" value={label} onChange={e=>name(e.target.value)}/></label>
      <label>Destination<input type="url" placeholder="https://example.com" maxLength={1000} value={url} onChange={e=>address(e.target.value)}/></label>
      {!!url && !safe && <small className="danger">Enter an HTTP or HTTPS address without credentials.</small>}
      <label>Placement<select value={position} onChange={e=>place(e.target.value as typeof position)}>
        <option value="header">Header</option><option value="sidebar">Sidebar</option><option value="profile">Profile</option><option value="footer">Footer</option>
      </select></label>
      <button className="secondary" disabled={!safe || !label.trim() || links.length>=12}><Plus/>Add link</button>
    </form>
  </>;
}

function Address({settings,update,vault}:{settings:StudioSettings;update:Update;vault:Vault}) {
  const [copy,status]=useState('');
  const slug=vault.publicSlug || settings.slug;
  const link=siteLink(vault.id,slug);
  const origin=new URL(link);
  return <>
    <div className="studio-address"><small>{vault.publishedAt && slug===vault.publicSlug?'Live address':'Address after publishing'}</small>
      <strong>{link}</strong>
      {vault.publishedAt && <button className="secondary" onClick={async()=>{
        try {await navigator.clipboard.writeText(siteLink(vault.id,vault.publicSlug));status('Live link copied');}
        catch {status('Copy the live address from View site.');}
      }}><Copy/>Copy live link</button>}
      {copy && <small role="status">{copy}</small>}
    </div>
    {!vault.publicSlug && <label>Custom path (optional)
      <input autoCapitalize="none" spellCheck={false} maxLength={48} value={settings.slug ?? ''} placeholder="my-notebook"
        onChange={e=>update({...settings,slug:e.target.value.toLowerCase() || undefined,
          ...(!e.target.value && (settings.design?.discovery==='sitemap' || settings.design?.rss) &&
            {design:{...settings.design,rss:false,discovery:settings.design.discovery==='sitemap'?'default':settings.design.discovery}})})}/>
    </label>}
    <small>{vault.publicSlug?'This address is reserved for this vault, even when offline.':'Use 3–48 lowercase letters, numbers and single hyphens. Preview checks availability. The path becomes permanent when published.'}</small>
    <small>Your original reader link continues to work while published.</small>
    <label>Search engines<select value={settings.design?.discovery ?? 'default'} onChange={e=>update({...settings,
      design:{...settings.design,discovery:e.target.value as Design['discovery']}})}>
      <option value="default">Allow indexing</option>
      <option value="noindex">Request no indexing</option>
      <option value="sitemap" disabled={!slug || !validSlug(slug)}>Allow indexing and publish sitemap</option>
    </select></label>
    <small>These requests take effect after publishing. Search engines may ignore them. Anyone with the link can still read published files.</small>
    {settings.design?.discovery==='sitemap' && slug && validSlug(slug)?
      <div className="studio-address"><strong>Sitemap after publishing</strong><small>{link}/sitemap.xml</small>
        <small>Includes the homepage and listed note URLs only.</small></div>:
      !slug && <small>Choose a custom path to enable a sitemap.</small>}
    <label className="check"><input type="checkbox" disabled={!slug || !validSlug(slug)}
      checked={!!settings.design?.rss} onChange={e=>update({...settings,design:{...settings.design,rss:e.target.checked}})}/>
      Publish RSS feed</label>
    <small>{!slug?'Choose a custom path first. ':''}Subscribers receive listed note titles, summaries or excerpts, dates and links. Feed apps may keep copies after withdrawal.</small>
    {settings.design?.rss && slug && validSlug(slug) && <div className="studio-address">
      <strong>RSS after publishing</strong><small>{link}/rss.xml</small>
      <button className="secondary" onClick={async()=>{
        try {await navigator.clipboard.writeText(link+'/rss.xml');status('RSS link copied');}
        catch {status('Copy the RSS link shown below.');}
      }}><Copy/>Copy RSS link</button>
    </div>}
    <strong>Publishing host</strong><small>{origin.origin}</small>
    {(['localhost','127.0.0.1','[::1]'].includes(origin.hostname)||origin.hostname.endsWith('.localhost'))
      ? <p>Local preview environment. This address only works on this computer. Internet hosting requires a deployment.</p>
      : <small>This server uses a separate reader host. The server administrator configures the publishing host.</small>}
  </>;
}

export default function Studio({vault,settings,workspaceId,endpoint,busy,savingStudio,unsavedSettings,update,preview,rollback,review,save,publish,restore,unpublish}:Props) {
  const [panel,choose]=useState<Panel>('Content');
  const [collapsed,collapse]=useState(false);
  const [mobilePreview,view]=useState(false);
  const [publishing,openPublishing]=useState(false);
  const history=useRef({past:[] as StudioSettings[],future:[] as StudioSettings[],last:0,field:null as Element|null});
  const files=useMemo(()=>content(vault,!!settings.design?.metadata),[vault.notes,vault.media,vault.resources,settings.design?.metadata]);
  const locked=busy && !savingStudio;
  const valid=validStudio(settings,vault.storage.countLimit);
  const stale=unsavedSettings || preview?.revision!==vault.revision;
  function edit(next:StudioSettings) {
    const stack=history.current;
    const now=Date.now();
    const field=document.activeElement;
    const typing=field?.matches('textarea,input[type=text],input:not([type]),input[type=range],input[type=color]');
    if(!typing || field!==stack.field || now-stack.last>450 || !stack.past.length) stack.past.push(settings);
    stack.field=field;
    if(stack.past.length>40) stack.past.shift();
    stack.last=now;stack.future=[];update(next);
  }
  function step(back:boolean) {
    const stack=history.current;
    const next=(back?stack.past:stack.future).pop();
    if (!next) return;
    (back?stack.future:stack.past).push(settings);stack.last=0;
    update(vault.publicSlug?{...next,slug:vault.publicSlug}:next);
  }
  function select(next:Panel) {choose(next);collapse(false);view(false);history.current.last=0;}
  useEffect(()=>{
    function keys(e:KeyboardEvent) {
      if((e.metaKey || e.ctrlKey) && e.key.toLowerCase()==='s') {
        e.preventDefault();if (!busy && unsavedSettings && valid) save();
      }
    }
    window.addEventListener('keydown',keys);
    return ()=>window.removeEventListener('keydown',keys);
  });
  const count=settings.included.length;
  return <main className={`studio-builder${collapsed?' collapsed':''}${mobilePreview?' mobile-preview':''}`}>
    <nav className="studio-nav" aria-label="Site settings">
      {(Object.keys(panels) as Panel[]).map(key=>{
        const Icon=panels[key];
        return <button key={key} className="plain" aria-pressed={key===panel && !collapsed} onClick={()=>select(key)}><Icon/>{key}</button>;
      })}
    </nav>
    <aside className="studio-properties">
      <div className="studio-heading"><h2>{panel}</h2>
        <button className="icon" title="Undo change" aria-label="Undo change" disabled={locked || !history.current.past.length} onClick={()=>step(true)}><Undo2/></button>
        <button className="icon" title="Redo change" aria-label="Redo change" disabled={locked || !history.current.future.length} onClick={()=>step(false)}><Redo2/></button>
        <button className="icon panel-close" aria-label="Collapse settings" title="Collapse settings" onClick={()=>collapse(true)}><PanelLeft/></button>
      </div>
      <div key={panel} className="studio-scroll" inert={locked}>
        {panel==='Content' && <>
          <label>Site title<input value={settings.title} maxLength={80} required onChange={e=>edit({...settings,title:e.target.value})}/></label>
          <PublicationTree vault={vault} files={files} settings={settings} update={edit}/>
          {vault.media.some(f=>/\.sdocx$/i.test(f.name)) && <small>Samsung originals stay private. Save a PNG page in Media to publish it.</small>}
        </>}
        {panel==='Design' && <ThemeGrid value={settings.theme} choose={theme=>edit({...settings,theme})}/>}
        <SiteOptions {...{vault,settings,panel}} busy={locked} update={edit}
          listed={['Homepage','Navigation','Content'].includes(panel)?files.filter(f=>!f.locked && visibility(settings,f)==='published'):[]}/>
        {panel==='Projects' && <Suspense fallback={<small>Opening projects…</small>}>
          <Projects settings={settings} files={files} update={edit}/>
        </Suspense>}
        {panel==='Links' && <Links links={settings.design?.links} change={links=>edit({...settings,design:{...settings.design,links}})}/>}
        {panel==='Address' && <Address {...{settings,vault}} update={edit}/>}
        {panel==='RSS & Feeds' && <StudioFeeds {...{settings,vault,endpoint}} update={edit} address={()=>select('Address')}/>}
        {panel==='Presets' && <Suspense fallback={<small>Opening presets…</small>}>
          <Presets {...{endpoint,settings,files}} revision={vault.revision} canSave={!busy && !unsavedSettings}
            apply={next=>{edit(next);select('Content');}}/>
        </Suspense>}
        {panel==='Transfer' && <Suspense fallback={<small>Opening transfer tools…</small>}>
          <Transfer settings={settings} files={files} apply={next=>{edit(next);select('Content');}}/>
        </Suspense>}
        {panel==='History' && <>
          <button className="secondary" disabled={busy || unsavedSettings} onClick={()=>openPublishing(true)}>Static sites &amp; exports</button>
          <strong>VaultCMS server · {vault.publishedAt?'Published':'Offline'}</strong>
          {!!vault.publishedAt && <small>Last published {new Date(vault.publishedAt).toLocaleString()}</small>}
          <Deployments key={vault.revision} endpoint={endpoint} busy={busy || unsavedSettings} review={id=>{view(true);restore(id);}}/>
          {vault.publishedAt && <button className="plain danger" disabled={busy || unsavedSettings} onClick={unpublish}>Unpublish site</button>}
        </>}
      </div>
      <div className="studio-bottom">
        {!valid && <small className="danger" role="alert">{selectionTooLarge(settings,vault.storage.countLimit)
          ?`Select at most ${vault.storage.countLimit} media files.`:!settings.title.trim()?'Enter a site title in Content.':'Check your custom path in Address.'}</small>}
        {unsavedSettings && <button className="plain" disabled={busy} onClick={()=>edit(vault.settings)}>Discard settings changes</button>}
        <button disabled={busy || !count || !valid} onClick={()=>{review();view(true);}}><Eye/>Preview website</button>
        <small><Lock/>Draft changes stay private</small>
      </div>
    </aside>
    <section className="studio-workbench">
      {collapsed && <button className="secondary panel-open" onClick={()=>collapse(false)}><PanelLeft/>Show settings</button>}
      <button className="secondary preview-return" onClick={()=>view(false)}>Back to settings</button>
      {preview ? <>
        {!stale && preview.reviewed && !rollback && settings.slug && !vault.publicSlug &&
          <small className="studio-claim">Publishing on this server permanently reserves {siteLink(vault.id,settings.slug)}.</small>}
        <SitePreview {...{workspaceId,vault,busy,publish,rollback,stale}} revision={preview.revision} reviewed={preview.reviewed}
          elsewhere={()=>openPublishing(true)} preview={preview.site}/>
      </> : <div className="studio-start">
        <div className="studio-example" aria-hidden="true"><div/><div><i/><i/><i/></div><div><i/><i/></div></div>
        <h2>{vault.publishedAt?'Review your next update':'Build your website'}</h2>
        <p>{count?'Preview the selection to check links and see the exact public content.':'Choose the notes you want to share. Your private preview appears here as you work.'}</p>
        <div>{(['Content','Design','Homepage','Address'] as const).map((name,i)=>
          <button key={name} aria-label={`Go to ${name}`} className="plain" onClick={()=>select(name)}><span>{!i && count?<Check/>:i+1}</span>{name}<ArrowRight/></button>)}</div>
        {count>0 && <button className="secondary" disabled={busy || !valid} onClick={review}><PanelsTopLeft/>Build preview</button>}
      </div>}
    </section>
    {publishing && <Suspense fallback={<small>Opening destinations…</small>}>
      <Publishing key={vault.revision} endpoint={endpoint} revision={vault.revision} github={vault.github}
        ready={!!preview?.reviewed && !stale && !rollback} close={()=>openPublishing(false)}/>
    </Suspense>}
  </main>;
}
