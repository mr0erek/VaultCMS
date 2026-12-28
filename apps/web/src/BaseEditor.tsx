import { useState } from 'react';
import { parseDocument } from 'yaml';

export function baseDocument(text: string) {
  try {
    const doc = parseDocument(text);
    if (doc.errors.length || doc.warnings.length) return;
    const data = doc.toJS({ maxAliasCount: 0 });
    if (!Array.isArray(data?.views) || data.views.length > 50 ||
      !data.views.every((v: unknown) => v && typeof v === 'object' && !Array.isArray(v))) return;
    return { doc, views: data.views as Record<string, unknown>[] };
  } catch { return; }
}

export function BaseEditor({ data, update }: { data: NonNullable<ReturnType<typeof baseDocument>>; update: (text: string) => void }) {
  const { doc, views } = data;
  const [index, setIndex] = useState(0);
  const view = views[index];
  const [fields, setFields] = useState<string>();
  function set(key: string, value: unknown) {
    if (value === undefined) doc.deleteIn(['views', index, key]);
    else doc.setIn(['views', index, key], value);
    update(doc.toString());
  }
  const sort = Array.isArray(view?.sort) ? view.sort : view?.sort ? [view.sort] : [];
  const first = sort[0];
  const select = (i: number) => { setIndex(i); setFields(undefined); };
  const order = view?.order ?? ['file.name'];
  return <>
    <div className="actions">{views.map((v,i) => <button key={i} className="secondary" aria-pressed={index === i}
      onClick={() => select(i)}>{typeof v.name === 'string' && v.name || `View ${i+1}`}</button>)}
      <button disabled={views.length >= 50} onClick={() => {
        doc.addIn(['views'], { name: `View ${views.length+1}`, type: 'table', order: ['file.name'] });
        update(doc.toString()); select(views.length);
      }}>Add view</button>
    </div>
    {view && <div className="base-controls">
      <label>View name<input maxLength={150} value={typeof view.name === 'string' ? view.name : ''} onChange={e => set('name', e.target.value)} /></label>
      <label>Layout<select value={typeof view.type === 'string' ? view.type : ''} onChange={e => set('type', e.target.value)}>
        <option value="table">Table</option><option value="list">List</option><option value="cards">Cards</option>
      </select></label>
      {(typeof order === 'string' || (Array.isArray(order) && order.every(v => typeof v === 'string'))) &&
        <label>Columns, separated by commas<input value={fields ?? (Array.isArray(order) ? order.join(', ') : order)}
          onChange={e => { setFields(e.target.value); set('order', e.target.value.split(',').map(key => key.trim()).filter(Boolean)); }} /></label>}
      {typeof view.filters === 'string' || view.filters === undefined ?
        <label>View filter<input maxLength={1500} placeholder={'file.hasTag("guide")'} value={view.filters ?? ''} onChange={e => set('filters', e.target.value || undefined)} /></label>
        : <p>Edit compound filters in the YAML source.</p>}
      {(!first || typeof first.property === 'string') && <>
        <label>Sort property<input placeholder="file.name" value={first?.property ?? ''} onChange={e => {
          const next = e.target.value ? [{ ...first, property: e.target.value }, ...sort.slice(1)] : sort.slice(1);
          set('sort', next.length ? next : undefined);
        }} /></label>
        <label>Direction<select disabled={!first} value={first?.direction === 'DESC' || first?.direction === 'desc' ? 'DESC' : 'ASC'}
          onChange={e => set('sort', [{ ...first, direction: e.target.value }, ...sort.slice(1)])}>
          <option value="ASC">Ascending</option><option value="DESC">Descending</option>
        </select></label>
      </>}
      <label>Row limit<input type="number" min="0" max="300" value={typeof view.limit === 'number' ? view.limit : ''}
        placeholder="150" onChange={e => set('limit', e.target.value === '' ? undefined : +e.target.value)} /></label>
      <button className="plain danger" disabled={views.length <= 1} onClick={() => {
        doc.deleteIn(['views', index]); update(doc.toString()); select(0);
      }}>Remove view</button>
    </div>}
    <small>Preview results in Site Studio. Only selected notes and approved metadata are available there.</small>
  </>;
}
