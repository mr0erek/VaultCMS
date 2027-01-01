import { useEffect, useRef, useState } from 'react';
import {mediaPath} from '../../vault-paths.mjs';
import { ArrowDown, ArrowUp, ExternalLink, Globe, GripVertical, Maximize2, Minimize2, Monitor, Smartphone, Tablet } from 'lucide-react';
import { errorMessage, request, themes, type Design, type ShortcutTarget, type Site, type StudioSettings, type Vault } from './api';
import { BlockEditor, blockLabels, blockTargets } from './StudioBlocks';
import { StudioGuide } from './StudioGuide';
import type { Entry } from './Studio';

export const privatePath = (path: string) => path.split('/').some(part => /^[._]/.test(part)) ||
  /(^|\/)session-[^/]+\.(md|markdown)$/i.test(path);

export function pruneDesign(settings: StudioSettings): StudioSettings {
  if (settings.unlisted) settings={...settings,unlisted:settings.unlisted.filter(id=>settings.included.includes(id))};
  if (settings.unlistedResources) settings={...settings,unlistedResources:settings.unlistedResources.filter(path=>settings.resourcePaths?.includes(path))};
  if (settings.unlistedMedia) settings={...settings,unlistedMedia:settings.unlistedMedia.filter(id=>settings.mediaIds?.includes(id))};
  if (!settings.design) return settings;
  const design = { ...settings.design };
  if(design.boards) design.boards=design.boards.filter(board=>settings.resourcePaths?.includes(board.path)).map(board=>{
    if(!board.steps) return board;
    const steps=board.steps.map(step=>{
      const id=step.evidence?.source;
      if(!id || settings.included.includes(id) && !settings.unlisted?.includes(id) ||
        settings.mediaIds?.includes(id) && !settings.unlistedMedia?.includes(id) ||
        settings.resourcePaths?.includes(id) && !settings.unlistedResources?.includes(id)) return step;
      return {node:step.node};
    });
    return {...board,steps};
  });
  if(design.projects) design.projects=design.projects.map(project=>{
    const copy={...project};
    if(copy.note && (!settings.included.includes(copy.note) || settings.unlisted?.includes(copy.note))) delete copy.note;
    if(copy.board && (!settings.resourcePaths?.includes(copy.board) || settings.unlistedResources?.includes(copy.board))) delete copy.board;
    if(copy.imageId && (!settings.mediaIds?.includes(copy.imageId) || settings.unlistedMedia?.includes(copy.imageId))) delete copy.imageId;
    return copy;
  });
  if (design.shortcuts) design.shortcuts=design.shortcuts.filter(item=>{
    if(item.kind==='media') return settings.mediaIds?.includes(item.target) && !settings.unlistedMedia?.includes(item.target);
    if(item.kind==='resource') return settings.resourcePaths?.includes(item.target) && !settings.unlistedResources?.includes(item.target);
    return item.kind || settings.included.includes(item.note) && !settings.unlisted?.includes(item.note);
  });
  for (const key of ['homeNote', 'diffNote','featuredNote'] as const) {
    if (design[key] && (!settings.included.includes(design[key]) || settings.unlisted?.includes(design[key]))) delete design[key];
  }
  if (design.homeCanvas && (!settings.resourcePaths?.includes(design.homeCanvas) || settings.unlistedResources?.includes(design.homeCanvas))) delete design.homeCanvas;
  if (design.featuredCanvas && (!settings.resourcePaths?.includes(design.featuredCanvas) || settings.unlistedResources?.includes(design.featuredCanvas))) delete design.featuredCanvas;
  for (const key of ['coverId', 'logoId','faviconId'] as const) {
    if (design[key] && (!settings.mediaIds?.includes(design[key]) || settings.unlistedMedia?.includes(design[key]))) delete design[key];
  }
  return { ...settings, design };
}

const homeSections = { hero: 'Headline', notes: 'Notes', graph: 'Graph', canvas: 'Canvas', diff: 'Code comparison', paths: 'Learning paths', search: 'Search',projects:'Projects',examples:'Examples',links:'Profile links',note:'Featured note',markdown:'Markdown block' };
const primaryLinks = { portfolio: 'Home', notes: 'Notes', canvas: 'Canvas', graph: 'Graph view', files: 'Files', bookmarks: 'Bookmarks' };
const languages:Record<string,string>={en:'English',hi:'Hindi',es:'Spanish',fr:'French',de:'German',pt:'Portuguese',ja:'Japanese',ko:'Korean',zh:'Chinese',ar:'Arabic'};

function Order({ labels, items, change }: { labels: Record<string,string>; items: string[]; change: (values: string[]) => void }) {
  const dragging=useRef<number|undefined>(undefined);
  function move(index: number, offset: number) {
    const next = items.slice();
    next.splice(index + offset, 0, ...next.splice(index, 1));
    change(next);
  }
  return <div>{[...items, ...Object.keys(labels).filter(item => !items.includes(item))].map((item,index) => {
    const active = index < items.length;
    return <div className="actions" key={item} draggable={active} onDragStart={()=>{dragging.current=index;}}
      onDragEnd={()=>{dragging.current=undefined;}}
      onDragOver={event=>{if(active && dragging.current!==undefined) event.preventDefault();}}
      onDrop={event=>{event.preventDefault();if (active && dragging.current!==undefined) move(dragging.current,index-dragging.current);}}>
      {active && <GripVertical size={15} />}
      <label className="check" style={{ flex: 1 }}><input type="checkbox" checked={active} disabled={active && items.length === 1}
        onChange={() => change(active ? items.filter(key => key !== item) : [...items, item])} />{labels[item]}</label>
      {active && <>
        <button type="button" className="icon" aria-label={`Move ${labels[item]} up`} disabled={!index} onClick={() => move(index,-1)}><ArrowUp /></button>
        <button type="button" className="icon" aria-label={`Move ${labels[item]} down`} disabled={index === items.length-1} onClick={() => move(index,1)}><ArrowDown /></button>
      </>}
    </div>;
  })}</div>;
}

export function SiteOptions({ vault, settings, update, busy, panel, listed }: {
  vault: Vault; settings: StudioSettings; update: (settings: StudioSettings) => void; busy: boolean; panel:string;listed:Entry[];
}) {
  const { design = {}, resourcePaths = [] } = settings;
  const selected = vault.notes.filter(note => settings.included.includes(note.id) && !settings.unlisted?.includes(note.id));
  const canvases=resourcePaths.filter(path=>/\.canvas$/i.test(path) && !settings.unlistedResources?.includes(path));
  const sections=design.sections ?? Object.keys(homeSections).slice(0,6);
  const blocks=design.customBlocks ?? [];
  const images = vault.media.filter(file => file.mime.startsWith('image/') && settings.mediaIds?.includes(file.id) && !settings.unlistedMedia?.includes(file.id));
  const change = (patch: Design) => update({ ...settings, design: { ...design, ...patch } });
  const toggle = (name: 'cover' | 'folders' | 'tags' | 'graph' | 'about' | 'walkthrough' | 'metadata' | 'lessons'|'showMeta'|'diagrams'|'autoGuide'|'motion'|'floatingMap'|'mapLeft'|'mapExpanded', label: string, enabled = true) =>
    <label className="check"><input type="checkbox" checked={design[name] ?? enabled}
      onChange={event => change({ [name]: event.target.checked })} />{label}</label>;
  const choose = (name: 'diffNote'|'featuredNote', label: string, fallback: string) =>
    <label>{label}<select value={design[name] ?? ''} onChange={event => change({ [name]: event.target.value || undefined })}>
      <option value="">{fallback}</option>
      {selected.map(note => <option key={note.id} value={note.id}>{note.path}</option>)}
    </select></label>;
  if (panel==='Design') return <>
    <label>Theme<select value={settings.theme} disabled={busy}
      onChange={event => update({ ...settings, theme: event.target.value as Site['theme'] })}>
      {Object.entries(themes).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
    </select></label>
    <details className="studio-options" open><summary>Branding &amp; typography</summary>
      <fieldset disabled={busy}>
        <label>Headline<input placeholder={settings.title} value={design.headline ?? ''} maxLength={90}
          onChange={event => change({ headline: event.target.value })} /></label>
        <label>Accent text<input value={design.headlineAccent ?? ''} maxLength={90} onChange={e=>change({headlineAccent:e.target.value})}/></label>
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
        <label>Separate favicon<select value={design.faviconId ?? ''} onChange={e=>change({faviconId:e.target.value || undefined})}>
          <option value="">Use logo or default icon</option>
          {images.map(file=><option key={file.id} value={file.id}>{file.name}</option>)}
        </select></label>
        <label>Cover credit<input maxLength={110} value={design.credit ?? ''} onChange={e=>change({credit:e.target.value})}/></label>
        <small>Choose images in Content first.</small>
        <label>Body font<select value={design.font ?? 'inter'} onChange={event => change({ font: event.target.value })}>
          {Object.entries({ inter: 'Inter', system: 'System', serif: 'Source Serif', atkinson: 'Atkinson Hyperlegible',
            mono: 'Monospace', jetbrains: 'JetBrains Mono' }).map(([key, name]) => <option key={key} value={key}>{name}</option>)}
        </select></label>
        <label>Heading font<select value={design.headingFont ?? 'inter'} onChange={e=>change({headingFont:e.target.value})}>
          {Object.entries({inter:'Inter',system:'System',serif:'Source Serif',atkinson:'Atkinson Hyperlegible',mono:'Monospace',jetbrains:'JetBrains Mono'}).map(([key,name])=><option key={key} value={key}>{name}</option>)}
        </select></label>
        <label>Code font<select value={design.codeFont ?? 'jetbrains'} onChange={e=>change({codeFont:e.target.value})}>
          {Object.entries({jetbrains:'JetBrains Mono',ibm:'IBM Plex Mono',sourceCode:'Source Code Pro',mono:'Monospace'}).map(([key,name])=><option key={key} value={key}>{name}</option>)}
        </select></label>
        <label>Column width · {design.width ?? 74} ch<input type="range" min={45} max={105} value={design.width ?? 74} onChange={e=>change({width:e.target.valueAsNumber})}/></label>
        <label>Line spacing · {design.lineHeight ?? 1.72}<input type="range" min={1.3} max={2.1} step={.01} value={design.lineHeight ?? 1.72} onChange={e=>change({lineHeight:e.target.valueAsNumber})}/></label>
        <label>Text size · {design.size ?? 17}px<input type="range" min={13} max={24} value={design.size ?? 17}
          onChange={event => change({ size: event.target.valueAsNumber })} /></label>
        <label>Accent color<input type="color" value={design.accent ?? '#967aff'}
          onChange={event => change({ accent: event.target.value })} /></label>
        {design.accent && <button type="button" className="secondary" onClick={() => change({ accent: undefined })}>Use theme accent</button>}
      </fieldset>
    </details>
    {toggle('motion','Enable transitions')}
    {toggle('diagrams','Render Mermaid diagrams')}
    {toggle('showMeta','Show date, folder and reading time')}
  </>;
  if (panel==='Identity') return <>
    <details className="studio-options" open><summary>Identity &amp; colors</summary>
      <fieldset disabled={busy}>
        <label>Display name<input maxLength={80} value={design.name ?? ''} onChange={e => change({ name: e.target.value })} /></label>
        <label>Site language<select value={design.language ?? 'en'} onChange={e=>change({language:e.target.value})}>
          {[...new Set([...Object.keys(languages),...(design.language?[design.language]:[])])].map(code=>
            <option key={code} value={code}>{Object.hasOwn(languages,code)?languages[code]:code}</option>)}
        </select></label>
        <label>Role<input maxLength={80} value={design.role ?? ''} onChange={e => change({ role: e.target.value })} /></label>
        <label>Location<input maxLength={100} value={design.location ?? ''} onChange={e=>change({location:e.target.value})}/></label>
        <label>Tagline<input maxLength={100} value={design.tagline ?? ''} onChange={e=>change({tagline:e.target.value})}/></label>
        <label>About text<textarea maxLength={800} value={design.bio ?? ''} onChange={e => change({ bio: e.target.value })} /></label>
        <label>Site description<textarea maxLength={160} value={design.description ?? ''} onChange={e => change({ description: e.target.value })} /></label>
        <label>Footer<input maxLength={160} value={design.footer ?? ''} onChange={e => change({ footer: e.target.value })} /></label>
        {Object.entries({ bg: 'Background', rail: 'Sidebar', surface: 'Panels', text: 'Body text' }).map(([key,label]) =>
          <label key={key}>{label} · {design.palette?.[key] ?? 'Theme default'}<input type="color" value={design.palette?.[key] ?? (key === 'text' ? '#ffffff' : '#141720')}
            onChange={e => change({ palette: { ...design.palette, [key]: e.target.value } })} /></label>)}
        <button type="button" className="plain" onClick={() => change({ palette: undefined })}>Reset palette</button>
      </fieldset>
    </details>
  </>;
  if (panel==='Homepage') return <>
    <details className="studio-options" open><summary>Homepage layout</summary>
      <fieldset disabled={busy}>
        <label>Start page<select value={design.homeNote || design.homeCanvas || ''} onChange={e=>{
          const value=e.target.value;
          change({homeNote:value && !/\.canvas$/i.test(value)?value:undefined,homeCanvas:/\.canvas$/i.test(value)?value:undefined});
        }}>
          <option value="">Knowledge Explorer overview</option>
          {selected.map(note=><option key={note.id} value={note.id}>{note.path}</option>)}
          {canvases.map(path=><option key={path}>{path}</option>)}
        </select></label>
        <small>Apply a layout to the overview. Drag sections or use the arrows to reorder.</small>
        <div className="studio-presets">{Object.entries({
          Explorer:['hero','notes','graph','canvas','diff','paths'],Documentation:['search','notes','canvas','graph'],
          Portfolio:['hero','projects','examples','links','notes'],Blog:['hero','notes','search'],Learning:['hero','paths','canvas','graph','notes']
        }).map(([name,sections])=><button type="button" className="secondary" key={name} onClick={()=>change({sections,homeNote:undefined,homeCanvas:undefined})}>{name}</button>)}</div>
        {choose('diffNote', 'Code comparison example links to', 'Hide example')}
        <details open><summary>Order homepage sections</summary>
          <Order labels={{...homeSections,...Object.fromEntries(blocks.map(b=>[b.key,b.label || `Markdown block ${b.key.slice(-1)}`])),
            ...Object.fromEntries((design.homeBlocks ?? []).map(b=>[b.key,b.label || blockLabels[b.kind]]))}}
            items={sections} change={sections => change({ sections })} />
        </details>
        {sections.includes('canvas') && !!canvases.length && <label>Featured Canvas<select value={design.featuredCanvas ?? ''} onChange={e=>change({featuredCanvas:e.target.value||undefined})}>
          <option value="">First listed Canvas</option>
          {canvases.map(path=><option key={path}>{path}</option>)}
        </select></label>}
        {design.sections?.includes('note') && choose('featuredNote','Featured note source','Choose a listed note')}
        {design.sections?.includes('markdown') && <>
          <label>Block title<input maxLength={90} value={design.customBlock?.label ?? ''} onChange={e=>change({customBlock:{label:e.target.value,text:design.customBlock?.text ?? ''}})}/></label>
          <label>Public Markdown<textarea maxLength={8000} rows={6} value={design.customBlock?.text ?? ''} onChange={e=>change({customBlock:{label:design.customBlock?.label ?? '',text:e.target.value}})}/></label>
          <button className="plain" onClick={()=>change({customBlock:undefined})}>Clear block text</button>
        </>}
        {sections.map(key=>{
          const block=blocks.find(item=>item.key===key);
          if (!block) return null;
          const edit=(patch:{label?:string;text?:string})=>change({customBlocks:blocks.map(b=>b===block?{...b,...patch}:b)});
          return <div className="studio-address" key={key}>
            <label>Block title {key.slice(-1)}<input maxLength={90} value={block.label} onChange={e=>edit({label:e.target.value})}/></label>
            <label>Public Markdown {key.slice(-1)}<textarea rows={5} maxLength={8000} value={block.text} onChange={e=>edit({text:e.target.value})}/></label>
            <button className="plain danger" disabled={sections.length===1} onClick={()=>change({customBlocks:blocks.filter(b=>b!==block),sections:sections.filter(s=>s!==key)})}>Remove block {key.slice(-1)}</button>
          </div>;
        })}
        <button className="secondary" disabled={sections.includes('markdown') && blocks.length>=5} onClick={()=>{
          if(!sections.includes('markdown')) return change({sections:[...sections,'markdown']});
          const key=['markdown2','markdown3','markdown4','markdown5','markdown6'].find(k=>!blocks.some(b=>b.key===k));
          if(key) change({sections:[...sections,key],customBlocks:[...blocks,{key,label:'',text:''}]});
        }}>Add Markdown block</button>
        <small>Up to six blocks. Unchecked blocks stay in your private draft.</small>
        <BlockEditor listed={listed} sections={sections} blocks={design.homeBlocks ?? []} change={change}/>
        <small>Unavailable sections are skipped. Hiding a link keeps its content accessible.</small>
      </fieldset>
    </details>
  </>;
  if (panel==='Navigation') return <>
    <label>Navigation mode<select value={design.menuMode ?? 'automatic'} onChange={e=>change({menuMode:e.target.value as Design['menuMode']})}>
      <option value="automatic">Automatic</option><option value="hybrid">Hybrid</option><option value="manual">Manual</option>
    </select></label>
    <small>Automatic adds folders and Explore links. Hybrid adds your shortcuts too. Manual shows your primary links and shortcuts only. External links are managed in Links.</small>
    {design.menuMode!=='manual' && toggle('folders','Vault folders')}
    {design.menuMode!=='manual' && design.folders!==false && <DirectoryLabels design={design} change={change} paths={[
      ...selected.map(n=>n.path),...resourcePaths.filter(p=>!settings.unlistedResources?.includes(p)),
      ...vault.media.filter(f=>settings.mediaIds?.includes(f.id) && !settings.unlistedMedia?.includes(f.id)).map(mediaPath)
    ]}/>}
    {toggle('tags','Tag list')}
    {toggle('graph','Graph navigation and overview')}
    {design.graph!==false && <>
      {toggle('floatingMap','Floating knowledge graph',false)}
      {design.floatingMap && <>
        <label>Initial graph depth<select value={design.mapDepth??1} onChange={e=>change({mapDepth:Number(e.target.value)})}>
          <option value={1}>1 hop</option><option value={2}>2 hops</option><option value={3}>3 hops</option>
        </select></label>
        {toggle('mapLeft','Dock on the left',false)}
        {toggle('mapExpanded','Open automatically',false)}
        <small>Readers can trace connections between listed notes. Reading trails last until the page reloads.</small>
      </>}
    </>}
    {design.menuMode!=='manual' && toggle('about','About page link')}
    <details className="studio-options" open><summary>Order primary links</summary>
      <Order labels={primaryLinks} items={design.navigation ?? Object.keys(primaryLinks)} change={navigation => change({ navigation })} />
    </details>
    {design.menuMode && design.menuMode!=='automatic' && <Shortcuts listed={listed} library={vault.library} design={design} change={change}/>}
    <small>Hiding a link keeps the underlying published note accessible.</small>
  </>;
  if (panel!=='Content') return null;
  return <>
    <fieldset disabled={busy}>
      {toggle('metadata', 'Publish reader metadata', false)}
      <small>Includes titles, tags, aliases, dates, summaries, write-ups, categories, projects and learning links with headings and explanations.</small>
    </fieldset>
    {resourcePaths.some(path=>/\.canvas$/i.test(path)) && <fieldset disabled={busy}><legend>Canvas lessons</legend>
      <small>Include all referenced files under Content.</small>
      {resourcePaths.some(path => /\.canvas$/i.test(path)) && toggle('walkthrough', 'Guide readers through cards in file order', false)}
      {resourcePaths.some(path => /\.canvas$/i.test(path)) && design.walkthrough && <>
        {toggle('autoGuide','Start the first step automatically',false)}
        {toggle('lessons', 'Publish authored lessons', false)}
        <small>Includes titles, descriptions, questions, answers, branches and custom steps on boards that use the site defaults.</small>
      </>}
      <BoardOptions paths={resourcePaths.filter(path=>/\.canvas$/i.test(path))} design={design} change={change} listed={listed} files={vault.resources ?? []}/>
    </fieldset>}
  </>;
}

function BoardOptions({paths,design,change,files,listed}:{paths:string[];design:Design;change:(value:Design)=>void;files:NonNullable<Vault['resources']>;listed:Entry[]}) {
  const [choice,pick]=useState('');
  const path=paths.includes(choice)?choice:paths[0];
  const boards=design.boards ?? [];
  const current=boards.find(board=>board.path===path);
  const details=current ?? {path,title:'',summary:'',guide:'inherit' as const};
  const others=boards.filter(board=>board.path!==path);
  const edit=(patch:Partial<typeof details>)=>change({boards:[...others,{...details,...patch}]});
  return <details className="studio-options">
    <summary>Canvas display settings</summary>
    <label>Customize board<select aria-label="Customize board" value={path} onChange={e=>pick(e.target.value)}>
      {paths.map(item=><option key={item}>{item}</option>)}
    </select></label>
    <label>Canvas display title<input placeholder={path.split('/').pop()?.replace(/\.canvas$/i,'')} value={details.title}
      maxLength={160} onChange={e=>edit({title:e.target.value})}/></label>
    <label>Canvas summary<textarea rows={3} value={details.summary} maxLength={600} onChange={e=>edit({summary:e.target.value})}/></label>
    <label>Guide for this board<select value={details.guide} onChange={e=>edit({guide:e.target.value as typeof details.guide})}>
      <option value="inherit">Use site defaults</option>
      <option value="cards">Cards only, omit authored lessons</option>
      <option value="off">No guide or authored lessons</option>
    </select></label>
    <small>Display text is public with this Canvas. Guides require the site walkthrough setting. Excluding a board resets its display settings.</small>
    {design.walkthrough && design.lessons && details.guide==='inherit' &&
      <StudioGuide key={path} text={files.find(f=>f.path===path)?.text ?? ''} listed={listed}
        steps={details.steps} save={steps=>edit({steps})}/>}
    {current?.steps && (!design.walkthrough || !design.lessons || details.guide!=='inherit') &&
      <small>Custom step order and evidence are private while authored lessons are off for this board.</small>}
    {current && <button className="plain" onClick={()=>change({boards:others})}>Reset board settings</button>}
  </details>;
}

function DirectoryLabels({paths,design,change}:{paths:string[];design:Design;change:(value:Design)=>void}) {
  const [path,pick]=useState('');
  const [label,rename]=useState('');
  const [hidden,hide]=useState(false);
  const aliases=design.aliases ?? [];
  const targets=new Set(paths);
  for(let p of paths) while(p.includes('/')) {p=p.slice(0,p.lastIndexOf('/'));targets.add(p);}
  function select(p:string) {
    const match=aliases.find(a=>a.path===p);
    pick(p);rename(match?.label ?? '');hide(!!match?.hidden);
  }
  return <details className="studio-options"><summary>Directory labels · {aliases.length}</summary>
    <small>Rename or hide an entry in the sidebar. These changes do not affect file paths, search or access.</small>
    <label>Directory entry<select value={path} onChange={e=>select(e.target.value)}>
      <option value="">Choose a listed file or folder</option>
      {[...targets].sort().map(p=><option key={p}>{p}</option>)}
    </select></label>
    <label>Sidebar label<input maxLength={80} disabled={hidden} value={label} onChange={e=>rename(e.target.value)}/></label>
    <label className="check"><input type="checkbox" checked={hidden} onChange={e=>hide(e.target.checked)}/>Hide from sidebar</label>
    <button className="secondary" disabled={!targets.has(path) || (!hidden && !label.trim()) || (aliases.length>=100 && !aliases.some(a=>a.path===path))}
      onClick={()=>{change({aliases:[...aliases.filter(a=>a.path!==path),{path,label:hidden?'':label.trim(),hidden}]});select('');}}>Set directory label</button>
    {aliases.map(a=><div key={a.path} className="studio-link"><div><strong>{a.hidden?'Hidden':a.label}</strong>
      <small>{a.path}{!targets.has(a.path)?' · Not listed':''}</small></div>
      <button className="plain" onClick={()=>change({aliases:aliases.filter(item=>item!==a)})}>Remove</button></div>)}
  </details>;
}

function Shortcuts({listed,library,design,change}:{listed:Entry[];library:Vault['library'];design:Design;change:(value:Design)=>void}) {
  const items=design.shortcuts ?? [];
  const [id,pick]=useState('');
  const [name,label]=useState('');
  const [group,groupName]=useState('');
  const [position,place]=useState<'header'|'sidebar'|'footer'>('sidebar');
  const notes=listed.filter(f=>f.group==='included');
  const {folders,tags}=blockTargets(listed);
  const choices:{key:string;name:string;group:string;value:ShortcutTarget}[]=[
    ...notes.map(f=>({key:f.id,name:f.path,group:'Notes',value:{note:f.id}})),
    ...listed.filter(f=>f.group!=='included').map(f=>({key:f.id,name:f.path,group:'Files',
      value:{kind:f.group==='mediaIds'?'media' as const:'resource' as const,target:f.id}})),
    ...[...folders].sort().map(target=>({key:`folder:${target}`,name:target+'/',group:'Folders',value:{kind:'folder' as const,target}})),
    ...[...tags].sort().map(target=>({key:`tag:${target}`,name:'#'+target,group:'Tags',value:{kind:'tag' as const,target}})),
  ];
  const current=choices.find(c=>c.key===id);
  const collections=library?.entries.filter(item=>item.kind==='collection') ?? [];
  const [collection,choose]=useState('');
  const additions=collections.find(item=>item.name===collection)?.ids.flatMap(id=>{
    const note=notes.find(n=>n.id===id);
    return note && !items.some(s=>s.note===id && s.position==='sidebar')?
      [{note:id,label:note.path.split('/').pop()!.replace(/\.(md|markdown)$/i,'').slice(0,80),position:'sidebar' as const,group:collection.slice(0,50)}]:[];
  }) ?? [];
  function move(index:number,offset:number) {
    const shortcuts=items.slice();
    shortcuts.splice(index+offset,0,...shortcuts.splice(index,1));
    change({shortcuts});
  }
  return <>
    <strong>Navigation shortcuts</strong>
    {!!collections.length && <details className="studio-options"><summary>Import bookmarks</summary>
      <small>Only listed notes can be added. The group name and these shortcut labels become public on publication.</small>
      <label>Bookmark collection<select value={collection} onChange={e=>choose(e.target.value)}>
        <option value="">Choose a collection</option>{collections.map(c=><option key={c.name}>{c.name}</option>)}
      </select></label>
      {collection && <><strong>{collection.slice(0,50)}</strong>
        {additions.map(s=><small key={s.note}>{s.label}</small>)}
        <button className="secondary" disabled={!additions.length || additions.length+items.length>30}
          onClick={()=>{change({shortcuts:[...items,...additions]});choose('');}}>Add {additions.length} shortcuts</button>
        <small>Up to 30 shortcuts. Existing sidebar targets are skipped.</small></>}
    </details>}
    {items.map((item,i)=><div className="studio-link" key={i}>
      <div><strong>{item.label}</strong><small>{item.position} {item.group}</small></div>
      <button className="icon" aria-label={`Move ${item.label} earlier`} disabled={!i} onClick={()=>move(i,-1)}><ArrowUp/></button>
      <button className="icon" aria-label={`Move ${item.label} later`} disabled={i===items.length-1} onClick={()=>move(i,1)}><ArrowDown/></button>
      <button className="plain danger" onClick={()=>change({shortcuts:items.filter((_,j)=>i!==j)})}>Remove</button>
    </div>)}
    <label>Shortcut destination<select value={id} onChange={e=>pick(e.target.value)}>
      <option value="">Choose a listed destination</option>
      {[...new Set(choices.map(c=>c.group))].map(group=><optgroup label={group} key={group}>
        {choices.filter(c=>c.group===group).map(c=><option key={c.key} value={c.key}>{c.name}</option>)}
      </optgroup>)}
    </select></label>
    <label>Shortcut label<input maxLength={80} value={name} onChange={e=>label(e.target.value)}/></label>
    <label>Shortcut placement<select value={position} onChange={e=>place(e.target.value as typeof position)}>
      <option value="sidebar">Sidebar</option><option value="header">Header</option><option value="footer">Footer</option>
    </select></label>
    {position==='sidebar' && <label>Group (optional)<input maxLength={50} value={group} onChange={e=>groupName(e.target.value)}/></label>}
    <button className="secondary" disabled={!current || !name.trim() || items.length>=30} onClick={()=>{
      if(current) change({shortcuts:[...items,{...current.value,label:name.trim(),position,group:position==='sidebar'?group.trim():undefined}]});
      pick('');label('');
    }}>Add shortcut</button>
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

export function SitePreview({ workspaceId, vault, preview, busy, publish, elsewhere, rollback,revision,reviewed,stale }: {
  workspaceId: string; vault: Vault; preview: Site; busy: boolean; publish: () => void; rollback?: number;
  revision:number;reviewed:boolean;stale:boolean;elsewhere:()=>void;
}) {
  const query = `?preview=${workspaceId}.${vault.id}.${revision}`;
  const src = `/reader/index.html${query}`;
  const frame = useRef<HTMLIFrameElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const [report, setHealth] = useState<Health & {query:string}>();
  const health=report?.query===query ? report:undefined;
  const [device, setDevice] = useState(() => window.innerWidth <= 850 ? 2 : 0);
  useEffect(()=>{
    const narrow=matchMedia('(max-width:850px)');
    const change=()=>setDevice(narrow.matches?2:0);
    narrow.addEventListener('change',change);
    return ()=>narrow.removeEventListener('change',change);
  },[]);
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
      <small>{stale?'Previous preview · review changes':reviewed?'Private preview':'Private draft'} · {preview.notes.length} notes · {(preview.media?.length ?? 0) + (preview.resources?.length ?? 0)} files.
        {reviewed && !stale && ' Publishing shares paths and contents.'}</small>
      {reviewed && !stale && !rollback && <button className="secondary" disabled={busy || !health} onClick={elsewhere}>
        {vault.github?'ZIP, Cloudflare & GitHub':'Static ZIP & Cloudflare'}</button>}
      {reviewed && !stale && <button title="Publish on this VaultCMS server" disabled={busy || !health} onClick={publish}><Globe /> {rollback ? `Republish deployment #${rollback}` : vault.publishedAt ? 'Publish update' : 'Publish website'}</button>}
    </div>
    <div className="row">
      <div className="actions" role="group" aria-label="Preview size">
        {devices.map(([name, Icon, size], index) => <button key={name} className="icon" title={`${name} · ${size}px`}
          aria-label={name} aria-pressed={index === device} onClick={() => setDevice(index)}><Icon /></button>)}
        <small>{width}px · {Math.round(scale * 100)}%</small>
        <button className="icon" aria-label={full ? 'Exit fullscreen preview' : 'Fullscreen preview'} onClick={() => setFull(!full)}>
          {full ? <Minimize2 /> : <Maximize2 />}</button>
        {!stale && <a href={src} target="_blank" rel="noreferrer" aria-label="Open private preview"><ExternalLink /></a>}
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
          <summary>{file.path}{file.unlisted?' · Unlisted':''}</summary><pre>{JSON.stringify(file, null, 2)}</pre>
        </details>)}
        {preview.media?.map(file => <div key={file.id}>{mediaPath(file)} · {file.mime} · {file.size} bytes{file.unlisted?' · Unlisted':''}</div>)}
      </details>
    </div>
    <div className="site-stage" ref={stage}>
      <iframe key={query} title="Private website preview" src={src} ref={frame} referrerPolicy="no-referrer"
        style={{ width, height: `${100 / scale}%`, transform: `scale(${scale})` }} />
    </div>
  </div>;
}
