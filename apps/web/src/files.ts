import { unzipSync, Zip, ZipPassThrough, strToU8 } from 'fflate';
import { mediaUrl, type NoteFile, type Vault } from './api';

const decoder = new TextDecoder('utf-8', { fatal: true });

export const mediaExtensions = '.png,.jpg,.jpeg,.gif,.webp,.pdf,.mp3,.wav,.m4a,.mp4,.webm';
const extensions = mediaExtensions.split(',');

export async function readNotes(files: File[], includeMedia: boolean) {
  const notes: NoteFile[] = [];
  const media: File[] = [];
  const mediaNames = new Set<string>();
  let mediaBytes = 0;
  const names = new Set<string>();
  let bytes = 0;
  let skipped = 0;
  function include(path: string, size: number) {
    const parts = path.split('/');
    if (path.endsWith('/')) return false;
    const name = parts.at(-1)!.normalize().toLowerCase();
    const attachment = includeMedia && extensions.some((extension) => name.endsWith(extension));
    if ((!attachment && !/\.(md|markdown)$/i.test(path)) || parts.some((part) => part.startsWith('.') || part.startsWith('_'))) {
      skipped++;
      return false;
    }
    if (path.includes('\\') || parts.some((part) => !part) || names.has(path)) throw Error('Invalid or duplicate file path.');
    if (attachment) {
      if (mediaNames.has(name)) throw Error(`Duplicate media filename: ${name}. Rename one copy or import notes only.`);
      mediaNames.add(name);
      mediaBytes += size;
      if (size > 25 * 1024 * 1024 || mediaNames.size > 200 || mediaBytes > 250 * 1024 * 1024) {
        throw Error('Choose up to 200 attachments, 25 MiB per file and 250 MiB total, or import notes only.');
      }
      return true;
    }
    names.add(path);
    bytes += size;
    if (names.size > 300 || bytes > 2 * 1024 * 1024) throw Error('Choose up to 300 notes totaling under 2 MiB.');
    return true;
  }

  if (files.length === 1 && /\.zip$/i.test(files[0].name)) {
    if (files[0].size > 32 * 1024 * 1024) throw Error('ZIPs must be under 32 MiB. Try importing a folder.');
    const entries = unzipSync(new Uint8Array(await files[0].arrayBuffer()), {
      filter: (file) => include(file.name, file.originalSize),
    });
    for (const [path, data] of Object.entries(entries)) {
      if (names.has(path)) notes.push({ path, text: decoder.decode(data) });
      else media.push(new File([new Uint8Array(data)], path.split('/').pop()!));
    }
  } else {
    for (const file of files) {
      const path = file.webkitRelativePath?.split('/').slice(1).join('/') || file.name;
      if (!include(path, file.size)) continue;
      if (names.has(path)) notes.push({ path, text: decoder.decode(await file.arrayBuffer()) });
      else media.push(file);
    }
  }
  if (!notes.length && !media.length) throw Error('No eligible files found. Choose Markdown, a folder or one ZIP.');
  return { notes, media, skipped };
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
  for (const file of vault.media) {
    const response = await fetch(mediaUrl(endpoint, file));
    if (!response.ok) throw Error('Attachment unavailable');
    const bytes = new Uint8Array(await response.arrayBuffer());
    if (bytes.length !== file.size) throw Error('Incomplete attachment');
    add(`Media/${file.name}`, bytes);
  }
  zip.end();
  const link = document.createElement('a');
  link.href = URL.createObjectURL(new Blob(chunks, { type: 'application/zip' }));
  link.download = `${vault.name}.zip`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}
