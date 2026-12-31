import Markdown from 'react-markdown';
import type { ReactNode } from 'react';
import remarkGfm from 'remark-gfm';
import remarkFrontmatter from 'remark-frontmatter';
import { visit } from 'unist-util-visit';
import type { Root, PhrasingContent } from 'mdast';
import { mediaUrl, type Media, type Note } from './api';
import { findMedia, MediaPreview } from './MediaPreview';

export const noteName = (path: string) => path.split('/').pop()!.replace(/\.(markdown|md)$/i, '');

// Only transform ordinary Markdown text, never code, HTML, or existing links.
export function wikiLinks() {
  return (tree: Root) => {
    visit(tree, 'text', (node, index, parent) => {
      if (!parent || index == null || parent.type === 'link' || parent.type === 'linkReference') return;
      const children: PhrasingContent[] = [];
      let start = 0;
      for (const match of node.value.matchAll(/(!?)\[\[([^\]\n]+)\]\]/g)) {
        const [dest, label] = match[2].split('|');
        children.push({ type: 'text', value: node.value.slice(start, match.index) });
        const url = encodeURIComponent(dest.split('#')[0].trim());
        const page = dest.match(/\.sdocx(#page=\d+)$/i)?.[1] ?? '';
        children.push(match[1] ? { type: 'image', url:url+page, alt: label || dest } : {
          type: 'link', url: `#wiki/${url}`,
          children: [{ type: 'text', value: label || dest }],
        });
        start = match.index + match[0].length;
      }
      if (!start) return;
      children.push({ type: 'text', value: node.value.slice(start) });
      parent.children.splice(index, 1, ...children);
      return index + children.length;
    });
  };
}

export function findNote(notes: Note[], href: string, source: string) {
  let path: string;
  try { path = decodeURIComponent(href.replace(/^#wiki\//, '').split('#')[0]); }
  catch { return; }
  if (!path) return;
  const parts = source.split('/').slice(0, -1);
  for (const token of path.split('/')) {
    if (token === '..') parts.pop();
    else if (token !== '.') parts.push(token);
  }
  const key = (value: string) => value.replace(/\.(markdown|md)$/i, '').toLowerCase();
  const matches = notes.filter((item) => key(item.path).endsWith('/' + key(path)));
  return notes.find((item) => key(item.path) === key(parts.join('/'))) ??
    notes.find((item) => key(item.path) === key(path)) ?? (matches.length === 1 ? matches[0] : undefined);
}

export function Article({ note, notes, open, media = [], endpoint, children, reading=false }: {
  reading?: boolean;
  children?: ReactNode;
  note: Note; notes: Note[]; open: (id: string) => void; media?: Media[]; endpoint: string;
}) {
  return <article className="prose" tabIndex={reading?-1:undefined} aria-label={reading?noteName(note.path):undefined}>
    <Markdown skipHtml remarkPlugins={[remarkFrontmatter, remarkGfm, wikiLinks]} components={{
      img: ({ alt, src }) => {
        const file = typeof src === 'string' && findMedia(media, src);
        return file ? <MediaPreview file={file} endpoint={endpoint} alt={alt} fragment={src?.match(/#page=\d+$/i)?.[0]} />
          : <span className="unresolved">{alt || 'Attachment'} · unavailable</span>;
      },
      a: ({ href, children }) => {
        if (href && /^(https?:\/\/|mailto:)/i.test(href)) {
          return <a href={href} target="_blank" rel="noreferrer">{children}</a>;
        }
        const target = href && findNote(notes, href, note.path);
        const file = !target && href && findMedia(media, href.replace(/^#wiki\//, ''));
        if (file) return <a href={mediaUrl(endpoint, file)} target="_blank" rel="noreferrer">{children}</a>;
        return target ? <button className="wikilink" onClick={() => open(target.id)}>{children}</button>
          : <span className="unresolved" title="Note unavailable">{children}</span>;
      },
    }}>{note.text}</Markdown>
    {children}
  </article>;
}
