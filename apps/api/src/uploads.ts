import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { mkdtemp, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { promisify } from 'node:util';
import type { Request } from 'express';
import type { ObjectId } from 'mongodb';
import { isDuplicateKey, type openCollections } from './db.js';
import type { Storage } from './storage.js';

export type Collections = Awaited<ReturnType<typeof openCollections>>;
export type Scan = (path: string) => Promise<boolean>;
export interface UploadOptions { scan?: Scan; production: boolean; accountMediaBytes: number }
const execute = promisify(execFile);
export const scanFile = (executable: string): Scan => async file => {
  try {
    await execute(executable, ['--no-summary', '--infected', '--alert-exceeds-max=yes', file], {
      timeout: 90000, maxBuffer: 65536, windowsHide: true,
    });
    return true;
  } catch (error) {
    if ((error as { code?: number }).code === 1) return false;
    throw Error('Scanner unavailable');
  }
};

const leaseMs = 10 * 60000;
let active = 0;
// One writer per account across replicas. Recount committed storage inside
// the lease so older vaults count too, without a separate quota migration.
type UploadResult = { status: number; body: object };
export async function stageUpload(db: Collections, options: UploadOptions, request: Request, ownerId: ObjectId,
  size: number, commit: (source: string, stillActive: () => Promise<boolean>) => Promise<UploadResult>): Promise<UploadResult> {
  if (!options.scan && options.production) return { status: 503, body: { error: 'Upload scanning is not configured.' } };
  const lease = randomUUID();
  const expires = new Date(Date.now() + leaseMs);
  const busy = () => ({ status: 429, body: { error: 'An upload is in progress. Retry shortly.' } });
  if (active >= 4) return busy();
  active++;
  let directory: string | undefined;
  let acquired = false;
  try {
    try {
      await db.uploads.updateOne({ _id: ownerId, expires: { $lte: new Date() } }, { $set: { lease, expires } }, { upsert: true });
      acquired = true;
    } catch (error) {
      if (isDuplicateKey(error)) return busy();
      throw error;
    }
    const ids = await db.workspaces.distinct('_id', { ownerId });
    const totals = await db.vaults.aggregate<{ bytes: number }>([
      { $match: { workspaceId: { $in: ids } } },
      { $project: { bytes: { $sum: '$media.size' } } },
      { $group: { _id: null, bytes: { $sum: '$bytes' } } },
    ]).next();
    if ((totals?.bytes ?? 0) + size > options.accountMediaBytes) return { status: 413, body: { error: 'Account media quota exceeded.' } };
    directory = await mkdtemp(join(tmpdir(), 'vaultcms-upload-'));
    const source = join(directory, 'payload');
    // HTTP framing bounds this stream to the checked Content-Length.
    await pipeline(request, createWriteStream(source, { flags: 'wx', mode: 0o600 }), { signal: AbortSignal.timeout(120000) });
    if ((await stat(source)).size !== size) return { status: 400, body: { error: 'Incomplete upload.' } };
    return await commit(source, async () => {
      const slot = await db.uploads.findOne({ _id: ownerId, lease, expires: { $gt: new Date(Date.now() + 30000) } });
      const user = slot && await db.users.findOne({ _id: ownerId, disabled: { $ne: true }, 'devices.id': request.session.deviceId },
        { projection: { sessionVersion: 1 } });
      return !!user && (user.sessionVersion ?? 0) === request.session.version;
    });
  } finally {
    active--;
    if (acquired) await db.uploads.deleteOne({ _id: ownerId, lease }).catch(() => console.error('Upload lease cleanup failed.'));
    if (directory) await rm(directory, { force: true, recursive: true, maxRetries: 3 }).catch(() => console.error('Upload staging cleanup failed.'));
  }
}

// Record a cleanup intent before storing or unlinking bytes. A failed write
// can have an uncertain outcome; only remove objects with no vault reference.
export async function trackObject(db: Collections, vaultId: ObjectId, fileId: string, backend: keyof Storage) {
  const result = await db.removals.insertOne({ vaultId, fileId, backend, retryAt: new Date(Date.now() + leaseMs) });
  return async () => {
    await db.removals.deleteOne({ _id: result.insertedId }).catch(() => console.error('Media cleanup acknowledgement failed.'));
  };
}

export async function retryRemovals(db: Collections, storage: Storage) {
  for (let count = 0; count < 20; count++) {
    const job = await db.removals.findOneAndUpdate({ retryAt: { $lte: new Date() } },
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
