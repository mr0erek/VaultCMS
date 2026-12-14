export const decodePath = value => {
  try { return decodeURIComponent(value); } catch { return value; }
};

export function vaultPath(value) {
  if (typeof value !== 'string' || /[\\\x00-\x1f]/.test(value)) return '';
  const parts = [];
  for (const part of value.normalize('NFC').split('/')) {
    if (!part || part === '.') continue;
    if (part === '..') {
      if (!parts.length) return '';
      parts.pop();
    } else parts.push(part);
  }
  return parts.join('/');
}

export const directory = path => path?.split('/').slice(0, -1).join('/') ?? '';
const normalized = value => value.normalize('NFC').toLowerCase();
export const withoutMarkdown = value => value.replace(/\.(?:markdown|md)$/i, '');
export const notePath = note => note.path || `${note.folder}/${note.title}.md`;
export const fileHref = (path, anchor) => path ? `#files/${encodeURIComponent(path)}${anchor ? '/'+encodeURIComponent(anchor) : ''}` : '#files';
export const noteUrl = (note, heading) => `#notes/${encodeURIComponent(note.id)}${heading ? '/' + encodeURIComponent(heading) : ''}`;

export function findFile(items, reference, source, pathOf, strip = value => value, aliases = () => []) {
  const decoded = decodePath(reference.trim());
  if (!decoded) return undefined;
  const root = vaultPath(decoded);
  const relative = decoded.startsWith('/') ? '' : vaultPath([directory(source), decoded].filter(Boolean).join('/'));
  const ordered=decoded.startsWith('./')||decoded.startsWith('../')?[relative]:[relative,root];
  const paths = [...new Set(ordered.filter(Boolean).map(strip))];
  for (const candidate of paths) {
    const exact = items.find(item => strip(pathOf(item)) === candidate);
    if (exact) return exact;
    const matches = items.filter(item => normalized(strip(pathOf(item))) === normalized(candidate));
    if (matches.length) return matches.length === 1 ? matches[0] : undefined;
  }
  if (decoded.includes('/')) return undefined;
  const key = normalized(strip(decoded));
  const matches = items.filter(item => [pathOf(item).split('/').at(-1), ...aliases(item)]
    .some(value => typeof value === 'string' && normalized(strip(value)) === key));
  return matches.length === 1 ? matches[0] : undefined;
}

export function findNote(notes, reference, current) {
  if (typeof reference !== 'string') return undefined;
  return findFile(notes, reference, typeof current === 'string' ? current : current && notePath(current),
    notePath, withoutMarkdown, note => [note.title, ...(note.aliases ?? [])])
    ?? notes.find(note => note.id === reference);
}

export const findAttachment = (assets, reference, source) => findFile(assets ?? [], reference, source, asset => asset.path);

export const findCanvasFile = (items, path, source, pathOf, strip) => {
  if (typeof path!=='string' || !path) return undefined;
  const root=vaultPath(decodePath(path));
  return (root && items.find(item=>pathOf(item)===root)) || findFile(items,path,source,pathOf,strip);
};
