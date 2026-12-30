import { useEffect, useMemo, useRef, useState } from 'react';
import { LayoutGrid, List, Plus, Search, Table2, SlidersHorizontal } from 'lucide-react';
import { parseDocument } from 'yaml';
import type { Note } from './api';
import { metadata } from './knowledge';
import { noteName } from './Reader';
import './base-results.css';

export function baseDocument(text: string) {
  try {
    const doc = parseDocument(text);
    if (doc.errors.length || doc.warnings.length) return;
    const data = doc.toJS({ maxAliasCount: 0 });
    if (!Array.isArray(data?.views) || data.views.length > 50 ||
      !data.views.every((v: unknown) => v && typeof v === 'object' && !Array.isArray(v))) return;
    return { doc, data, views: data.views as Record<string, unknown>[] };
  } catch { return; }
}

const layouts = {table:Table2, list:List, cards:LayoutGrid};
function row(note:Note) {
  const {tags,headings,properties}=metadata(note);
  const fields=Object.fromEntries(properties);
  const title=fields.title || headings.find(h=>h.depth===1)?.title || noteName(note.path);
  return {id:note.id,path:note.path,tags,title,properties:fields};
}
type Base = NonNullable<ReturnType<typeof baseDocument>>;
type Renderer = (root:HTMLElement,data:Base['data'],index:number,rows:ReturnType<typeof row>[],query:string,
  link:(note:Note)=>string)=>void;
// Use the assembled reader's native ES module in both development and builds.
const readerModule=new URL('/reader/base-view.js',location.origin).href;

export function BaseEditor({ data, update, notes, home, leave }: {
  data: Base; update: (text: string) => void; notes?:Note[]; home?:string; leave:(target:string)=>void;
}) {
  const { doc, views } = data;
  const [index, setIndex] = useState(0);
  const view = views[index];
  const [query,search]=useState('');
  const results=useRef<HTMLDivElement>(null);
  const rows=useMemo(()=>notes?.map(row)??[],[notes]);
  const tags=useMemo(()=>[...new Set(rows.flatMap(n=>n.tags))].filter(t=>!t.includes('"')).sort(),[rows]);
  const [render,setRender]=useState<Renderer>();
  const [failed,setFailed]=useState(false);
  useEffect(()=>{
    import(/* @vite-ignore */ readerModule).then(module=>setRender(()=>module.renderRows)).catch(()=>setFailed(true));
  },[]);
  useEffect(()=>{
    if(results.current && render && view && home)
      render(results.current,data.data,index,rows,query,n=>`${home}/${encodeURIComponent(n.id)}`);
  },[render,data,view,index,rows,query,home]);
  const [fields, setFields] = useState<string>();
  function set(key: string, value: unknown) {
    if (value === undefined) doc.deleteIn(['views', index, key]);
    else doc.setIn(['views', index, key], value);
    update(doc.toString());
  }
  const sort = Array.isArray(view?.sort) ? view.sort : view?.sort ? [view.sort] : [];
  const first = sort[0];
  const select = (i: number) => { setIndex(i); setFields(undefined); search(''); };
  const order = view?.order ?? ['file.name'];
  return <>
    <div className="base-tabs">{views.map((v,i) => {
      const Icon = v.type==='list'||v.type==='cards'?layouts[v.type]:Table2;
      return <button key={i} className="plain" aria-pressed={index === i}
        onClick={() => select(i)}><Icon />{typeof v.name === 'string' && v.name || `View ${i+1}`}</button>;
    })}
      <button disabled={views.length >= 50} onClick={() => {
        doc.addIn(['views'], { name: `View ${views.length+1}`, type: 'table', order: ['file.name'] });
        update(doc.toString()); select(views.length);
      }}><Plus />Add view</button>
    </div>
    {view ? <div className="base-workbench">
    <section className="base-preview">
      <div className="base-search">
        <label className="search"><Search /><input type="search" placeholder="Search records" aria-label="Search records"
          value={query} onChange={e=>search(e.target.value)} /></label>
        {Object.entries(layouts).map(([name,Icon])=><button className="icon" key={name} aria-label={`Show ${name}`} title={`Show ${name}`}
          aria-pressed={view.type===name} onClick={()=>set('type',name)}><Icon /></button>)}
      </div>
      <div className="base-results" ref={results} onClick={e=>{
        const link=(e.target as Element).closest('a');
        if(!link || e.ctrlKey || e.metaKey || e.shiftKey) return;
        e.preventDefault();
        leave(link.hash);
      }}>{!render && <p>{failed?'Preview unavailable. Reload to try again.':'Loading records…'}</p>}</div>
      <small>Private vault preview · Published views use only selected notes and approved metadata.</small>
    </section>
    <aside className="base-controls">
      <strong><SlidersHorizontal />View settings</strong>
      <label>View name<input maxLength={150} value={typeof view.name === 'string' ? view.name : ''} onChange={e => set('name', e.target.value)} /></label>
      <label>Layout<select value={typeof view.type === 'string' ? view.type : ''} onChange={e => set('type', e.target.value)}>
        <option value="table">Table</option><option value="list">List</option><option value="cards">Cards</option>
      </select></label>
      {(typeof order === 'string' || (Array.isArray(order) && order.every(v => typeof v === 'string'))) &&
        <><label>Columns, separated by commas<input value={fields ?? (Array.isArray(order) ? order.join(', ') : order)}
          onChange={e => { setFields(e.target.value); set('order', e.target.value.split(',').map(key => key.trim()).filter(Boolean)); }} /></label>
        <div className="column-chips">{['file.name','file.tags','file.folder','date'].map(key=>{
          const keys=Array.isArray(order)?order:[order];
          return <button key={key} className="secondary" aria-pressed={keys.includes(key)} disabled={keys.includes(key)?keys.length===1:keys.length>=16}
            onClick={()=>{setFields(undefined);set('order',keys.includes(key)?keys.filter(v=>v!==key):[...keys,key]);}}>{key.replace('file.','')}</button>;
        })}</div></>}
      {typeof view.filters === 'string' || view.filters === undefined ?
        <>{!!tags.length && <label>Filter by tag<select value={typeof view.filters==='string'?view.filters:''}
          onChange={e=>set('filters',e.target.value||undefined)}>
          <option value="">All tags</option>
          {view.filters && !tags.some(tag=>view.filters===`file.hasTag("${tag}")`) && <option value={view.filters}>Custom expression</option>}
          {tags.map(tag=><option value={`file.hasTag("${tag}")`} key={tag}>#{tag}</option>)}
        </select></label>}
        <label>View filter<input maxLength={1500} placeholder={'file.hasTag("guide")'} value={view.filters ?? ''} onChange={e => set('filters', e.target.value || undefined)} /></label></>
        : <p>Edit compound filters in the YAML source.</p>}
      {(!first || typeof first.property === 'string') && <>
        <datalist id="base-sort">{['file.name','file.tags','file.folder','date'].map(v=><option value={v} key={v}/>)}</datalist>
        <label>Sort property<input list="base-sort" placeholder="file.name" value={first?.property ?? ''} onChange={e => {
          const next = e.target.value ? [{ ...first, property: e.target.value }, ...sort.slice(1)] : sort.slice(1);
          set('sort', next.length ? next : undefined);
        }} /></label>
        <label>Direction<select disabled={!first} value={first?.direction === 'DESC' || first?.direction === 'desc' ? 'DESC' : 'ASC'}
          onChange={e => set('sort', [{ ...first, direction: e.target.value }, ...sort.slice(1)])}>
          <option value="ASC">Ascending</option><option value="DESC">Descending</option>
        </select></label>
      </>}
      <label>Row limit<input type="number" min="0" max="300" value={typeof view.limit === 'number' ? view.limit : ''}
        placeholder="150" onChange={e => set('limit', e.target.value === '' ? undefined : Math.max(0,Math.min(300,Math.round(+e.target.value))))} /></label>
      <button className="plain danger" disabled={views.length <= 1} onClick={() => {
        doc.deleteIn(['views', index]); update(doc.toString()); select(0);
      }}>Remove view</button>
    </aside>
    </div> : <p>Add a view to browse notes in this Base.</p>}
  </>;
}
