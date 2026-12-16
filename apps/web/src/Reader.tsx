import { useEffect, useState } from 'react';
import Markdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import remarkFrontmatter from 'remark-frontmatter';
import { visit } from 'unist-util-visit';
import type { Root, PhrasingContent } from 'mdast';
import { BookOpen } from 'lucide-react';
import { errorMessage, mediaUrl, request, type Media, type Note, type Site } from './api';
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
        children.push(match[1] ? { type: 'image', url, alt: label || dest } : {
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

export function Article({ note, notes, open, media = [], endpoint }: {
  note: Note; notes: Note[]; open: (id: string) => void; media?: Media[]; endpoint: string;
}) {
  return <article className="prose">
    <Markdown skipHtml remarkPlugins={[remarkFrontmatter, remarkGfm, wikiLinks]} components={{
      img: ({ alt, src }) => {
        const file = typeof src === 'string' && findMedia(media, src);
        return file ? <MediaPreview file={file} endpoint={endpoint} alt={alt} />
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
  </article>;
}

export function Reader({ site, endpoint }: { site: Site; endpoint: string }) {
  const [current, setCurrent] = useState('');
  const note = site.notes.find(({ id }) => id === current) ?? site.notes[0];
  return <div className={`reader ${site.theme}`}>
    <header><BookOpen /> {site.title}</header>
    <div className="pages">
      <nav aria-label="Site notes">{site.notes.map((item) => <button key={item.id} aria-pressed={note.id === item.id}
        onClick={() => setCurrent(item.id)}>{item.path.replace(/\.(md|markdown)$/i, '')}</button>)}
        {!!site.media?.length && <details className="site-files">
          <summary>Attachments ({site.media.length})</summary>
          {site.media.map((file) => <a key={file.id} href={mediaUrl(endpoint, file)} target="_blank" rel="noreferrer">{file.name}</a>)}
        </details>}
      </nav>
      <div>
        <small>{noteName(note.path)}</small>
        <Article note={note} notes={site.notes} media={site.media} endpoint={endpoint} open={setCurrent} />
      </div>
    </div>
  </div>;
}

export function Published({ id }: { id: string }) {
  const [site, setSite] = useState<Site>();
  const [error, setError] = useState('');
  useEffect(() => {
    const controller = new AbortController();
    request<Site>(`/sites/${id}`, { signal: controller.signal }).then(setSite)
      .catch((cause) => { if (!controller.signal.aborted) setError(errorMessage(cause)); });
    return () => controller.abort();
  }, [id]);
  return site ? <Reader site={site} endpoint={`/sites/${id}`} /> : <p className="center" role="status">{error || 'Opening site…'}</p>;
}
