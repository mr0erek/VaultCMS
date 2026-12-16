import { useEffect, useRef, useState, type ReactNode } from 'react';
import { ArrowRight, Check, RotateCcw, X } from 'lucide-react';
import { errorMessage, request, type Note, type Revision, type TrashedNote } from './api';
import { today } from './knowledge';
import { noteName } from './Reader';

export function Modal({ title, wide, busy, close, children }: {
  title: string; wide?: boolean; busy: boolean; close: () => void; children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    dialog.querySelector('input')?.focus();
    return () => dialog.close();
  }, []);
  return <dialog className={wide ? 'wide' : ''} aria-label={title} ref={ref}
    onCancel={(e) => { e.preventDefault(); if (!busy) close(); }}>
    <div className="row"><h2>{title}</h2><button className="icon" aria-label="Close" disabled={busy} onClick={close}><X /></button></div>
    {children}
  </dialog>;
}

export type Command = { label: string; run: () => void; shortcut?: string };
export function Picker({ items, label }: { items: Command[]; label: string }) {
  const [query, setQuery] = useState('');
  const [index, setIndex] = useState(0);
  const matches = items.filter((item) => item.label.toLowerCase().includes(query.trim().toLowerCase()));
  const active = useRef<HTMLButtonElement>(null);
  useEffect(() => { active.current?.scrollIntoView({ block: 'nearest' }); }, [index, query]);
  return <>
    <input aria-label={label} placeholder={label} value={query} onChange={(e) => { setIndex(0); setQuery(e.target.value); }}
      onKeyDown={(e) => {
        if (!matches.length) return;
        if (e.key === 'Enter') {
          e.preventDefault();
          matches[index]?.run();
        }
        if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
          e.preventDefault();
          setIndex((index + (e.key === 'ArrowUp' ? -1 : 1) + matches.length) % matches.length);
        }
      }} />
    <div className="choices">
      {matches.map((item, i) => <button key={item.label} className="plain" ref={index === i ? active : null}
        aria-pressed={index === i} onClick={item.run}>{item.label}{item.shortcut ? <kbd>{item.shortcut}</kbd> : <ArrowRight />}</button>)}
      {!matches.length && <p>No results</p>}
    </div>
  </>;
}

export function PathForm({ existing, templates, busy, submit }: {
  existing?: string; templates: Note[]; busy: boolean; submit: (path: string, text: string) => void;
}) {
  return <form onSubmit={(event) => {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    const value = String(fields.get('path')).trim();
    const template = templates.find((note) => note.id === fields.get('template'));
    const text = (template?.text ?? '').replaceAll('{{date}}', today()).replaceAll('{{title}}', () => noteName(value));
    if (value) submit(/\.(md|markdown)$/i.test(value) ? value : `${value}.md`, text);
  }}>
    <label>Note path<input name="path" placeholder="Journal/Today.md" defaultValue={existing} required pattern=".*\S.*" maxLength={240} /></label>
    <small>Use / to create folders. Markdown extension is optional.</small>
    {!existing && <>
      <label>Template<select name="template"><option value="">Blank note</option>
        {templates.map((note) => <option key={note.id} value={note.id}>{note.path}</option>)}</select></label>
      <small>Save a note under Templates/ to reuse it. Use {'{{title}}'} and {'{{date}}'} as placeholders.</small>
    </>}
    <button disabled={busy}><Check /> {existing ? 'Save path' : 'Create note'}</button>
  </form>;
}

export function Trash({ items, busy, restore, purge }: {
  items: TrashedNote[]; busy: boolean; restore: (id: string, path: string) => void; purge: (id: string) => void;
}) {
  const [selected, setSelected] = useState(items[0]?.id);
  const item = items.find((entry) => entry.id === selected) ?? items[0];
  if (!item) return <p>Trash is empty.</p>;
  return <form onSubmit={(event) => {
    event.preventDefault();
    restore(item.id, String(new FormData(event.currentTarget).get('path')).trim());
  }}>
    <label>Deleted note<select value={item.id} onChange={(e) => setSelected(e.target.value)}>
      {items.map((entry) => <option key={entry.id} value={entry.id}>{entry.path} · {new Date(entry.savedAt).toLocaleString()}</option>)}
    </select></label>
    <label>Restore to<input key={item.id} name="path" defaultValue={item.path} required maxLength={240} /></label>
    <small>Restored notes stay private until selected in Site Studio.</small>
    <button disabled={busy}><RotateCcw /> Restore note</button>
    <button type="button" className="plain danger" disabled={busy} onClick={() => {
      if (confirm(`Permanently remove ${item.path} and its revision history?`)) purge(item.id);
    }}>Delete permanently</button>
  </form>;
}

export function History({ endpoint, note, busy, restore }: {
  endpoint: string; note: Note; busy: boolean; restore: (text: string) => void;
}) {
  const [entries, setEntries] = useState<Revision[]>();
  const [index, setIndex] = useState(0);
  const [error, setError] = useState('');
  useEffect(() => {
    const controller = new AbortController();
    request<{ entries: Revision[] }>(`${endpoint}/history/${note.id}`, { signal: controller.signal })
      .then(({ entries }) => setEntries(entries)).catch((cause) => {
        if (!controller.signal.aborted) setError(errorMessage(cause));
      });
    return () => controller.abort();
  }, [endpoint, note.id]);
  if (!entries) return <p role="status">{error || 'Loading revisions…'}</p>;
  const entry = entries[index];
  if (!entry) return <p>No previous saves yet.</p>;
  return <div className="history">
    <label>Previous save<select value={index} onChange={(event) => setIndex(Number(event.target.value))}>
      {entries.map((item, i) => <option value={i} key={item.revision}>#{item.revision} · {new Date(item.savedAt).toLocaleString()} · {item.path}</option>)}
    </select></label>
    <pre>{entry.text || '(empty note)'}</pre>
    <small>Restore the text at {note.path}. The current version will stay in history.</small>
    <button disabled={busy || entry.text === note.text} onClick={() => restore(entry.text)}><RotateCcw /> Restore text</button>
  </div>;
}
