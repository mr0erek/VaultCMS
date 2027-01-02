import { fail,json,missing,RequestFailure } from './editorHttp.js';
import { describe } from './editorView.js';
import type { StoredMedia } from './media.js';
import { mediaConflict,planAttachment,uploadInput,type MediaStore } from './mediaDraft.js';
import type { DraftKey } from './noteDraft.js';
import { checkBucket,readObject,unavailable,writeObject,type Bucket } from './privateBucket.js';
import { fingerprint,maxUpload,payloadSize,readPayload,scanAddress } from './scanProtocol.js';
import type { Database } from './sqlNotes.js';
import { quotaError,reconcile,trackObject,type UploadStore } from './uploadStore.js';

export type PrivateMedia={bucket:Bucket;scanner:{fetch(request:Request):Promise<Response>}};
const limits={fileLimit:maxUpload,vaultLimit:250*1024**2,countLimit:200,accountMediaBytes:1024**3};
const disabled={backend:'disabled',accountMediaBytes:0,fileLimit:0,vaultLimit:0,countLimit:0};
export function mediaUsage(media?:PrivateMedia) {
  return media?.bucket && typeof media.scanner?.fetch==='function'?{backend:'r2',...limits}:disabled;
}
const expired=()=>new RequestFailure(fail(401,'Upload session expired.'));
const conflict=()=>fail(409,mediaConflict);
const objectKey=(key:DraftKey,id:string)=>`vaultcms/${key.vaultId}/${id}`;

async function inspect(scanner:PrivateMedia['scanner'],bytes:Uint8Array<ArrayBuffer>,mime:string,
  hash:string,signal:AbortSignal) {
  const offline=()=>fail(503,'Upload scanner unavailable. Retry later.');
  try {
    const request=new Request(scanAddress,{method:'POST',redirect:'manual',signal,
      headers:{'Content-Type':'application/octet-stream','Content-Length':String(bytes.length),'X-Media-Type':mime},
      body:bytes});
    const stopped=new Promise<null>(resolve=>signal.addEventListener('abort',()=>resolve(null),{once:true}));
    const response=await Promise.race([scanner.fetch(request),stopped]);
    if(!response || signal.aborted) return offline();
    if(response.status===415) return fail(415,'Unsupported media or invalid file contents.');
    if(response.status===422) return fail(422,'File rejected by the upload scanner.');
    if(response.status!==204 || response.redirected || response.headers.get('X-Media-Type')!==mime ||
      response.headers.get('X-Scanned-SHA256')!==hash) return offline();
  } catch { return offline(); }
}

async function upload(request:Request,key:DraftKey,store:MediaStore,uploads:UploadStore,media:PrivateMedia,
  file:StoredMedia,revision:number) {
  const lease=await uploads.acquire();
  if(!lease) {
    const busy=fail(429,'An upload is in progress. Retry shortly.');
    busy.headers.set('Retry-After','5');
    return busy;
  }
  const {token}=lease,{bucket,scanner}=media;
  const abort=new AbortController();
  const heartbeat=setInterval(async()=>{
    try {
      if(!await uploads.renew(token)) abort.abort();
    } catch { abort.abort(); }
  },15000);
  abort.signal.addEventListener('abort',()=>clearInterval(heartbeat),{once:true});
  const active=async()=>{
    const current=await uploads.renew(token);
    if(!current || abort.signal.aborted || request.signal.aborted) throw expired();
    return current;
  };
  const timeout=setTimeout(()=>abort.abort(),900000);
  try {
    const error=quotaError(await uploads.totals(),file.size,{driver:'r2',...limits});
    if(error) return fail(413,error);
    const bytes=await readPayload(request,file.size,abort.signal);
    if(!bytes) return fail(400,'Incomplete upload.');
    await active();
    const sha256=await fingerprint(bytes);
    const rejected=await inspect(scanner,bytes,file.mime,sha256,abort.signal);
    if(rejected) return rejected;
    await active();
    const path=objectKey(key,file.id);
    // Queue before writing. An uncertain R2 or D1 outcome must be reconciled
    // against the committed draft and live references, never blindly deleted.
    const done=await trackObject(uploads,key,file.id,'r2');
    const started=Date.now();
    if(!await writeObject(bucket,path,bytes,sha256)) {
      await done();
      throw unavailable();
    }
    clearInterval(heartbeat);
    const current=await active();
    if(Date.now()-started>600000) throw expired();
    if(!await store.attach(key,revision,{...file,sha256},current)) {
      await bucket.delete(path).then(done).catch(()=>{});
      return conflict();
    }
    await done();
    return json({file:describe(file),revision:revision+1},201);
  } finally {
    clearInterval(heartbeat);
    clearTimeout(timeout);
    await uploads.release(token).catch(()=>{}); // A revoked writer's lease expires in SQL.
  }
}

export async function mediaRequest(request:Request,url:URL,db:Database,owner:string,key:DraftKey,
  store:MediaStore,media:PrivateMedia|undefined,id?:string) {
  const {method}=request;
  if(!media?.bucket) return method==='POST'?fail(403,'Media uploads are disabled on this installation.'):missing();
  const vault=await store.readMedia(key);
  if(!vault) return missing();
  const uploads=store.uploads(owner),{bucket}=media;
  const params=url.searchParams;
  if(new Set(params.keys()).size!==params.size) return fail(400,'Duplicate media parameter.');
  if(!id && method==='GET') {
    const {bytes,byStore}=await uploads.totals();
    const writable=mediaUsage(media).backend==='r2';
    return json({used:bytes,connections:[{name:'r2',kind:'r2',selected:writable,writable,used:byStore.get('r2')??0}],
      locations:Object.fromEntries((vault.media??[]).map(file=>[file.id,file.backend]))});
  }
  if(!id && method==='POST') {
    if(mediaUsage(media).backend!=='r2') return fail(503,'Upload scanner unavailable. Retry later.');
    const parsed=uploadInput.safeParse(Object.fromEntries(params)),size=payloadSize(request);
    if(!parsed.success || !size) return fail(400,'Choose a nonempty file with a plain filename.');
    if(parsed.data.connection!==undefined && parsed.data.connection!=='r2') return fail(403,'Storage connection unavailable.');
    const plan=planAttachment(vault,parsed.data,size,'r2',limits);
    if(!plan.file) return fail(plan.status,plan.error);
    await checkBucket(db,bucket);
    await reconcile(uploads,async(backend,path)=>{
      if(backend!=='r2') throw unavailable();
      await bucket.delete(path);
    });
    return upload(request,key,store,uploads,media,plan.file,parsed.data.revision);
  }
  if(!id || !/^[a-f0-9-]{36}$/.test(id) || !['GET','HEAD','DELETE'].includes(method)) return missing();
  const file=vault.media?.find(item=>item.id===id);
  if(!file) return missing();
  if(file.backend!=='r2') throw unavailable();
  await checkBucket(db,bucket);
  const path=objectKey(key,id);
  if(method!=='DELETE') {
    const response=await readObject(request,bucket,path,file,params.get('download')==='1');
    try {
      // Recheck the session and workspace after waiting on object storage.
      await db.prepare('SELECT 1').all();
      return response;
    } catch(error) {
      await response.body?.cancel().catch(()=>{});
      throw error;
    }
  }
  if(vault.live?.media.some(item=>item.id===id)) return fail(409,'Remove this file from the published site before deleting it.');
  if(params.get('revision')!==String(vault.revision)) return conflict();
  const done=await trackObject(uploads,key,id,'r2');
  if(!await store.detach(key,vault,file)) return conflict();
  await bucket.delete(path).then(done).catch(()=>{});
  return json({revision:vault.revision+1});
}
