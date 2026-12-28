import { memo, useEffect, useRef, useState, type CSSProperties } from 'react';
import {
  Background, BackgroundVariant, ConnectionMode, Handle, MarkerType, MiniMap, NodeResizer, Position,
  ReactFlow, ReactFlowProvider, useReactFlow, useViewport, type Node, type NodeChange, type NodeProps,
} from '@xyflow/react';
import { AlignHorizontalJustifyStart, AlignVerticalJustifyStart, ClipboardPaste, Copy, FilePlus, Frame, Grid3X3,
  Link2, Maximize, Minus, PanelRight, Plus, Redo2, SquareDashed, Trash2, Type, Undo2 } from 'lucide-react';
import '@xyflow/react/dist/style.css';
import { Article } from './Reader';
import { MediaPreview } from './MediaPreview';
import type { Vault } from './api';
import { caption, color, colors, point, uid, type Board, type Card, type Link, type Side } from './canvasModel';

type BoardProps = {
  board: Board; update: (board: Board, group?: string) => void; vault?: Vault; endpoint: string;
  undo?: () => void; redo?: () => void; paths: string[]; openNote?: (id: string) => void;
};
type CardNode = Node<{
  card: Card; vault?: Vault; endpoint: string; editText: (text: string) => void; openNote?: (id: string) => void;
}, 'card'>;

const Contents = memo(function Contents({ card, vault, endpoint, openNote }: Omit<CardNode['data'], 'editText'>) {
  const note = card.type === 'text' ? { id: card.id, path: '', text: card.text ?? '' }
    : card.type === 'file' && vault?.notes.find(item => item.path === card.file);
  if (note) return <Article note={{ ...note, text: note.text.slice(0, 12000) }} notes={vault?.notes ?? []}
    media={vault?.media} endpoint={endpoint} open={id => openNote?.(id)} />;
  const file = card.type === 'file' && vault?.media.find(item => `Media/${item.name}` === card.file);
  if (file) return <div className="nodrag"><MediaPreview endpoint={endpoint} file={file} /></div>;
  if (card.type === 'link' && /^https?:\/\/\S+$/i.test(card.url ?? '')) {
    return <a className="nodrag" href={card.url} rel="noopener noreferrer" target="_blank">{card.url}</a>;
  }
  return <span>{caption(card)}</span>;
}, (a,b) => a.vault === b.vault && a.card.type === b.card.type && a.card.text === b.card.text &&
  a.card.file === b.card.file && a.card.url === b.card.url && a.card.label === b.card.label);

function CanvasCard({ data, selected }: NodeProps<CardNode>) {
  const { card, vault, endpoint, openNote, editText } = data;
  const [editing, setEditing] = useState(false);
  return <div className={`board-card ${card.type}`} style={{ '--card-color': color(card.color) ?? 'var(--edge)' } as CSSProperties}
    onDoubleClick={() => card.type === 'text' && setEditing(true)}>
    <NodeResizer isVisible={selected} minWidth={110} minHeight={64} maxWidth={20000} maxHeight={20000} color="var(--accent)" />
    <div className="card-title">{card.type === 'file' ? card.file : card.type === 'group' ? card.label : card.type === 'text' ? 'Markdown' : 'Link'}</div>
    {card.type !== 'group' && <div className="card-body nowheel">
      {editing ? <textarea className="nodrag" autoFocus aria-label="Inline Markdown" maxLength={65536}
        onKeyDown={event => { if (event.key === 'Escape') { event.stopPropagation(); setEditing(false); } }}
        value={card.text ?? ''} onChange={event => editText(event.target.value)} onBlur={() => setEditing(false)} />
        : <Contents card={card} vault={vault} endpoint={endpoint} openNote={openNote} />}
    </div>}
    {Object.values(Position).map(side => <Handle key={side} id={side} type="source" position={side} aria-label={`Connect ${side}`} />)}
  </div>;
}
const nodeTypes = { card: CanvasCard };
const types = { text: Type, file: FilePlus, group: SquareDashed, link: Link2 };

function Tools() {
  const flow = useReactFlow();
  const { zoom } = useViewport();
  return <div className="zoom-tools">
    <button className="icon" aria-label="Zoom out" onClick={() => flow.zoomOut()}><Minus /></button>
    <button className="plain" title="Actual size" onClick={() => flow.zoomTo(1)}>{Math.round(zoom*100)}%</button>
    <button className="icon" aria-label="Zoom in" onClick={() => flow.zoomIn()}><Plus /></button>
    <button className="icon" aria-label="Fit board" title="Fit board" onClick={() => flow.fitView({ padding: .2, maxZoom: 1 })}><Maximize /></button>
  </div>;
}

function BoardView({ board, update, paths, vault, endpoint, undo, redo, openNote }: BoardProps) {
  const { nodes, edges } = board;
  const [ids, setIds] = useState<string[]>(() => nodes[0] ? [nodes[0].id] : []);
  const [edgeId, setEdgeId] = useState('');
  const [target, setTarget] = useState('');
  const [snap, setSnap] = useState(false);
  const [inspector, setInspector] = useState(!matchMedia('(max-width: 760px)').matches);
  const flow = useReactFlow<CardNode>();
  const surface = useRef<HTMLDivElement>(null);
  const clipboard = useRef<Board | null>(null);
  const [copied, setCopied] = useState(false);
  const [hint, setHint] = useState('');
  const lookup = new Map(nodes.map(node => [node.id, node]));
  const selected = nodes.filter(node => ids.includes(node.id));
  const card = lookup.get(ids.at(-1) ?? '') ?? selected[0];
  const selectedEdge = edges.find(edge => edge.id === edgeId);
  function select(next: string[]) { setIds(next); setTarget(''); setEdgeId(''); setHint(''); }
  const edit = (patch: Partial<Card>, id = card.id) =>
    update({ ...board, nodes: nodes.map(item => item.id === id ? { ...item, ...patch } : item) }, `edit:${id}:${Object.keys(patch)[0]}`);
  const bulk = (change: (node: Card) => Partial<Card>) =>
    update({ ...board, nodes: nodes.map(node => ids.includes(node.id) ? { ...node, ...change(node) } : node) });
  const grid = (n: number) => point(snap ? Math.round(n / 20) * 20 : n);
  function add(type: Card['type'], at?: { x: number; y: number }) {
    if (nodes.length >= 500) return setHint('The board is limited to 500 cards.');
    const bounds = surface.current!.getBoundingClientRect();
    const center = at ?? flow.screenToFlowPosition({ x: bounds.left + bounds.width/2, y: bounds.top + bounds.height/2 });
    const width = type === 'group' ? 560 : 260, height = type === 'group' ? 380 : 170;
    let x = center.x - width/2, y = center.y - height/2;
    if (!at && card) {
      const next = flow.flowToScreenPosition({ x: card.x + card.width + width + 60, y: card.y });
      if (next.x < bounds.right && next.x > bounds.left && next.y > bounds.top && next.y < bounds.bottom) {
        x = card.x + card.width + 60; y = card.y;
      }
    }
    for (let i = 0; i < 6 && nodes.some(n => Math.abs(n.x-x) < 20 && Math.abs(n.y-y) < 20); i++) { x += 40; y += 40; }
    const item: Card = { id: uid(), type, width, height, x: grid(x), y: grid(y) };
    if (type === 'text') item.text = 'New card';
    if (type === 'file') item.file = paths[0];
    if (type === 'group') item.label = 'Group';
    if (type === 'link') item.url = 'https://';
    update({ ...board, nodes: [...nodes, item] });
    select([item.id]);
    if (!matchMedia('(max-width: 760px)').matches) setInspector(true);
  }
  function connect(fromNode: string, toNode: string, fromSide: Side = 'right', toSide: Side = 'left') {
    if (fromNode === toNode || !lookup.has(fromNode) || !lookup.has(toNode)) return;
    if (edges.length >= 1000) return setHint('The board is limited to 1,000 connections.');
    const link: Link = { id: uid(), fromNode, toNode, fromSide, toSide, toEnd: 'arrow' };
    update({ ...board, edges: [...edges,link] });
    select([fromNode]);
  }
  function remove() {
    if (selectedEdge) update({ ...board, edges: edges.filter(edge => edge.id !== edgeId) });
    else if (selected.length) update({ ...board, nodes: nodes.filter(node => !ids.includes(node.id)),
      edges: edges.filter(edge => !ids.includes(edge.fromNode) && !ids.includes(edge.toNode)) });
    select([]);
  }
  function copy() {
    if (!selected.length) return;
    clipboard.current = { nodes: selected, edges: edges.filter(edge => ids.includes(edge.fromNode) && ids.includes(edge.toNode)) };
    setCopied(true);
  }
  function paste() {
    const clippings = clipboard.current;
    if (!clippings) return;
    if (clippings.nodes.length + nodes.length > 500 || clippings.edges.length + edges.length > 1000) {
      setHint('Pasting would exceed the board size limit.'); return;
    }
    const keys = new Map(clippings.nodes.map(node => [node.id, uid()]));
    const items = clippings.nodes.map(node => ({ ...node, id: keys.get(node.id)!, x: point(node.x+40), y: point(node.y+40) }));
    const links = clippings.edges.map(edge => ({ ...edge, id: uid(), fromNode: keys.get(edge.fromNode)!, toNode: keys.get(edge.toNode)! }));
    clipboard.current = { nodes: items, edges: links };
    update({ ...board, nodes: [...nodes,...items], edges: [...edges,...links] });
    select(items.map(item => item.id));
  }
  function align(axis: 'x' | 'y') {
    const min = Math.min(...selected.map(node => node[axis]));
    bulk(() => ({ [axis]: min }));
  }
  useEffect(() => {
    function keys(event: KeyboardEvent) {
      if (document.querySelector('dialog[open],.resource-editor[inert]') || (event.target as Element)?.closest('textarea,input,select,[contenteditable=true]') || event.altKey) return;
      const key = event.key.toLowerCase();
      const mod = event.metaKey || event.ctrlKey;
      if (mod && key === 'c' && selected.length) copy();
      else if (mod && key === 'v' && clipboard.current) paste();
      else if (mod && key === 'd') { copy(); if (selected.length) paste(); }
      else if (mod && key === 'a') select(nodes.map(node => node.id));
      else if (mod && key === 'z') (event.shiftKey ? redo : undo)?.();
      else if (mod && key === 'y') redo?.();
      else if (!mod && ['backspace','delete'].includes(key)) remove();
      else if (!mod && key === 'escape') select([]);
      else return;
      event.preventDefault();
    }
    window.addEventListener('keydown', keys);
    return () => window.removeEventListener('keydown', keys);
  });
  function onChanges(changes: NodeChange<CardNode>[]) {
    const selection = changes.filter(change => change.type === 'select');
    if (selection.length) {
      setIds(current => {
        const next = new Set(current);
        for (const change of selection) change.selected ? next.add(change.id) : next.delete(change.id);
        return [...next];
      });
      setEdgeId(''); setTarget('');
    }
    const patches = new Map<string,Partial<Card>>();
    for (const change of changes) {
      if (change.type === 'position' && change.position) {
        const { x,y } = change.position;
        patches.set(change.id, { ...patches.get(change.id), x: point(x), y: point(y) });
      }
      if (change.type === 'dimensions' && change.setAttributes && change.dimensions) {
        patches.set(change.id, { ...patches.get(change.id), width: Math.round(change.dimensions.width), height: Math.round(change.dimensions.height) });
      }
    }
    if (!patches.size) return;
    for (const [id, patch] of patches) {
      const group = lookup.get(id);
      if (group?.type !== 'group' || patch.width || patch.x === undefined || patch.y === undefined) continue;
      for (const node of nodes) {
        if (!patches.has(node.id) && node.x >= group.x && node.y >= group.y &&
          node.x + node.width <= group.x + group.width && node.y + node.height <= group.y + group.height) {
          patches.set(node.id, { x: point(node.x + patch.x - group.x), y: point(node.y + patch.y - group.y) });
        }
      }
    }
    update({ ...board, nodes: nodes.map(node => patches.has(node.id) ? { ...node, ...patches.get(node.id) } : node) }, 'geometry');
  }
  function connectionFields(edge: Link) {
    const change = (patch: Partial<Link>) => update({ ...board, edges: edges.map(item => item === edge ? { ...item, ...patch } : item) }, `link:${edge.id}`);
    return <fieldset key={edge.id}><legend>→ {caption(lookup.get(edge.toNode)!)}</legend>
      <label>Connection label<input maxLength={1000} value={edge.label ?? ''} onChange={e => change({ label: e.target.value })} /></label>
      <label>Arrow<select value={edge.toEnd === 'none' ? 'none' : edge.fromEnd === 'arrow' ? 'both' : 'end'}
        onChange={e => change({ fromEnd: e.target.value === 'both' ? 'arrow' : 'none', toEnd: e.target.value === 'none' ? 'none' : 'arrow' })}>
        <option value="end">Forward</option><option value="both">Both directions</option><option value="none">No arrow</option>
      </select></label>
      <label>Optional branch choice<input maxLength={100} value={edge.lessonBranch ?? ''} onChange={e => change({ lessonBranch: e.target.value })} /></label>
      <button className="plain danger" onClick={() => {
        update({ ...board, edges: edges.filter(item => item !== edge) }); setEdgeId('');
      }}>Disconnect</button>
    </fieldset>;
  }
  const nodeList: CardNode[] = nodes.map(item => ({
    id: item.id, type: 'card', position: { x: item.x, y: item.y }, width: item.width, height: item.height,
    selected: ids.includes(item.id), zIndex: item.type === 'group' ? -1 : 1, ariaLabel: caption(item),
    data: { card: item, vault, endpoint, openNote, editText: text => edit({ text }, item.id) },
  }));
  const links = edges.map(edge => {
    const stroke = color(edge.color) ?? (edgeId === edge.id ? 'var(--accent)' : 'var(--muted)');
    const arrow = { type: MarkerType.ArrowClosed, color: stroke, width: 18, height: 18 };
    return { id: edge.id, source: edge.fromNode, target: edge.toNode, sourceHandle: edge.fromSide ?? 'right', targetHandle: edge.toSide ?? 'left',
      markerEnd: edge.toEnd === 'none' ? undefined : arrow, markerStart: edge.fromEnd === 'arrow' ? arrow : undefined,
      type: 'default', selected: edge.id === edgeId, label: edge.label?.slice(0,100), labelStyle: { fill: 'var(--muted)' },
      labelBgStyle: { fill: 'var(--surface)' }, style: { stroke, strokeWidth: edge.id === edgeId ? 3 : 2 } };
  });
  return <div className={`board-editor${inspector ? ' inspecting' : ''}`}>
    <div className="board-tools">
      {(Object.keys(types) as Card['type'][]).map(type => {
        const Icon = types[type];
        return <button key={type} className="plain" aria-label={`Add ${type}`} title={`Add ${type}`}
          disabled={nodes.length >= 500 || (type === 'file' && !paths.length)} onClick={() => add(type)}><Icon /><span>{type}</span></button>;
      })}
      <i />
      <button className="icon" aria-label="Undo" title="Undo (Ctrl+Z)" disabled={!undo} onClick={undo}><Undo2 /></button>
      <button className="icon" aria-label="Redo" title="Redo (Ctrl+Shift+Z)" disabled={!redo} onClick={redo}><Redo2 /></button>
      <button className="icon" aria-label="Copy cards" title="Copy selection" disabled={!selected.length} onClick={copy}><Copy /></button>
      <button className="icon" aria-label="Paste cards" title="Paste cards" disabled={!copied} onClick={paste}><ClipboardPaste /></button>
      <button className="icon" aria-label="Align left" title="Align left" disabled={selected.length < 2} onClick={() => align('x')}><AlignHorizontalJustifyStart /></button>
      <button className="icon" aria-label="Align top" title="Align top" disabled={selected.length < 2} onClick={() => align('y')}><AlignVerticalJustifyStart /></button>
      <button className="icon danger" aria-label="Remove selection" title="Remove selection" disabled={!card && !selectedEdge} onClick={remove}><Trash2 /></button>
      <button className="icon" aria-label="Snap to grid" title="Snap to 20px grid" aria-pressed={snap} onClick={() => setSnap(!snap)}><Grid3X3 /></button>
      <button className="icon" aria-label="Card inspector" title="Card inspector" aria-pressed={inspector} onClick={() => setInspector(!inspector)}><PanelRight /></button>
    </div>
    <div className="board-surface" ref={surface} aria-label="Canvas board">
      <ReactFlow<CardNode> nodes={nodeList} edges={links} nodeTypes={nodeTypes} onNodesChange={onChanges}
        minZoom={.02} maxZoom={4} fitView fitViewOptions={{ padding: .2, maxZoom: 1 }}
        snapToGrid={snap} snapGrid={[20,20]} multiSelectionKeyCode={['Control','Meta','Shift']}
        deleteKeyCode={null} onlyRenderVisibleElements connectionMode={ConnectionMode.Loose} elevateNodesOnSelect={false}
        onConnect={link => connect(link.source, link.target, link.sourceHandle as Side, link.targetHandle as Side)}
        onEdgeClick={(_, edge) => { setIds([]); setEdgeId(edge.id); setInspector(true); }}
        onPaneClick={() => select([])} onDoubleClick={event => {
          if ((event.target as Element).classList.contains('react-flow__pane')) add('text', flow.screenToFlowPosition({ x: event.clientX, y: event.clientY }));
        }} zoomOnDoubleClick={false}>
        <Background variant={BackgroundVariant.Dots} color="var(--edge)" gap={20} size={snap ? 2.2 : 1.5} />
        {!!nodes.length && <MiniMap<CardNode> pannable zoomable position="bottom-left" nodeColor={n => color(n.data.card.color) ?? '#8681af'} />}
        <Tools />
      </ReactFlow>
      {!nodes.length && <div className="board-placeholder"><Frame /><h2>Start your canvas</h2><p>Double-click anywhere to add a card, or choose a tool above.</p></div>}
      <small className="board-count">{hint || `${nodes.length} card${nodes.length === 1 ? '' : 's'} · ${edges.length} connection${edges.length === 1 ? '' : 's'}${selected.length > 1 ? ` · ${selected.length} selected` : ''}`}</small>
    </div>
    {inspector && <aside className="card-controls" key={card?.id ?? edgeId}>
      <div className="row"><strong>{selectedEdge ? 'Connection' : selected.length > 1 ? `${selected.length} cards` : 'Card details'}</strong>
        <button className="icon" aria-label="Hide details" onClick={() => setInspector(false)}><PanelRight /></button></div>
      {selectedEdge ? connectionFields(selectedEdge) : <>
        {!!nodes.length && <label>Selected card<select value={card?.id ?? ''} onChange={e => {
          const node = lookup.get(e.target.value)!; select([node.id]);
          flow.setCenter(node.x + node.width/2, node.y + node.height/2, { zoom: Math.min(flow.getZoom(),1) });
        }}>
          {!card && <option value="" disabled>Choose a card</option>}
          {nodes.map((node,i) => <option value={node.id} key={node.id}>{i+1}. {caption(node)}</option>)}
        </select></label>}
        {card ? <>
          <div className="swatches" role="group" aria-label="Card colors">
            {['Default','Red','Orange','Yellow','Green','Blue','Purple'].map((name,i) => <button key={name} aria-label={name} title={name}
              style={{ background: colors[i-1] ?? 'var(--surface)' }} aria-pressed={(card.color ?? '') === (i ? String(i) : '')}
              onClick={() => bulk(() => ({ color: i ? String(i) : undefined }))} />)}
            <input type="color" aria-label="Custom card color" value={color(card.color) ?? '#7453d4'} onChange={e => bulk(() => ({ color: e.target.value }))} />
          </div>
          {selected.length === 1 && <>
            {card.type === 'text' && <label>Card text<textarea rows={5} maxLength={65536} value={card.text ?? ''} onChange={e => edit({ text: e.target.value })} /></label>}
            {card.type === 'group' && <label>Group label<input maxLength={500} value={card.label ?? ''} onChange={e => edit({ label: e.target.value })} /></label>}
            {card.type === 'link' && <label>Link URL<input type="url" maxLength={2048} value={card.url ?? ''} onChange={e => edit({ url: e.target.value })} /></label>}
            {card.type === 'file' && (vault ? <label>Card file<select value={card.file ?? ''} onChange={e => edit({ file: e.target.value })}>
              {!paths.includes(card.file ?? '') && <option value={card.file ?? ''}>Missing: {card.file}</option>}
              {paths.map(path => <option key={path}>{path}</option>)}
            </select></label> : <small>Linked file contents are private to the owner.</small>)}
            <details><summary>Position &amp; size</summary><div className="geometry">{(['x','y','width','height'] as const).map(key => <label key={key}>{key}
              <input type="number" value={card[key]} onChange={e => edit({ [key]: key.length === 1 ? point(+e.target.value)
                : Math.min(20000, Math.max(1, Math.round(+e.target.value))) })} /></label>)}</div></details>
            {card.type !== 'group' && <details><summary>Lesson step</summary>
              <label>Step title<input maxLength={100} value={card.lessonTitle ?? ''} onChange={e => edit({ lessonTitle: e.target.value })} /></label>
              <label>Step description<textarea maxLength={1500} value={card.lessonDescription ?? ''} onChange={e => edit({ lessonDescription: e.target.value })} /></label>
              <label>Question<input maxLength={300} value={card.lessonQuestion ?? ''} onChange={e => edit({ lessonQuestion: e.target.value })} /></label>
              <label>Answer<textarea maxLength={650} value={card.lessonAnswer ?? ''} onChange={e => edit({ lessonAnswer: e.target.value })} /></label>
              <small>Enable authored lessons in Studio. File cards link to evidence.</small>
            </details>}
            <label>Connect to<select value={target} onChange={e => setTarget(e.target.value)}>
              <option value="">Choose another card</option>
              {nodes.map((node,i) => node !== card && <option key={node.id} value={node.id}>{i+1}. {caption(node)}</option>)}
            </select></label>
            <button className="secondary" disabled={!target || edges.length >= 1000} onClick={() => connect(card.id,target)}>Connect cards</button>
            {edges.filter(edge => edge.fromNode === card.id).map(connectionFields)}
          </>}
          <button className="plain danger" onClick={remove}>{selected.length > 1 ? 'Remove cards' : 'Remove card'}</button>
        </> : <p>Select a card or connection to edit it.</p>}
        <small>Drag from a dot to connect cards. Shift-drag to select several. Double-click a text card to write.</small>
      </>}
    </aside>}
  </div>;
}

export default function CanvasBoard(props: BoardProps) {
  return <ReactFlowProvider><BoardView {...props} /></ReactFlowProvider>;
}
