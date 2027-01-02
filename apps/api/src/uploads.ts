import { createWriteStream } from 'node:fs';
import { mkdtemp, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import type { Request } from 'express';
import type { openCollections } from './db.js';
import { quotaError,reconcile,type Lease,type UploadStore } from './uploadStore.js';
import { mongoUploads } from './mongoUploads.js';
import type { Storage } from './storage.js';
import { activeOwner } from './owner.js';

export type Collections = Awaited<ReturnType<typeof openCollections>>;
export type Scan = (path: string) => Promise<boolean>;
export interface UploadOptions {
  scan: Scan; driver:keyof Storage|'disabled';
  connectionLimit?:number;
  fileLimit:number; vaultLimit:number; countLimit:number; accountMediaBytes:number;
}

const heartbeatMs = 15000;
let active = 0;
// One writer per account across replicas. Recount committed storage inside
// the lease so older vaults count too, without a separate quota migration.
type UploadResult = { status: number; body: object };
export async function stageUpload(store:UploadStore,options:UploadOptions,request:Request,reauthorize:()=>Promise<boolean>,
  size:number,commit:(source:string,stillActive:()=>Promise<Lease|undefined>)=>Promise<UploadResult>):Promise<UploadResult> {
  let heartbeat:NodeJS.Timeout | undefined;
  const abort=new AbortController();
  const busy = () => ({ status: 429, body: { error: 'An upload is in progress. Retry shortly.' } });
  if (active >= 4) return busy();
  active++;
  let directory: string | undefined;
  let lease:Lease|undefined;
  try {
    lease=await store.acquire();
    if(!lease) return busy();
    const {token}=lease;
    heartbeat=setInterval(async ()=>{
      try {
        if(!await store.renew(token)) abort.abort();
      } catch { abort.abort(); }
      if(abort.signal.aborted) clearInterval(heartbeat);
    },heartbeatMs);
    const error=quotaError(await store.totals(),size,options);
    if(error) return {status:413,body:{error}};
    directory = await mkdtemp(join(tmpdir(), 'vaultcms-upload-'));
    const source = join(directory, 'payload');
    // HTTP framing bounds this stream to the checked Content-Length.
    await pipeline(request, createWriteStream(source, { flags: 'wx', mode: 0o600 }),
      { signal: AbortSignal.any([AbortSignal.timeout(900000),abort.signal]) });
    if ((await stat(source)).size !== size) return { status: 400, body: { error: 'Incomplete upload.' } };
    return await commit(source, async () => {
      if(abort.signal.aborted || !await reauthorize()) return;
      return store.renew(token);
    });
  } finally {
    active--;
    clearInterval(heartbeat);
    if(lease) await store.release(lease.token).catch(()=>console.error('Upload lease cleanup failed.'));
    if (directory) await rm(directory, { force: true, recursive: true, maxRetries: 3 }).catch(() => console.error('Upload staging cleanup failed.'));
  }
}

export async function retryRemovals(db: Collections, storage: Storage) {
  const owner=await db.users.findOne(activeOwner,{projection:{_id:1}});
  if(!owner) return;
  await reconcile(mongoUploads(db,String(owner._id)),async(backend,key)=>{
    const store=storage[backend];
    if(!store) throw Error('Storage unavailable.');
    await store.remove(key);
  });
}
