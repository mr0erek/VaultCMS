import express, { Router, type RequestHandler } from 'express';
import { randomUUID } from 'node:crypto';
import type { Collection, ObjectId, WithId } from 'mongodb';
import { parse } from 'yaml';
import { z } from 'zod';
import { objectId } from './auth.js';
import { isDuplicateKey } from './db.js';
import { describe, mediaRouter, mediaUsage, type Media, type StoredMedia } from './media.js';
import type { Storage } from './storage.js';

const title = z.string().trim().min(1).max(80);
const path = z.string().trim().min(1).max(240).refine((value) =>
  /\.(md|markdown)$/i.test(value) && !/[\\:*?"<>|\x00-\x1f]/.test(value) &&
  value.split('/').every((part) => part && !part.startsWith('.') && !/[. ]$/.test(part))
);
const file = z.strictObject({ path, text: z.string().max(256 * 1024) });
const create = z.strictObject({ name: title, notes: z.array(file).max(300) });
const settings = z.strictObject({
  title, theme: z.enum(['midnight', 'paper', 'forest']), included: z.array(z.uuid()).max(300),
  mediaIds: z.array(z.uuid()).max(200).default([]),
});
const revision = z.number().int().positive();
const mutation = z.discriminatedUnion('action', [
  z.strictObject({ revision, action: z.literal('create'), note: file }),
  z.strictObject({ revision, action: z.literal('edit'), id: z.uuid(), note: file }),
  z.strictObject({ revision, action: z.literal('delete'), id: z.uuid() }),
  z.strictObject({ revision, action: z.literal('restore'), id: z.uuid(), path }),
  z.strictObject({ revision, action: z.literal('purge'), id: z.uuid() }),
  z.strictObject({ revision, action: z.literal('preview'), settings }),
  z.strictObject({ revision, action: z.literal('publish') }),
  z.strictObject({ revision, action: z.literal('unpublish') }),
]);

type Note = z.infer<typeof file> & { id: string };
type SavedNote = Note & { savedAt: Date; revision: number };
type Settings = z.infer<typeof settings>;
interface Site {
  title: string;
  theme: Settings['theme'];
  notes: Note[];
  media: Media[];
}

// A bounded text vault and its live snapshot fit in one atomic MongoDB document.
export interface Vault {
  workspaceId: ObjectId;
  name: string;
  nameKey: string;
  updatedAt: Date;
  revision: number;
  notes: Note[];
  media?: StoredMedia[];
  settings: Settings;
  trash?: SavedNote[];
  history?: SavedNote[];
  previewed: boolean;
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
  return path.split('/').some((part) => part.startsWith('_'));
}

function publicNote(note: Note): Note {
  const text = note.text.replace(/^\uFEFF/, '').replaceAll('\r\n', '\n');
  if (isPrivate(note.path)) throw Error('Private path');
  if (!/^---[ \t]*(?:\n|$)/.test(text)) return { ...note, text };

  const header = /^---[ \t]*\n([\s\S]*?)^---[ \t]*(?:\n|$)/m.exec(text);
  if (!header || header.index !== 0 || header[1].length > 16384) throw Error('Invalid frontmatter');
  const data = parse(header[1], { maxAliasCount: 0 });
  if (data != null) {
    if (typeof data !== 'object' || Array.isArray(data)) throw Error('Invalid frontmatter');
    if (('draft' in data && !/^false$/i.test(String(data.draft).trim())) ||
        ('publish' in data && !/^true$/i.test(String(data.publish).trim()))) throw Error('Draft');
  }
  return { ...note, text: text.slice(header[0].length) };
}

function snapshot(vault: Vault): Site {
  const { title, theme, included } = vault.settings;
  const selected = new Set(included);
  const notes = vault.notes.filter((note) => selected.has(note.id));
  if (!notes.length || notes.length !== included.length) throw Error('Invalid selection');
  const ids = vault.settings.mediaIds ?? [];
  const media = (vault.media ?? []).filter((item) => ids.includes(item.id)).map(describe);
  if (media.length !== ids.length) throw Error('Invalid attachment selection');
  return { title, theme, notes: notes.map(publicNote), media };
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

export function vaultRouter(vaults: Collection<Vault>, storage: Storage) {
  const router = Router();
  router.use('/:id/media', mediaRouter(vaults, storage));
  router.get('/', async (_request, response) => {
    const items = await vaults.find({ workspaceId: response.locals.workspaceId }, {
      projection: { name: 1, updatedAt: 1, revision: 1, publishedAt: 1, count: { $size: '$notes' },
        mediaBytes: { $sum: '$media.size' } },
    }).sort({ updatedAt: -1 }).toArray();
    response.json({ vaults: items.map(({ _id, ...item }) => ({ ...item, id: _id })) });
  });

  router.post('/', express.json({ limit: '3mb' }), async (request, response) => {
    const input = create.safeParse(request.body);
    if (!input.success) return response.status(400).json({ error: 'Choose a name and up to 300 Markdown files with valid paths (256K characters each).' });
    const { name } = input.data;
    const notes = input.data.notes.map((item) => ({ ...item, id: randomUUID() }));
    const problem = validateNotes(notes);
    if (problem) return response.status(400).json({ error: problem });
    try {
      const { insertedId } = await vaults.insertOne({
        workspaceId: response.locals.workspaceId, name, nameKey: name.normalize().toLowerCase(),
        notes, revision: 1, updatedAt: new Date(), publishedAt: null, live: null, previewed: false,
        media: [], settings: { title: name, theme: 'midnight', included: [], mediaIds: [] },
      });
      return response.status(201).json({ id: insertedId });
    } catch (error) {
      if (!isDuplicateKey(error)) throw error;
      return response.status(409).json({ error: 'A vault with this name already exists.' });
    }
  });

  router.use('/:id', async (request, response, next) => {
    const _id = objectId(request.params.id);
    const projection = request.method === 'GET' && request.path === '/' ? { live: 0, history: 0 } : { live: 0 };
    const vault = _id && await vaults.findOne({ _id, workspaceId: response.locals.workspaceId }, { projection });
    if (!vault) return response.status(404).json({ error: 'Vault not found.' });
    response.locals.vault = vault;
    next();
  });
  router.get('/:id', (_request, response) => {
    const vault: WithId<Vault> = response.locals.vault;
    response.json({
      ...summary(vault), notes: vault.notes, settings: vault.settings, trash: trashList(vault.trash),
      media: (vault.media ?? []).map(describe), storage: mediaUsage(storage),
    });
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

    const update: Partial<Vault> = { updatedAt: new Date(), previewed: false };
    let preview: Site | undefined;
    let noteId: string | undefined;
    let restored: Note | undefined;
    if (change.action === 'preview' || change.action === 'publish') {
      if (change.action === 'publish' && !vault.previewed) {
        return response.status(400).json({ error: 'Review the current selection in Site Studio first.' });
      }
      if (change.action === 'preview') vault.settings = change.settings;
      let site: Site;
      try {
        site = snapshot(vault);
      } catch {
        return response.status(400).json({ error: 'Select eligible notes only. Check for _private paths, draft: true, publish: false or invalid frontmatter.' });
      }
      if (change.action === 'preview') {
        update.settings = vault.settings;
        update.previewed = true;
        preview = site;
      } else {
        update.live = site;
        update.publishedAt = update.updatedAt;
      }
    } else if (change.action === 'unpublish') {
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
    }

    const result = await vaults.updateOne(
      { _id: vault._id, workspaceId: vault.workspaceId, revision: change.revision },
      { $set: update, $inc: { revision: 1 } },
    );
    if (!result.matchedCount) return conflict();
    return response.json({
      revision: change.revision + 1, noteId, preview, publishedAt: update.publishedAt,
      trash: update.trash && trashList(update.trash), restored,
    });
  });
  return router;
}
