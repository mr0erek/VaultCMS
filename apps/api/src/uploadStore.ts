import type { Backend } from './connections.js';
import type { DraftKey } from './noteDraft.js';

export const leaseMs=60000;
// Leave room for the ten-minute object write and final vault update.
export const cleanupDelay=15*60000;
export type Lease={owner:string;token:string;expires:Date};
type Totals={bytes:number;byStore:Map<Backend,number>};
type Removal={id:string;vaultId:string;fileId:string;backend:Backend;linked:boolean};

// Each instance is scoped to one authenticated owner. Only the database
// clock determines when another writer can take over.
export interface UploadStore {
  acquire():Promise<Lease|undefined>;
  renew(token:string):Promise<Lease|undefined>;
  release(token:string):Promise<void>;
  totals():Promise<Totals>;
  track(key:DraftKey,fileId:string,backend:Backend):Promise<string>;
  claim():Promise<Removal|null>;
  acknowledge(id:string):Promise<void>;
}

export function quotaError(totals:Totals,size:number,
  {driver,accountMediaBytes,connectionLimit}:{driver:Backend|'disabled';accountMediaBytes:number;connectionLimit?:number}) {
  if(totals.bytes+size>accountMediaBytes)
    return `Total media quota exceeded (${accountMediaBytes/1024**2} MiB).`;
  if(driver!=='disabled' && connectionLimit && (totals.byStore.get(driver)??0)+size>connectionLimit)
    return `Storage connection quota exceeded (${connectionLimit/1024**2} MiB).`;
}

export async function trackObject(store:UploadStore,key:DraftKey,fileId:string,backend:Backend) {
  const id=await store.track(key,fileId,backend);
  return ()=>store.acknowledge(id).catch(()=>console.error('Media cleanup acknowledgement failed.'));
}

// A failed object or metadata write can have an uncertain outcome. Retry
// against the original backend only, and retain every referenced object.
export async function reconcile(store:UploadStore,remove:(backend:Backend,key:string)=>Promise<void>) {
  for(let count=0;count<20;count++) {
    const job=await store.claim();
    if(!job) break;
    if(!job.linked) {
      if(!/^[0-9a-f]{24}$/.test(job.vaultId) || !/^[a-zA-Z0-9-]+$/.test(job.fileId)) continue;
      try { await remove(job.backend,`vaultcms/${job.vaultId}/${job.fileId}`); }
      catch { continue; }
    }
    await store.acknowledge(job.id);
  }
}
