import { autocompletion } from '@codemirror/autocomplete';
import type { EditorView } from '@codemirror/view';
import { Bold, Brackets, Code, Heading2, Italic, Link, List, ListChecks, Quote, Strikethrough } from 'lucide-react';
import { useState, type RefObject } from 'react';
import { ApiError, errorMessage, request, type Library, type Note, type SavedItem } from './api';

const formats = [
  ['Heading', Heading2, '## ', 'Heading', ''], ['Bold', Bold, '**', 'text', '**'],
  ['Italic', Italic, '*', 'text', '*'], ['Strikethrough', Strikethrough, '~~', 'text', '~~'],
  ['Link', Link, '[', 'label', '](https://)'], ['Wikilink', Brackets, '[[', 'Note', ']]'],
  ['Code block', Code, '```\n', 'code', '\n```'], ['Quote', Quote, '> ', 'quote', ''],
  ['List', List, '- ', 'item', ''], ['Task', ListChecks, '- [ ] ', 'task', ''],
] as const;

function insert(view: EditorView, [, , before, placeholder, after]: typeof formats[number],
  from = view.state.selection.main.from, to = view.state.selection.main.to, slash = false) {
  if (view.state.readOnly) return;
  const value = slash ? placeholder : view.state.sliceDoc(from, to) || placeholder;
  const line = view.state.doc.lineAt(from);
  const prefix = (!after || before === '```\n') && line.from < from ? '\n' + before : before;
  const anchor = from + prefix.length;
  view.dispatch({ changes: { from, to, insert: prefix + value + after }, selection: { anchor, head: anchor + value.length }, scrollIntoView: true });
  view.focus();
}

export const slashCommands = autocompletion({
  override: [context => {
    const command = context.matchBefore(/\/[a-z]*$/i);
    if (!command || context.state.doc.lineAt(command.from).from !== command.from) return null;
    return { from: command.from + 1, options: formats.map(format => ({
      label: format[0], type: 'keyword', apply: (view, _completion, from, to) => insert(view, format, from - 1, to, true),
    })) };
  }],
});

export function Formatting({ editor }: { editor: RefObject<EditorView | null> }) {
  return <div role="group" aria-label="Markdown formatting" className="formatting">
    {formats.map(format => {
      const [name, Icon] = format;
      return <button key={name} className="icon" aria-label={name} title={name} onMouseDown={event => event.preventDefault()}
        onClick={() => editor.current && insert(editor.current, format)}><Icon /></button>;
    })}
    <small>Type / on a new line</small>
  </div>;
}

export function SavedItems({ endpoint, note, notes, query, library, changed, search, open }: {
  endpoint: string; note?: Note; notes: Note[]; query: string; library: Library; changed: (value: Library) => void;
  search: (query: string) => void; open: (id: string) => void;
}) {
  const [term, setTerm] = useState(query);
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [stale,setStale]=useState(false);
  const [refreshed,setRefreshed]=useState(false);
  const locked=busy || stale;
  async function refresh() {
    setBusy(true);
    setError('');
    try {
      changed(await request<Library>(`${endpoint}/library`,{cache:'no-store'}));
      setStale(false);
      setRefreshed(true);
    } catch(cause) { setError(errorMessage(cause)); }
    finally { setBusy(false); }
  }
  async function save(entries: SavedItem[]) {
    setBusy(true);
    setError('');
    setRefreshed(false);
    try {
      changed(await request<Library>(`${endpoint}/library`, { method: 'PUT', body: JSON.stringify({ ...library, entries }) }));
      setName('');
    } catch (cause) {
      if(cause instanceof ApiError && cause.status===409) setStale(true);
      setError(errorMessage(cause));
    }
    finally { setBusy(false); }
  }
  return <div className="history">
    <label>Search expression<input value={term} maxLength={240} onChange={e => setTerm(e.target.value)} /></label>
    <small>Combine words, "exact phrases", tag:work, path:Guides, property:status=open, is:orphan, is:favorite and -excluded.</small>
    <button disabled={busy} className="secondary" onClick={() => search(term)}>Run search</button>
    <label>Save as<input maxLength={80} placeholder="Name your search or collection" value={name} onChange={e => setName(e.target.value)} /></label>
    <div className="actions">
      <button disabled={locked || !name.trim() || !term.trim()} onClick={() => save([...library.entries, { name, kind: 'search', query: term }])}>Save search</button>
      {note && <button disabled={locked || !name.trim()} onClick={() => save([...library.entries, { name, kind: 'collection', ids: [note.id] }])}>Bookmark in new collection</button>}
    </div>
    {error && <p className="error" role="alert">{error}</p>}
    {stale && <button className="secondary" disabled={busy} onClick={refresh}>Refresh saved items</button>}
    {refreshed && <small role="status">Latest items loaded. Review the list and try your change again.</small>}
    {library.entries.map(entry => <fieldset key={entry.name} disabled={locked}><legend>{entry.name}</legend>
      {entry.kind === 'search' ? <button className="plain" onClick={() => search(entry.query)}>{entry.query}</button> : <>
        {notes.filter(item => entry.ids.includes(item.id)).map(item =>
          <button key={item.id} className="plain" onClick={() => open(item.id)}>{item.path}</button>)}
        {note && <button className="secondary" onClick={() => save(library.entries.map(item => entry !== item ? item : {
          ...entry, ids: entry.ids.includes(note.id) ? entry.ids.filter(id => id !== note.id) : [...entry.ids, note.id],
        }))}>{entry.ids.includes(note.id) ? 'Remove current bookmark' : 'Bookmark current note'}</button>}
      </>}
      <button className="plain danger" onClick={() => {
        if (confirm(`Remove ${entry.name} from saved items? Notes are kept.`)) void save(library.entries.filter(item => item !== entry));
      }}>Remove {entry.kind}</button>
    </fieldset>)}
  </div>;
}
