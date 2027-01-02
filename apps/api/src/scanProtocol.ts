// Private service binding only. Never derive this address, or forward
// credentials, filenames, paths or other headers, from the browser request.
export const scanAddress='https://scanner.invalid/inspect';
export const maxUpload=25*1024**2;

export function payloadSize(request:Request) {
  const h=request.headers,length=h.get('Content-Length')??'';
  if(h.has('Content-Encoding') || h.get('Content-Type')?.toLowerCase()!=='application/octet-stream' ||
    !/^[1-9]\d{0,14}$/.test(length)) return 0;
  return Number(length);
}

// Bound allocation and count the actual bytes on both sides of the binding.
export async function readPayload(request:Request,size:number,signal?:AbortSignal) {
  if(!Number.isSafeInteger(size) || size<1 || size>maxUpload) return;
  const reader=request.body?.getReader();
  if(!reader) return;
  const cancel=()=>{void reader.cancel().catch(()=>{});};
  signal?.addEventListener('abort',cancel,{once:true});
  const bytes=new Uint8Array(size);
  let offset=0;
  try {
    for(;;) {
      const {done,value}=await reader.read();
      if(done) return !signal?.aborted && offset===size?bytes:undefined;
      bytes.set(value,offset);
      offset+=value.byteLength;
    }
  } catch {
    cancel();
  } finally {
    signal?.removeEventListener('abort',cancel);
    reader.releaseLock();
  }
}

export function hex(bytes:ArrayBuffer) {
  return Array.from(new Uint8Array(bytes),b=>b.toString(16).padStart(2,'0')).join('');
}
export async function fingerprint(bytes:Uint8Array<ArrayBuffer>) {
  return hex(await crypto.subtle.digest('SHA-256',bytes));
}
