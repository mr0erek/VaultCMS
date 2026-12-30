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
  propertyTags?:string[];
  links: string[];
  embeds: string[];
  tags: string[];
  properties: [string, string][];
  headings: { title: string; line: number; depth: number }[];
}
const cache = new WeakMap<Note, Metadata>();

export function metadata(note: Note): Metadata {
  const cached = cache.get(note);
  if (cached) return cached;
  const info: Metadata = { links: [], embeds: [], tags: [], properties: [], headings: [] };
  const tags = new Set<string>();
  const tree = parser.parse(note.text);
  parser.runSync(tree);
  visit(tree, (node) => {
    if (node.type === 'link' && !/^[a-z]+:/i.test(node.url)) info.links.push(node.url);
    if (node.type === 'image' && !/^[a-z]+:/i.test(node.url)) info.embeds.push(node.url);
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
          const source=fields.tags ?? fields.tag;
          info.propertyTags=(Array.isArray(source)?source:[source]).slice(0,45)
            .filter((tag):tag is string=>typeof tag==='string').map(tag=>tag.trim().slice(0,240)).filter(Boolean);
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

// Both the explorer and graph evaluate predicates against the whole private
// vault. Filtering a neighbor out never turns a connected note into an orphan.
export function noteFilter(query: string, links: Connections, favorites: Set<string>) {
  const terms = query.toLowerCase().match(/(?:[^\s"]+|"[^"]*")+/g) ?? [];
  return (note: Note) => terms.every(raw => {
    const negate = raw.startsWith('-') && raw.length > 1;
    const term = raw.slice(negate ? 1 : 0).replaceAll('"', '');
    const edges = links.get(note.id)!;
    const match = () => {
      if (term === 'is:orphan') return !edges.incoming.size && !edges.outgoing.size;
      if (term === 'is:favorite') return favorites.has(note.id);
      if (term === 'is:linked') return !!(edges.incoming.size || edges.outgoing.size);
      if (term.startsWith('path:')) return note.path.toLowerCase().includes(term.slice(5));
      if (term.startsWith('tag:') || term.startsWith('#')) {
        const tag = term.replace(/^(?:tag:|#)/, '');
        return metadata(note).tags.some(name => name.toLowerCase().startsWith(tag));
      }
      if (term.startsWith('property:')) {
        const [key, value] = term.slice(9).split('=', 2);
        return metadata(note).properties.some(([k, v]) => k.toLowerCase() === key && (!value || v.toLowerCase().includes(value)));
      }
      return note.path.toLowerCase().includes(term) || note.text.toLowerCase().includes(term);
    };
    return match() !== negate;
  });
}

export function today() {
  const now = new Date();
  return [now.getFullYear(), String(now.getMonth() + 1).padStart(2, '0'), String(now.getDate()).padStart(2, '0')].join('-');
}
