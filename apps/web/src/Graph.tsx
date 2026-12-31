import { useMemo, useState } from 'react';
import { forceCenter, forceCollide, forceLink, forceManyBody, forceSimulation, type SimulationNodeDatum } from 'd3-force';
import { Minus, Plus } from 'lucide-react';
import { noteName } from './Reader';
import { noteFilter, type Connections } from './knowledge';
import type { Note } from './api';

type Point = SimulationNodeDatum & { note: Note };

function layout(notes: Note[], links: Connections) {
  const points = new Map(notes.map((note) => [note.id, { note } as Point]));
  const edges = notes.flatMap((note) => [...links.get(note.id)!.outgoing]
    .filter((target) => points.has(target.id))
    .map((target) => ({ source: points.get(note.id)!, target: points.get(target.id)! })));
  const nodes = [...points.values()];
  const sim = forceSimulation(nodes).force('links', forceLink<Point, typeof edges[number]>(edges).distance(115))
    .force('charge', forceManyBody().strength(-290)).force('center', forceCenter(0, 0))
    .force('margin', forceCollide(44)).stop();
  sim.tick(90);
  const width = Math.max(640, ...nodes.map((n) => 2 * Math.abs(n.x!) + 170));
  const height = Math.max(360, ...nodes.map((n) => 2 * Math.abs(n.y!) + 90));
  return { nodes, edges, width, height };
}

export function Graph({ notes, current, links, open, favorites }: {
  notes: Note[]; current: Note; links: Connections; open: (id: string) => void; favorites: Set<string>;
}) {
  const [query, setQuery] = useState('');
  const [local, setLocal] = useState(false);
  const [zoom, setZoom] = useState(1);
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const [highlight, setHighlight] = useState(current.id);
  const { nodes, edges, width, height } = useMemo(() => {
    const { incoming, outgoing } = links.get(current.id)!;
    const scope = local ? notes.filter((n) => n.id === current.id || incoming.has(n) || outgoing.has(n)) : notes;
    return layout(scope.filter(noteFilter(query, links, favorites)), links);
  }, [notes, links, local, current.id, favorites, query]);
  function reset() { setOffset({ x: 0, y: 0 }); setZoom(1); }
  const selected = links.get(highlight)!;
  return <>
    <div className="row">
      <input className="graph-filter" aria-label="Filter private graph" placeholder="Filter by text, path:, tag: or property:" value={query}
        onChange={event => { setQuery(event.target.value); reset(); }} />
      <button className="secondary" aria-pressed={query === 'is:orphan'} onClick={() => {
        setQuery(query === 'is:orphan' ? '' : 'is:orphan'); reset();
      }}>Orphans</button>
    </div>
    <div className="row">
      <div className="modes">{['Whole vault', 'Local graph'].map((label, i) =>
        <button key={label} aria-pressed={local === !!i} onClick={() => { reset(); setLocal(!!i); setHighlight(current.id); }}>{label}</button>)}</div>
      <div className="actions">
        <button className="icon" aria-label="Zoom out" onClick={() => setZoom(Math.max(.5, zoom / 1.3))}><Minus /></button>
        <button className="plain" onClick={reset}>Fit</button>
        <button className="icon" aria-label="Zoom in" onClick={() => setZoom(Math.min(10, zoom * 1.3))}><Plus /></button>
      </div>
    </div>
    <svg className="network" viewBox={`${-width / 2} ${-height / 2} ${width} ${height}`} aria-label="Note connections"
      onPointerDown={(e) => { if (e.target === e.currentTarget) e.currentTarget.setPointerCapture(e.pointerId); }}
      onPointerMove={(e) => {
        if (!e.currentTarget.hasPointerCapture(e.pointerId)) return;
        const scale = e.currentTarget.getScreenCTM()!.a;
        setOffset({ x: offset.x + e.movementX / scale, y: offset.y + e.movementY / scale });
      }}>
      <g transform={`translate(${offset.x} ${offset.y}) scale(${zoom})`}>
        {edges.map(({ source, target }) => <line key={source.note.id + target.note.id}
          x1={source.x} x2={target.x} y1={source.y} y2={target.y}
          className={source.note.id === highlight || target.note.id === highlight ? 'lit' : ''} />)}
        {nodes.map(({ note, x, y }) => <g key={note.id} role="button" tabIndex={0} aria-label={note.path}
          className={note.id === highlight ? 'selected' : selected.incoming.has(note) || selected.outgoing.has(note) ? 'neighbor' : ''}
          transform={`translate(${x} ${y})`} onMouseEnter={() => setHighlight(note.id)} onFocus={() => setHighlight(note.id)}
          onClick={() => open(note.id)} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') open(note.id); }}>
          <title>{note.path}</title>
          {/* Include the gap between the dot and label in the pointer target. */}
          <rect x={-16} y={-16} width={32} height={40} fill="transparent" />
          <circle r={note.id === current.id ? 11 : 8} />
          <text textAnchor="middle" y={27}>{noteName(note.path).slice(0, 18)}</text>
        </g>)}
      </g>
    </svg>
    <small>{nodes.length} notes · {edges.length} links · Drag to pan, select a note to open it.</small>
  </>;
}
