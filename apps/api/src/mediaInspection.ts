import { openAsBlob } from 'node:fs';
import { fileTypeFromBuffer,fileTypeFromFile } from 'file-type';
import { mediaTypes,samsung } from './mediaDraft.js';
import { samsungArchive } from './samsungArchive.js';
import { fingerprint,payloadSize,readPayload,scanAddress } from './scanProtocol.js';
import { scanBytes } from './scanner.js';

// Node only. The existing editor stages a file; the private scan binding
// receives bytes and must apply the same signature and archive checks.
export async function inspectMedia(source:string|Uint8Array<ArrayBuffer>,mime:string,scan:()=>Promise<boolean>) {
  if(mime!==samsung) {
    const detected=await (typeof source==='string'?fileTypeFromFile(source):fileTypeFromBuffer(source))
      .catch(()=>undefined);
    if(!detected || (detected.ext==='m4a'?'audio/mp4':detected.mime)!==mime)
      return {status:415,body:{error:'Unsupported media or file contents do not match the extension.'}};
  }
  const clean=await scan().catch(()=>undefined);
  if(clean===false) return {status:422,body:{error:'File rejected by the upload scanner.'}};
  if(clean!==true) return {status:503,body:{error:'Upload scanner unavailable. Retry later.'}};
  if(mime===samsung) {
    try { await samsungArchive(typeof source==='string'?await openAsBlob(source):new Blob([source])); }
    catch { return {status:415,body:{error:'Choose an unencrypted Samsung Notes archive with 1–200 pages and at most 48 MiB expanded.'}}; }
  }
}

// No listener or public route. Only a trusted service binding may invoke
// this Node handler. A failed inspection never returns a clean receipt.
export function privateScanner(endpoint:{host:string;port:number}) {
  return async (request:Request)=>{
    const reject=(status:number)=>new Response(null,{status});
    if(request.method!=='POST' || request.url!==scanAddress) return reject(404);
    const mime=request.headers.get('X-Media-Type');
    if(!mime || !mediaTypes.has(mime)) return reject(415);
    try {
      const bytes=await readPayload(request,payloadSize(request));
      if(!bytes) return reject(400);
      const blocked=await inspectMedia(bytes,mime,()=>scanBytes(endpoint,bytes));
      if(blocked) return reject(blocked.status);
      return new Response(null,{status:204,headers:{'X-Scanned-SHA256':await fingerprint(bytes),
        'X-Media-Type':mime,'Cache-Control':'no-store'}});
    } catch { return reject(503); }
  };
}
