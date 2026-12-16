import { randomUUID } from 'node:crypto';
import { pipeline } from 'node:stream/promises';
import express, { Router, type Request, type RequestHandler, type Response } from 'express';
import { fileTypeFromBuffer } from 'file-type';
import type { Collection, WithId } from 'mongodb';
import { z } from 'zod';
import { objectId } from './auth.js';
import type { Storage } from './storage.js';
import type { Vault } from './vaults.js';

const fileLimit = 25 * 1024 * 1024;
const vaultLimit = 250 * 1024 * 1024;
const countLimit = 200;
const supported = new Map([
  ['png', 'image/png'], ['jpg', 'image/jpeg'], ['jpeg', 'image/jpeg'], ['gif', 'image/gif'],
  ['webp', 'image/webp'], ['pdf', 'application/pdf'], ['mp3', 'audio/mpeg'], ['wav', 'audio/wav'],
  ['m4a', 'audio/mp4'], ['mp4', 'video/mp4'], ['webm', 'video/webm'],
]);

export interface Media {
  id: string;
  name: string;
  size: number;
  mime: string;
}
export interface StoredMedia extends Media { backend: keyof Storage }

export function describe({ id, name, size, mime }: Media): Media {
  return { id, name, size, mime };
}
export function mediaUsage(storage: Storage) {
  return { backend: storage.r2 ? 'r2' : storage.local ? 'local' : 'disabled', fileLimit, vaultLimit, countLimit };
}

const upload = z.object({
  name: z.string().trim().min(1).max(150).refine((name) => !/^[._]|[\\/:*?"<>|#\[\]\x00-\x1f\x7f]/.test(name)),
  revision: z.coerce.number().int().positive(),
});
const conflict = 'This vault changed elsewhere. Reload before managing files.';
const unavailable = 'Attachment storage is unavailable. Check the server storage configuration.';
const keyFor = (vault: WithId<Vault>, id: string) => `vaultcms/${vault._id.toHexString()}/${id}`;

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
  const mode = request.query.download === '1' ? 'attachment' : 'inline';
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
    const vault = _id && await vaults.findOne({ _id, 'live.media.id': String(request.params.fileId) },
      { projection: { media: 1 } });
    if (!vault) return response.status(404).json({ error: 'Attachment not found.' });
    return sendFile(request, response, vault, storage);
  };
}

export function mediaRouter(vaults: Collection<Vault>, storage: Storage) {
  const router = Router({ mergeParams: true });
  router.use(async (request, response, next) => {
    const _id = objectId(String(request.params.id));
    const vault = _id && await vaults.findOne({ _id, workspaceId: response.locals.workspaceId },
      { projection: { workspaceId: 1, media: 1, revision: 1, 'live.media': 1 } });
    if (!vault) return response.status(404).json({ error: 'Vault not found.' });
    response.locals.vault = vault;
    next();
  });
  router.get('/:fileId', (request, response) => sendFile(request, response, response.locals.vault, storage));

  router.post('/', express.raw({ type: 'application/octet-stream', limit: fileLimit, inflate: false }), async (request, response) => {
    const vault: WithId<Vault> = response.locals.vault;
    const input = upload.safeParse(request.query);
    if (!input.success || !Buffer.isBuffer(request.body) || !request.body.length) {
      return response.status(400).json({ error: 'Choose a nonempty file with a plain filename.' });
    }
    const { name, revision } = input.data;
    if (revision !== vault.revision) return response.status(409).json({ error: conflict });
    const existing = vault.media ?? [];
    if (existing.some((item) => item.name.normalize().toLowerCase() === name.normalize().toLowerCase())) {
      return response.status(409).json({ error: `${name} already exists. Rename the file before uploading.` });
    }
    const size = request.body.length;
    if (existing.length >= countLimit || existing.reduce((sum, item) => sum + item.size, size) > vaultLimit) {
      return response.status(413).json({ error: 'Vault attachment limit reached (200 files / 250 MiB).' });
    }
    const mime = supported.get(name.split('.').at(-1)!.toLowerCase());
    const detected = mime && await fileTypeFromBuffer(request.body).catch(() => undefined);
    const detectedMime = detected && (detected.ext === 'm4a' ? 'audio/mp4' : detected.mime);
    if (!mime || detectedMime !== mime) {
      return response.status(415).json({ error: 'Unsupported media or file contents do not match the extension.' });
    }
    const backend = storage.r2 ? 'r2' : 'local';
    const store = storage[backend];
    if (!store) return response.status(503).json({ error: unavailable });
    const file = { id: randomUUID(), name, size, mime, backend } satisfies StoredMedia;
    const key = keyFor(vault, file.id);
    try {
      await store.put(key, request.body, mime);
    } catch {
      return response.status(503).json({ error: unavailable });
    }
    const result = await vaults.updateOne({ _id: vault._id, workspaceId: vault.workspaceId, revision }, {
      $push: { media: file }, $inc: { revision: 1 }, $set: { updatedAt: new Date(), previewed: false },
    });
    if (!result.matchedCount) {
      await store.remove(key);
      return response.status(409).json({ error: conflict });
    }
    return response.status(201).json({ file: describe(file), revision: revision + 1 });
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
    const result = await vaults.updateOne({ _id: vault._id, workspaceId: vault.workspaceId, revision }, {
      $pull: { media: { id }, 'settings.mediaIds': id },
      $inc: { revision: 1 }, $set: { updatedAt: new Date(), previewed: false },
    });
    if (!result.matchedCount) return response.status(409).json({ error: conflict });
    try {
      await store.remove(keyFor(vault, id));
    } catch {
      console.error('Could not remove unreferenced media object:', keyFor(vault, id));
    }
    return response.json({ revision: revision + 1 });
  });
  return router;
}
