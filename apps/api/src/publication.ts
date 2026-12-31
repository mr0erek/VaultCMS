import { parse } from 'yaml';
import { z } from 'zod';
import {attachment,mediaPath} from '../../vault-paths.mjs';
import type {Media} from './media.js';

const font = z.enum(['inter','system','atkinson','serif','jetbrains','mono']);
const blockKey=z.enum(['markdown2','markdown3','markdown4','markdown5','markdown6']);
const homeKey=z.enum(['block1','block2','block3','block4','block5','block6','block7','block8']);
const markdownBlock=z.strictObject({label:z.string().trim().max(90),text:z.string().max(8000)});
export const studioLink = z.strictObject({
  label:z.string().trim().min(1).max(55),
  position:z.enum(['header','footer','sidebar','profile']),
  url:z.httpUrl().max(1000).refine(value=>{
    const url=URL.parse(value);
    return !!url && !url.username && !url.password;
  }),
});
const homeBlock=z.strictObject({key:homeKey,label:z.string().trim().max(90)});
const shortcut=z.strictObject({
  label:z.string().trim().min(1).max(80),position:z.enum(['sidebar','header','footer']),
  group:z.string().trim().max(50).optional(),
});
const project=z.strictObject({
  id:z.string().regex(/^project-[a-z0-9-]{1,70}$/), enabled:z.boolean(),
  title:z.string().trim().max(150), summary:z.string().trim().max(550),
  type:z.string().trim().max(85), status:z.string().trim().max(70),
  tags:z.array(z.string().trim().max(70)).max(16),
  sections:z.array(z.tuple([z.string().trim().max(90),z.string().max(2000)])).max(4),
  links:z.array(studioLink.omit({position:true})).max(6),
  note:z.uuid().optional(), board:z.string().max(240).regex(/\.canvas$/i).optional(),imageId:z.uuid().optional(),
});
const step=z.strictObject({
  node:z.string().regex(/^[a-zA-Z0-9_-]{1,100}$/),
  evidence:z.strictObject({
    source:z.union([z.uuid(),z.string().max(240).regex(/\.base$/i)]),
    label:z.string().trim().max(140),
    page:z.number().int().min(1).max(999999).optional(),
  }).optional(),
});
export const design = z.strictObject({
  floatingMap:z.boolean().optional(),mapDepth:z.number().int().min(1).max(3).optional(),
  mapLeft:z.boolean().optional(),mapExpanded:z.boolean().optional(),
  boards:z.array(z.strictObject({
    path:z.string().max(240).regex(/\.canvas$/i),title:z.string().trim().max(160),summary:z.string().trim().max(600),
    guide:z.enum(['inherit','off','cards']),
    steps:z.array(step).min(1).max(60).refine(items=>new Set(items.map(s=>s.node)).size===items.length).optional(),
  })).max(50).refine(items=>new Set(items.map(item=>item.path)).size===items.length &&
    Buffer.byteLength(JSON.stringify(items.map(b=>b.steps)))<=256*1024).optional(),
  discovery:z.enum(['default','noindex','sitemap']).optional(),
  rss:z.boolean().optional(),
  projects:z.array(project).max(10).refine(list=>new Set(list.map(p=>p.id)).size===list.length).optional(),
  aliases:z.array(z.strictObject({path:z.string().min(1).max(240),label:z.string().trim().max(80),hidden:z.boolean()}))
    .max(100).refine(a=>new Set(a.map(item=>item.path)).size===a.length).optional(),
  menuMode:z.enum(['automatic','hybrid','manual']).optional(),
  shortcuts:z.array(z.union([
    shortcut.extend({note:z.uuid()}),
    shortcut.extend({kind:z.enum(['tag','folder','resource']),target:z.string().min(1).max(240)}),
    shortcut.extend({kind:z.literal('media'),target:z.uuid()}),
  ])).max(30).optional(),
  featuredNote:z.uuid().optional(),
  customBlock:markdownBlock.optional(),
  customBlocks:z.array(markdownBlock.extend({key:blockKey})).max(5)
    .refine(items=>new Set(items.map(item=>item.key)).size===items.length).optional(),
  homeBlocks:z.array(z.discriminatedUnion('kind',[
    homeBlock.extend({kind:z.literal('folders'),target:z.literal('')}),
    homeBlock.extend({kind:z.literal('folder'),target:z.string().min(1).max(240)}),
    homeBlock.extend({kind:z.literal('tag'),target:z.string().min(1).max(240)}),
    homeBlock.extend({kind:z.literal('pdf'),target:z.uuid()}),
    homeBlock.extend({kind:z.literal('button'),target:studioLink.shape.url}),
  ])).max(8).refine(items=>new Set(items.map(item=>item.key)).size===items.length).optional(),
  featuredCanvas:z.string().max(240).regex(/\.canvas$/i).optional(),
  language:z.string().max(35).regex(/^[A-Za-z]{2,3}(?:-[A-Za-z0-9]{2,8})*$/).optional(),
  links:z.array(studioLink).max(12).optional(),
  headlineAccent:z.string().trim().max(90).optional(),
  tagline:z.string().trim().max(100).optional(),
  location:z.string().trim().max(100).optional(),
  credit:z.string().trim().max(110).optional(),
  headingFont:font.optional(),
  codeFont:z.enum(['jetbrains','ibm','sourceCode','mono']).optional(),
  width:z.number().int().min(45).max(105).optional(),
  lineHeight:z.number().min(1.3).max(2.1).optional(),
  motion:z.boolean().optional(),
  diagrams:z.boolean().optional(),
  showMeta:z.boolean().optional(),
  autoGuide:z.boolean().optional(),
  homeCanvas:z.string().max(240).regex(/\.canvas$/i).optional(),
  faviconId:z.uuid().optional(),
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
  sections: z.array(z.enum(['hero','notes','graph','canvas','diff','paths','search','links','projects','examples','note','markdown',...blockKey.options,...homeKey.options])).min(1).max(25)
    .refine(list => new Set(list).size === list.length).optional(),
  navigation: z.array(z.enum(['portfolio','notes','canvas','graph','files','bookmarks'])).min(1).max(6)
    .refine(list => new Set(list).size === list.length).optional(),
  metadata: z.boolean().optional(),
  homeNote: z.uuid().optional(),
  diffNote: z.uuid().optional(),
  font: font.optional(),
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
type BoardSettings=NonNullable<z.infer<typeof design>['boards']>;
export function pruneEvidence(boards:BoardSettings,removed:(source:string)=>boolean) {
  return boards.map(board=>board.steps?{...board,steps:board.steps.map(step=>
    step.evidence && removed(step.evidence.source)?{node:step.node}:step)}:board);
}

// Only resolve custom steps against a sanitized, lesson-enabled board.
// A changed card set requires an explicit review in Studio.
export function publicSteps(steps:z.infer<typeof step>[],resource:Resource,sources:ReadonlyMap<string,boolean>) {
  const data:{nodes:{type:string;id:string}[];edges:{toNode:string;lessonBranch?:string}[]}=JSON.parse(resource.text);
  const cards=new Set(data.nodes.filter(n=>n.type!=='group').map(n=>n.id));
  if(cards.size!==steps.length || steps.some(s=>!cards.delete(s.node)) ||
    data.edges.some(edge=>edge.lessonBranch && edge.toNode===steps[0].node))
    throw Error('Review guide order');
  return steps.map(({node,evidence})=>{
    if(!evidence || !sources.has(evidence.source)) return {node};
    if(evidence.page && !sources.get(evidence.source)) throw Error('Page numbers require PDF evidence');
    return {node,evidence};
  });
}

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
    vaultRoute:z.enum(['curve','elbow','straight']).optional().catch(undefined),
    vaultMeta:z.object({fromOffset:z.number().min(0).max(1).optional(),toOffset:z.number().min(0).max(1).optional()})
      .optional().catch(undefined),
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

export class CanvasReferenceError extends Error {}
export function publicResources(files: Resource[], paths: string[], approved: Set<string>, lessons: boolean | ReadonlySet<string> = false, media:Media[]=[]) {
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
    if (typeof lessons==='boolean'?lessons:lessons.has(path)) attachLesson(data, raw);
    const ids = new Set(data.nodes.map((node) => node.id));
    if (ids.size !== data.nodes.length || new Set(data.edges.map((edge) => edge.id)).size !== data.edges.length ||
        data.edges.some((edge) => !ids.has(edge.fromNode) || !ids.has(edge.toNode))) throw Error('Invalid Canvas');
    for (const node of data.nodes) {
      const target = node.type === 'file' ? node.file : node.type === 'group' ? node.background : undefined;
      if(target===undefined)continue;
      const match=attachment(media,target);
      const resolved=match?mediaPath(match):target;
      if(!approved.has(resolved)||/\.canvas$/i.test(resolved))
        throw new CanvasReferenceError(`${path} → ${target.slice(0,240)}: include every file referenced by this Canvas. Check the path and selection in Content.`);
      if(node.type==='file')node.file=resolved;
      if(node.type==='group')node.background=resolved;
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
