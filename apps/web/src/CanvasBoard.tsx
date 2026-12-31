import { memo, useEffect, useId, useMemo, useRef, useState, type CSSProperties } from 'react';
import {attachment,mediaPath} from '../../vault-paths.mjs';
import {
  Background, BackgroundVariant, ConnectionMode, Handle, BaseEdge, type EdgeProps, MiniMap, NodeResizer, Position,
  ReactFlow, ReactFlowProvider, useReactFlow, useViewport, type Node, type NodeChange, type NodeProps,
} from '@xyflow/react';
import { AlignHorizontalJustifyStart, AlignVerticalJustifyStart, ClipboardPaste, Copy, Grid3X3, Magnet, Ellipsis, Lock,
  Maximize, Minus, PanelRight, Plus, Trash2, Library, Presentation, Search, Eye, Download, LayoutTemplate, FileText,
  X, Group, CopyPlus, ArrowRightLeft, Hand, File, PenLine, Keyboard, Link2 } from 'lucide-react';
import '@xyflow/react/dist/style.css';
import { edgeLanes, edgePath } from '../reader/edge-path.js';
import { Article } from './Reader';
import { MediaPreview } from './MediaPreview';
import { mediaUrl, type Vault } from './api';
import DesignTools, { ComponentFields, ProtocolFields, dragType, type Insert, type Tab } from './design/DesignTools';
import { analysis, component, describe, graph, layout, checked } from './design/model';
import { SYSTEM_EDGE_TYPES, SYSTEM_NODE_TYPES, SystemNodeDataSchema } from './design/upstream/types';
import { getMinimapColor } from './design/upstream/minimap';
import { caption, color, colors, dimension, minimum, point, uid, type Board, type Card, type Link, type Side } from './canvasModel';
import { ActionMenu, CanvasIllustration, CardDock, HistoryTools, components, cardIcons, fitPadding, type Action, type Point } from './CanvasChrome';

type BoardProps = {
  viewKey: string;
  board: Board; update: (board: Board, group?: string) => void; vault?: Vault; endpoint: string;
  undo?: () => void; redo?: () => void; paths: string[]; openNote?: (id: string) => void;
  convert?: (card: Card) => void;
};
type CardNode = Node<{
  card: Card; vault?: Vault; endpoint: string; editText: (text: string) => void; openNote?: (id: string) => void; frozen?: boolean;
  metric?:string; warning?:string; menu?:(at:Point)=>void;
}, 'card'>;

function excerpt(text: string, subpath = '') {
  if (!subpath) return text;
  const key = subpath.replace(/^#/,'').trim().toLowerCase();
  if (key.startsWith('^')) return text.split(/\n\s*\n/).find(p=>p.trimEnd().toLowerCase().endsWith(key)) ?? 'Block unavailable';
  const lines = text.split('\n');
  const start = lines.findIndex(l=>/^#+\s/.test(l) && l.replace(/^#+\s+/,'').trim().toLowerCase()===key);
  if (start<0) return 'Heading unavailable';
  const level = lines[start].match(/^#+/)![0].length;
  const end = lines.findIndex((l,i)=>i>start && (l.match(/^#+(?=\s)/)?.[0].length ?? Infinity)<=level);
  return lines.slice(start,end<0?undefined:end).join('\n');
}
function resolvedFile(media:{name:string;path?:string}[],ref?:string) {
  const match=attachment(media,ref);
  return match?mediaPath(match):ref??'';
}
const Contents = memo(function Contents({ card, vault, endpoint, openNote }: Omit<CardNode['data'], 'editText'>) {
  const note = card.type === 'text' ? { id: card.id, path: '', text: card.text ?? '' }
    : card.type === 'file' && vault?.notes.find(item => item.path === card.file);
  if (note) return <Article note={{ ...note, text: excerpt(note.text,card.subpath).slice(0, 12000) }} notes={vault?.notes ?? []}
    media={vault?.media} endpoint={endpoint} open={id => openNote?.(id)} />;
  const file = card.type === 'file' && vault && attachment(vault.media,card.file);
  if (file) return <div className="nodrag"><MediaPreview endpoint={endpoint} file={file} fragment={card.subpath} /></div>;
  if (card.type === 'link' && /^https?:\/\/\S+$/i.test(card.url ?? '')) {
    return <a className="nodrag" href={card.url} rel="noopener noreferrer" target="_blank">{card.url}</a>;
  }
  return <span>{caption(card)}</span>;
}, (a,b) => a.vault === b.vault && a.card.type === b.card.type && a.card.text === b.card.text &&
  a.card.file === b.card.file && a.card.url === b.card.url && a.card.label === b.card.label && a.card.subpath === b.card.subpath);

function CanvasCard({ data, selected }: NodeProps<CardNode>) {
  const { card, vault, endpoint, openNote, editText } = data;
  const [editing, setEditing] = useState(false);
  const bg = card.type==='group' && vault && attachment(vault.media.filter(m=>m.mime.startsWith('image/')),card.background);
  const design = component(card);
  const Icon = design ? components[design.nodeType] : card.type==='file'?FileText:cardIcons[card.type];
  const title = design?.nodeType.replaceAll('-',' ') ?? (card.type==='file'?card.file:card.type==='group'?card.label:card.type==='text'?'Markdown':'Link');
  return <div className={`board-card ${card.type}`} style={{ '--card-color': color(card.color) ?? 'var(--edge)',
    backgroundImage:bg?`url("${mediaUrl(endpoint,bg)}")`:undefined, backgroundSize:'cover' } as CSSProperties}
    onDoubleClick={() => !data.frozen && card.type === 'text' && setEditing(true)}>
    <NodeResizer isVisible={selected && !data.frozen} minWidth={minimum.width} minHeight={minimum.height} maxWidth={20000} maxHeight={20000} color="var(--accent)" />
    <div className="card-title"><Icon /><span title={title}>{title}</span>{card.locked===true && <Lock aria-label="Locked" />}
      {data.menu && <button className="nodrag nopan icon" title="Card actions" aria-label="Card actions" onDoubleClick={e=>e.stopPropagation()}
        onClick={e=>{e.stopPropagation(); const box=e.currentTarget.getBoundingClientRect();data.menu?.({x:box.left,y:box.bottom});}}><Ellipsis /></button>}
    </div>
    {data.warning && <small className="design-warning" title={data.warning}>⚠ {data.warning}</small>}
    {data.metric && <small className="design-metric" title={data.metric}>{data.metric}</small>}
    {card.type !== 'group' && <div className="card-body nowheel">
      {editing && !data.frozen ? <textarea className="nodrag" autoFocus aria-label="Inline Markdown" maxLength={65536}
        onFocus={event=>{if(card.text==='New card')event.target.select();}}
        onKeyDown={event => { if (event.key === 'Escape') { event.stopPropagation(); setEditing(false); } }}
        value={card.text ?? ''} onChange={event => editText(event.target.value)} onBlur={() => setEditing(false)} />
        : design && card.text===describe(design) ? <div className="architecture-summary">
          <strong>{design.label}</strong>
          {design.description && <p>{design.description}</p>}
          <div>{design.techStack.filter(Boolean).map((s,i)=><span key={i}>{s}</span>)}</div>
        </div> : <Contents card={card} vault={vault} endpoint={endpoint} openNote={openNote} />}
    </div>}
    {Object.values(Position).map(side => <Handle key={side} id={side} type="source" position={side} aria-label={`Connect ${side}`} />)}
  </div>;
}
const nodeTypes = { card: CanvasCard };
function Connection({data,style,label,labelStyle,labelBgStyle}:EdgeProps) {
  const id=useId();
  const {d,x,y,start,end}=data as ReturnType<typeof edgePath>&{start:boolean;end:boolean};
  return <>
    <defs><marker id={id} viewBox="0 0 10 10" markerUnits="userSpaceOnUse" refX="10" refY="5"
      markerWidth="13" markerHeight="13" orient="auto-start-reverse">
      <path d="M0 0 10 5 0 10Z" fill={style?.stroke}/>
    </marker></defs>
    <BaseEdge path={d} style={style} label={label} labelX={x} labelY={y} labelStyle={labelStyle}
      labelBgStyle={labelBgStyle} labelBgBorderRadius={5} interactionWidth={22}
      markerStart={start?`url(#${id})`:undefined} markerEnd={end?`url(#${id})`:undefined}/>
  </>;
}
const edgeTypes={connection:Connection};
function displayName(card:Card) {
  if (card.type!=='text') return caption(card);
  return component(card)?.label || caption(card).split('\n').find(line=>line.trim())?.replace(/^[#>\s]+|[*_`]/g,'') || card.type;
}

const motion = () => matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 185;
function Tools({fit}:{fit:()=>void}) {
  const flow = useReactFlow();
  const { zoom } = useViewport();
  return <div className="zoom-tools canvas-float">
    <button className="icon" aria-label="Zoom out" onClick={() => flow.zoomOut({duration:motion()})}><Minus /></button>
    <button className="plain" title="Actual size" onClick={() => flow.zoomTo(1,{duration:motion()})}>{Math.round(zoom*100)}%</button>
    <button className="icon" aria-label="Zoom in" onClick={() => flow.zoomIn({duration:motion()})}><Plus /></button>
    <button className="icon" aria-label="Fit board" title="Fit board" onClick={fit}><Maximize /></button>
  </div>;
}

type Menu = { at: Point; screen: Point; palette?: boolean; files?:boolean; autoPlace?:boolean; from?: { id:string; side:Side } };
function BoardView({ board, viewKey, update: save, paths, vault, endpoint, undo, redo, openNote, convert }: BoardProps) {
  const { nodes, edges } = board;
  const [ids, setIds] = useState<string[]>([]);
  const [edgeId, setEdgeId] = useState('');
  const [target, setTarget] = useState('');
  const [snap, setSnap] = useState(false);
  const [inspector, setInspector] = useState(false);
  const flow = useReactFlow<CardNode>();
  const surface = useRef<HTMLDivElement>(null);
  const padding=()=>fitPadding(surface.current?.clientWidth ?? innerWidth,surface.current?.clientHeight ?? innerHeight-58);
  const fit=()=>void flow.fitView({padding:padding(),maxZoom:1,duration:motion()});
  const [viewport] = useState(() => {
    try {
      const v = JSON.parse(sessionStorage.getItem(viewKey) ?? 'null');
      if (nodes.length && v && v.screenWidth===innerWidth && v.screenHeight===innerHeight &&
          [v.x,v.y,v.zoom].every(Number.isFinite) && v.zoom >= .02 && v.zoom <= 4 &&
          nodes.some(n=>(n.x+n.width)*v.zoom+v.x>0 && n.x*v.zoom+v.x<innerWidth &&
            (n.y+n.height)*v.zoom+v.y>0 && n.y*v.zoom+v.y<innerHeight))
        return { x:Number(v.x), y:Number(v.y), zoom:Number(v.zoom) };
    } catch { /* Storage may be disabled. */ }
  });
  // Keep the same point in view when side panels change the available width.
  useEffect(()=>{
    const el=surface.current!;
    let width=el.clientWidth, height=el.clientHeight;
    const observer=new ResizeObserver(()=>{
      const dx=el.clientWidth-width,dy=el.clientHeight-height;
      width=el.clientWidth;height=el.clientHeight;
      if (!(dx || dy) || !flow.viewportInitialized) return;
      const {x,y,zoom}=flow.getViewport();
      void flow.setViewport({x:x+dx/2,y:y+dy/2,zoom});
    });
    observer.observe(el);
    return ()=>observer.disconnect();
  },[flow]);
  const clipboard = useRef<Board | null>(null);
  const [copied, setCopied] = useState(false);
  const [hint, setHint] = useState('');
  const [tab, setTab] = useState<Tab>();
  const [view, setView] = useState(false);
  const [pan, setPan] = useState(false);
  const [step, setStep] = useState(-1);
  const [menu, setMenu] = useState<Menu>();
  const [query, setQuery] = useState('');
  const [magnet, setMagnet] = useState(false);
  const [minimap, setMinimap] = useState(true);
  const [animated, setAnimated] = useState(false);
  const [checks, setChecks] = useState(true);
  const report=useMemo(()=>checks && nodes.some(n=>n.architecture)?analysis(graph(board)):undefined,[checks,board]);
  const [guide, setGuide] = useState<Partial<Point>>({});
  const timer = useRef<number>(0);
  const connected = useRef<string>('');
  const presenting = step>=0;
  const readonly = presenting || view;
  const slides = nodes.filter(n=>n.type!=='group');
  const slide = slides[step];
  const update: BoardProps['update'] = (next,group)=>{ if (!readonly) save(next,group); };
  const lookup = useMemo(()=>new Map(nodes.map(node => [node.id, node])),[nodes]);
  const lanes=useMemo(()=>edgeLanes(edges),[edges]);
  const routes=useMemo(()=>edges.map(edge=>edgePath(lookup.get(edge.fromNode)!,lookup.get(edge.toNode)!,edge,lanes.get(edge.id))),
    [edges,lookup,lanes]);
  const selected = nodes.filter(node => ids.includes(node.id));
  const card = lookup.get(ids.at(-1) ?? '') ?? selected[0];
  const selectedEdge = edges.find(edge => edge.id === edgeId);
  function select(next: string[]) { setIds(next); setTarget(''); setEdgeId(''); setHint(''); }
  const edit = (patch: Partial<Card>, id = card.id) =>
    update({ ...board, nodes: nodes.map(item => item.id === id && !item.locked ? { ...item, ...patch } : item) }, `edit:${id}:${Object.keys(patch)[0]}`);
  const bulk = (change: (node: Card) => Partial<Card>) =>
    update({ ...board, nodes: nodes.map(node => ids.includes(node.id) && !node.locked ? { ...node, ...change(node) } : node) });
  const grid = (n: number) => point(snap ? Math.round(n / 20) * 20 : n);
  function add(type: Card['type'], at?: Point, entry?: Insert, from?: Menu['from']) {
    if (readonly) return;
    if (nodes.length >= 500) return setHint('The board is limited to 500 cards.');
    setPan(false);
    const bounds = surface.current!.getBoundingClientRect();
    const center = at ?? flow.screenToFlowPosition({ x: bounds.left + bounds.width/2, y: bounds.top + bounds.height/2 });
    if (type==='file' && !entry && paths.length>1) {
      setQuery('');setMenu({at:center,screen:flow.flowToScreenPosition(center),files:true,autoPlace:!at,palette:true,from});
      return;
    }
    const width = type === 'group' ? 560 : 260, height = type === 'group' ? 380 : 170;
    let x = center.x - width/2, y = center.y - height/2;
    if (!at && card && type!=='group') {
      const next = flow.flowToScreenPosition({ x: card.x + card.width + width + 60, y: card.y });
      const beside=next.x < bounds.right-16 && next.x > bounds.left && next.y > bounds.top && next.y < bounds.bottom;
      x = beside ? card.x+card.width+60 : card.x;
      y = beside ? card.y : card.y+card.height+60;
      for (const other of nodes.filter(n=>n.type!=='group').sort((a,b)=>a.y-b.y)) {
        if (other.x<x+width && x<other.x+other.width && other.y<y+height && y<other.y+other.height) y=other.y+other.height+60;
      }
    }
    for (let i = 0; i < 6 && nodes.some(n => Math.abs(n.x-x) < 20 && Math.abs(n.y-y) < 20); i++) { x += 40; y += 40; }
    const item: Card = { id: uid(), type, width, height, x: grid(x), y: grid(y) };
    if (type === 'text') item.text = 'New card';
    if (type === 'file') item.file = paths[0];
    if (type === 'group') item.label = 'Group';
    if (type === 'link') item.url = 'https://';
    if (entry && 'file' in entry) {
      if (!paths.includes(entry.file)) return;
      item.file = entry.file;
    } else if (entry) {
      const data = SystemNodeDataSchema.safeParse(entry.architecture).data;
      if (!data) return;
      item.architecture=data; item.text=describe(data);
      item.color=getMinimapColor({id:item.id,type:'system',position:item,data});
    }
    if (from && (edges.length>=1000 || !lookup.has(from.id))) return setHint('Cannot add this connection.');
    const links = from ? [...edges, { id:uid(), fromNode:from.id, toNode:item.id, fromSide:from.side,
      toSide:({right:'left',left:'right',top:'bottom',bottom:'top'} as const)[from.side] }] : edges;
    update({ ...board, nodes: [...nodes, item], edges: links });
    select([item.id]);
    const write=type==='text' && !entry;
    if (innerWidth<=1050) setTab(undefined);
    if (innerWidth>760 || type==='link' || type==='group' || write) setInspector(true);
    requestAnimationFrame(()=>{
      if (!surface.current) return;
      const rect=surface.current.getBoundingClientRect();
      const position=flow.flowToScreenPosition(item);
      const z=flow.getZoom();
      if (position.x<rect.left+12 || position.x+width*z>rect.right-12 ||
          position.y<rect.top+76 || position.y+height*z>rect.bottom-parseFloat(padding().bottom)) {
        void flow.setCenter(item.x+width/2,item.y+height/2,{zoom:Math.min(z,(rect.width-36)/width)});
      }
      const field=write?'textarea':type==='link'?'input[type=url]':type==='group'?'input:not([type=color])':null;
      if (field) document.querySelector<HTMLElement>(`.inspector-panel ${field}`)?.focus();
    });
  }
  function connect(fromNode: string, toNode: string, fromSide: Side = 'right', toSide: Side = 'left') {
    if (!lookup.has(fromNode) || !lookup.has(toNode)) return;
    if (edges.length >= 1000) return setHint('The board is limited to 1,000 connections.');
    const link: Link = { id: uid(), fromNode, toNode, fromSide, toSide, toEnd: 'arrow' };
    if (component(lookup.get(fromNode)!) && component(lookup.get(toNode)!)) connected.current=link.id;
    update({ ...board, edges: [...edges,link] });
    select([fromNode]);
  }
  function remove() {
    if (selected.some(n=>n.locked)) return setHint('Unlock the selection first.');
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
  function paste(at?: Point) {
    const clippings = clipboard.current;
    if (!clippings) return;
    if (clippings.nodes.length + nodes.length > 500 || clippings.edges.length + edges.length > 1000) {
      setHint('Pasting would exceed the board size limit.'); return;
    }
    const keys = new Map(clippings.nodes.map(node => [node.id, uid()]));
    const dx = at ? at.x-Math.min(...clippings.nodes.map(n=>n.x)) : 40;
    const dy = at ? at.y-Math.min(...clippings.nodes.map(n=>n.y)) : 40;
    const items = clippings.nodes.map(node => ({ ...node, id: keys.get(node.id)!, x: point(node.x+dx), y: point(node.y+dy) }));
    const links = clippings.edges.map(edge => ({ ...edge, id: uid(), fromNode: keys.get(edge.fromNode)!, toNode: keys.get(edge.toNode)! }));
    clipboard.current = { nodes: items, edges: links };
    update({ ...board, nodes: [...nodes,...items], edges: [...edges,...links] });
    select(items.map(item => item.id));
  }
  function align(axis: 'x' | 'y') {
    const min = Math.min(...selected.map(node => node[axis]));
    bulk(() => ({ [axis]: min }));
  }
  function distribute(axis:'x'|'y') {
    const list = [...selected].sort((a,b)=>a[axis]-b[axis]);
    const size = axis==='x'?'width':'height';
    let start = list[0][axis];
    const gap = (list.at(-1)![axis]-start-list.slice(0,-1).reduce((s,n)=>s+n[size],0))/(list.length-1);
    const positions = new Map(list.map(n=>{
      const value=point(start); start+=n[size]+gap; return [n.id,value];
    }));
    bulk(n=>({[axis]:positions.get(n.id)}));
  }
  function group() {
    if (!selected.length || nodes.length>=500) return;
    const x=Math.min(...selected.map(n=>n.x))-28, y=Math.min(...selected.map(n=>n.y))-52;
    const width=Math.max(...selected.map(n=>n.x+n.width))+28-x, height=Math.max(...selected.map(n=>n.y+n.height))+28-y;
    if (width>20000 || height>20000 || x < -1000000 || y < -1000000) return setHint('Selection is too large to group.');
    const id=uid();
    update({...board,nodes:[{id,type:'group',label:'Group',x,y,width,height},...nodes]}); select([id]);
  }
  function reverse(edge: Link) {
    update({...board,edges:edges.map(e=>e===edge?{...e,fromNode:e.toNode,toNode:e.fromNode,fromSide:e.toSide,toSide:e.fromSide,
      ...(e.vaultMeta && {vaultMeta:{...e.vaultMeta,fromOffset:e.vaultMeta.toOffset,toOffset:e.vaultMeta.fromOffset}})}:e)});
  }
  function setProtocol(edge:Link,edgeType:typeof SYSTEM_EDGE_TYPES[number]) {
    const label = !edge.label || edge.label===edge.protocol?.edgeType ? edgeType : edge.label;
    update({...board,edges:edges.map(e=>e===edge?{...e,label,protocol:{...e.protocol,edgeType}}:e)});
  }
  function zoom(items: Card[]) {
    if (items.length) void flow.fitView({nodes:items,padding:padding(),maxZoom:1.6,duration:matchMedia('(prefers-reduced-motion: reduce)').matches?0:220});
  }
  function focus(id:string) {
    if (innerWidth<=760) { setInspector(false);setTab(undefined); }
    select([id]); zoom(nodes.filter(n=>n.id===id));
  }
  const beforePresentation=useRef<ReturnType<typeof flow.getViewport> | null>(null);
  useEffect(()=>{
    if (slide) {
      beforePresentation.current ??= flow.getViewport();
      zoom([slide]);
    }
    else if (presenting) setStep(slides.length-1);
    else if (beforePresentation.current) {
      void flow.setViewport(beforePresentation.current);
      beforePresentation.current=null;
    }
  },[step,slide?.id,slides.length]);
  function apply(next: Board) {
    try {
      update(checked(next)); select([]); setTab(undefined); setInspector(false);
      requestAnimationFrame(fit);
    } catch { setHint('Diagram exceeds Canvas limits.'); }
  }
  function show(screen: Point, palette=false, from?:Menu['from']) {
    if (readonly) return;
    setQuery(''); setMenu({ screen, palette, from, at:flow.screenToFlowPosition(screen) });
  }
  function context(screen:Point, node?:string, edge?:string, multi=false) {
    if (readonly) return;
    if (node && !ids.includes(node)) select([node]);
    else if (!node && !multi) { select([]); setEdgeId(edge ?? ''); }
    show(screen);
  }
  function commands() {
    const bounds = surface.current!.getBoundingClientRect();
    show({x:bounds.left+bounds.width/2,y:bounds.top+bounds.height/2},true);
  }
  function inspect() { setTab(undefined); setInspector(true); }
  function reorder(front:boolean) {
    const others=nodes.filter(n=>!ids.includes(n.id));
    update({...board,nodes:front?[...others,...selected]:[...selected,...others]});
  }
  const linked = vault?.notes.find(n=>n.path===card?.file);
  const actions: Action[] = [];
  if (menu?.files) {
    for (const path of paths) actions.push([path,()=>add('file',menu.autoPlace?undefined:menu.at,{file:path},menu.from),/\.sdocx$/i.test(path)?PenLine:/\.md$/i.test(path)?FileText:File]);
  } else if (menu) {
    if (selectedEdge && !menu.from) {
      actions.push(['Edit connection',inspect],['Reverse direction',()=>reverse(selectedEdge)],
        ['Follow connection',()=>focus(selectedEdge.toNode)],['Remove connection',remove]);
      for (const protocol of SYSTEM_EDGE_TYPES) actions.push([`Protocol: ${protocol}`,()=>setProtocol(selectedEdge,protocol)]);
    }
    if (card && !menu.from) {
      if (linked && openNote) actions.push(['Open note',()=>openNote(linked.id)]);
      if (card.type==='text' && convert && !card.locked) actions.push(['Convert to Markdown file',()=>convert(card)]);
      actions.push([card.type==='file'?'Swap file or narrow preview':card.type==='group'?'Rename or set background':'Edit card', ()=>{
        inspect();
        requestAnimationFrame(()=>document.querySelector<HTMLElement>('.card-controls:not(.design-tools) .swatches ~ label :is(textarea,input,select)')?.focus());
      }],['Zoom to selection',()=>zoom(selected)],['Copy',copy],['Duplicate',()=>{copy();paste();}],
        ['Bring to front',()=>reorder(true)],['Send to back',()=>reorder(false)]);
      const lock = !selected.every(n=>n.locked);
      actions.push([lock?'Lock':'Unlock',()=>update({...board,nodes:nodes.map(n=>ids.includes(n.id)?{...n,locked:lock}:n)})]);
      if (selected.length>1) actions.push(['Group selection',group],['Align left',()=>align('x')],['Align top',()=>align('y')],
        ['Distribute horizontally',()=>distribute('x')],['Distribute vertically',()=>distribute('y')]);
      actions.push([card.type==='group' && selected.length===1?'Ungroup':'Delete',remove]);
    }
    if (menu.palette || (!card && !selectedEdge) || menu.from) {
      actions.push(['Add Markdown',()=>add('text',menu.at,undefined,menu.from)],['Add link',()=>add('link',menu.at,undefined,menu.from)]);
      if (paths.length) actions.push(['Add vault file',()=>add('file',menu.at,undefined,menu.from)]);
      if (!menu.from) {
        actions.push(['Add group',()=>add('group',menu.at)],['Components and templates',()=>setTab('Library')],
          ['Select all',()=>select(nodes.map(n=>n.id))],['Auto-layout',()=>apply(layout(board,'TB'))],
          ['Design checks',()=>setTab('Checks')],['Practice',()=>setTab('Practice')],['Import',()=>setTab('Import')],['Export',()=>setTab('Export')],
          ['Read only',()=>setView(true)],['Snap to grid',()=>setSnap(!snap)],['Alignment guides',()=>{setSnap(false);setMagnet(!magnet);},Magnet]);
        if (slides.length) actions.push(['Present',()=>setStep(0),Presentation]);
        actions.push([minimap?'Hide minimap':'Show minimap',()=>setMinimap(!minimap)],
          [animated?'Stop animations':'Animate connections',()=>setAnimated(!animated)],
          [checks?'Hide card checks':'Show card checks',()=>setChecks(!checks)],
          ['Keyboard shortcuts',()=>setTab('Shortcuts')]);
        if (copied) actions.push(['Paste',()=>paste(menu.at)]);
      }
      if (menu.palette || query || menu.from) for (const path of paths) actions.push([`Add ${path}`,()=>add('file',menu.at,{file:path},menu.from),FileText]);
      for (const nodeType of SYSTEM_NODE_TYPES) {
        if (nodeType==='group') continue;
        const label=nodeType.replaceAll('-',' ');
        if (menu.palette || query || menu.from) actions.push([`Add ${label}`,()=>add('text',menu.at,{architecture:{nodeType,label,techStack:[]}},menu.from),components[nodeType]]);
      }
      if (menu.palette) for (const node of nodes) actions.push([`Go to ${displayName(node)}`,()=>focus(node.id)]);
    }
  }
  useEffect(()=>{
    const close=(e:PointerEvent)=>{ if (!(e.target as Element)?.closest('.canvas-menu,.canvas-scrim')) setMenu(undefined); };
    window.addEventListener('pointerdown',close);
    return ()=>{window.removeEventListener('pointerdown',close);window.clearTimeout(timer.current);};
  },[]);
  useEffect(() => {
    function keys(event: KeyboardEvent) {
      if (menu) { if (event.key==='Escape') setMenu(undefined);return; }
      if (document.querySelector('.file-tools')) return;
      if (!readonly && tab && event.key==='Escape' && !document.querySelector('dialog[open]')) {setTab(undefined);return;}
      if (event.key==='Escape' && (event.target as Element)?.closest('.inspector-panel')) {setInspector(false);return;}
      if (document.querySelector('dialog[open],.resource-editor[inert]') || (event.target as Element)?.closest('textarea,input,select,[contenteditable=true]') || event.altKey) return;
      const key = event.key.toLowerCase();
      const mod = event.metaKey || event.ctrlKey;
      if (readonly) {
        if (key==='escape') {setView(false);setStep(-1);}
        if (presenting && key==='arrowright' && step+1<slides.length) setStep(step+1);
        if (presenting && key==='arrowleft' && step>0) setStep(step-1);
        return;
      }
      if (mod && key==='k') commands();
      else if (!mod && (key==='h' || key==='v')) setPan(key==='h');
      else if (!mod && key==='?') setTab('Shortcuts');
      else if (!mod && key==='/') setTab(tab?undefined:'Library');
      else if (!mod && key==='p' && slides.length) setStep(0);
      else if (event.shiftKey && key==='r' && selectedEdge) reverse(selectedEdge);
      else if (mod && key==='g') group();
      else if (!mod && key==='f') zoom(selected.length?selected:nodes);
      else if (mod && key === 'c' && selected.length) copy();
      else if (mod && key === 'v' && clipboard.current) paste();
      else if (mod && key === 'd') { copy(); if (selected.length) paste(); }
      else if (mod && key === 'a') select(nodes.map(node => node.id));
      else if (mod && key === 'z') (event.shiftKey ? redo : undo)?.();
      else if (mod && key === 'y') redo?.();
      else if (!mod && ['backspace','delete'].includes(key)) remove();
      else if (!mod && key==='escape') { setPan(false);select([]);if (innerWidth<=760) setInspector(false); }
      else return;
      event.preventDefault();
    }
    window.addEventListener('keydown', keys);
    return () => window.removeEventListener('keydown', keys);
  });
  function onChanges(changes: NodeChange<CardNode>[]) {
    if (readonly) return;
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
      if ('id' in change && lookup.get(change.id)?.locked) continue;
      if (change.type === 'position' && change.position) {
        let { x,y } = change.position;
        const item=lookup.get(change.id);
        if (item && magnet && !snap && selected.length<2) {
          const lines: Partial<Point>={};
          for (const n of nodes) {
            if (item===n) continue;
            if (Math.abs(n.x-x)*flow.getZoom()<6) lines.x=x=n.x;
            if (Math.abs(n.y-y)*flow.getZoom()<6) lines.y=y=n.y;
          }
          setGuide(change.dragging?lines:{});
        }
        patches.set(change.id, { ...patches.get(change.id), x: point(x), y: point(y) });
      }
      if (change.type === 'dimensions' && change.setAttributes && change.dimensions) {
        const { width, height } = change.dimensions;
        if (Number.isFinite(width) && Number.isFinite(height))
          patches.set(change.id, { ...patches.get(change.id), width: dimension('width',width), height: dimension('height',height) });
      }
    }
    if (!patches.size) return;
    for (const [id, patch] of patches) {
      const group = lookup.get(id);
      if (group?.type !== 'group' || patch.width || patch.x === undefined || patch.y === undefined) continue;
      for (const node of nodes) {
        if (!node.locked && !patches.has(node.id) && node.x >= group.x && node.y >= group.y &&
          node.x + node.width <= group.x + group.width && node.y + node.height <= group.y + group.height) {
          patches.set(node.id, { x: point(node.x + patch.x - group.x), y: point(node.y + patch.y - group.y) });
        }
      }
    }
    update({ ...board, nodes: nodes.map(node => patches.has(node.id) ? { ...node, ...patches.get(node.id) } : node) }, 'geometry');
  }
  function connectionFields(edge: Link) {
    const change = (patch: Partial<Link>) => update({ ...board, edges: edges.map(item => item === edge ? { ...item, ...patch } : item) }, `link:${edge.id}`);
    return <fieldset key={edge.id}><legend>→ {displayName(lookup.get(edge.toNode)!)}</legend>
      <label>Connection label<input maxLength={1000} value={edge.label ?? ''} onChange={e => change({ label: e.target.value })} /></label>
      <ProtocolFields edge={edge} edit={change} />
      <label>Connection color<input type="color" value={color(edge.color) ?? '#7453d4'} onChange={e=>change({color:e.target.value})} /></label>
      <button className="secondary" onClick={()=>reverse(edge)}>Reverse direction</button>
      <label>Arrow<select value={edge.fromEnd==='arrow'?(edge.toEnd==='none'?'start':'both'):edge.toEnd==='none'?'none':'end'}
        onChange={e => change({ fromEnd: ['both','start'].includes(e.target.value) ? 'arrow' : 'none', toEnd: ['none','start'].includes(e.target.value) ? 'none' : 'arrow' })}>
        <option value="end">Forward</option><option value="start">Backward</option><option value="both">Both directions</option><option value="none">No arrow</option>
      </select></label>
      <label>Line routing<select value={edge.vaultRoute??'curve'} onChange={e=>change({vaultRoute:e.target.value as Link['vaultRoute']})}>
        <option value="curve">Smooth</option><option value="straight">Straight when facing</option><option value="elbow">Right angles</option>
      </select></label>
      {(['from','to'] as const).map(key=><label key={key}>{key==='from'?'Start':'End'} position
        <input type="range" min={8} max={92} value={Math.round((Number.isFinite(edge.vaultMeta?.[`${key}Offset`])?edge.vaultMeta![`${key}Offset`]!:.5)*100)}
          onChange={e=>change({vaultMeta:{...edge.vaultMeta,[`${key}Offset`]:Number(e.target.value)/100}})}/></label>)}
      <label>Optional branch choice<input maxLength={100} value={edge.lessonBranch ?? ''} onChange={e => change({ lessonBranch: e.target.value })} /></label>
      <button className="plain danger" onClick={() => {
        update({ ...board, edges: edges.filter(item => item !== edge) }); setEdgeId('');
      }}>Disconnect</button>
    </fieldset>;
  }
  const nodeList: CardNode[] = nodes.map(item => ({
    id: item.id, type: 'card', position: { x: item.x, y: item.y }, width: item.width, height: item.height,
    selected: ids.includes(item.id), zIndex: item.type === 'group' ? -1 : 1, ariaLabel: caption(item),
    draggable: !readonly && !item.locked && !pan, connectable: !readonly && !item.locked && !pan,
    style: {opacity:slide && item.id!==slide.id ? .25 : 1},
    data: { card: item, vault, endpoint, openNote, frozen:readonly || !!item.locked || pan, editText: text => edit({ text }, item.id),
      menu: readonly || pan ? undefined : at=>context(at,item.id),
      metric:report?.metrics.get(item.id),warning:report?.issues.find(i=>i.nodeId===item.id && i.severity==='warning')?.message },
  }));
  const links = edges.map((edge,i) => {
    const stroke = color(edge.color) ?? (edgeId === edge.id ? 'var(--accent)' : 'var(--muted)');
    const route=routes[i];
    return { id: edge.id, source: edge.fromNode, target: edge.toNode, sourceHandle: route.from, targetHandle: route.to,
      data:{...route,start:edge.fromEnd==='arrow',end:edge.toEnd!=='none'},
      type: 'connection', animated, selected: edge.id === edgeId, label: edge.label?.slice(0,100), labelStyle: { fill: 'var(--muted)' },
      labelBgStyle: { fill: 'var(--surface)' }, style: { stroke, strokeWidth: edge.id === edgeId ? 3 : 2 } };
  });
  const details = inspector && !readonly && !!nodes.length;
  const toggleTab = (next?:Tab)=>{
    if (next && innerWidth<=1050) setInspector(false);
    setTab(next);
  };
  const insert = (entry:Insert,at?:Point)=>{ add('file' in entry?'file':'text',at,entry); if (innerWidth<=760) setTab(undefined); };
  return <div className={`board-editor${details ? ' inspecting' : ''}${tab && !readonly?' with-library':''}${pan?' panning':''}${readonly?' viewing':''}`}>
    <div className="board-surface" ref={surface} aria-label="Canvas board"
      onDragOver={e=>{if(e.dataTransfer.types.includes(dragType))e.preventDefault();}}
      onDrop={e=>{
        e.preventDefault();
        if (readonly) return;
        try {
          const entry=JSON.parse(e.dataTransfer.getData(dragType));
          if (entry && typeof entry==='object') insert(entry,flow.screenToFlowPosition({x:e.clientX,y:e.clientY}));
        } catch { setHint('Choose a file or component from the library.'); }
      }}>
    <div className="board-tools">
      {readonly ? <>
        <div className="canvas-float">
        {presenting && <><button disabled={!step} onClick={()=>setStep(step-1)}>Previous</button>
          <small>{step+1} / {slides.length}</small><button disabled={step+1>=slides.length} onClick={()=>setStep(step+1)}>Next</button></>}
        <button onClick={()=>{setView(false);setStep(-1);}}>{presenting?'End presentation':'Resume editing'}</button>
        </div>
      </> : <>
      <div className="canvas-float">
        <button className="plain library-toggle" aria-label="Library" title="Canvas library (/)" aria-pressed={!!tab} onClick={()=>toggleTab(tab?undefined:'Library')}><Library />Library</button>
        <i />
        <button className="icon" aria-label="Commands" title="Search cards and commands (Ctrl+K)" onClick={commands}><Search /><kbd>Ctrl K</kbd></button>
      </div>
      <div className="canvas-float">
        <button className="icon optional-tool" aria-label="Snap to grid" title="Snap to 20px grid" aria-pressed={snap} onClick={() => setSnap(!snap)}><Grid3X3 /></button>
        <button className="icon optional-tool" aria-label="Guides" title="Snap to nearby card edges" disabled={snap} aria-pressed={magnet && !snap} onClick={()=>setMagnet(!magnet)}><Magnet /></button>
        <i className="optional-tool" />
        <button className="icon optional-tool" aria-label="Read only" title="Read only" onClick={()=>setView(true)}><Eye /></button>
        <button className="plain" aria-label="Present" title="Present (P)" disabled={!slides.length} onClick={()=>setStep(0)}><Presentation /><span>Present</span></button>
        <button className="icon" aria-label="Export diagram" title="Export diagram" onClick={()=>toggleTab('Export')}><Download /></button>
        <button className="icon" aria-label="Card inspector" title="Card inspector" disabled={!nodes.length} aria-pressed={details} onClick={() => {
          if(innerWidth<=1050)setTab(undefined);
          setInspector(!details);
        }}><PanelRight /></button>
      </div>
      </>}
    </div>
    <div className="board-flow"
      onPointerDownCapture={e=>{
        if (e.pointerType!=='touch' || pan || readonly) return;
        clearTimeout(timer.current);
        if (!e.isPrimary) return;
        const el=e.target as Element;
        if (el.closest('button,input,textarea,a,.react-flow__handle')) return;
        timer.current=window.setTimeout(()=>context({x:e.clientX,y:e.clientY},el.closest('.react-flow__node')?.getAttribute('data-id') ?? undefined,
          el.closest('.react-flow__edge')?.getAttribute('data-id') ?? undefined),550);
      }} onPointerMoveCapture={()=>clearTimeout(timer.current)} onPointerUpCapture={()=>clearTimeout(timer.current)}
      onPointerCancelCapture={()=>clearTimeout(timer.current)}>
      <ReactFlow<CardNode> nodes={nodeList} edges={links} nodeTypes={nodeTypes} edgeTypes={edgeTypes} onNodesChange={onChanges}
        minZoom={.02} maxZoom={4} fitView={!viewport} defaultViewport={viewport} fitViewOptions={{ padding:padding(), maxZoom:1 }}
        onMoveEnd={(_,v)=>{
          if (!presenting && nodes.length) {
            try { sessionStorage.setItem(viewKey,JSON.stringify({...v,screenWidth:innerWidth,screenHeight:innerHeight})); } catch { /* Optional. */ }
          }
        }}
        snapToGrid={snap} snapGrid={[20,20]} multiSelectionKeyCode={['Control','Meta','Shift']}
        deleteKeyCode={null} onlyRenderVisibleElements connectionMode={ConnectionMode.Loose} elevateNodesOnSelect={false}
        elementsSelectable={!readonly && !pan} edgesReconnectable={!readonly && !pan}
        selectionOnDrag={!readonly && !pan} panOnDrag={readonly || pan ? true : [1,2]}
        onNodeContextMenu={(e,n)=>{if((e.target as Element).closest('textarea,input'))return;e.preventDefault();context({x:e.clientX,y:e.clientY},n.id);}}
        onPaneContextMenu={e=>{e.preventDefault();context({x:e.clientX,y:e.clientY});}}
        onEdgeContextMenu={(e,l)=>{e.preventDefault();context({x:e.clientX,y:e.clientY},undefined,l.id);}}
        onSelectionContextMenu={e=>{e.preventDefault();context({x:e.clientX,y:e.clientY},undefined,undefined,true);}}
        onReconnect={(old,link)=>{
          update({...board,edges:edges.map(e=>e.id===old.id?{...e,fromNode:link.source,toNode:link.target,
            fromSide:link.sourceHandle as Side,toSide:link.targetHandle as Side}:e)});
        }}
        onConnectStart={()=>{connected.current='';}}
        onConnectEnd={(event,state)=>{
          const p='changedTouches' in event?event.changedTouches[0]:event;
          if (connected.current) {
            setIds([]);setEdgeId(connected.current);connected.current='';
            show({x:p.clientX,y:p.clientY}); return;
          }
          if (state.isValid || !state.fromNode || state.toNode) return;
          if (!document.elementFromPoint(p.clientX,p.clientY)?.classList.contains('react-flow__pane')) return;
          show({x:p.clientX,y:p.clientY},false,{id:state.fromNode.id,side:state.fromHandle?.id as Side});
        }}
        onConnect={link => connect(link.source, link.target, link.sourceHandle as Side, link.targetHandle as Side)}
        onEdgeClick={(_, edge) => { if (!readonly && !pan) {setIds([]); setEdgeId(edge.id); inspect();} }}
        onEdgeDoubleClick={(_,edge)=>{if(!readonly&&!pan){
          setIds([]);setEdgeId(edge.id);inspect();
          requestAnimationFrame(()=>document.querySelector<HTMLInputElement>('.inspector-panel fieldset input')?.select());
        }}}
        onPaneClick={() => {if(!pan) select([]);}} onDoubleClick={event => {
          if (!pan && (event.target as Element).classList.contains('react-flow__pane')) add('text', flow.screenToFlowPosition({ x: event.clientX, y: event.clientY }));
        }} zoomOnDoubleClick={false}>
        <Background variant={BackgroundVariant.Dots} color="var(--edge)" gap={20} size={snap ? 2.2 : 1.5} />
        {nodes.length>1 && minimap && !presenting && <MiniMap<CardNode> pannable zoomable position="bottom-left" style={{width:148,height:96}} nodeColor={n => color(n.data.card.color) ?? '#8681af'} />}
        <Tools fit={fit} />
      </ReactFlow>
      </div>
      {!readonly && <>
        <HistoryTools undo={undo} redo={redo} />
        <CardDock pan={pan} setPan={setPan} add={add} full={nodes.length>=500} files={!!paths.length} />
      </>}
      {guide.x!==undefined && <i className="snap-guide" style={{left:flow.getViewport().x+guide.x*flow.getZoom(),top:0,bottom:0,width:1}} />}
      {guide.y!==undefined && <i className="snap-guide" style={{top:flow.getViewport().y+guide.y*flow.getZoom(),left:0,right:0,height:1}} />}
      {!readonly && !pan && (selected.length>1 || selectedEdge || (card && !details)) && <div className="selection-tools canvas-float">
        {selected.length>1 && <>
          <button className="icon" title="Group selection" aria-label="Group selection" onClick={group}><Group /></button>
          <button className="icon" aria-label="Align left" title="Align left" onClick={() => align('x')}><AlignHorizontalJustifyStart /></button>
          <button className="icon" aria-label="Align top" title="Align top" onClick={() => align('y')}><AlignVerticalJustifyStart /></button><i />
        </>}
        {selectedEdge ? <>
          {!details && <button className="plain" onClick={inspect}><PenLine />Edit</button>}
          <button className="icon" title="Reverse direction" aria-label="Reverse connection" onClick={()=>reverse(selectedEdge)}><ArrowRightLeft /></button>
        </>
          : <>
            {selected.length===1 && <button className="plain" onClick={inspect}><PenLine />Edit</button>}
            <button className="icon" aria-label="Copy cards" title="Copy selection" onClick={copy}><Copy /></button>
            {copied && <button className="icon" aria-label="Paste cards" title="Paste cards" onClick={()=>paste()}><ClipboardPaste /></button>}
            <button className="icon" aria-label="Duplicate" title="Duplicate" onClick={()=>{copy();paste();}}><CopyPlus /></button>
          </>}
        <button className="icon danger" aria-label="Remove selection" title="Remove selection" onClick={remove}><Trash2 /></button>
        <button className="icon" aria-label="More actions" title="More actions" onClick={commands}><Ellipsis /></button>
      </div>}
      {slide && <div className="story"><strong>{slide.lessonTitle || component(slide)?.label || caption(slide)}</strong>
        <p>{slide.lessonDescription || component(slide)?.story}</p></div>}
      {!nodes.length && !readonly && <div className="board-placeholder">
        <CanvasIllustration /><h2>Start your canvas</h2>
        <p>Add a Markdown card or choose a template.<br />Drag between the dots on cards to connect them.</p>
        <div><button onClick={()=>add('text')}><Plus />Add a card</button>
          <button className="secondary" onClick={()=>toggleTab('Templates')}><LayoutTemplate />Templates</button></div>
      </div>}
      {pan && !readonly && <small className="pan-hint"><Hand />Drag to pan · Choose Select to edit</small>}
      <small className="board-count" role="status">{hint || `${nodes.length} card${nodes.length === 1 ? '' : 's'} · ${edges.length} connection${edges.length === 1 ? '' : 's'}${selected.length > 1 ? ` · ${selected.length} selected` : ''}`}</small>
    </div>
    {menu && <ActionMenu actions={actions} screen={menu.screen} palette={!!menu.palette} query={query} filter={setQuery}
      title={menu.files?'Choose a vault file…':menu.from?'Connect to new card…':menu.palette?'Find cards and commands…':'Search actions…'}
      chooseColor={card && !menu.files && !menu.from ? value=>bulk(()=>({color:value})):undefined}
      close={()=>setMenu(undefined)} />}
    {!readonly && (tab || details) && <div className="sheet-dismiss" onClick={()=>{setTab(undefined);setInspector(false);}} />}
    {!readonly && tab && <DesignTools board={board} paths={paths} tab={tab} setTab={toggleTab} apply={apply} focus={focus} insert={insert} />}
    {details && <aside className="card-controls inspector-panel" key={card?.id ?? edgeId} aria-label="Inspector">
      <div className="row panel-heading"><strong>{selectedEdge ? 'Connection' : selected.length > 1 ? `${selected.length} cards` : card?'Card details':'Board overview'}</strong>
        <button className="icon" aria-label="Hide details" title="Hide details" onClick={() => setInspector(false)}><X /></button></div>
      {selectedEdge ? connectionFields(selectedEdge) : <>
        {!!nodes.length && <label>Selected card<select value={card?.id ?? ''} onChange={e => {
          const node = lookup.get(e.target.value)!; select([node.id]);
          flow.setCenter(node.x + node.width/2, node.y + node.height/2, { zoom: Math.min(flow.getZoom(),1) });
        }}>
          {!card && <option value="" disabled>Choose a card</option>}
          {nodes.map((node,i) => <option value={node.id} key={node.id}>{i+1}. {displayName(node)}</option>)}
        </select></label>}
        {card ? <>
          {selected.some(n=>n.locked) && <button onClick={()=>update({...board,nodes:nodes.map(n=>ids.includes(n.id)?{...n,locked:false}:n)})}>Unlock selection</button>}
          <div className="swatches" role="group" aria-label="Card colors">
            {['Default','Red','Orange','Yellow','Green','Blue','Purple'].map((name,i) => <button key={name} aria-label={name} title={name}
              style={{ background: colors[i-1] ?? 'var(--surface)' }} aria-pressed={(card.color ?? '') === (i ? String(i) : '')}
              onClick={() => bulk(() => ({ color: i ? String(i) : undefined }))} />)}
            <input type="color" aria-label="Custom card color" value={color(card.color) ?? '#7453d4'} onChange={e => bulk(() => ({ color: e.target.value }))} />
          </div>
          {selected.length === 1 && <>
            {card.type === 'text' && !component(card) && <label>Card text<textarea rows={5} readOnly={!!card.locked} maxLength={65536} value={card.text ?? ''} onFocus={e=>{if(card.text==='New card') e.target.select();}} onChange={e => edit({ text: e.target.value })} /></label>}
            <ComponentFields card={card} edit={edit} />
            {component(card) && <details><summary>Markdown</summary><label>Card text<textarea rows={5} maxLength={65536} value={card.text ?? ''} onChange={e=>edit({text:e.target.value})} /></label></details>}
            {card.type==='group' && vault && <label>Background image<select value={resolvedFile(vault.media,card.background)} onChange={e=>edit({background:e.target.value || undefined})}>
              <option value="">None</option>{vault.media.filter(f=>f.mime.startsWith('image/')).map(f=><option key={f.id}>{mediaPath(f)}</option>)}</select></label>}
            {card.type === 'group' && <label>Group label<input maxLength={500} value={card.label ?? ''} onChange={e => edit({ label: e.target.value })} /></label>}
            {card.type === 'link' && <label>Link URL<input type="url" maxLength={2048} value={card.url ?? ''} onChange={e => edit({ url: e.target.value })} /></label>}
            {card.type==='file' && vault && <label>Heading, block or page<input value={card.subpath ?? ''} maxLength={240}
              placeholder="#Heading, #^block, #page=2" onChange={e=>edit({subpath:e.target.value || undefined})} /></label>}
            {card.type === 'file' && (vault ? <label>Card file<select value={resolvedFile(vault.media,card.file)} onChange={e => edit({ file: e.target.value,subpath:undefined })}>
              {!paths.includes(resolvedFile(vault.media,card.file)) && <option value={card.file ?? ''}>Missing: {card.file}</option>}
              {paths.map(path => <option key={path}>{path}</option>)}
            </select></label> : <small>Linked file contents are private to the owner.</small>)}
            <details><summary>Position &amp; size</summary><div className="geometry">{(['x','y','width','height'] as const).map(key => <label key={key}>{key}
              <input type="number" key={`${card.id}:${key}`} defaultValue={card[key]} readOnly={!!card.locked}
                ref={el=>{ if(el && el!==document.activeElement) el.value=String(card[key]); }}
                min={key==='x'||key==='y'?-1000000:minimum[key]} max={key==='x'||key==='y'?1000000:20000}
                onKeyDown={e=>{
                  if(e.key==='Enter' || ((e.ctrlKey || e.metaKey) && e.key.toLowerCase()==='s')) e.currentTarget.blur();
                }}
                onBlur={e=>{
                  const n=e.target.valueAsNumber;
                  const value=!Number.isFinite(n)?card[key]:key==='x'||key==='y'?point(n):dimension(key,n);
                  e.target.value=String(value);
                  if(value!==card[key]) edit({[key]:value});
                }} /></label>)}</div></details>
            {card.type !== 'group' && <details><summary>Lesson step</summary>
              <label>Step title<input maxLength={100} value={card.lessonTitle ?? ''} onChange={e => edit({ lessonTitle: e.target.value })} /></label>
              <label>Step description<textarea maxLength={1500} value={card.lessonDescription ?? ''} onChange={e => edit({ lessonDescription: e.target.value })} /></label>
              <label>Question<input maxLength={300} value={card.lessonQuestion ?? ''} onChange={e => edit({ lessonQuestion: e.target.value })} /></label>
              <label>Answer<textarea maxLength={650} value={card.lessonAnswer ?? ''} onChange={e => edit({ lessonAnswer: e.target.value })} /></label>
              <small>Enable authored lessons in Studio. File cards link to evidence.</small>
            </details>}
            <label>Connect to<select value={target} onChange={e => setTarget(e.target.value)}>
              <option value="">Choose another card</option>
              {nodes.map((node,i) => node !== card && <option key={node.id} value={node.id}>{i+1}. {displayName(node)}</option>)}
            </select></label>
            <button className="secondary" disabled={!target || edges.length >= 1000} onClick={() => connect(card.id,target)}><Link2 />Connect cards</button>
            {edges.filter(edge => edge.fromNode === card.id).map(connectionFields)}
          </>}
          <div className="inspector-actions">
            <button className="plain" title="Duplicate (Ctrl+D)" onClick={()=>{copy();paste();}}><CopyPlus />Duplicate</button>
            <button className="plain danger" disabled={selected.some(n=>n.locked)} aria-label={selected.length>1?'Remove cards':'Remove card'} onClick={remove}><Trash2 />Remove</button>
          </div>
        </> : <div className="board-index">
          {nodes.map(n=><button className="plain" key={n.id} onClick={()=>focus(n.id)}><FileText /><span>{displayName(n)}</span></button>)}
        </div>}
        <small>Drag between dots to connect cards. Double-click a text card to write.</small>
        <button className="plain" onClick={()=>toggleTab('Shortcuts')}><Keyboard />Shortcuts</button>
      </>}
    </aside>}
  </div>;
}

export default function CanvasBoard(props: BoardProps) {
  return <ReactFlowProvider><BoardView {...props} /></ReactFlowProvider>;
}
