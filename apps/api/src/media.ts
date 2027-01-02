import { mediaConflict as conflict,planAttachment,samsung,type MediaDraft } from './mediaDraft.js';
import { mongoMedia } from './mongoMedia.js';
import { openAsBlob } from 'node:fs';
import { samsungArchive } from './samsungArchive.js';
import { pipeline } from 'node:stream/promises';
import { Router, type Request, type RequestHandler, type Response } from 'express';
import { fileTypeFromFile } from 'file-type';
import { stageUpload, type Collections, type UploadOptions } from './uploads.js';
import { trackObject,type UploadStore } from './uploadStore.js';
import { authorize } from './ownerAccess.js';
import { mongoOwner } from './mongoOwner.js';
import { describe } from './editorView.js';
export { describe };
import type { Collection, WithId } from 'mongodb';
import { z } from 'zod';
import { objectId } from './auth.js';
import type { Storage } from './storage.js';
import type { Vault } from './vaults.js';

export interface Media {
  path?:string;
  id: string;
  name: string;
  size: number;
  mime: string;
}
export interface StoredMedia extends Media { backend: keyof Storage }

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

function storageOverview(storage:Storage,options:UploadOptions):RequestHandler {
  return async (_req,res)=>{
    const vault:MediaDraft=res.locals.vault;
    const uploads:UploadStore=res.locals.uploads;
    const {bytes,byStore}=await uploads.totals();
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
const unavailable = 'Attachment storage is unavailable. Check the server storage configuration.';
export const keyFor = (vault: Pick<WithId<Vault>,'_id'>, id: string) => `vaultcms/${vault._id.toHexString()}/${id}`;
type FileSource=Pick<WithId<Vault>,'_id'|'media'>;

async function sendFile(request: Request, response: Response, vault: FileSource, storage: Storage) {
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
  const metadata=mongoMedia(db);
  const owner=mongoOwner(db);
  const {fileLimit,driver}=options;
  const destinations=targets(storage,driver).filter(target=>target.writable);
  const router = Router({ mergeParams: true });
  router.use(async (request, response, next) => {
    const _id = objectId(String(request.params.id));
    const key={workspaceId:String(response.locals.workspaceId),vaultId:String(_id)};
    const vault=_id && await metadata.readMedia(key);
    if (!vault) return response.status(404).json({ error: 'Vault not found.' });
    response.locals.vault={...vault,_id};
    response.locals.mediaKey=key;
    response.locals.uploads=metadata.uploads(String(response.locals.ownerId));
    next();
  });
  router.get('/',storageOverview(storage,options));
  router.get('/:fileId', (request, response) => sendFile(request, response, response.locals.vault, storage));

  router.post('/', async (request, response) => {
    if(driver==='disabled') return response.status(403).json({error:'Media uploads are disabled on this installation.'});
    const vault:MediaDraft & FileSource=response.locals.vault;
    const input = upload.safeParse(request.query);
    const size = Number(request.get('content-length'));
    if (size > fileLimit) return response.status(413).json({ error: `Choose a file up to ${fileLimit/1024**2} MiB.` });
    if (!input.success || !request.is('application/octet-stream') || request.get('content-encoding') ||
      !Number.isSafeInteger(size) || size <= 0) {
      return response.status(400).json({ error: 'Choose a nonempty file with a plain filename.' });
    }
    const { revision, connection } = input.data;
    const target=destinations.find(item=>connection===undefined?item.selected:item.name===connection);
    if(!target) return response.status(403).json({error:'Choose an available storage connection.'});
    const {backend,quotaBytes:connectionLimit}=target;
    const planned=planAttachment(vault,input.data,size,backend,options);
    if(!planned.file) return response.status(planned.status).json({error:planned.error});
    const {file}=planned,{mime}=file;
    const store = storage[backend];
    if (!store) return response.status(503).json({ error: unavailable });
    const key = keyFor(vault, file.id);
    const uploads:UploadStore=response.locals.uploads;
    const reauthorize=async()=>request.session.userId===String(response.locals.ownerId) && !!await authorize(owner,request.session);
    const outcome = await stageUpload(uploads, {...options,driver:backend,connectionLimit}, request, reauthorize, size, async (source, stillActive) => {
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
      const done = await trackObject(uploads,response.locals.mediaKey,file.id,backend);
      const started=Date.now();
      try { await store.put(key, source, mime, size); }
      catch { return { status: 503, body: { error: unavailable } }; }
      const lease=await stillActive();
      if (!lease || Date.now()-started>600000) return { status: 401, body: { error: 'Upload session expired.' } };
      if (!await metadata.attach(response.locals.mediaKey,revision,file,lease)) {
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
    const vault:MediaDraft & FileSource=response.locals.vault;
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
    const done = await trackObject(response.locals.uploads,response.locals.mediaKey,id,file.backend);
    if(!await metadata.detach(response.locals.mediaKey,vault,file)) return response.status(409).json({error:conflict});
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
