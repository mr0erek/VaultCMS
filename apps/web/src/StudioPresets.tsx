import { useEffect, useState } from 'react';
import { Layers, RefreshCw, Save } from 'lucide-react';
import { errorMessage, request, themes, type StudioSettings } from './api';
import { pruneDesign } from './SiteStudio';
import { restoreSelection, visibility } from './StudioVisibility';
import type { Entry } from './Studio';

type Preset={id:string;name:string;savedAt:string;settings:StudioSettings};
type Library={version:number;entries:Preset[]};
type Props={
  endpoint:string;revision:number;settings:StudioSettings;files:Entry[];canSave:boolean;apply:(next:StudioSettings)=>void;
};
type Choice='review'|'rename'|'update'|'delete';
const names={published:'Listed',private:'Excluded',unlisted:'Unlisted'};

function Review({preset,settings,files,apply}:Pick<Props,'files'|'settings'|'apply'> & {preset:Preset}) {
  const [restoreFiles,setFiles]=useState(false);
  const [restoreRules,setRules]=useState(false);
  const saved=preset.settings;
  const choices=files.map(file=>({file,state:file.locked?'private' as const:visibility(saved,file)}));
  const changed=choices.filter(({file,state})=>state!==visibility(settings,file));
  const count=saved.included.length+(saved.mediaIds?.length ?? 0)+(saved.resourcePaths?.length ?? 0);
  const missing=count-choices.filter(item=>item.state!=='private').length;
  const {discovery,rss,metadata,walkthrough,autoGuide,lessons,boards,projects}=settings.design ?? {};
  const next:StudioSettings={
    ...settings,title:saved.title,theme:saved.theme,
    design:{...saved.design,discovery,rss,metadata,walkthrough,autoGuide,lessons,boards,projects},
    visibilityRules:restoreRules?saved.visibilityRules:settings.visibilityRules,
  };
  const draft=restoreFiles?restoreSelection(settings,next,choices):pruneDesign(next);
  const layout=draft.design;
  const start=layout?.homeCanvas || files.find(f=>f.id===layout?.homeNote)?.path || 'Knowledge Explorer overview';
  return <div className="studio-address">
    <strong>Review “{preset.name}”</strong>
    <dl className="preset-summary">
      <dt>Title</dt><dd>{draft.title}</dd>
      <dt>Theme</dt><dd>{themes[draft.theme]}</dd>
      <dt>Start page</dt><dd>{start}</dd>
      <dt>Navigation</dt><dd>{layout?.menuMode ?? 'automatic'}</dd>
      <dt>Public links</dt><dd>{(layout?.links?.length ?? 0)+(layout?.homeBlocks?.filter(b=>b.kind==='button' &&
        !layout.homeNote && !layout.homeCanvas && layout.sections?.includes(b.key)).length ?? 0)}</dd>
    </dl>
    <small>Restores the profile, design, homepage and navigation. Your address, RSS, indexing, metadata permissions, projects and existing lesson preferences stay with the current vault.</small>
    <details><summary>Inspect layout and public text</summary>
      <pre>{JSON.stringify({title:saved.title,theme:saved.theme,design:saved.design},null,2)}</pre>
    </details>
    {missing>0 && <small>{missing} missing or locked files will be skipped.</small>}
    {!!changed.length && <>
      <details open><summary>{changed.length} selection changes available</summary>
        <div className="rule-list">{changed.map(({file,state})=><p key={file.id}>{file.path}<br/>
          {names[visibility(settings,file)]} → {names[state]}</p>)}</div>
      </details>
      <label className="check"><input type="checkbox" checked={restoreFiles} onChange={e=>setFiles(e.target.checked)}/>Replace current file selection</label>
      {restoreFiles && <small>Uses today’s files. Canvas and Base files match by path. Listed and unlisted items become public when published. Newly added boards start without guides.</small>}
    </>}
    {JSON.stringify(settings.visibilityRules ?? [])!==JSON.stringify(saved.visibilityRules ?? []) && <>
      <details><summary>Saved rules · {saved.visibilityRules?.length ?? 0}</summary>
        <div className="rule-list">{saved.visibilityRules?.map(r=><p key={r.path}>{r.path} · {names[r.state]}</p>)}</div>
      </details>
      <label className="check"><input type="checkbox" checked={restoreRules} onChange={e=>setRules(e.target.checked)}/>Replace current rules</label>
    </>}
    <small>Check the file selection and public text before publishing. Unavailable destinations are skipped.</small>
    <button onClick={()=>apply(draft)}>Apply preset to draft</button>
  </div>;
}

export default function StudioPresets({endpoint,revision,settings,files,canSave,apply}:Props) {
  const [library,setLibrary]=useState<Library>();
  const [active,select]=useState<{id:string;action:Choice}>();
  const [name,rename]=useState('');
  const [newName,setName]=useState('');
  const [loading,wait]=useState(true);
  const [error,warn]=useState('');
  const [reload,refresh]=useState(0);
  const url=`${endpoint}/presets`;
  useEffect(()=>{
    const controller=new AbortController();
    wait(true);warn('');select(undefined);
    request<Library>(url,{signal:AbortSignal.any([controller.signal,AbortSignal.timeout(20000)])})
      .then(result=>{if(!controller.signal.aborted) setLibrary(result);})
      .catch(cause=>{if(!controller.signal.aborted) warn(errorMessage(cause));})
      .finally(()=>{if(!controller.signal.aborted) wait(false);});
    return ()=>controller.abort();
  },[url,reload]);
  async function commit(change:object) {
    if(!library || loading) return;
    wait(true);warn('');
    try {
      setLibrary(await request<Library>(url,{method:'POST',signal:AbortSignal.timeout(20000),
        body:JSON.stringify({...change,version:library.version})}));
      select(undefined);setName('');
    } catch(cause) {warn(errorMessage(cause));}
    finally {wait(false);}
  }
  return <>
    <div className="studio-link"><strong>Private presets · {library?.entries.length ?? 0}/10</strong>
      <button className="icon" aria-label="Refresh presets" disabled={loading} onClick={()=>refresh(n=>n+1)}><RefreshCw/></button>
    </div>
    <small>Save this vault’s layout, profile, links, file choices and rules. Presets contain no note bodies or uploads. Applying one changes only your private draft.</small>
    {error && <small role="alert" className="danger">{error}</small>}
    {loading && <small role="status">Syncing presets…</small>}
    {library && <fieldset className="preset-editor" disabled={loading}>
      <label>New preset name<input maxLength={60} value={newName} placeholder="Field guide" onChange={e=>setName(e.target.value)}/></label>
      <button className="secondary" disabled={!canSave || !newName.trim() || library.entries.length>=10}
        onClick={()=>commit({action:'save',name:newName,revision})}><Save/>Save preset</button>
      {!canSave && <small>Wait for the current draft to save first.</small>}
      {library.entries.map(p=>{
        const action=active?.id===p.id?active.action:undefined;
        const start=(action:Choice)=>{rename(p.name);select({id:p.id,action});warn('');};
        return <section key={p.id} className="preset-item">
          <strong><Layers size={16}/>{p.name}</strong>
          <small>{p.settings.title} · {themes[p.settings.theme]}<br/>{new Date(p.savedAt).toLocaleString()}</small>
          {action==='review' && <Review preset={p} {...{settings,files,apply}}/>}
          {action==='rename' && <>
            <label>Rename preset<input maxLength={60} value={name} onChange={e=>rename(e.target.value)}/></label>
            <button disabled={!name.trim()} onClick={()=>commit({action,id:p.id,name})}>Save name</button>
          </>}
          {action==='update' && <>
            <small>Overwrite “{p.name}” with the current saved draft? This replaces its earlier layout and choices.</small>
            <button disabled={!canSave} onClick={()=>commit({action,id:p.id,revision})}>Confirm update</button>
          </>}
          {action==='delete' && <>
            <small>Delete “{p.name}” permanently? Your draft and published website stay unchanged.</small>
            <button className="danger" onClick={()=>commit({action,id:p.id})}>Confirm deletion</button>
          </>}
          {action?<button className="plain" onClick={()=>select(undefined)}>Cancel</button>:<div className="studio-presets">
            <button className="secondary" onClick={()=>start('review')}>Review preset</button>
            <button className="plain" onClick={()=>start('rename')}>Rename</button>
            <button className="plain" disabled={!canSave} onClick={()=>start('update')}>Update</button>
            <button className="plain danger" onClick={()=>start('delete')}>Delete</button>
          </div>}
        </section>;
      })}
    </fieldset>}
  </>;
}
