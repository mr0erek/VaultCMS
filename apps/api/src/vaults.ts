import express, { Router, type RequestHandler } from 'express';
import { randomUUID } from 'node:crypto';
import type { Collection, ObjectId, WithId } from 'mongodb';
import { parse } from 'yaml';
import { z } from 'zod';
import { objectId } from './auth.js';
import { isDuplicateKey, type openCollections } from './db.js';
import type { UploadOptions } from './uploads.js';
import { describe, mediaRouter, mediaUsage, type Media, type StoredMedia } from './media.js';
import type { Storage } from './storage.js';
import { design, publicProperties, publicResources, resources, type Resource } from './publication.js';
import { ownerCanvas, resourceChanges, type CanvasFields } from './canvas.js';

const title = z.string().trim().min(1).max(80);
const path = z.string().trim().min(1).max(240).refine((value) =>
  /\.(md|markdown)$/i.test(value) && !/[\\:*?"<>|\x00-\x1f]/.test(value) &&
  value.split('/').every((part) => part && !part.startsWith('.') && !/[. ]$/.test(part))
);
const file = z.strictObject({ path, text: z.string().max(256 * 1024) });
const create = z.strictObject({ name: title, notes: z.array(file).max(300), resources: resources.optional() });
const settings = z.strictObject({
  title, theme: z.enum(['midnight', 'paper', 'forest', 'system', 'dusk', 'daylight', 'noir-dark', 'noir-light', 'synthwave', 'contrast']),
  included: z.array(z.uuid()).max(300), design: design.optional(),
  resourcePaths: z.array(z.string().max(240)).max(50).optional(),
  mediaIds: z.array(z.uuid()).max(200).default([]),
});
const revision = z.number().int().positive();
const library = z.strictObject({
  version: z.number().int().nonnegative(),
  entries: z.array(z.discriminatedUnion('kind', [
    z.strictObject({ kind: z.literal('search'), name: title, query: z.string().trim().min(1).max(240) }),
    z.strictObject({ kind: z.literal('collection'), name: title, ids: z.array(z.uuid()).max(300) }),
  ])).max(40).refine(list => new Set(list.map(item => item.name.toLowerCase())).size === list.length),
});
const mutation = z.discriminatedUnion('action', [
  z.strictObject({ revision, action: z.literal('resources'), resources }),
  z.strictObject({ revision, action: z.literal('rename'), name: title }),
  z.strictObject({ revision, action: z.literal('reviewDeployment'), deployment: revision }),
  z.strictObject({ revision, action: z.literal('create'), note: file }),
  z.strictObject({ revision, action: z.literal('edit'), id: z.uuid(), note: file }),
  z.strictObject({ revision, action: z.literal('delete'), id: z.uuid() }),
  z.strictObject({ revision, action: z.literal('restore'), id: z.uuid(), path }),
  z.strictObject({ revision, action: z.literal('purge'), id: z.uuid() }),
  z.strictObject({ revision, action: z.literal('preview'), settings }),
  z.strictObject({ revision, action: z.literal('publish'), deployment: revision.optional() }),
  z.strictObject({ revision, action: z.literal('unpublish') }),
]);

type Note = z.infer<typeof file> & { id: string };
type SavedNote = Note & { savedAt: Date; revision: number };
type Settings = z.infer<typeof settings>;
export interface Site {
  title: string;
  theme: Settings['theme'];
  notes: Note[];
  media: Media[];
  resources?: Resource[];
  design?: Settings['design'];
}

// A bounded text vault and its live snapshot fit in one atomic MongoDB document.
export interface Vault extends CanvasFields {
  workspaceId: ObjectId;
  name: string;
  nameKey: string;
  updatedAt: Date;
  revision: number;
  notes: Note[];
  resources?: Resource[];
  editedAt?: Record<string, Date>;
  favoriteIds?: string[];
  library?: z.infer<typeof library>;
  media?: StoredMedia[];
  settings: Settings;
  trash?: SavedNote[];
  history?: SavedNote[];
  previewed: boolean;
  previewDeployment?: number | null;
  live: Site | null;
  publishedAt: Date | null;
}

// Newest first. Bound recovery data separately from active notes and the published snapshot.
function remember(vault: Vault, note: Note) {
  const saved = { ...note, revision: vault.revision, savedAt: vault.updatedAt };
  const entries = [saved, ...(vault.history ?? [])];
  let remaining = 4 * 1024 * 1024;
  let versions = 0;
  return entries.filter((entry, i) => {
    if (i >= 500 || (entry.id === note.id && ++versions > 20)) return false;
    remaining -= Buffer.byteLength(JSON.stringify(entry)) + 1;
    return remaining >= 0;
  });
}

function trashList(items: SavedNote[] = []) {
  return items.map(({ id, path, savedAt }) => ({ id, path, savedAt }));
}

function validateNotes(notes: Note[]) {
  if (notes.length > 300 || Buffer.byteLength(JSON.stringify(notes)) > 2 * 1024 * 1024) {
    return 'This vault exceeds 300 notes or 2 MiB of note data.';
  }
  const paths = new Set(notes.map((note) => note.path.normalize().toLowerCase()));
  if (paths.size !== notes.length) return 'Note paths must be unique, including capitalization variants.';
  for (const name of paths) {
    const parts = name.split('/');
    while (parts.length > 1) {
      parts.pop();
      if (paths.has(parts.join('/'))) return 'A note and a folder cannot have the same path.';
    }
  }
}

function isPrivate(path: string) {
  return path.split('/').some((part) => /^[._]/.test(part)) || /(^|\/)session-[^/]+\.(md|markdown)$/i.test(path);
}

function publicNote(note: Note, metadata: boolean, approved: Set<string>) {
  const text = note.text.replace(/^\uFEFF/, '').replaceAll('\r\n', '\n');
  if (isPrivate(note.path)) throw Error('Private path');
  const { id, path } = note;
  if (!/^---[ \t]*(?:\n|$)/.test(text)) return { id, path, text };

  const header = /^---[ \t]*\n([\s\S]*?)^---[ \t]*(?:\n|$)/m.exec(text);
  if (!header || header.index !== 0 || header[1].length > 16384) throw Error('Invalid frontmatter');
  const data = parse(header[1], { maxAliasCount: 0 });
  if (data != null) {
    if (typeof data !== 'object' || Array.isArray(data)) throw Error('Invalid frontmatter');
    if (('draft' in data && !/^false$/i.test(String(data.draft).trim())) ||
        ('publish' in data && !/^true$/i.test(String(data.publish).trim()))) throw Error('Draft');
  }
  return { id, path, text: text.slice(header[0].length),
    ...(metadata && data && { properties: publicProperties(data, approved) }) };
}

function snapshot(vault: Vault): Site {
  const { title, theme, included } = vault.settings;
  const selected = new Set(included);
  const notes = vault.notes.filter((note) => selected.has(note.id));
  if (!notes.length || notes.length !== included.length) throw Error('Invalid selection');
  const ids = vault.settings.mediaIds ?? [];
  const media = (vault.media ?? []).filter((item) => ids.includes(item.id)).map(describe);
  if (media.length !== ids.length) throw Error('Invalid attachment selection');
  const { design, resourcePaths = [] } = vault.settings;
  for (const id of [design?.coverId, design?.logoId]) {
    if (id && !media.some(file => file.id === id && file.mime.startsWith('image/'))) throw Error('Select a public image');
  }
  if ((design?.homeNote && !selected.has(design.homeNote)) || (design?.diffNote && !selected.has(design.diffNote))) {
    throw Error('Unselected homepage note');
  }
  const approved = new Set([...notes.map((note) => note.path), ...media.map((file) => `Media/${file.name}`), ...resourcePaths]);
  const extra = publicResources(vault.resources ?? [], resourcePaths, approved, !!(design?.walkthrough && design.lessons));
  return { title, theme, notes: notes.map((note) => publicNote(note, !!design?.metadata, approved)), media,
    ...(design && { design }), ...(extra.length && { resources: extra }) };
}

function summary({ _id, name, updatedAt, publishedAt, revision }: WithId<Vault>) {
  return { id: _id, name, updatedAt, publishedAt, revision };
}

export function publicSite(vaults: Collection<Vault>): RequestHandler {
  return async (request, response) => {
    const _id = objectId(String(request.params.siteId));
    const vault = _id && await vaults.findOne({ _id }, { projection: { live: 1 } });
    if (!vault?.live) return response.status(404).json({ error: 'This site is not published.' });
    return response.json(vault.live);
  };
}

export function vaultRouter(collections: Awaited<ReturnType<typeof openCollections>>, storage: Storage, options: UploadOptions) {
  const { vaults, deployments } = collections;
  const historyKey = (vault: WithId<Vault>) => ({ workspaceId: vault.workspaceId, vaultId: vault._id });
  const recent = (vault: WithId<Vault>) => ({ ...historyKey(vault), archivedAt: { $gt: new Date(Date.now() - 30 * 86400000) } });
  async function deployment(vault: WithId<Vault>, revision: number) {
    const saved = await deployments.findOne({ ...recent(vault), revision });
    if (!saved || saved.site.media?.some(file => !vault.media?.some(current => current.id === file.id))) return;
    return saved.site;
  }
  // Archive only an already public snapshot. Capture it before replacing it
  // so a failed archive cannot destroy the previous release. Concurrent
  // attempts at the same revision share the same immutable archive.
  async function archive(vault: WithId<Vault>) {
    if (!vault.publishedAt) return;
    const current = await vaults.findOne({ _id: vault._id, workspaceId: vault.workspaceId, revision: vault.revision },
      { projection: { live: 1 } });
    if (!current?.live) return;
    const key = { ...historyKey(vault), revision: vault.revision };
    try {
      await deployments.updateOne(key, { $setOnInsert: {
        site: current.live, publishedAt: vault.publishedAt, archivedAt: new Date(),
      } }, { upsert: true });
    } catch (error) {
      if (!isDuplicateKey(error)) throw error;
    }
    const cutoff = await deployments.find(historyKey(vault), { projection: { revision: 1 } })
      .sort({ revision: -1 }).skip(5).limit(1).next();
    if (cutoff) await deployments.deleteMany({ ...historyKey(vault), revision: { $lte: cutoff.revision } });
  }
  const router = Router();
  router.use('/:id/canvas', ownerCanvas(collections));
  router.use('/:id/media', mediaRouter(collections, storage, options));
  router.get('/', async (request, response) => {
    // Dashboard data stays separate from note bodies, history and public snapshots.
    const overview = request.query.overview === '1' ? {
      'notes.id': 1, 'notes.path': 1, editedAt: 1, favoriteIds: 1,
      siteTitle: { $ifNull: ['$live.title', '$settings.title'] },
      publishedIds: { $ifNull: ['$live.notes.id', []] },
      trashCount: { $size: { $ifNull: ['$trash', []] } },
      mediaCount: { $size: { $ifNull: ['$media', []] } },
    } : {};
    const items = await vaults.find({ workspaceId: response.locals.workspaceId }, {
      projection: { ...overview, name: 1, updatedAt: 1, revision: 1, publishedAt: 1, count: { $size: '$notes' },
        mediaBytes: { $sum: '$media.size' } },
    }).sort({ updatedAt: -1 }).toArray();
    response.json({ vaults: items.map(({ _id, ...item }) => ({ ...item, id: _id })) });
  });

  router.post('/', express.json({ limit: '3mb' }), async (request, response) => {
    const input = create.safeParse(request.body);
    if (!input.success) return response.status(400).json({ error: 'Check the vault name and file paths. Choose up to 300 Markdown notes and 50 Canvas or Base files (512 KiB combined).' });
    const { name } = input.data;
    const notes = input.data.notes.map((item) => ({ ...item, id: randomUUID() }));
    const problem = validateNotes(notes);
    if (problem) return response.status(400).json({ error: problem });
    try {
      const updatedAt = new Date();
      const { insertedId } = await vaults.insertOne({
        workspaceId: response.locals.workspaceId, name, nameKey: name.normalize().toLowerCase(),
        notes, revision: 1, updatedAt, publishedAt: null, live: null, previewed: false,
        editedAt: Object.fromEntries(notes.map(({ id }) => [id, updatedAt])),
        media: [], resources: input.data.resources ?? [], settings: { title: name, theme: 'dusk', included: [], mediaIds: [] },
      });
      return response.status(201).json({ id: insertedId });
    } catch (error) {
      if (!isDuplicateKey(error)) throw error;
      return response.status(409).json({ error: 'A vault with this name already exists.' });
    }
  });

  // A star changes neither the content revision nor an approved preview.
  router.patch('/:id/favorite', express.json({ limit: '1kb' }), async (request, response) => {
    const _id = objectId(request.params.id);
    const input = z.strictObject({ id: z.uuid(), favorite: z.boolean() }).safeParse(request.body);
    if (!input.success || !_id) return response.status(400).json({ error: 'Invalid favorite.' });
    const { id, favorite } = input.data;
    const result = await vaults.updateOne(
      { _id, workspaceId: response.locals.workspaceId, 'notes.id': id },
      favorite ? { $addToSet: { favoriteIds: id } } : { $pull: { favoriteIds: id } },
    );
    if (!result.matchedCount) return response.status(404).json({ error: 'Note not found.' });
    response.sendStatus(204);
  });

  // Saved searches and bookmark collections have an independent revision.
  router.put('/:id/library', express.json({ limit: '512kb' }), async (request, response) => {
    const _id = objectId(request.params.id);
    const input = library.safeParse(request.body);
    if (!_id || !input.success) return response.status(400).json({ error: 'Choose up to 40 uniquely named searches and collections.' });
    const { version, entries } = input.data;
    const saved = { version: version + 1, entries };
    const result = await vaults.updateOne({ _id, workspaceId: response.locals.workspaceId,
      'library.version': version || { $exists: false } }, { $set: { library: saved } });
    if (!result.matchedCount) return response.status(409).json({ error: 'Saved items changed. Reopen this vault to refresh them.' });
    response.json(saved);
  });

  router.use('/:id', async (request, response, next) => {
    const _id = objectId(request.params.id);
    const projection = request.method === 'GET' && !request.path.startsWith('/history/') ? { live: 0, history: 0 } : { live: 0 };
    const vault = _id && await vaults.findOne({ _id, workspaceId: response.locals.workspaceId }, {
      projection: { ...projection, ...(request.method !== 'PATCH' && { fileHistory: 0, fileTrash: 0, canvasEditors: 0 }) },
    });
    if (!vault) return response.status(404).json({ error: 'Vault not found.' });
    response.locals.vault = vault;
    next();
  });
  router.get('/:id', (_request, response) => {
    const vault: WithId<Vault> = response.locals.vault;
    response.json({
      ...summary(vault), notes: vault.notes, favoriteIds: vault.favoriteIds ?? [], settings: vault.settings, trash: trashList(vault.trash),
      media: (vault.media ?? []).map(describe), storage: mediaUsage(storage), resources: vault.resources ?? [],
      library: vault.library ?? { version: 0, entries: [] },
    });
  });
  router.get('/:id/deployments', async (_request, response) => {
    const vault: WithId<Vault> = response.locals.vault;
    const items = await deployments.find(recent(vault), { projection: { _id: 0, revision: 1, publishedAt: 1,
      title: '$site.title', notes: { $size: '$site.notes' }, media: { $size: { $ifNull: ['$site.media', []] } } } })
      .sort({ revision: -1 }).limit(5).toArray();
    response.json({ items });
  });
  router.get('/:id/preview/:revision', async (request, response) => {
    const vault: WithId<Vault> = response.locals.vault;
    if (!vault.previewed || request.params.revision !== String(vault.revision)) {
      return response.status(409).json({ error: 'Preview expired. Build a new preview in Site Studio.' });
    }
    if (vault.previewDeployment) {
      const site = await deployment(vault, vault.previewDeployment);
      return site ? response.json(site) : response.status(409).json({ error: 'This deployment is no longer available.' });
    }
    try { return response.json(snapshot(vault)); }
    catch { return response.status(400).json({ error: 'Review your selection in Site Studio.' }); }
  });
  router.get('/:id/history/:noteId', (request, response) => {
    const vault: WithId<Vault> = response.locals.vault;
    const id = request.params.noteId;
    if (!vault.notes.some((note) => note.id === id)) return response.status(404).json({ error: 'Note not found.' });
    return response.json({ entries: (vault.history ?? []).filter((entry) => entry.id === id) });
  });

  router.patch('/:id', express.json({ limit: '2mb' }), async (request, response) => {
    const vault: WithId<Vault> = response.locals.vault;
    const parsed = mutation.safeParse(request.body);
    if (!parsed.success) return response.status(400).json({ error: 'Check the note path, size (256K characters), or Studio settings.' });
    const change = parsed.data;
    const conflict = () => response.status(409).json({ error: 'This vault changed elsewhere. Export your edits before reloading.' });
    if (change.revision !== vault.revision) return conflict();

    const update: Partial<Vault> = { updatedAt: new Date(), previewed: false, previewDeployment: null };
    let preview: Site | undefined;
    let noteId: string | undefined;
    let restored: Note | undefined;
    if (change.action === 'reviewDeployment') {
      preview = await deployment(vault, change.deployment);
      if (!preview) return response.status(409).json({ error: 'This deployment has expired or a referenced attachment was deleted.' });
      update.previewDeployment = change.deployment;
      update.previewed = true;
    } else if (change.action === 'resources') {
      const files = resourceChanges(vault, change.resources);
      if (!files) return response.status(409).json({ error: 'File trash is full. Remove or restore files first.' });
      Object.assign(update, files);
    } else if (change.action === 'rename') {
      try {
        const result = await vaults.updateOne({ _id: vault._id, workspaceId: vault.workspaceId, revision: change.revision },
          { $set: { name: change.name, nameKey: change.name.normalize().toLowerCase(), ...update }, $inc: { revision: 1 } });
        if (!result.matchedCount) return conflict();
        return response.json({ revision: change.revision + 1 });
      } catch (error) {
        if (!isDuplicateKey(error)) throw error;
        return response.status(409).json({ error: 'A vault with this name already exists.' });
      }
    } else if (change.action === 'preview' || change.action === 'publish') {
      if (change.action === 'publish' && !vault.previewed) {
        return response.status(400).json({ error: 'Review the current selection in Site Studio first.' });
      }
      if (change.action === 'publish' && change.deployment !== (vault.previewDeployment ?? undefined)) {
        return response.status(409).json({ error: 'Review and confirm this deployment before publishing.' });
      }
      if (change.action === 'preview') vault.settings = change.settings;
      let site: Site | undefined;
      try {
        site = change.action === 'publish' && vault.previewDeployment
          ? await deployment(vault, vault.previewDeployment) : snapshot(vault);
      } catch {
        return response.status(400).json({ error: 'Check private paths, draft: true, publish: false, YAML, Canvas cards and Base views. Include every file referenced by a Canvas and any homepage note. Lessons need paired questions and answers, 1–60 steps and unique, non-nested branch destinations after step one.' });
      }
      if (!site) return response.status(409).json({ error: 'This deployment is no longer available.' });
      if (change.action === 'preview') {
        update.settings = vault.settings;
        update.previewed = true;
        preview = site;
      } else {
        await archive(vault);
        update.live = site;
        update.publishedAt = update.updatedAt;
      }
    } else if (change.action === 'unpublish') {
      await archive(vault).catch(() => console.error('Deployment history unavailable during unpublish.'));
      update.live = null;
      update.publishedAt = null;
    } else {
      if (change.action === 'create') {
        noteId = randomUUID();
        vault.notes.push({ ...change.note, id: noteId });
      } else if (change.action === 'restore' || change.action === 'purge') {
        const item = vault.trash?.find(({ id }) => id === change.id);
        if (!item) return response.status(404).json({ error: 'This note is no longer in the trash.' });
        update.trash = vault.trash!.filter(({ id }) => id !== change.id);
        if (change.action === 'restore') {
          restored = { path: change.path, text: item.text, id: item.id };
          vault.notes.push(restored);
        } else {
          update.history = (vault.history ?? []).filter(({ id }) => id !== change.id);
        }
      } else {
        const index = vault.notes.findIndex((note) => note.id === change.id);
        if (index === -1) return response.status(404).json({ error: 'Note not found.' });
        if (change.action === 'delete' || isPrivate(change.note.path)) {
          update.settings = { ...vault.settings, included: vault.settings.included.filter((id) => id !== change.id) };
          const design = update.settings.design;
          if (design?.homeNote === change.id) delete design.homeNote;
          if (design?.diffNote === change.id) delete design.diffNote;
        }
        if (change.action === 'delete') {
          update.trash = [{ ...vault.notes[index], savedAt: new Date(), revision: vault.revision }, ...(vault.trash ?? [])];
          if (update.trash.length > 300 || Buffer.byteLength(JSON.stringify(update.trash)) > 2 * 1024 * 1024) {
            return response.status(400).json({ error: 'Trash is full. Remove or restore a trashed note first.' });
          }
          vault.notes.splice(index, 1);
        } else {
          update.history = remember(vault, vault.notes[index]);
          vault.notes[index] = { ...change.note, id: change.id };
        }
      }
      const problem = validateNotes(vault.notes);
      if (problem) return response.status(400).json({ error: problem });
      update.notes = vault.notes;
      const editedAt = { ...vault.editedAt };
      if (change.action === 'delete' || change.action === 'purge') delete editedAt[change.id];
      else editedAt[change.action === 'create' ? noteId! : change.id] = update.updatedAt!;
      update.editedAt = editedAt;
    }

    const result = await vaults.updateOne(
      { _id: vault._id, workspaceId: vault.workspaceId, revision: change.revision },
      { $set: update, $inc: { revision: 1 },
        ...(change.action === 'purge' && { $pull: { favoriteIds: change.id } }) },
    );
    if (!result.matchedCount) return conflict();
    return response.json({
      revision: change.revision + 1, noteId, preview, publishedAt: update.publishedAt,
      trash: update.trash && trashList(update.trash), restored,
    });
  });
  return router;
}
