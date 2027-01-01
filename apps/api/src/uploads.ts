import { randomUUID } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { mkdtemp, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import type { Request } from 'express';
import type { ObjectId } from 'mongodb';
import { isDuplicateKey, type openCollections } from './db.js';
import type { Storage } from './storage.js';
import { activeOwner } from './owner.js';

export type Collections = Awaited<ReturnType<typeof openCollections>>;
export type Scan = (path: string) => Promise<boolean>;
export interface UploadOptions {
  scan: Scan; driver:keyof Storage|'disabled';
  connectionLimit?:number;
  fileLimit:number; vaultLimit:number; countLimit:number; accountMediaBytes:number;
}

export async function mediaTotals(db: Pick<Collections,'workspaces'|'vaults'>,ownerId:ObjectId) {
  const ids=await db.workspaces.distinct('_id',{ownerId});
  const rows=await db.vaults.aggregate<{_id:keyof Storage;bytes:number}>([
    {$match:{workspaceId:{$in:ids}}},
    {$project:{'media.backend':1,'media.size':1}},
    {$unwind:'$media'},
    {$group:{_id:'$media.backend',bytes:{$sum:'$media.size'}}},
  ]).toArray();
  return {bytes:rows.reduce((n,row)=>n+row.bytes,0),byStore:new Map(rows.map(row=>[row._id,row.bytes]))};
}

const leaseMs = 60000;
const heartbeatMs = 15000;
const newExpiry = { $add: ['$$NOW',leaseMs] };
let active = 0;
// One writer per account across replicas. Recount committed storage inside
// the lease so older vaults count too, without a separate quota migration.
type UploadResult = { status: number; body: object };
export async function stageUpload(db: Collections, options: UploadOptions, request: Request, ownerId: ObjectId,
  size: number, commit: (source: string, stillActive: () => Promise<Date | undefined>) => Promise<UploadResult>): Promise<UploadResult> {
  const lease = randomUUID();
  const live = { _id:ownerId, lease, $expr:{$gt:['$expires','$$NOW']} };
  let heartbeat:NodeJS.Timeout | undefined;
  const abort=new AbortController();
  const busy = () => ({ status: 429, body: { error: 'An upload is in progress. Retry shortly.' } });
  if (active >= 4) return busy();
  active++;
  let directory: string | undefined;
  let acquired = false;
  try {
    try {
      // Use MongoDB's clock for takeover, renewal and the final vault write.
      // TTL deletion is asynchronous and is never required for takeover.
      const slot=await db.uploads.findOneAndUpdate({_id:ownerId},[
        {$replaceWith:{$cond:[{$lte:[{$ifNull:['$expires',new Date(0)]},'$$NOW']},
          {_id:ownerId,lease,expires:newExpiry},'$$ROOT']}},
      ],{upsert:true,returnDocument:'after'});
      if(slot?.lease!==lease) return busy();
      acquired = true;
      heartbeat=setInterval(async ()=>{
        try {
          const result=await db.uploads.updateOne(live,[{$set:{expires:newExpiry}}],{timeoutMS:10000});
          if(!result.matchedCount) abort.abort();
        } catch { abort.abort(); }
        if(abort.signal.aborted) clearInterval(heartbeat);
      },heartbeatMs);
    } catch (error) {
      if (isDuplicateKey(error)) return busy();
      throw error;
    }
    const totals=await mediaTotals(db,ownerId);
    if (totals.bytes + size > options.accountMediaBytes)
      return { status: 413, body: { error: `Total media quota exceeded (${options.accountMediaBytes/1024**2} MiB).` } };
    if(options.driver!=='disabled' && options.connectionLimit &&
      (totals.byStore.get(options.driver)??0)+size>options.connectionLimit)
      return {status:413,body:{error:`Storage connection quota exceeded (${options.connectionLimit/1024**2} MiB).`}};
    directory = await mkdtemp(join(tmpdir(), 'vaultcms-upload-'));
    const source = join(directory, 'payload');
    // HTTP framing bounds this stream to the checked Content-Length.
    await pipeline(request, createWriteStream(source, { flags: 'wx', mode: 0o600 }),
      { signal: AbortSignal.any([AbortSignal.timeout(900000),abort.signal]) });
    if ((await stat(source)).size !== size) return { status: 400, body: { error: 'Incomplete upload.' } };
    return await commit(source, async () => {
      if(abort.signal.aborted || !request.session.issuedAt || Date.now()-request.session.issuedAt>=7*86400000) return;
      const user = await db.users.findOne({ _id: ownerId, ...activeOwner, 'devices.id': request.session.deviceId },
        { projection: { sessionVersion: 1 } });
      if(!user || user.sessionVersion!==request.session.version) return;
      const slot=await db.uploads.findOneAndUpdate(live,[{$set:{expires:newExpiry}}],{returnDocument:'after'});
      return slot?.expires;
    });
  } finally {
    active--;
    clearInterval(heartbeat);
    if (acquired) await db.uploads.deleteOne({ _id: ownerId, lease }).catch(() => console.error('Upload lease cleanup failed.'));
    if (directory) await rm(directory, { force: true, recursive: true, maxRetries: 3 }).catch(() => console.error('Upload staging cleanup failed.'));
  }
}

// Record a cleanup intent before storing or unlinking bytes. A failed write
// can have an uncertain outcome; only remove objects with no vault reference.
export async function trackObject(db: Collections, vaultId: ObjectId, fileId: string, backend: keyof Storage) {
  // Allow the entire ten-minute object write and finalization to finish.
  const result = await db.removals.insertOne({ vaultId, fileId, backend, retryAt: new Date(Date.now() + 15*60000) });
  return async () => {
    await db.removals.deleteOne({ _id: result.insertedId }).catch(() => console.error('Media cleanup acknowledgement failed.'));
  };
}

export async function retryRemovals(db: Collections, storage: Storage) {
  const owner=await db.users.findOne(activeOwner,{projection:{_id:1}});
  if(!owner) return;
  const workspaces=await db.workspaces.distinct('_id',{ownerId:owner._id});
  const vaultIds=await db.vaults.distinct('_id',{workspaceId:{$in:workspaces}});
  for (let count = 0; count < 20; count++) {
    const job = await db.removals.findOneAndUpdate({ vaultId:{$in:vaultIds},retryAt: { $lte: new Date() } },
      { $set: { retryAt: new Date(Date.now() + leaseMs) } }, { sort: { retryAt: 1 } });
    if (!job) break;
    const { vaultId, fileId, backend } = job;
    const store = storage[backend];
    if (!store) continue;
    const linked = await db.vaults.findOne({ _id: vaultId, $or: [{ 'media.id': fileId }, { 'live.media.id': fileId }] }, { projection: { _id: 1 } });
    if (!linked) {
      try { await store.remove(`vaultcms/${vaultId.toHexString()}/${fileId}`); }
      catch { continue; }
    }
    await db.removals.deleteOne({ _id: job._id });
  }
}
