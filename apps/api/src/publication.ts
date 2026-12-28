import { parse } from 'yaml';
import { z } from 'zod';

export const design = z.strictObject({
  headline: z.string().trim().max(90).optional(),
  intro: z.string().trim().max(350).optional(),
  cover: z.boolean().optional(),
  coverId: z.uuid().optional(),
  logoId: z.uuid().optional(),
  folders: z.boolean().optional(),
  tags: z.boolean().optional(),
  graph: z.boolean().optional(),
  about: z.boolean().optional(),
  walkthrough: z.boolean().optional(),
  lessons: z.boolean().optional(),
  name: z.string().trim().max(80).optional(),
  role: z.string().trim().max(80).optional(),
  bio: z.string().trim().max(800).optional(),
  description: z.string().trim().max(160).optional(),
  footer: z.string().trim().max(160).optional(),
  palette: z.strictObject(Object.fromEntries(['bg','rail','surface','text'].map(key =>
    [key, z.string().regex(/^#[\da-f]{6}$/i).optional()]))).optional(),
  sections: z.array(z.enum(['hero','notes','graph','canvas','diff','paths','search'])).min(1).max(7)
    .refine(list => new Set(list).size === list.length).optional(),
  navigation: z.array(z.enum(['portfolio','notes','canvas','graph','files','bookmarks'])).min(1).max(6)
    .refine(list => new Set(list).size === list.length).optional(),
  metadata: z.boolean().optional(),
  homeNote: z.uuid().optional(),
  diffNote: z.uuid().optional(),
  font: z.enum(['inter', 'system', 'atkinson', 'serif', 'jetbrains', 'mono']).optional(),
  size: z.number().int().min(13).max(24).optional(),
  accent: z.string().regex(/^#[\da-f]{6}$/i).optional(),
});

const resource = z.strictObject({
  path: z.string().trim().min(1).max(240).refine((value) =>
    /\.(canvas|base)$/i.test(value) && !/[\\:*?"<>|\x00-\x1f]/.test(value) &&
    value.split('/').every((part) => part && !/^[._]|[. ]$/.test(part))),
  text: z.string().max(256 * 1024).refine(text => Buffer.byteLength(text) <= 256 * 1024),
});
export const resources = z.array(resource).max(50).refine((items) =>
  Buffer.byteLength(JSON.stringify(items)) <= 512 * 1024 &&
  new Set(items.map((file) => file.path.normalize().toLowerCase())).size === items.length);
export type Resource = z.infer<typeof resource>;

// Private originals retain plugin fields for ZIP export. Only standard card
// fields, bounded geometry and references in this selection cross the boundary.
const id = z.string().regex(/^[a-zA-Z0-9_-]{1,100}$/);
const coordinate = z.number().int().min(-1_000_000).max(1_000_000);
const size = z.number().int().positive().max(20000);
const color = z.string().regex(/^(?:[1-6]|#[0-9a-f]{6})$/i).optional();
const common = { id, x: coordinate, y: coordinate, width: size, height: size, color };
const side = z.enum(['top', 'right', 'bottom', 'left']).optional();
const end = z.enum(['none', 'arrow']).optional();
const board = z.object({
  nodes: z.array(z.discriminatedUnion('type', [
    z.object({ ...common, type: z.literal('text'), text: z.string().max(65536) }),
    z.object({ ...common, type: z.literal('file'), file: z.string().max(240), subpath: z.string().max(240).optional() }),
    z.object({ ...common, type: z.literal('link'), url: z.httpUrl().max(2048).refine(value => {
      const url = URL.parse(value);
      return !!url && !url.username && !url.password;
    }) }),
    z.object({ ...common, type: z.literal('group'), label: z.string().max(500).optional(),
      background: z.string().max(240).optional(), backgroundStyle: z.enum(['cover', 'ratio', 'repeat']).optional() }),
  ])).min(1).max(500),
  edges: z.array(z.object({ id, fromNode: id, toNode: id, fromSide: side, toSide: side,
    fromEnd: end, toEnd: end, label: z.string().max(1000).optional(), color })).max(1000).default([]),
});

// The reader supports a bounded subset of Bases. Strip comments, plugin data
// and unrelated YAML keys; reject features that would change query semantics.
const field = z.string().regex(/^(?:[\w-]+\.)?[\w-]+$/).max(120);
const singleOrList = <T extends z.ZodType>(item: T, max: number) => z.union([item, z.array(item).max(max)]);
const expression = z.string().max(1500);
function filters(input: unknown, depth = 0, remaining = { count: 50 }): unknown {
  if (input === undefined) return undefined;
  if (depth > 8 || --remaining.count < 0) throw Error('Base filter limit');
  if (typeof input === 'string') return expression.parse(input);
  const entries = Object.entries(z.partialRecord(z.enum(['and', 'or', 'not']), z.unknown()).parse(input));
  if (entries.length !== 1) throw Error('Invalid Base filter');
  const [[key, values]] = entries;
  return { [key]: (Array.isArray(values) ? values : [values]).map(value => filters(value, depth + 1, remaining)) };
}
const base = z.object({
  filters: z.unknown().optional(), formulas: z.never().optional(),
  properties: z.record(field, z.object({ displayName: z.string().max(120).optional() })).optional(),
  views: z.array(z.object({
    type: z.enum(['table', 'list', 'cards']), name: z.string().max(150).optional(),
    filters: z.unknown().optional(), order: singleOrList(field, 16).optional(),
    sort: singleOrList(z.object({ property: field, direction: z.string().regex(/^(asc|desc)$/i).optional() }), 5).optional(),
    limit: z.number().int().nonnegative().optional(),
    groupBy: z.never().optional(), summaries: z.never().optional(),
  })).min(1).max(50),
});

const lessonFields = z.object({
  lessonTitle: z.string().trim().max(100).optional(),
  lessonDescription: z.string().trim().max(1500).optional(),
  lessonQuestion: z.string().trim().max(300).optional(),
  lessonAnswer: z.string().trim().max(650).optional(),
});

function attachLesson(data: z.infer<typeof board>, raw: { nodes: unknown[]; edges?: unknown[] }) {
  const cards = data.nodes.filter(node => node.type !== 'group');
  if (!cards.length || cards.length > 60) throw Error('Invalid lesson length');
  const steps = new Set(cards.map(node => node.id));
  data.nodes.forEach((node, index) => {
    if (node.type === 'group') return;
    const fields = lessonFields.parse(raw.nodes[index]);
    if (!!fields.lessonQuestion !== !!fields.lessonAnswer) throw Error('Incomplete knowledge check');
    Object.assign(node, fields);
  });
  const targets = new Set<string>();
  const counts = new Map<string, number>();
  data.edges.forEach((edge, index) => {
    const { lessonBranch } = z.object({ lessonBranch: z.string().trim().max(100).optional() }).parse(raw.edges?.[index]);
    if (!lessonBranch) return;
    const count = (counts.get(edge.fromNode) ?? 0) + 1;
    if (!steps.has(edge.fromNode) || !steps.has(edge.toNode) || edge.toNode === cards[0].id ||
      targets.has(edge.toNode) || count > 12) throw Error('Invalid branch');
    counts.set(edge.fromNode, count);
    targets.add(edge.toNode);
    Object.assign(edge, { lessonBranch });
  });
  for (const target of targets) if (counts.has(target)) throw Error('Nested branch');
}

export function publicResources(files: Resource[], paths: string[], approved: Set<string>, lessons = false) {
  const selected = files.filter((file) => paths.includes(file.path));
  if (selected.length !== paths.length) throw Error('Invalid resource selection');
  return selected.map(({ path, text }) => {
    if (/\.base$/i.test(path)) {
      const data = base.parse(parse(text, { maxAliasCount: 0 }));
      data.filters = filters(data.filters);
      for (const view of data.views) view.filters = filters(view.filters);
      return { path, text: JSON.stringify(data) };
    }
    const raw = JSON.parse(text);
    const data = board.parse(raw);
    if (lessons) attachLesson(data, raw);
    const ids = new Set(data.nodes.map((node) => node.id));
    if (ids.size !== data.nodes.length || new Set(data.edges.map((edge) => edge.id)).size !== data.edges.length ||
        data.edges.some((edge) => !ids.has(edge.fromNode) || !ids.has(edge.toNode))) throw Error('Invalid Canvas');
    for (const node of data.nodes) {
      const target = node.type === 'file' ? node.file : node.type === 'group' ? node.background : undefined;
      if (target !== undefined && (!approved.has(target) || /\.canvas$/i.test(target))) throw Error('Unselected Canvas reference');
    }
    return { path, text: JSON.stringify(data) };
  });
}

// No raw frontmatter, arbitrary properties or references to unselected notes.
export function publicProperties(data: Record<string, unknown>, approved: Set<string>) {
  const text = (value: unknown, limit: number) => typeof value === 'string' ? value.trim().slice(0, limit) : '';
  const list = (value: unknown) => (Array.isArray(value) ? value : [value]).slice(0, 45)
    .map((item) => text(item, 240)).filter(Boolean);
  function references(value: unknown, prerequisite: boolean) {
    const items = Array.isArray(value) ? value : [value];
    return items.slice(0, 45).flatMap(item => {
      const target = text(typeof item === 'string' ? item : item?.note, 250).replace(/^\[\[|\]\]$/g, '');
      if (!target) return [];
      const note = [target, `${target}.md`, `${target}.markdown`].find(path => /\.(md|markdown)$/i.test(path) && approved.has(path));
      if (!note || (!prerequisite && !['related', 'example', 'evidence'].includes(item?.type))) return [];
      return [{ note, ...(prerequisite ? {} : { type: item.type }), heading: text(item.heading, 200), why: text(item.why, 650) }];
    });
  }
  const canvas = text(data.writeup_canvas, 240);
  return {
    title: text(data.title, 150), tags: list(data.tags ?? data.tag), aliases: list(data.aliases ?? data.alias),
    summary: text(data.summary, 550), date: text(data.date, 32), writeup: text(data.writeup ?? data.category, 80),
    project: text(data.project, 1000),
    writeup_canvas: /\.canvas$/i.test(canvas) && approved.has(canvas) ? canvas : '',
    prerequisites: references(data.prerequisites, true), relationships: references(data.relationships, false),
  };
}
