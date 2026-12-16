import { unified } from 'unified';
import remarkParse from 'remark-parse';
import remarkGfm from 'remark-gfm';
import remarkFrontmatter from 'remark-frontmatter';
import { visit } from 'unist-util-visit';
import { parse } from 'yaml';
import type { Note } from './api';
import { findNote, wikiLinks } from './Reader';

const parser = unified().use(remarkParse).use(remarkFrontmatter).use(remarkGfm).use(wikiLinks);

interface Metadata {
  links: string[];
  tags: string[];
  properties: [string, string][];
  headings: { title: string; line: number; depth: number }[];
}
const cache = new WeakMap<Note, Metadata>();

export function metadata(note: Note): Metadata {
  const cached = cache.get(note);
  if (cached) return cached;
  const info: Metadata = { links: [], tags: [], properties: [], headings: [] };
  const tags = new Set<string>();
  const tree = parser.parse(note.text);
  parser.runSync(tree);
  visit(tree, (node) => {
    if (node.type === 'link' && !/^[a-z]+:/i.test(node.url)) info.links.push(node.url);
    if (node.type === 'heading') {
      let title = '';
      visit(node, (child) => {
        if (child.type === 'text' || child.type === 'inlineCode') title += child.value;
      });
      if (title) info.headings.push({ title, line: node.position?.start.line ?? 1, depth: node.depth });
    }
    if (node.type === 'text') {
      for (const match of node.value.matchAll(/(?:^|\s)#([\p{L}\p{N}_/-]+)/gu)) tags.add(match[1]);
    }
    if (node.type === 'yaml') {
      try {
        if (node.value.length > 16384) throw Error('Frontmatter too long');
        const fields = parse(node.value, { maxAliasCount: 0 });
        if (fields && typeof fields === 'object' && !Array.isArray(fields)) {
          for (const [key, value] of Object.entries(fields)) {
            if (key === 'tags') {
              const list = Array.isArray(value) ? value : String(value).split(/[,\s]+/);
              for (const tag of list) if (typeof tag === 'string' && tag.trim()) tags.add(tag.trim().replace(/^#/, ''));
            } else {
              info.properties.push([key, typeof value === 'string' ? value : JSON.stringify(value)]);
            }
          }
        }
      } catch {
        info.properties.push(['Frontmatter', 'Check YAML syntax and length']);
      }
    }
  });
  info.tags = [...tags];
  cache.set(note, info);
  return info;
}

export function connections(notes: Note[]) {
  const graph = new Map(notes.map((note) => [note.id, { incoming: new Set<Note>(), outgoing: new Set<Note>() }]));
  for (const source of notes) {
    for (const href of new Set(metadata(source).links)) {
      const target = findNote(notes, href, source.path);
      if (target && target !== source) {
        graph.get(source.id)!.outgoing.add(target);
        graph.get(target.id)!.incoming.add(source);
      }
    }
  }
  return graph;
}

export type Connections = ReturnType<typeof connections>;

export function today() {
  const now = new Date();
  return [now.getFullYear(), String(now.getMonth() + 1).padStart(2, '0'), String(now.getDate()).padStart(2, '0')].join('-');
}
