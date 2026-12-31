import { BlobReader, ZipReader } from '@zip.js/zip.js/index-native.js';
import { selection, type Archive } from './importRules';

self.onmessage = async ({ data }: MessageEvent<{ file: File; includeMedia: boolean; mediaLimits:import('./api').StorageInfo }>) => {
  const archive: Archive = { entries: [], skipped: 0 };
  const include = selection(data.includeMedia,data.mediaLimits);
  const reader = new ZipReader(new BlobReader(data.file), {
    useWebWorkers: false, strictness: 'strict', checkSignature: true, checkOverlappingEntry: true,
  });
  try {
    let count = 0, expanded=0;
    for await (const entry of reader.getEntriesGenerator()) {
      if (++count > 2000) throw Error('Choose a ZIP with at most 2,000 entries.');
      if (entry.directory) continue;
      const { filename: path, uncompressedSize: size } = entry;
      if (entry.symlink || !include(path, size)) { archive.skipped++; continue; }
      if ((expanded+=size)>256*1024**2) throw Error('Expanded ZIP exceeds 256 MiB.');
      if (entry.encrypted || ![0,8].includes(entry.compressionMethod)) throw Error('Use unencrypted, stored or deflated ZIP files.');
      const chunks: BlobPart[] = [];
      let bytes = 0;
      await entry.getData(new WritableStream<Uint8Array>({
        write(chunk) {
          bytes += chunk.byteLength;
          if (bytes > size) throw Error('A ZIP entry exceeds its declared size.');
          chunks.push(new Uint8Array(chunk));
        },
      }));
      if (bytes !== size) throw Error('Incomplete ZIP entry.');
      archive.entries.push({ path, file: new File(chunks, path.split('/').at(-1)!) });
    }
    self.postMessage(archive);
  } catch (error) {
    self.postMessage({ error: `ZIP import stopped: ${error instanceof Error ? error.message : 'Invalid archive'}. Try importing a folder.` });
  } finally { await reader.close(); }
};
