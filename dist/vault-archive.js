// Read the ZIP directory once. Each selected file is then accessed by its byte range.
import { inflateSync, strFromU8 } from './vendor/fflate.js';

const maxDirectory = 16 * 1024 * 1024;
const footerSize = 22;
const localHeaderSize = 30;
const directoryHeaderSize = 46;
const directorySignature = 0x02014b50;
const localSignature = 0x04034b50;
const footerSignature = 0x06054b50;
const readRange = (file,start,end) => file.slice(start,end).arrayBuffer();

export async function vaultArchive(file) {
  const tailStart=Math.max(0,file.size-footerSize-65535);
  const tail=new DataView(await readRange(file,tailStart,file.size));
  let footer=tail.byteLength-footerSize;
  while (footer>=0 && (tail.getUint32(footer,true)!==footerSignature ||
    footer+footerSize+tail.getUint16(footer+20,true)!==tail.byteLength)) footer--;
  if (footer<0) throw Error('The ZIP directory could not be found.');
  const count=tail.getUint16(footer+10,true);
  const size=tail.getUint32(footer+12,true);
  const start=tail.getUint32(footer+16,true);
  if (tail.getUint16(footer+4,true) || tail.getUint16(footer+6,true) ||
    tail.getUint16(footer+8,true)!==count || count===65535 || size===0xffffffff || start===0xffffffff) {
    throw Error('Choose an Obsidian folder or a single-part, standard ZIP.');
  }
  // Some archivers set the version to ZIP64 while also writing a valid standard directory.
  if(start+size>tailStart+footer || size>maxDirectory || count>20000) throw Error('The ZIP directory is invalid or too large.');
  const records=new DataView(await readRange(file,start,start+size));
  const entries=[];
  let offset=0;
  for(let n=0;n<count;n++) {
    if(offset+directoryHeaderSize>size || records.getUint32(offset,true)!==directorySignature)
      throw Error('The ZIP directory is incomplete.');
    const nameLength=records.getUint16(offset+28,true);
    const nameStart=offset+directoryHeaderSize;
    const end=nameStart+nameLength+records.getUint16(offset+30,true)+records.getUint16(offset+32,true);
    if(end>size) throw Error('A ZIP entry has an invalid name.');
    const flags=records.getUint16(offset+8,true);
    const name=strFromU8(new Uint8Array(records.buffer,nameStart,nameLength),!(flags&0x800));
    entries.push({
      name,flags,method:records.getUint16(offset+10,true),compressed:records.getUint32(offset+20,true),
      size:records.getUint32(offset+24,true),offset:records.getUint32(offset+42,true)
    });
    offset=end;
  }
  return {entries,async read(entry,type) {
    if(entry.flags&1) throw Error('This ZIP entry is encrypted.');
    if(entry.offset+localHeaderSize>start) throw Error('The ZIP entry offset is invalid.');
    const local=new DataView(await readRange(file,entry.offset,entry.offset+localHeaderSize));
    if(local.getUint32(0,true)!==localSignature || local.getUint16(8,true)!==entry.method)
      throw Error('The ZIP entry header is invalid.');
    const dataStart=entry.offset+localHeaderSize+local.getUint16(26,true)+local.getUint16(28,true);
    if(dataStart+entry.compressed>start) throw Error('The ZIP entry data is incomplete.');
    const data=file.slice(dataStart,dataStart+entry.compressed,type);
    if (entry.method===0 && data.size===entry.size) return data;
    if (entry.method!==8) throw Error('This ZIP compression method is unavailable.');
    return inflateEntry(data,entry.size,type);
  }};
}

async function inflateEntry(data,size,type) {
  let inflater;
  try { inflater=new DecompressionStream('deflate-raw'); } catch { /* Older browsers use the bundled inflater. */ }
  if(!inflater) {
    const bytes=inflateSync(new Uint8Array(await data.arrayBuffer()),{out:new Uint8Array(size)});
    if(bytes.length!==size) throw Error('The ZIP entry size is invalid.');
    return new Blob([bytes],{type});
  }
  const reader=data.stream().pipeThrough(inflater).getReader();
  const chunks=[];
  let total=0;
  try {
    for(;;) {
      const {value,done}=await reader.read();
      if(done) break;
      total+=value.byteLength;
      if(total>size) throw Error('The ZIP entry exceeds its recorded size.');
      chunks.push(value);
    }
    if(total!==size) throw Error('The ZIP entry size is invalid.');
    return new Blob(chunks,{type});
  } catch(error) {
    await reader.cancel().catch(()=>{});
    throw error;
  } finally { reader.releaseLock(); }
}
