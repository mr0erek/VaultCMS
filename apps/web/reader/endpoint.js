// Only the site identifier or a revision-bound private preview is accepted.
// Never take an arbitrary URL or a credential from the page query.
const clean = document.querySelector('meta[name="vault-site"]')?.content;
const site = /^\?site=([0-9a-f]{24})$/.exec(clean ? `?site=${clean}` : location.search);
const preview = !clean && /^\?preview=([0-9a-f]{24})\.([0-9a-f]{24})\.([1-9]\d{0,14})$/.exec(location.search);
export const privateView = !!preview;
// Keep the reader's internal fragments intact. Only clean public entries
// translate a whole-note route to a stable, rename-safe path.
const base=clean && /^\/s\/[a-z0-9-]+/.exec(location.pathname)?.[0];
export function currentFragment() {
  const id=base && /\/n\/([a-f0-9-]{36})\/?$/.exec(location.pathname)?.[1];
  return location.hash || (id ? `#notes/${id}` : '');
}
export function readerPath(fragment) {
  if (!base) return fragment;
  const id=/^#notes\/([a-f0-9-]{36})$/.exec(fragment)?.[1];
  return base+(id ? `/n/${id}` : fragment==='#portfolio' ? '' : fragment);
}
const root = site ? `/api/v1/sites/${site[1]}` : preview ?
  `/api/v1/workspaces/${preview[1]}/vaults/${preview[2]}` : '';
export const endpoint = preview ? `${root}/preview/${preview[3]}` : root;
const media = `${root}/media/`;
export function publishedAssetUrl(value) {
  return root && typeof value === 'string' && value.startsWith(media) &&
    /^[a-f0-9-]{36}\?ext=\.[a-z0-9]{2,5}$/.test(value.slice(media.length)) ? value : '';
}
export function asset(file) {
  const extension = file.name.split('.').at(-1).toLowerCase();
  const url = publishedAssetUrl(`${media}${file.id}?ext=.${extension}`);
  if (!url) throw Error('Invalid published attachment.');
  return { path: file.path??`Media/${file.name}`, size: file.size, url, unlisted: !!file.unlisted };
}
