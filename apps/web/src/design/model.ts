import { caption, point, readBoard, uid, type Board, type Card, type Link, type Side } from '../canvasModel';
import { SystemEdgeDataSchema, SystemNodeDataSchema, SharedCanvasSchema, type SystemNodeData, type SystemNode, type SystemEdge } from './upstream/types';
import { getLayoutedElements } from './upstream/auto-layout';
import { parseDesign, planDesign, type Design } from './upstream/ai-format';
import { parseDockerCompose } from './upstream/docker-compose';
import { getMinimapColor } from './upstream/minimap';
import { computePathLatency, formatLatency } from './upstream/latency';
import { computeCapacity, formatRate } from './upstream/capacity';
import { computeIssues } from './upstream/validation';

// Board sources can come from plugins or other editors. Only use recognized metadata.
export const component = (card: Card) => card.type === 'text' && card.architecture
  ? SystemNodeDataSchema.safeParse(card.architecture).data : undefined;
export const protocol = (edge: Link) => SystemEdgeDataSchema.safeParse(edge.protocol).data;
export function describe(data: SystemNodeData) {
  return [`**${data.label}** · ${data.nodeType}`, data.techStack.join(' · '), data.description].filter(Boolean).join('\n\n');
}
export function graph(board: Board, all = false) {
  const nodes: SystemNode[] = board.nodes.map(card => {
    const data = component(card);
    return { id: card.id, position: { x: card.x, y: card.y }, width: card.width, height: card.height,
      type: card.type === 'group' ? 'group' : data || all ? 'system' : 'note',
      data: data ?? { label: caption(card), nodeType: 'service', techStack: [] } };
  });
  const edges: SystemEdge[] = board.edges.map(link => ({
    id: link.id, source: link.fromNode, target: link.toNode, sourceHandle: link.fromSide, targetHandle: link.toSide,
    data: { edgeType: 'rest', ...protocol(link), label: link.label },
  }));
  return { nodes, edges };
}
export type Graph = ReturnType<typeof graph>;
export function analysis({nodes,edges}: Graph) {
  const loads = computeCapacity(nodes,edges);
  const issues = computeIssues(nodes,edges);
  const labels = new Map(nodes.map(n=>[n.id,n.data.label]));
  const metrics = new Map<string,string>();
  let delays: ReturnType<typeof computePathLatency> | undefined;
  try { delays=computePathLatency(nodes,edges); } catch { /* Skip pathological cycles. */ }
  for (const n of nodes) {
    if (n.type!=='system') continue;
    const c=loads.get(n.id), p=delays?.get(n.id);
    const parts=[];
    if (c && (c.load!==null || c.limit!==null)) parts.push(
      `${c.load===null?'?':formatRate(c.load)} / ${c.limit===null?'?':formatRate(c.limit)} req/s`+
      (c.utilization===null?'':` · ${Math.round(c.utilization*100)}%`));
    if (p) parts.push(`${p.complete?'':'≥ '}${formatLatency(p.ms)} · ${p.path.map(id=>labels.get(id)?.slice(0,64)).join(' → ')}`);
    if (parts.length) metrics.set(n.id,parts.join(' · '));
  }
  return {issues,metrics,limited:!delays};
}
function side(handle?: string | null) {
  return handle?.match(/^(top|bottom|left|right)(?:-(?:source|target))?$/)?.[1] as Side | undefined;
}
function position(node: SystemNode) {
  return { x: point(node.position.x), y: point(node.position.y) };
}
function handles(edge: SystemEdge) {
  return { fromSide: side(edge.sourceHandle), toSide: side(edge.targetHandle) };
}
export function layout(board: Board, direction: 'TB' | 'LR') {
  const { nodes, edges } = graph(board, true);
  const placed = getLayoutedElements(nodes, edges, direction);
  return { ...board, nodes: board.nodes.map((c,i) => c.locked ? c : { ...c, ...position(placed.nodes[i]) }),
    edges: board.edges.map((e,i) => ({ ...e, ...handles(placed.edges[i]) })) };
}
function convert(source: Graph, original: Board = { nodes: [], edges: [] }): Board {
  const cards = new Map(original.nodes.map(n => [n.id, n]));
  const links = new Map(original.edges.map(e => [e.id, e]));
  return { ...original, nodes: source.nodes.map((n): Card => {
    const prior = cards.get(n.id);
    if (prior && (!component(prior) || prior.locked)) return prior;
    const base = { id: n.id, width: n.width ?? 250, height: n.height ?? 152, ...prior, ...position(n) };
    if (n.type === 'group') return { ...base, type: 'group', label: n.data.label };
    if (n.type === 'note') return { ...base, type: 'text', text: n.data.label };
    const old = prior && component(prior);
    const text = old && prior.text !== describe(old) ? prior.text : describe(n.data);
    return { color: getMinimapColor(n), ...base, type: 'text', architecture: n.data, text };
  }), edges: source.edges.map((e): Link => {
    const prior = links.get(e.id);
    if (prior && (!component(cards.get(e.source)!) || !component(cards.get(e.target)!))) return prior;
    return { id: e.id, fromNode: e.source, toNode: e.target, ...prior, ...handles(e),
      protocol: e.data, label: e.data?.label || e.data?.edgeType };
  }) };
}
export function append(board: Board, source: Graph) {
  const added = convert(source);
  if (!added.nodes.length) throw Error('No components to insert.');
  const dx = Math.max(0, ...board.nodes.map(n => n.x + n.width + 96)) - Math.min(...added.nodes.map(n => n.x));
  const ids = new Map(added.nodes.map(n => [n.id, uid()]));
  if (ids.size !== added.nodes.length) throw Error('Duplicate component IDs.');
  return { ...board, nodes: [...board.nodes, ...added.nodes.map(n => ({ ...n, id: ids.get(n.id)!, x: point(n.x + dx) }))],
    edges: [...board.edges, ...added.edges.map(e => ({ ...e, id: uid(), fromNode: ids.get(e.fromNode)!, toNode: ids.get(e.toNode)! }))] };
}
export function checked(board: Board) {
  const json = JSON.stringify(board);
  if (new Blob([json]).size > 262144 || !readBoard(json)) throw Error('Invalid board or Canvas size limit exceeded.');
  return board;
}
export function reference(design: Design) {
  return planDesign(design, [], []);
}
export function proposal(board: Board, input: string, mode: string) {
  if (new Blob([input]).size > 262144) throw Error('Choose a file under 256 KiB.');
  if (mode === 'Compose') return { next: checked(append(board, parseDockerCompose(input))) };
  if (mode === 'Architecture JSON' && !input.includes('sdc/design@1')) {
    const data = JSON.parse(input);
    const { n, e } = SharedCanvasSchema.parse({ n: data.nodes ?? data.n, e: data.edges ?? data.e });
    if (n.length > 500 || e.length > 1000) throw Error('Diagram too large.');
    return { next: checked(append(board, {
      nodes: n.map(({id,position,type,data})=>({id,position,type:type ?? 'system',data})),
      edges: e.map(({id,source,target,data})=>({id,source,target,data})),
    })) };
  }
  const parsed = parseDesign(input);
  if (!parsed.ok) throw Error(parsed.errors.join(' '));
  if (parsed.design.nodes.some(n=>!/^[a-zA-Z0-9_-]{1,100}$/.test(n.id) || typeof n.type!=='string') ||
    parsed.design.edges.some(e=>typeof e.protocol!=='string')) throw Error('Use valid components, protocols and Canvas IDs.');
  if (mode !== 'AI edits') return { next: checked(append(board, reference(parsed.design))) };
  const { nodes, edges } = graph(board);
  const plan = planDesign(parsed.design, nodes, edges);
  const next = checked(convert(plan, board));
  if (board.nodes.some(n => n.locked && !next.nodes.includes(n))) throw Error('Unlock affected cards first.');
  return { next, diff: plan.diff };
}
