export const mediaExtensions = '.png,.jpg,.jpeg,.gif,.webp,.pdf,.mp3,.wav,.m4a,.mp4,.webm,.sdocx';
const extensions = mediaExtensions.split(',');
export interface Archive { entries: { path: string; file: File }[]; skipped: number }

import type { StorageInfo } from './api';
export let mediaLimits:StorageInfo;
export function setMediaLimits(storage:StorageInfo){ mediaLimits=storage; }
export function selection(includeMedia: boolean, storage=mediaLimits) {
  const names = new Set<string>();
  const limits = {
    media: { count: storage.countLimit, bytes: storage.vaultLimit, single: storage.fileLimit },
    resource: { count: 50, bytes: 512 * 1024, single: 256 * 1024 },
    note: { count: 300, bytes: 2 * 1024 * 1024, single: 2 * 1024 * 1024 },
  };
  return (path: string, size: number) => {
    const parts = path.split('/');
    const name = parts.at(-1)!.normalize().toLowerCase();
    const kind = includeMedia && extensions.some(ext => name.endsWith(ext)) ? 'media'
      : /\.(canvas|base)$/i.test(name) ? 'resource' : /\.(md|markdown)$/i.test(name) ? 'note' : undefined;
    if (!kind || /^session-.*\.(md|markdown)$/i.test(name) || parts.some(part => /^[._]/.test(part))) return;
    if (path.length > 240 || path !== path.trim() || /[\\:*?"<>|\x00-\x1f]/.test(path) || parts.some(part => !part || /[. ]$/.test(part))) {
      throw Error('Invalid file path. Use vault-relative paths of up to 240 characters.');
    }
    const key = kind === 'media' ? name : path.normalize().toLowerCase();
    if (names.has(key)) throw Error(`Duplicate ${kind} filename: ${key}. Rename one copy before importing.`);
    names.add(key);
    const limit = limits[kind];
    limit.bytes -= size;
    if (!Number.isSafeInteger(size) || size < 0 || size > limit.single || --limit.count < 0 || limit.bytes < 0) {
      if(kind==='media') throw Error(`Media limits: ${storage.countLimit} files, ${storage.fileLimit/1024**2} MiB each, ${storage.vaultLimit/1024**2} MiB per vault.`);
      throw Error(`The ${kind} selection exceeds the file count or size limit. Import a smaller selection.`);
    }
    return kind;
  };
}
