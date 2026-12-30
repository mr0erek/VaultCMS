import { randomUUID } from 'node:crypto';
import express, { Router, type Response } from 'express';
import type { ObjectId, WithId } from 'mongodb';
import { z } from 'zod';
import { objectId } from './auth.js';
import type { openCollections } from './db.js';
import { pruneEvidence, resources, type Resource } from './publication.js';
import type { Vault } from './vaults.js';

type Collections = Awaited<ReturnType<typeof openCollections>>;
type Snapshot = Resource & { id: string; at: Date; revision: number };
type Editor = { id: string; path: string; userId: ObjectId; label: string };
export interface CanvasFields {
  fileHistory?: Snapshot[];
  fileTrash?: Snapshot[];
  canvasEditors?: Editor[];
}
const bytes = (value: unknown) => Buffer.byteLength(JSON.stringify(value));
const conflict = (res: Response) => res.status(409).json({ error: 'This board changed. Refresh changes before saving.' });
const missing = (res: Response) => res.status(404).json({ error: 'Canvas unavailable or access revoked.' });
const invalid = (res: Response) => res.status(400).json({ error: 'Check paths and sizes. Use up to 50 files, 256 KiB each and 512 KiB combined.' });
const version = z.number().int().positive();
const schema = z.discriminatedUnion('action', [
  z.strictObject({ action: z.literal('save'), revision: version, files: resources }),
  z.strictObject({ action: z.literal('delete'), revision: version, path: z.string().max(240) }),
  z.strictObject({ action: z.literal('restore'), revision: version, id: z.uuid() }),
  z.strictObject({ action: z.literal('purge'), revision: version, id: z.uuid() }),
  z.strictObject({ action: z.literal('share'), revision: version, path: z.string().max(240), code: z.uuid(), label: z.string().trim().min(1).max(60) }),
  z.strictObject({ action: z.literal('revoke'), revision: version, id: z.uuid() }),
]);
const projection = { workspaceId: 1, revision: 1, resources: 1, fileHistory: 1, fileTrash: 1, canvasEditors: 1, settings: 1 };

// Keep file edits, recovery records, grants and preview invalidation in a single
// revision-checked document write. Never include recovery data in a site snapshot.
export function resourceChanges(vault: Vault, files: Resource[]) {
  const paths = new Map(files.map(file => [file.path, file.text]));
  const deleted: Snapshot[] = [], modified: Snapshot[] = [];
  for (const file of vault.resources ?? []) {
    if (paths.get(file.path) === file.text) continue;
    (paths.has(file.path) ? modified : deleted).push({ ...file, id: randomUUID(), at: new Date(), revision: vault.revision });
  }
  const fileTrash = [...deleted, ...(vault.fileTrash ?? [])];
  if (fileTrash.length > 50 || bytes(fileTrash) > 600 * 1024) return;
  let remaining = 1024 * 1024;
  const fileHistory = [...modified, ...(vault.fileHistory ?? [])].slice(0, 100).filter(item => {
    remaining -= bytes(item) + 1;
    return remaining >= 0;
  });
  const settings={...vault.settings,resourcePaths:vault.settings.resourcePaths?.filter(path=>paths.has(path)) ?? []};
  if (settings.unlistedResources) settings.unlistedResources=settings.unlistedResources.filter(path=>paths.has(path));
  if(settings.design?.boards) settings.design={...settings.design,boards:pruneEvidence(
    settings.design.boards.filter(b=>paths.has(b.path)),source=>/\.base$/i.test(source) && !paths.has(source))};
  if(settings.design?.shortcuts) settings.design={...settings.design,shortcuts:settings.design.shortcuts.filter(s=>
    !('kind' in s) || s.kind!=='resource' || paths.has(s.target))};
  if (settings.design?.homeCanvas && !paths.has(settings.design.homeCanvas)) {
    settings.design={...settings.design};
    delete settings.design.homeCanvas;
  }
  if (settings.design?.featuredCanvas && !paths.has(settings.design.featuredCanvas)) {
    settings.design={...settings.design};
    delete settings.design.featuredCanvas;
  }
  if (settings.design?.projects) {
    settings.design={...settings.design,projects:settings.design.projects.map(project=>{
      if(!project.board || paths.has(project.board)) return project;
      const copy={...project};
      delete copy.board;
      return copy;
    })};
  }
  return {
    resources: files, fileHistory, fileTrash,
    canvasEditors: (vault.canvasEditors ?? []).filter(item => paths.has(item.path)),
    settings,
  };
}

function state(vault: Vault) {
  return {
    revision: vault.revision, files: vault.resources ?? [],
    editors: (vault.canvasEditors ?? []).map(({ id, path, label }) => ({ id, path, label })),
    trash: (vault.fileTrash ?? []).map(({ id, at, path }) => ({ id, at, path })),
  };
}

async function commit(db: Collections, vault: WithId<Vault>, fields: Partial<Vault>, grant?: Editor) {
  const result = await db.vaults.updateOne({
    _id: vault._id, workspaceId: vault.workspaceId, revision: vault.revision,
    ...(grant && { canvasEditors: { $elemMatch: { id: grant.id, userId: grant.userId, path: grant.path } } }),
  }, { $set: { ...fields, updatedAt: new Date(), previewed: false, previewDeployment: null }, $inc: { revision: 1 } });
  return result.matchedCount ? { ...vault, ...fields, revision: vault.revision + 1 } : undefined;
}

export function ownerCanvas(db: Collections) {
  const router = Router({ mergeParams: true });
  router.use(async (req, res, next) => {
    const _id = objectId(String(req.params.id));
    const filter = { _id: _id!, workspaceId: res.locals.workspaceId };
    if (!_id) return missing(res);
    if (req.method === 'GET' && req.path === '/' && req.query.since) {
      const current = await db.vaults.findOne(filter, { projection: { revision: 1 } });
      if (current && String(current.revision) === req.query.since) return res.sendStatus(204);
    }
    const vault = await db.vaults.findOne(filter, { projection });
    if (!vault) return missing(res);
    res.locals.boardVault = vault;
    next();
  });
  router.get('/', (_req, res) => res.json(state(res.locals.boardVault)));
  router.get('/history', (req, res) => {
    const vault: Vault = res.locals.boardVault;
    res.json({ entries: (vault.fileHistory ?? []).filter(item => item.path === req.query.path) });
  });
  router.put('/', express.json({ limit: '600kb' }), async (req, res) => {
    const vault: WithId<Vault> = res.locals.boardVault;
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) return invalid(res);
    const action = parsed.data;
    if (action.revision !== vault.revision) return conflict(res);
    const editors = vault.canvasEditors ?? [];
    let fields: Partial<Vault>;
    if (action.action === 'save' || action.action === 'delete') {
      const files = action.action === 'save' ? action.files : (vault.resources ?? []).filter(file => file.path !== action.path);
      if (action.action === 'delete' && files.length === vault.resources?.length) return missing(res);
      const changes = resourceChanges(vault, files);
      if (!changes) return res.status(400).json({ error: 'File trash is full. Restore or permanently delete a file first.' });
      fields = changes;
    } else if (action.action === 'share') {
      if (!/\.canvas$/i.test(action.path) || !vault.resources?.some(file => file.path === action.path)) return missing(res);
      const recipient = await db.users.findOne({ canvasCode: action.code, disabled: { $ne: true } }, { projection: { _id: 1 } });
      if (!recipient || recipient._id.equals(res.locals.ownerId) || editors.length >= 30 ||
          editors.some(item => item.path === action.path && item.userId.equals(recipient._id))) {
        return res.status(400).json({ error: 'Check the recipient code, existing access and the 30-editor limit per vault.' });
      }
      fields = { canvasEditors: [...editors, { id: randomUUID(), userId: recipient._id, path: action.path, label: action.label }] };
    } else if (action.action === 'revoke') {
      fields = { canvasEditors: editors.filter(item => item.id !== action.id) };
    } else {
      const item = vault.fileTrash?.find(entry => entry.id === action.id);
      if (!item) return missing(res);
      fields = { fileTrash: vault.fileTrash!.filter(entry => entry.id !== action.id) };
      if (action.action === 'restore') {
        const restored = resources.safeParse([...(vault.resources ?? []), { path: item.path, text: item.text }]);
        if (!restored.success) return res.status(400).json({ error: 'Free space or resolve the duplicate file path before restoring.' });
        fields.resources = restored.data;
      } else {
        fields.fileHistory = vault.fileHistory?.filter(entry => entry.path !== item.path || entry.revision > item.revision) ?? [];
      }
    }
    const saved = await commit(db, vault, fields);
    if (!saved) return conflict(res);
    if (action.action === 'share' || action.action === 'revoke') {
      await db.events.insertOne({ userId: res.locals.ownerId, event: action.action === 'share' ? 'Canvas access granted' : 'Canvas access revoked', at: new Date() });
    }
    res.json(state(saved));
  });
  return router;
}

// A recipient code identifies an account, never authorizes a request. Every
// shared read and write requires a live session and a matching embedded grant.
export function sharedCanvas(db: Collections) {
  const router = Router();
  router.get('/', async (_req, res) => {
    const userId: ObjectId = res.locals.ownerId;
    const user = await db.users.findOne({ _id: userId }, { projection: { canvasCode: 1 } });
    const vaults = await db.vaults.find({ 'canvasEditors.userId': userId }, { projection: { canvasEditors: 1 } }).limit(100).toArray();
    const items = vaults.flatMap(vault => (vault.canvasEditors ?? []).filter(item => item.userId.equals(userId))
      .map(({ id, path }) => ({ id, path })));
    res.json({ code: user?.canvasCode, items });
  });
  router.post('/code', async (_req, res) => {
    const _id = res.locals.ownerId;
    await db.users.updateOne({ _id, canvasCode: { $exists: false } }, { $set: { canvasCode: randomUUID() } });
    const user = await db.users.findOne({ _id }, { projection: { canvasCode: 1 } });
    res.json({ code: user?.canvasCode });
  });
  router.all('/:id', async (req, res, next) => {
    const id = req.params.id;
    const userId: ObjectId = res.locals.ownerId;
    if (!z.uuid().safeParse(id).success) return missing(res);
    const filter = { canvasEditors: { $elemMatch: { id, userId } } };
    const read = req.method === 'GET' || req.method === 'HEAD';
    const vault = await db.vaults.findOne(filter, { projection: read
      ? { canvasEditors: 1, workspaceId: 1, revision: 1 } : projection });
    const editor = vault?.canvasEditors?.find(item => item.id === id && item.userId.equals(userId));
    if (!vault || !editor) return missing(res);
    const workspace = await db.workspaces.findOne({ _id: vault.workspaceId }, { projection: { ownerId: 1 } });
    if (!workspace || !await db.users.findOne({ _id: workspace.ownerId, disabled: { $ne: true } }, { projection: { _id: 1 } })) return missing(res);
    if (read) {
      if (String(vault.revision) === req.query.since) return res.sendStatus(204);
      const current = await db.vaults.findOne({ _id: vault._id, ...filter }, {
        projection: { revision: 1, resources: { $elemMatch: { path: editor.path } } },
      });
      if (!current?.resources?.length) return missing(res);
      return res.json({ revision: current.revision, files: current.resources });
    }
    if (!vault.resources?.some(file => file.path === editor.path)) return missing(res);
    Object.assign(res.locals, { boardVault: vault, editor });
    next();
  });
  router.put('/:id', express.json({ limit: '600kb' }), async (req, res) => {
    const vault: WithId<Vault> = res.locals.boardVault;
    const editor: Editor = res.locals.editor;
    const parsed = schema.safeParse(req.body);
    if (!parsed.success || parsed.data.action !== 'save') return invalid(res);
    const { revision, files } = parsed.data;
    if (revision !== vault.revision) return conflict(res);
    if (files.length !== 1 || files[0].path !== editor.path) return missing(res);
    const all = resources.safeParse(vault.resources!.map(file => file.path === editor.path ? files[0] : file));
    if (!all.success) return invalid(res);
    const changes = resourceChanges(vault, all.data);
    if (!changes) return invalid(res);
    const saved = await commit(db, vault, changes, editor);
    if (!saved) return conflict(res);
    res.json({ revision: saved.revision, files });
  });
  return router;
}
