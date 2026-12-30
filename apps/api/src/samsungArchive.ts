import { BlobReader, ZipReader } from '@zip.js/zip.js/index-native.js';

// Shared by the upload gate and browser worker. Never extract to filesystem paths.
export async function samsungArchive(blob: Blob, collect = false) {
  const reader = new ZipReader(new BlobReader(blob), {
    useWebWorkers:false, strictness:'strict', checkSignature:true, checkOverlappingEntry:true,
  });
  const files: Record<string,Uint8Array> = Object.create(null);
  const names = new Set<string>();
  const pages: string[] = [];
  let remaining = 48*1024*1024;
  let root: string | undefined;
  try {
    for await (const entry of reader.getEntriesGenerator()) {
      const path = entry.filename;
      const key = path.normalize().toLowerCase();
      if (names.size>=1000 || names.has(key) || path.length>300 || /[\\:\x00-\x1f]/.test(path) ||
        path.replace(/\/$/,'').split('/').some(p=>!p || ['.','..','__proto__','constructor','prototype'].includes(p)) ||
        entry.symlink || entry.encrypted || ![0,8].includes(entry.compressionMethod)) throw Error('Unsafe Samsung archive');
      names.add(key);
      if (entry.directory) continue;
      const size = entry.uncompressedSize;
      if (!Number.isSafeInteger(size) || size<0 || size>25*1024*1024 || (remaining-=size)<0) throw Error('Oversized note');
      if (/(^|\/)note\.note$/.test(path)) {
        if (root!==undefined || size<48) throw Error('Invalid note');
        root=path.slice(0,-9);
      }
      if (path.endsWith('.page')) pages.push(path);
      const buffer = collect ? new Uint8Array(size) : undefined;
      let offset=0;
      await entry.getData(new WritableStream<Uint8Array>({
        write(chunk) {
          if (offset+chunk.length>size) throw Error('Invalid size');
          buffer?.set(chunk,offset);
          offset+=chunk.length;
        },
      }));
      if (offset!==size) throw Error('Incomplete note');
      if (buffer) files[path]=buffer;
    }
    if (root===undefined || !pages.length || pages.length>200 || pages.some(p=>!p.startsWith(root!))) throw Error('Missing Samsung pages');
    return files;
  } finally { await reader.close(); }
}
