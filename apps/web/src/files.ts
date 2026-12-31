import { Zip, ZipPassThrough, strToU8 } from 'fflate';
import { formatBytes, mediaUrl, type NoteFile, type Vault } from './api';
import { selection, mediaLimits, type Archive } from './importRules';
import {mediaPath} from '../../vault-paths.mjs';
export const importedPath=new WeakMap<File,string>();
export { mediaExtensions } from './importRules';

// Check the whole batch before changing any documents in an existing vault.
// The server also checks total usage across workspaces under its upload lease.
export function batchLimit({media,storage}: Vault, files: File[]) {
  if (!files.length) return;
  const oversized=files.find(file=>file.size>storage.fileLimit);
  if (oversized) return `${oversized.name} exceeds ${formatBytes(storage.fileLimit)}.`;
  const remaining=Math.max(0,storage.countLimit-media.length);
  const bytes=Math.max(0,storage.vaultLimit-media.reduce((sum,m)=>sum+m.size,0));
  if (files.length>remaining || files.reduce((sum,f)=>sum+f.size,0)>bytes)
    return `This vault has room for ${remaining} more files and ${formatBytes(bytes)}. Choose a smaller batch.`;
}

const decoder = new TextDecoder('utf-8', { fatal: true });

async function unzip(file: File, includeMedia: boolean): Promise<Archive> {
  if (file.size > 32 * 1024 * 1024) throw Error('ZIPs must be under 32 MiB. Try importing a folder.');
  const worker = new Worker(new URL('./unzip.worker.ts', import.meta.url), { type: 'module' });
  let timer: number | undefined;
  try {
    return await new Promise<Archive>((resolve, reject) => {
      timer = window.setTimeout(() => reject(Error('ZIP processing timed out. Try importing a folder.')), 60000);
      worker.onerror = () => reject(Error('Could not open this ZIP. Try importing a folder.'));
      worker.onmessage = ({ data }) => data.error ? reject(Error(data.error)) : resolve(data);
      worker.postMessage({ file, includeMedia, mediaLimits });
    });
  } finally {
    window.clearTimeout(timer);
    worker.terminate();
  }
}

export async function readNotes(files: File[], includeMedia: boolean) {
  const notes: NoteFile[] = [];
  const resources: NoteFile[] = [];
  const media: File[] = [];
  const archive = files.length === 1 && /\.zip$/i.test(files[0].name) ? await unzip(files[0], includeMedia) : undefined;
  const entries = archive?.entries ?? files.map(file => ({ path: file.webkitRelativePath?.split('/').slice(1).join('/') || file.name, file }));
  const include = selection(includeMedia);
  let skipped = archive?.skipped ?? 0;
  for (const { path, file } of entries) {
    const kind = include(path, file.size);
    if (!kind) { skipped++; continue; }
    if (kind === 'media') {
      if(archive||file.webkitRelativePath)importedPath.set(file,path);
      media.push(file);
    }
    else (kind === 'resource' ? resources : notes).push({ path, text: decoder.decode(await file.arrayBuffer()) });
  }
  if (notes.length > 300 || resources.length > 50) throw Error('Choose up to 300 notes and 50 Canvas or Base files.');
  if (!notes.length && !media.length && !resources.length) throw Error('No eligible files found. Choose Markdown, a folder or one ZIP.');
  return { notes, resources, media, skipped };
}

export async function downloadVault(vault: Vault, endpoint: string) {
  // Store each entry as a Blob chunk so a large vault never needs a second full ZIP buffer.
  const chunks: Blob[] = [];
  const zip = new Zip((error, data) => {
    if (error) throw error;
    chunks.push(new Blob([new Uint8Array(data)]));
  });
  function add(path: string, data: Uint8Array) {
    const entry = new ZipPassThrough(path);
    zip.add(entry);
    entry.push(data, true);
  }
  for (const note of vault.notes) add(note.path, strToU8(note.text));
  for (const resource of vault.resources ?? []) add(resource.path, strToU8(resource.text));
  for (const file of vault.media) {
    const response = await fetch(mediaUrl(endpoint, file));
    if (!response.ok) throw Error('Attachment unavailable');
    const bytes = new Uint8Array(await response.arrayBuffer());
    if (bytes.length !== file.size) throw Error('Incomplete attachment');
    add(mediaPath(file), bytes);
  }
  zip.end();
  const link = document.createElement('a');
  link.href = URL.createObjectURL(new Blob(chunks, { type: 'application/zip' }));
  link.download = `${vault.name}.zip`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}
