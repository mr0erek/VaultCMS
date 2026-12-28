import { useState, type DragEvent, type PointerEvent } from 'react';
import { CalendarDays, ChevronDown, ChevronRight, FilePlus2, FileText, Folder, FolderOpen, Network, Paperclip, Search, Trash2 } from 'lucide-react';
import type { Note } from './api';
import { metadata, noteFilter, type Connections } from './knowledge';

interface Tree { folders: Map<string, Tree>; files: Note[] }
const branch = (): Tree => ({ folders: new Map(), files: [] });

function treeFor(notes: Note[]) {
  const root = branch();
  for (const note of notes) {
    let current = root;
    for (const segment of note.path.split('/').slice(0, -1)) {
      if (!current.folders.has(segment)) current.folders.set(segment, branch());
      current = current.folders.get(segment)!;
    }
    current.files.push(note);
  }
  return root;
}

interface ExplorerProps {
  links: Connections; favorites: Set<string>; saved: () => void; resources: () => void;
  notes: Note[]; active?: string; locked: boolean; query: string; trashCount: number;
  search: (query: string) => void; open: (id: string) => void; move: (note: Note, path: string) => void;
  create: () => void; daily: () => void; graph: () => void; trash: () => void;
  media: () => void;
}

export function Explorer({ notes, active, locked, query, trashCount, search, open, move, create, daily, graph, trash, media, saved, resources, links, favorites }: ExplorerProps) {
  const [closed, setClosed] = useState(new Set<string>());
  const [target, setTarget] = useState<string>();
  const term = query.trim().toLowerCase();
  const filtered = notes.filter(noteFilter(term, links, favorites)).sort((a, b) => a.path.localeCompare(b.path));

  function dropZone(folder: string) {
    return {
      'data-over': target === folder || undefined,
      onDragOver(event: DragEvent) {
        if (locked || !event.dataTransfer.types.includes('application/x-vault-note')) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = 'move';
        setTarget(folder);
      },
      onDrop(event: DragEvent) {
        event.preventDefault();
        setTarget(undefined);
        const id = event.dataTransfer.getData('application/x-vault-note');
        const note = notes.find((item) => item.id === id);
        if (!note || locked) return;
        const path = [folder, note.path.split('/').pop()].filter(Boolean).join('/');
        if (path !== note.path) {
          setClosed((prev) => { const next = new Set(prev); next.delete(folder); return next; });
          move(note, path);
        }
      },
    };
  }

  function render(tree: Tree, parent = ''): React.ReactNode {
    return <>
      {[...tree.folders].map(([name, child]) => {
        const folder = parent + name;
        const show = !!term || !closed.has(folder);
        return <div key={folder}>
          <button className="folder" {...dropZone(folder)} aria-expanded={show} onClick={() => {
            const next = new Set(closed);
            if (show) next.add(folder); else next.delete(folder);
            setClosed(next);
          }}>
            {show ? <ChevronDown /> : <ChevronRight />}{show ? <FolderOpen /> : <Folder />}{name}
          </button>
          {show && <div className="branch">{render(child, folder + '/')}</div>}
        </div>;
      })}
      {tree.files.map((item) => <button key={item.id} disabled={locked} title={item.path}
        aria-pressed={item.id === active} draggable={!locked}
        onDragStart={(event) => { event.dataTransfer.setData('application/x-vault-note', item.id); event.dataTransfer.effectAllowed = 'move'; }}
        onDragEnd={() => setTarget(undefined)} onClick={() => open(item.id)}>
        <FileText />{item.path.split('/').pop()}
      </button>)}
    </>;
  }

  return <aside className="tools explorer">
    <div className="row" {...dropZone('')} title="Drop here to move to vault root">
      <h2>Explorer</h2>
      <button className="icon" aria-label="New note" title="New note" disabled={locked} onClick={create}><FilePlus2 /></button>
    </div>
    <label className="search"><Search /><input aria-label="Search notes" maxLength={240} placeholder="Search or #tag" value={query} onChange={(e) => search(e.target.value)} /></label>
    <button className="plain saved-tools" disabled={locked} onClick={saved}>Searches &amp; bookmarks</button>
    <nav aria-label="Vault files">{render(treeFor(filtered))}
      {!filtered.length && <small>{query ? 'No matching notes' : 'No notes yet'}</small>}
    </nav>
    <div className="utilities">
      <button className="plain" disabled={locked} onClick={daily}><CalendarDays /> Daily note</button>
      <button className="plain" disabled={locked} onClick={media}><Paperclip /> Media library</button>
      <button className="plain" disabled={locked} onClick={resources}><Folder /> Canvas &amp; Bases</button>
      <button className="plain" disabled={locked || !notes.length} onClick={graph}><Network /> Graph view</button>
      <button className="plain" disabled={locked} onClick={trash}><Trash2 /> Trash ({trashCount})</button>
    </div>
  </aside>;
}

export function Inspector({ note, links, open, jump, tag, locked }: {
  note: Note; links: Connections; open: (id: string) => void; jump: (line: number) => void;
  tag: (name: string) => void; locked: boolean;
}) {
  const info = metadata(note);
  const { incoming, outgoing } = links.get(note.id)!;
  return <aside className="tools inspector">
    <h2>Note details</h2>
    <details open><summary>Properties</summary>
      {info.properties.length ? <dl>{info.properties.map(([key, value]) => <div key={key}>
        <dt>{key}</dt><dd>{value}</dd>
      </div>)}</dl> : <small>Add YAML frontmatter to your note.</small>}
    </details>
    <details open><summary>Tags</summary>
      {info.tags.map((name) => <button key={name} className="tag" onClick={() => tag(name)}>#{name}</button>)}
      {!info.tags.length && <small>No tags</small>}
    </details>
    {[{ name: 'Backlinks', items: incoming }, { name: 'Outgoing links', items: outgoing }].map(({ name, items }) =>
      <details key={name} open><summary>{name} · {items.size}</summary>
        {[...items].map((item) => <button className="plain" key={item.id} disabled={locked} onClick={() => open(item.id)}>{item.path}</button>)}
      </details>)}
    <details open><summary>Outline</summary>
      {info.headings.map(({ title, line, depth }) => <button key={line} className="plain"
        style={{ paddingLeft: `${(depth - 1) * .7}rem` }} onClick={() => jump(line)}>{title}</button>)}
    </details>
  </aside>;
}

export function Divider({ side, size, resize }: { side: 'left' | 'right'; size: number; resize: (size: number) => void }) {
  const sign = side === 'left' ? 1 : -1;
  function setSize(value: number) { resize(Math.max(180, Math.min(value, 380))); }
  function drag(event: PointerEvent<HTMLDivElement>) {
    if (!event.currentTarget.hasPointerCapture(event.pointerId)) return;
    const rect = event.currentTarget.parentElement!.getBoundingClientRect();
    setSize(side === 'left' ? event.clientX - rect.left : rect.right - event.clientX);
  }
  return <div className="divider" role="separator" aria-label={`Resize ${side} sidebar`} aria-orientation="vertical"
    tabIndex={0} aria-valuemin={180} aria-valuemax={380} aria-valuenow={size}
    onPointerDown={(e) => e.currentTarget.setPointerCapture(e.pointerId)} onPointerMove={drag}
    onKeyDown={(e) => {
      if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
        e.preventDefault();
        setSize(size + sign * (e.key === 'ArrowLeft' ? -12 : 12));
      }
    }} />;
}
