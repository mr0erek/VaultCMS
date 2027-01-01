// This replaces endpoint.js only in a reviewed standalone distribution.
// Ignore query strings, including site and preview parameters.
export const endpoint = './site.json';
export const privateView = false;
export const currentFragment = () => location.hash;
export const readerPath = fragment => fragment;
export function publishedAssetUrl(value) {
  return typeof value === 'string' &&
    /^\.\/media\/[a-f0-9-]{36}\.(png|jpe?g|gif|webp|pdf|mp3|wav|m4a|mp4|webm)$/.test(value) ? value : '';
}
export function asset(file) {
  const url = publishedAssetUrl(`./media/${file.id}.${file.name.split('.').at(-1).toLowerCase()}`);
  if (!url) throw Error('Invalid published attachment.');
  return {path:file.path ?? `Media/${file.name}`,size:file.size,url,unlisted:!!file.unlisted};
}
