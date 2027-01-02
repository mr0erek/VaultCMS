import { fail,RequestFailure } from './editorHttp.js';
import type { StoredMedia } from './media.js';
import { disposition,mediaTypes } from './mediaDraft.js';
import { hex } from './scanProtocol.js';
import type { Database } from './sqlNotes.js';

// Minimum private R2 binding surface. No credentials, signed links or bucket
// names enter a browser response. The editor cannot provision a binding.
type ObjectInfo={size:number;checksums:{sha256?:ArrayBuffer}};
type Range={offset:number;length:number};
type ObjectBody=ObjectInfo & {body:ReadableStream<Uint8Array>;range?:Range};
export interface Bucket {
  head(key:string):Promise<ObjectInfo|null>;
  get(key:string,options:{range?:Range}):Promise<ObjectBody|null>;
  put(key:string,bytes:Uint8Array<ArrayBuffer>,options:{onlyIf:{etagDoesNotMatch:string};sha256:string}):Promise<ObjectInfo|null>;
  delete(key:string):Promise<void>;
}
export const marker='vaultcms/.private-bucket';
export const unavailable=()=>new RequestFailure(fail(503,'Private attachment storage unavailable.'));
const matches=(object:ObjectInfo|null,size:number,sha256?:string)=>
  object?.size===size && !!object.checksums.sha256 && hex(object.checksums.sha256)===sha256;

export async function checkBucket(db:Database,bucket:Bucket) {
  const row=await db.prepare('SELECT fingerprint FROM private_bucket WHERE slot=1').all();
  const expected=row.results[0]?.fingerprint;
  if(!row.success || typeof expected!=='string' ||
    !matches(await bucket.head(marker).catch(()=>null),32,expected)) throw unavailable();
}

export async function writeObject(bucket:Bucket,key:string,bytes:Uint8Array<ArrayBuffer>,sha256:string) {
  const created=await bucket.put(key,bytes,{onlyIf:{etagDoesNotMatch:'*'},sha256}).catch(()=>{throw unavailable();});
  if(!created) return false;
  if(!matches(created,bytes.length,sha256)) throw unavailable();
  return true;
}

function byteRange(header:string,size:number):Range|undefined {
  const pair=/^bytes=(\d*)-(\d*)$/i.exec(header);
  if(!pair || (!pair[1] && !pair[2])) return;
  const start=pair[1]?Number(pair[1]):Math.max(0,size-Number(pair[2]));
  const end=pair[1] && pair[2]?Math.min(Number(pair[2]),size-1):size-1;
  if(!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start>end) return;
  return {offset:start,length:end-start+1};
}

export async function readObject(request:Request,bucket:Bucket,key:string,file:StoredMedia,download:boolean) {
  const {size,mime,sha256}=file;
  if(!mediaTypes.has(mime) || !Number.isSafeInteger(size) || size<=0 || !sha256) throw unavailable();
  const header=request.headers.get('Range');
  const range=header===null?undefined:byteRange(header,size);
  if(header!==null && !range) return new Response(null,{status:416,headers:{'Content-Range':`bytes */${size}`}});
  let body=null;
  if(request.method==='HEAD') {
    if(!matches(await bucket.head(key).catch(()=>null),size,sha256)) throw unavailable();
  } else {
    const object=await bucket.get(key,{range}).catch(()=>null);
    if(!object || !matches(object,size,sha256) ||
      (range && (object.range?.offset!==range.offset || object.range.length!==range.length))) {
      await object?.body.cancel().catch(()=>{});
      throw unavailable();
    }
    body=object.body;
  }
  const headers=new Headers({'Content-Type':mime,'Content-Disposition':disposition(file,download),
    'Content-Length':String(range?.length??size),'Accept-Ranges':'bytes',
    'Content-Security-Policy':"default-src 'none'; frame-ancestors 'none'; sandbox"});
  if(range) headers.set('Content-Range',`bytes ${range.offset}-${range.offset+range.length-1}/${size}`);
  return new Response(body,{status:range?206:200,headers});
}
