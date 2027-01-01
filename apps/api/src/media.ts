import { randomUUID } from 'node:crypto';
import {mediaPath,pathsConflict} from '../../vault-paths.mjs';
import { openAsBlob } from 'node:fs';
import { samsungArchive } from './samsungArchive.js';
import { pipeline } from 'node:stream/promises';
import { Router, type Request, type RequestHandler, type Response } from 'express';
import { fileTypeFromFile } from 'file-type';
import { mediaTotals, stageUpload, trackObject, type Collections, type UploadOptions } from './uploads.js';
import { pruneEvidence } from './publication.js';
import type { Collection, WithId } from 'mongodb';
import { z } from 'zod';
import { objectId } from './auth.js';
import type { Storage } from './storage.js';
import type { Vault } from './vaults.js';

const samsung = 'application/vnd.samsung.sdocx';
const supported = new Map([
  ['sdocx', samsung],
  ['png', 'image/png'], ['jpg', 'image/jpeg'], ['jpeg', 'image/jpeg'], ['gif', 'image/gif'],
  ['webp', 'image/webp'], ['pdf', 'application/pdf'], ['mp3', 'audio/mpeg'], ['wav', 'audio/wav'],
  ['m4a', 'audio/mp4'], ['mp4', 'video/mp4'], ['webm', 'video/webm'],
]);

export interface Media {
  path?:string;
  id: string;
  name: string;
  size: number;
  mime: string;
}
export interface StoredMedia extends Media { backend: keyof Storage }

export function describe({ id, name, size, mime, path }: Media): Media {
  return { id, name, size, mime, ...(path && {path}) };
}
export function mediaUsage({driver,fileLimit,vaultLimit,countLimit,accountMediaBytes}:UploadOptions,storage:Storage) {
  const connection=driver==='disabled'?undefined:storage[driver]?.connection;
  return { backend:connection?.kind??driver, fileLimit, vaultLimit, countLimit, accountMediaBytes,
    ...(Object.values(storage).some(store=>store?.connection) && {named:true}) };
}

function targets(storage:Storage,driver:UploadOptions['driver']) {
  return (Object.keys(storage) as (keyof Storage)[]).map(backend=>{
    const connection=storage[backend]!.connection;
    return {backend,name:connection?.name??backend,kind:connection?.kind??backend,quotaBytes:connection?.quotaBytes,
      selected:backend===driver,writable:driver!=='disabled' && (backend===driver || !!connection?.allowUploads)};
  });
}

function storageOverview(db:Collections,storage:Storage,options:UploadOptions):RequestHandler {
  return async (_req,res)=>{
    const vault:WithId<Vault>=res.locals.vault;
    const {bytes,byStore}=await mediaTotals(db,res.locals.ownerId);
    const connections=targets(storage,options.driver).map(({backend,...details})=>({...details,used:byStore.get(backend)??0}));
    const locations=Object.fromEntries((vault.media??[]).map(file=>[file.id,storage[file.backend]?.connection?.name??file.backend]));
    res.json({used:bytes,connections,locations});
  };
}

const upload = z.object({
  path:z.string().max(240).optional(),
  connection:z.string().max(40).optional(),
  name: z.string().trim().min(1).max(150).refine((name) => !/^[._]|[\\/:*?"<>|#\[\]\x00-\x1f\x7f]/.test(name)),
  revision: z.coerce.number().int().positive(),
});
const conflict = 'This vault changed elsewhere. Reload before managing files.';
const unavailable = 'Attachment storage is unavailable. Check the server storage configuration.';
export const keyFor = (vault: WithId<Vault>, id: string) => `vaultcms/${vault._id.toHexString()}/${id}`;

async function sendFile(request: Request, response: Response, vault: WithId<Vault>, storage: Storage) {
  const file = vault.media?.find((item) => item.id === request.params.fileId);
  if (!file) return response.status(404).json({ error: 'Attachment not found.' });
  const store = storage[file.backend];
  if (!store) return response.status(503).json({ error: unavailable });
  const ranges = request.range(file.size);
  const partial = ranges !== undefined;
  if (partial && (!Array.isArray(ranges) || ranges.type !== 'bytes' || ranges.length !== 1)) {
    return response.status(416).set('Content-Range', `bytes */${file.size}`).end();
  }
  const { start, end } = partial ? ranges[0] : { start: 0, end: file.size - 1 };
  const mode = request.query.download === '1' || file.mime===samsung ? 'attachment' : 'inline';
  try {
    const body = request.method === 'HEAD' ? null : await store.read(keyFor(vault, file.id), start, end);
    response.set({
      'Content-Type': file.mime,
      'Content-Length': String(end - start + 1),
      'Content-Disposition': `${mode}; filename*=UTF-8''${encodeURIComponent(file.name).replaceAll("'", '%27')}`,
      'Accept-Ranges': 'bytes',
      'X-Content-Type-Options': 'nosniff',
    });
    if (partial) response.status(206).set('Content-Range', `bytes ${start}-${end}/${file.size}`);
    if (!body) return response.end();
    await pipeline(body, response);
  } catch {
    if (!response.headersSent && !response.destroyed) return response.status(503).json({ error: unavailable });
    response.destroy();
  }
}

export function publishedMedia(vaults: Collection<Vault>, storage: Storage): RequestHandler {
  return async (request, response) => {
    const _id = objectId(String(request.params.siteId));
    const vault = _id && await vaults.findOne({ _id, workspaceId:{$in:response.locals.publicWorkspaces}, 'live.media.id': String(request.params.fileId) },
      { projection: { media: 1, 'live.media':1 } });
    if (!vault) return response.status(404).json({ error: 'Attachment not found.' });
    // Serve the name from the published snapshot even after a private rename.
    const published=vault.live?.media.find(m=>m.id===request.params.fileId);
    if(published)vault.media=vault.media?.map(m=>m.id===published.id?{...m,name:published.name}:m);
    return sendFile(request, response, vault, storage);
  };
}

export function mediaRouter(db: Collections, storage: Storage, options: UploadOptions) {
  const { vaults } = db;
  const {fileLimit,vaultLimit,countLimit,driver}=options;
  const destinations=targets(storage,driver).filter(target=>target.writable);
  const router = Router({ mergeParams: true });
  router.use(async (request, response, next) => {
    const _id = objectId(String(request.params.id));
    const vault = _id && await vaults.findOne({ _id, workspaceId: response.locals.workspaceId },
      { projection: { workspaceId: 1, media: 1, revision: 1, 'live.media': 1, 'settings.design': 1,
        'notes.path':1,'resources.path':1,folders:1 } });
    if (!vault) return response.status(404).json({ error: 'Vault not found.' });
    response.locals.vault = vault;
    next();
  });
  router.get('/',storageOverview(db,storage,options));
  router.get('/:fileId', (request, response) => sendFile(request, response, response.locals.vault, storage));

  router.post('/', async (request, response) => {
    if(driver==='disabled') return response.status(403).json({error:'Media uploads are disabled on this installation.'});
    const vault: WithId<Vault> = response.locals.vault;
    const input = upload.safeParse(request.query);
    const size = Number(request.get('content-length'));
    if (size > fileLimit) return response.status(413).json({ error: `Choose a file up to ${fileLimit/1024**2} MiB.` });
    if (!input.success || !request.is('application/octet-stream') || request.get('content-encoding') ||
      !Number.isSafeInteger(size) || size <= 0) {
      return response.status(400).json({ error: 'Choose a nonempty file with a plain filename.' });
    }
    const { name, revision, connection } = input.data;
    const target=destinations.find(item=>connection===undefined?item.selected:item.name===connection);
    if(!target) return response.status(403).json({error:'Choose an available storage connection.'});
    const {backend,quotaBytes:connectionLimit}=target;
    if (revision !== vault.revision) return response.status(409).json({ error: conflict });
    const existing = vault.media ?? [];
    if (existing.some((item) => item.name.normalize().toLowerCase() === name.normalize().toLowerCase())) {
      return response.status(409).json({ error: `${name} already exists. Rename the file before uploading.` });
    }
    if (existing.length >= countLimit || existing.reduce((sum, item) => sum + item.size, size) > vaultLimit) {
      return response.status(413).json({ error: `Vault attachment limit reached (${countLimit} files / ${vaultLimit/1024**2} MiB).` });
    }
    const mime = supported.get(name.split('.').at(-1)!.toLowerCase());
    if (!mime) return response.status(415).json({ error: 'Unsupported media.' });
    const store = storage[backend];
    if (!store) return response.status(503).json({ error: unavailable });
    const path=input.data.path??`Media/${name}`;
    if(path.split('/').at(-1)!==name || path.split('/').some(p=>!p||/^[._]|[. ]$|[\\:*?"<>|#\[\]\x00-\x1f]/.test(p)) ||
      pathsConflict([path,...vault.notes.map(f=>f.path),...(vault.resources??[]).map(f=>f.path),...existing.map(mediaPath)],vault.folders))
      return response.status(400).json({error:'Choose a valid attachment folder.'});
    const file = { id: randomUUID(), name, size, mime, backend,...(input.data.path&&{path}) } satisfies StoredMedia;
    const key = keyFor(vault, file.id);
    const outcome = await stageUpload(db, {...options,driver:backend,connectionLimit}, request, response.locals.ownerId, size, async (source, stillActive) => {
      const detected = mime===samsung ? undefined : await fileTypeFromFile(source).catch(() => undefined);
      if (mime!==samsung && (!detected || (detected.ext === 'm4a' ? 'audio/mp4' : detected.mime) !== mime)) {
        return { status: 415, body: { error: 'Unsupported media or file contents do not match the extension.' } };
      }
      const clean = await options.scan(source).catch(() => undefined);
      if (clean === undefined) return { status: 503, body: { error: 'Upload scanner unavailable. Retry later.' } };
      if (!clean) return { status: 422, body: { error: 'File rejected by the upload scanner.' } };
      if (mime===samsung) {
        try { await samsungArchive(await openAsBlob(source)); }
        catch { return { status:415, body:{ error:'Choose an unencrypted Samsung Notes archive with 1–200 pages and at most 48 MiB expanded.' } }; }
      }
      if (!await stillActive()) return { status: 401, body: { error: 'Upload session expired.' } };
      const done = await trackObject(db, vault._id, file.id, backend);
      const started=Date.now();
      try { await store.put(key, source, mime, size); }
      catch { return { status: 503, body: { error: unavailable } }; }
      const expires=await stillActive();
      if (!expires || Date.now()-started>600000) return { status: 401, body: { error: 'Upload session expired.' } };
      const result = await vaults.updateOne({ _id: vault._id, workspaceId: vault.workspaceId, revision,
        $expr:{$lt:['$$NOW',expires]} }, {
        $push: { media: file }, $inc: { revision: 1 }, $set: { updatedAt: new Date(), previewed: false },
      },{timeoutMS:30000});
      if (!result.matchedCount) {
        await store.remove(key).then(done).catch(() => console.error('Media cleanup queued.'));
        return { status: 409, body: { error: conflict } };
      }
      await done();
      return { status: 201, body: { file: describe(file), revision: revision + 1 } };
    });
    if (outcome.status === 429) response.set('Retry-After', '5');
    return response.status(outcome.status).json(outcome.body);
  });

  router.delete('/:fileId', async (request, response) => {
    const vault: WithId<Vault> = response.locals.vault;
    const id = request.params.fileId;
    const file = vault.media?.find((item) => item.id === id);
    if (!file) return response.status(404).json({ error: 'Attachment not found.' });
    if (vault.live?.media?.some((item) => item.id === id)) {
      return response.status(409).json({ error: 'Remove this file from the published site before deleting it.' });
    }
    const store = storage[file.backend];
    if (!store) return response.status(503).json({ error: unavailable });
    const revision = Number(request.query.revision);
    if (revision !== vault.revision) return response.status(409).json({ error: conflict });
    const done = await trackObject(db, vault._id, id, file.backend);
    const design=vault.settings?.design;
    const projects=design?.projects?.map(project=>{
      if(project.imageId!==id) return project;
      const {imageId,...rest}=project;
      return rest;
    });
    const shortcuts=design?.shortcuts?.filter(s=>!('kind' in s) || s.kind!=='media' || s.target!==id);
    const boards=design?.boards && pruneEvidence(design.boards,source=>source===id);
    const result = await vaults.updateOne({ _id: vault._id, workspaceId: vault.workspaceId, revision }, {
      $pull: { media: { id }, 'settings.mediaIds': id, 'settings.unlistedMedia': id },
      $unset: {
        ...(vault.settings?.design?.coverId === id && { 'settings.design.coverId': '' as const }),
        ...(vault.settings?.design?.logoId === id && { 'settings.design.logoId': '' as const }),
        ...(vault.settings?.design?.faviconId === id && { 'settings.design.faviconId': '' as const }),
      },
      $inc: { revision: 1 }, $set: { updatedAt: new Date(), previewed: false,
        ...(projects && {'settings.design.projects':projects}),...(shortcuts && {'settings.design.shortcuts':shortcuts}),
        ...(boards && {'settings.design.boards':boards}) },
    });
    if (!result.matchedCount) return response.status(409).json({ error: conflict });
    try {
      await store.remove(keyFor(vault, id));
      await done();
    } catch {
      console.error('Media cleanup queued.');
    }
    return response.json({ revision: revision + 1 });
  });
  return router;
}
