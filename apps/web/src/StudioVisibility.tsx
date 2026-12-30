import { useState } from 'react';
import { Trash2 } from 'lucide-react';
import type { StudioSettings, VisibilityRule } from './api';
import type { Entry } from './Studio';
import { pruneDesign } from './SiteStudio';

const hidden = {included:'unlisted',resourcePaths:'unlistedResources',mediaIds:'unlistedMedia'} as const;
const names = {private:'Excluded',published:'Listed',unlisted:'Unlisted'} as const;
type State = VisibilityRule['state'];
type Match = {file:Entry;state:State};

export function visibility(settings:StudioSettings,file:Entry):State {
  if (!settings[file.group]?.includes(file.id)) return 'private';
  return settings[hidden[file.group]]?.includes(file.id)?'unlisted':'published';
}

// Match whole path segments, with an exact file exception taking precedence.
// Unmatched paths are left alone by an incremental rule review.
export function matchRules(files:Entry[],rules:VisibilityRule[]):Match[] {
  const policy=new Map(rules.map(rule=>[rule.path.normalize(),rule.state]));
  if(policy.size!==rules.length) throw Error('Duplicate visibility path');
  return files.flatMap(file=>{
    let path=file.path.normalize();
    while(path!=='/' && !policy.has(path)) path=path.includes('/')?path.slice(0,path.lastIndexOf('/')):'/';
    const state=policy.get(path);
    return state?[{file,state:file.locked?'private':state}]:[];
  });
}

export function applyVisibility(settings:StudioSettings,changes:Match[],replace=false) {
  const next={...settings};
  for(const group of ['included','resourcePaths','mediaIds'] as const) {
    const key=hidden[group];
    const selected=new Set(replace?[]:settings[group]);
    const unlisted=new Set(replace?[]:settings[key]);
    for(const {file,state} of changes) {
      if(file.group!==group) continue;
      if(state==='private' || file.locked) selected.delete(file.id);
      else selected.add(file.id);
      if(state==='unlisted' && !file.locked) unlisted.add(file.id);
      else unlisted.delete(file.id);
    }
    next[group]=[...selected];
    next[key]=[...unlisted];
  }
  return pruneDesign(next);
}

// Layout imports can select a different board at a previously used path.
// Keep existing restrictions and require explicit opt-in on new boards.
export function restoreSelection(current:StudioSettings,next:StudioSettings,changes:Match[]) {
  const draft=applyVisibility(next,changes,true);
  const added=draft.resourcePaths?.filter(p=>/\.canvas$/i.test(p) && !current.resourcePaths?.includes(p)) ?? [];
  if(!added.length) return draft;
  const boards=new Map(draft.design?.boards?.map(b=>[b.path,b]));
  for(const path of added) {
    const info=boards.get(path) ?? {path,title:'',summary:''};
    boards.set(path,{...info,guide:'off'});
  }
  return {...draft,design:{...draft.design,boards:[...boards.values()]}};
}

export function FolderRules({files,settings,update}:{files:Entry[];settings:StudioSettings;update:(next:StudioSettings)=>void}) {
  const rules=settings.visibilityRules ?? [];
  const [path,choose]=useState('');
  const [state,setState]=useState<State>('published');
  const [expanded,expand]=useState(false);
  const [skip,setSkip]=useState<string[]>([]);
  const folders=new Set<string>();
  for(const file of files) {
    let parent=file.path;
    while(parent.includes('/')) {
      parent=parent.slice(0,parent.lastIndexOf('/'));
      if(!parent.split('/').some(p=>/^[._]/.test(p)||p==='__MACOSX')) folders.add(parent.normalize());
    }
  }
  const changes=matchRules(files,rules).filter(m=>visibility(settings,m.file)!==m.state);
  const checked=changes.filter(m=>!skip.includes(m.file.path));
  function setRules(visibilityRules:VisibilityRule[]) {
    setSkip([]);update({...settings,visibilityRules});
  }
  return <details className="studio-options studio-rules" open={expanded} onToggle={e=>expand(e.currentTarget.open)}>
    <summary>Saved rules · {rules.length}{changes.length?` · ${changes.length} to review`:''}</summary>
    {expanded && <>
    <small>Rules suggest changes. They never select new files automatically. The most specific path wins. Filters above do not limit this review.</small>
    <label>Rule target<select aria-label="Rule target" value={path} onChange={e=>{
      choose(e.target.value);
      setState(rules.find(r=>r.path===e.target.value)?.state ?? 'published');
    }}>
      <option value="">Choose a folder or file</option>
      <option value="/">Entire vault</option>
      <optgroup label="Folders">{[...folders].sort().map(p=><option value={p} key={p}>{p}/</option>)}</optgroup>
      <optgroup label="File exceptions">{files.filter(f=>!f.locked).map(f=><option value={f.path.normalize()} key={f.path}>{f.path}</option>)}</optgroup>
    </select></label>
    <label>Suggested visibility<select value={state} onChange={e=>setState(e.target.value as State)}>
      {Object.entries(names).map(([key,name])=><option key={key} value={key}>{name}</option>)}
    </select></label>
    <button className="secondary" disabled={!path || rules.length>=600 && !rules.some(r=>r.path===path)}
      onClick={()=>{setRules([...rules.filter(r=>r.path!==path),{path,state}]);choose('');setState('published');}}>
      {rules.some(r=>r.path===path)?'Update rule':'Save rule'}</button>
    {!!rules.length && <div className="rule-list">{rules.map(rule=><div key={rule.path} className="studio-link">
      <button className="plain" onClick={()=>{choose(rule.path);setState(rule.state);}}>{rule.path} · {names[rule.state]}</button>
      <button className="icon" aria-label={`Remove rule for ${rule.path}`} onClick={()=>setRules(rules.filter(r=>r!==rule))}><Trash2/></button>
    </div>)}</div>}
    {changes.length>0?<div className="studio-address">
      <strong>Review selection changes</strong>
      <small>Listed and unlisted files will both be public when published. Unlisted files can still be opened by link and through the site API.</small>
      <div className="rule-list">{changes.map(({file,state})=><label className="check" key={file.path}>
        <input type="checkbox" checked={!skip.includes(file.path)} onChange={e=>setSkip(e.target.checked?skip.filter(p=>p!==file.path):[...skip,file.path])}/>
        <span>{file.path}<small>{names[visibility(settings,file)]} → {names[state]}</small></span>
      </label>)}</div>
      <button disabled={!checked.length} onClick={()=>{update(applyVisibility(settings,checked));setSkip([]);}}>Apply {checked.length} to draft</button>
    </div>:!!rules.length && <small>No changes to review. Removing a rule keeps the current selection.</small>}
    </>}
  </details>;
}

export function UnlistedFiles({files,settings,update,notes}:{files:Entry[];settings:StudioSettings;update:(next:StudioSettings)=>void;notes:boolean}) {
  const [expanded,expand]=useState(false);
  const selected=files.filter(f=>(f.group==='included')===notes && visibility(settings,f)!=='private');
  if(!selected.length) return null;
  const count=selected.filter(f=>visibility(settings,f)==='unlisted').length;
  return <details className="studio-options" open={expanded} onToggle={e=>expand(e.currentTarget.open)}>
    <summary>Unlisted {notes?'notes':'files'} · {count}</summary>
    <small>Unlisted items are public by link, embed and site API. They stay out of navigation, search and the graph. Uncheck an item in the tree to exclude it entirely.</small>
    {expanded && <div className="rule-list">{selected.map(file=><label className="check" key={file.id}>
      <input aria-label={`Make unlisted: ${file.path}`} type="checkbox" disabled={file.locked} checked={visibility(settings,file)==='unlisted'}
        onChange={e=>update(applyVisibility(settings,[{file,state:e.target.checked?'unlisted':'published'}]))}/>
      {file.path}
    </label>)}</div>}
  </details>;
}
