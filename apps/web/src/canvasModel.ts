import type { NoteFile } from './api';
import type { SystemNodeData, SystemEdgeData } from './design/upstream/types';

export type Card = {
  id: string; type: 'text' | 'file' | 'link' | 'group'; x: number; y: number; width: number; height: number;
  text?: string; file?: string; url?: string; label?: string; color?: string;
  subpath?: string; background?: string; locked?: boolean; architecture?: SystemNodeData;
  lessonTitle?: string; lessonQuestion?: string; lessonAnswer?: string; lessonDescription?: string;
};
export type Side = 'left' | 'right' | 'top' | 'bottom';
export type Link = {
  id: string; fromNode: string; toNode: string; label?: string; lessonBranch?: string; color?: string;
  protocol?: SystemEdgeData;
  vaultRoute?:'curve'|'elbow'|'straight';
  vaultMeta?:{fromOffset?:number;toOffset?:number};
  fromSide?: Side; toSide?: Side; fromEnd?: 'none' | 'arrow'; toEnd?: 'none' | 'arrow';
};
export type Board = { nodes: Card[]; edges: Link[] };
export const caption = (card: Card) => (card.text || card.file || card.url || card.label || card.type).slice(0, 80);
export const uid = () => crypto.randomUUID().replaceAll('-', '').slice(0, 16);
export const point = (n: number) => Math.round(Math.max(-1000000, Math.min(n, 1000000)));
export const minimum = { width: 110, height: 64 };
export const dimension = (key: keyof typeof minimum, value: number) =>
  Math.max(minimum[key], Math.min(20000, Math.round(value)));

// Only offer a repair when dimensions alone prevent visual editing. Opening
// a file must never rewrite source or drop unsupported nodes or connections.
export function repairDimensions(text: string) {
  try {
    const data = JSON.parse(text);
    if (!Array.isArray(data?.nodes) || data.nodes.length > 500) return;
    let count = 0;
    for (const card of data.nodes) {
      if (![card.width, card.height].every(Number.isSafeInteger)) return;
      if ([card.width, card.height].every(n => n > 0 && n <= 20000)) continue;
      for (const key of ['width','height'] as const) {
        card[key] = dimension(key, Math.abs(card[key]));
      }
      count++;
    }
    const next = JSON.stringify(data);
    if (count && readBoard(next)) return { text: next, count };
  } catch { /* Keep the original in the source editor. */ }
}
export const colors = ['#dd595e','#e78c39','#d5ae3a','#45af83','#379dc8','#9870de'];
export function color(value?: string) {
  if (!value) return;
  if (/^#[a-f0-9]{6}$/i.test(value)) return value;
  if (/^[1-6]$/.test(value)) return colors[Number(value)-1];
}

export function readBoard(text: string): Board | undefined {
  try {
    const data = JSON.parse(text);
    if (!Array.isArray(data?.nodes) || data.nodes.length > 500) return;
    const ids = new Set<string>();
    const validId = (id: unknown) => typeof id === 'string' && /^[a-zA-Z0-9_-]{1,100}$/.test(id);
    for (const card of data.nodes) {
      if (!card || !validId(card.id) || ids.has(card.id) || !['text','file','link','group'].includes(card.type) ||
        ![card.x,card.y,card.width,card.height].every(Number.isSafeInteger) ||
        card.width <= 0 || card.height <= 0 || card.width > 20000 || card.height > 20000 ||
        Math.abs(card.x) > 1000000 || Math.abs(card.y) > 1000000 ||
        !['text','file','label','url','color','subpath','background','lessonTitle','lessonQuestion','lessonAnswer','lessonDescription']
          .every(key => card[key] === undefined || typeof card[key] === 'string')) return;
      ids.add(card.id);
    }
    data.edges ??= [];
    if (!Array.isArray(data.edges) || data.edges.length > 1000) return;
    const edges = new Set<string>();
    for (const edge of data.edges) {
      if (!validId(edge?.id) || edges.has(edge.id) || !ids.has(edge.fromNode) || !ids.has(edge.toNode) ||
          ![edge.fromSide,edge.toSide].every(side => side === undefined || ['left','right','top','bottom'].includes(side)) ||
          !['label','lessonBranch','color'].every(key => edge[key] === undefined || typeof edge[key] === 'string')) return;
      edges.add(edge.id);
    }
    return data;
  } catch { return; }
}

// Three-way merge. Treat a card or an edge as one edit unit; never silently
// choose between two changes to the same item or lose unknown source fields.
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
function combine<T>(base: T, local: T, remote: T): T {
  if (same(base, local)) return remote;
  if (same(base, remote) || same(local, remote)) return local;
  throw Error('Concurrent edits');
}
function byId<T extends { id: string }>(base: T[], local: T[], remote: T[]) {
  const map = (items: T[]) => new Map(items.map(item => [item.id, item]));
  const a = map(base), b = map(local), c = map(remote);
  const order = (items: T[]) => items.map(item => item.id).filter(id => a.has(id) && b.has(id) && c.has(id));
  const preferred = combine(order(base), order(local), order(remote));
  const first = same(preferred, order(remote)) ? c : b;
  return [...new Set([...first.keys(), ...c.keys(), ...b.keys()])]
    .flatMap(id => combine(a.get(id), b.get(id), c.get(id)) ?? []);
}
function mergeBoard(base: string, local: string, remote: string) {
  const [a,b,c] = [base,local,remote].map(readBoard);
  if (!a || !b || !c) throw Error('Unsupported source');
  const extras = ({ nodes: _nodes, edges: _edges, ...rest }: Board) => rest;
  const text = JSON.stringify({ ...combine(extras(a),extras(b),extras(c)),
    nodes: byId(a.nodes,b.nodes,c.nodes), edges: byId(a.edges,b.edges,c.edges) });
  if (!readBoard(text)) throw Error('Missing card');
  return text;
}
export function mergeFiles(base: NoteFile[], local: NoteFile[], remote: NoteFile[]) {
  const map = (files: NoteFile[]) => new Map(files.map(file => [file.path, file.text]));
  const a = map(base), b = map(local), c = map(remote);
  return [...new Set([...c.keys(), ...b.keys()])].flatMap(path => {
    const before = a.get(path), mine = b.get(path), theirs = c.get(path);
    if (/\.canvas$/i.test(path) && before && mine && theirs && before !== mine && before !== theirs && mine !== theirs) {
      return [{ path, text: mergeBoard(before, mine, theirs) }];
    }
    const text = combine(before,mine,theirs);
    return text === undefined ? [] : [{ path, text }];
  });
}
