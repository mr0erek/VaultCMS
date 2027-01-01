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
import { design, pruneEvidence, publicProperties, publicResources, publicSteps, resources, type Resource } from './publication.js';
import { ownerCanvas, resourceChanges, type CanvasFields } from './canvas.js';
import { presetRouter } from './studioPresets.js';
import { readerTags } from '../../reader-tags.mjs';
import { authorReader, publicChoices } from './authorReader.js';
import { mediaPath,pathsConflict,treeIndex } from '../../vault-paths.mjs';
import { organization,organize } from './organize.js';
import { CanvasReferenceError } from './publication.js';
import { contentSync } from './contentSync.js';
import type { ContentRepository } from './content.js';

const title = z.string().trim().min(1).max(80);
const path = z.string().trim().min(1).max(240).refine((value) =>
  /\.(md|markdown)$/i.test(value) && !/[\\:*?"<>|\x00-\x1f]/.test(value) &&
  value.split('/').every((part) => part && !part.startsWith('.') && !/[. ]$/.test(part))
);
const file = z.strictObject({ path, text: z.string().max(256 * 1024) });
const create = z.strictObject({ name: title, notes: z.array(file).max(300), resources: resources.optional() });
export const siteSlug = z.string().min(3).max(48).regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);
const rulePath = z.string().min(1).max(240).normalize().refine(value=>value==='/' ||
  (!/[\\\x00-\x1f]/.test(value) && value.split('/').every(part=>part && !/^[._]/.test(part) && part!=='__MACOSX')));
export const siteTheme=z.enum(['midnight', 'paper', 'forest', 'system', 'dusk', 'daylight', 'noir-dark', 'noir-light', 'synthwave', 'contrast']);
const settings = z.strictObject({
  authorReader:authorReader.optional(),
  slug: siteSlug.optional(),
  title, theme: siteTheme,
  included: z.array(z.uuid()).max(300), design: design.optional(),
  unlisted: z.array(z.uuid()).max(300).optional(),
  unlistedResources: z.array(z.string().max(240)).max(50).optional(),
  unlistedMedia: z.array(z.uuid()).max(1000).optional(),
  // Rules are authoring preferences. Only the explicitly reviewed lists
  // below can provide content to a snapshot, including after new imports.
  visibilityRules:z.array(z.strictObject({path:rulePath,state:z.enum(['published','private','unlisted'])}))
    .max(600).refine(list=>new Set(list.map(item=>item.path)).size===list.length).optional(),
  resourcePaths: z.array(z.string().max(240)).max(50).optional(),
  mediaIds: z.array(z.uuid()).max(1000).default([]),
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
  z.strictObject({revision,action:z.literal('organize'),command:organization}),
  z.strictObject({ revision, action:z.literal('import'), notes:z.array(file).max(300), resources,
    replace:z.array(z.string().max(240)).max(350), shared:z.array(z.string().max(240)).max(50) }),
  z.strictObject({ revision, action: z.literal('resources'), resources }),
  z.strictObject({ revision, action: z.literal('rename'), name: title }),
  z.strictObject({ revision, action: z.literal('reviewDeployment'), deployment: revision }),
  z.strictObject({ revision, action: z.literal('create'), note: file, resources: resources.optional() }),
  z.strictObject({ revision, action: z.literal('edit'), id: z.uuid(), note: file }),
  z.strictObject({ revision, action: z.literal('delete'), id: z.uuid() }),
  z.strictObject({ revision, action: z.literal('restore'), id: z.uuid(), path }),
  z.strictObject({ revision, action: z.literal('purge'), id: z.uuid() }),
  z.strictObject({ revision, action: z.literal('preview'), settings }),
  z.strictObject({ revision, action: z.literal('saveStudio'), settings }),
  z.strictObject({ revision, action: z.literal('publish'), deployment: revision.optional() }),
  z.strictObject({ revision, action: z.literal('unpublish') }),
]);

type Note = z.infer<typeof file> & { id: string };
type SavedNote = Note & { savedAt: Date; revision: number };
type Settings = z.infer<typeof settings>;
export interface Site {
  order?:string[];
  recentNotes?:string[];
  authorReader?:Settings['authorReader'];
  title: string;
  theme: Settings['theme'];
  notes: (Note & {unlisted?:boolean;properties?:ReturnType<typeof publicProperties>})[];
  rssPath?:string;
  media: (Media & {unlisted?:boolean})[];
  resources?: (Resource & {unlisted?:boolean})[];
  design?: Settings['design'];
}

// A bounded text vault and its live snapshot fit in one atomic MongoDB document.
export interface Vault extends CanvasFields {
  folders?:string[];
  order?:string[];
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
  packageReview?: { digest:string; expires:Date };
  gitReview?: { digest:string; expires:Date };
  draftPreviewRevision?: number;
  publicSlug?: string;
  listedSince?: Record<string, Date>;
  previewDeployment?: number | null;
  live: Site | null;
  publishedAt: Date | null;
}

// Newest first. Bound recovery data separately from active notes and the published snapshot.
function remember(vault: Vault, ...notes: Note[]) {
  const saved = notes.map(note=>({ ...note, revision: vault.revision, savedAt: vault.updatedAt }));
  const entries = [...saved, ...(vault.history ?? [])];
  let remaining = 4 * 1024 * 1024;
  const versions = new Map<string,number>();
  return entries.filter((entry, i) => {
    const count=(versions.get(entry.id) ?? 0)+1;
    versions.set(entry.id,count);
    if (i >= 500 || count > 20) return false;
    remaining -= Buffer.byteLength(JSON.stringify(entry)) + 1;
    return remaining >= 0;
  });
}

function sharedPaths(vault:Vault) {
  return new Set((vault.canvasDevices??[]).filter(d=>d.expires>new Date()).map(d=>d.path));
}

// Import is a patch over existing paths. Never interpret an omitted file as a deletion.
function mergeImport(vault: Vault, change: Extract<z.infer<typeof mutation>,{action:'import'}>, now: Date) {
  const key=(path:string)=>path.normalize().toLowerCase();
  const notes=new Map(vault.notes.map(n=>[key(n.path),n]));
  const files=new Map((vault.resources ?? []).map(f=>[key(f.path),f]));
  const seen=new Set<string>(), replace=new Set(change.replace), shared=new Set(change.shared);
  const editedAt={...vault.editedAt};
  const previous:Note[]=[];
  const accessible=sharedPaths(vault);
  let changed=0;
  for(const item of [...change.notes,...change.resources]) {
    const name=key(item.path);
    if(isPrivate(item.path) || seen.has(name)) return 'Choose unique, non-private file paths.';
    seen.add(name);
    const old=notes.get(name) ?? files.get(name);
    if(old?.text===item.text) continue;
    if(old && !replace.has(old.path)) return `Review replacement of ${old.path}.`;
    const path=old?.path ?? item.path;
    if(accessible.has(path) && !shared.has(path)) return `Confirm replacement of Obsidian-linked board ${path}.`;
    if(/\.(md|markdown)$/i.test(path)) {
      const prior=notes.get(name);
      if(prior) previous.push(prior);
      const id=prior?.id ?? randomUUID();
      notes.set(name,{id,path,text:item.text});
      editedAt[id]=now;
    } else files.set(name,{path,text:item.text});
    changed++;
  }
  if(!changed) return 'No changed files to import.';
  const combined=[...notes.values()];
  const problem=validateNotes(combined);
  if(problem) return problem;
  const validated=resources.safeParse([...files.values()]);
  if(!validated.success) return 'The merged vault exceeds 50 Canvas/Base files, 256 KiB each or 512 KiB combined.';
  for(const name of [...notes.keys(),...files.keys()]) {
    const parts=name.split('/');
    while(parts.length>1) {
      parts.pop();
      const parent=parts.join('/');
      if(notes.has(parent)||files.has(parent)) return 'A file and folder cannot share a path.';
    }
  }
  const fields=resourceChanges(vault,validated.data);
  if(!fields) return 'File trash is full. Restore or remove files first.';
  // A stale Studio draft may contain a path that did not exist before import.
  const existing=new Set(vault.resources?.map(f=>f.path));
  fields.settings.resourcePaths=fields.settings.resourcePaths.filter(p=>existing.has(p));
  if(fields.settings.unlistedResources) fields.settings.unlistedResources=fields.settings.unlistedResources.filter(p=>existing.has(p));
  return {...fields, notes:combined, editedAt, history:remember(vault,...previous)};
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

export function snapshot(vault: Pick<Vault,'notes'|'settings'|'resources'|'media'|'publicSlug'|'listedSince'|'order'>): Site {
  const { title, theme, included } = vault.settings;
  const selected = new Set(included);
  const notes = vault.notes.filter((note) => selected.has(note.id));
  if (!notes.length || notes.length !== included.length) throw Error('Invalid selection');
  const unlisted=new Set(vault.settings.unlisted);
  if ([...unlisted].some(id=>!selected.has(id))) throw Error('Unknown unlisted note');
  const ids = vault.settings.mediaIds ?? [];
  const media = (vault.media ?? []).filter((item) => ids.includes(item.id)).map(describe);
  if (media.length !== ids.length || media.some(file=>/\.sdocx$/i.test(file.name))) throw Error('Invalid attachment selection');
  const { resourcePaths = [] } = vault.settings;
  const hiddenFiles=new Set(vault.settings.unlistedResources);
  const hiddenMedia=new Set(vault.settings.unlistedMedia);
  if ([...hiddenFiles].some(path=>!resourcePaths.includes(path)) || [...hiddenMedia].some(id=>!ids.includes(id)))
    throw Error('Unlisted files must be selected');
  const design=vault.settings.design && {...vault.settings.design};
  const approved = new Set([...notes.map((note) => note.path), ...media.map(mediaPath), ...resourcePaths]);
  const publishedNotes=notes.map(note=>({
    ...publicNote(note,!!design?.metadata,approved),...(unlisted.has(note.id) && {unlisted:true}),
  }));
  if (design) {
    if ((design.discovery==='sitemap' || design.rss) && !vault.settings.slug && !vault.publicSlug) throw Error('A feed or sitemap needs a site address');
    if (design.boards) {
      design.boards=design.boards.filter(b=>resourcePaths.includes(b.path));
      if(!design.boards.length) delete design.boards;
    }
    if (design.projects) {
      design.projects=design.projects.filter(p=>p.enabled).map(p=>{
        if(!p.title || p.note && (!selected.has(p.note) || unlisted.has(p.note)) ||
          p.board && (!resourcePaths.includes(p.board) || hiddenFiles.has(p.board))) throw Error('Check project details');
        return {...p,sections:p.sections.filter(([heading])=>heading)};
      });
      if (!design.projects.length) delete design.projects;
    }
    if (!design.sections?.includes('markdown') || design.homeNote || design.homeCanvas || !design.customBlock?.text.trim()) delete design.customBlock;
    if (design.customBlocks) {
      design.customBlocks=design.customBlocks.filter(b=>!design.homeNote && !design.homeCanvas && design.sections?.includes(b.key) && b.text.trim());
      if (!design.customBlocks.length) delete design.customBlocks;
    }
    if (design.homeNote || design.homeCanvas || design.sections && !design.sections.includes('canvas')) delete design.featuredCanvas;
    if (!design.sections?.includes('note') || design.homeNote || design.homeCanvas) delete design.featuredNote;
    if (!design.menuMode || design.menuMode==='automatic') delete design.shortcuts;
    const listedPaths=[
      ...notes.filter(n=>!unlisted.has(n.id)).map(n=>n.path),
      ...media.filter(m=>!hiddenMedia.has(m.id)).map(mediaPath),
      ...resourcePaths.filter(p=>!hiddenFiles.has(p)),
    ];
    const tags=new Set((design.homeBlocks || design.shortcuts)?publishedNotes.filter(n=>!n.unlisted)
      .flatMap(n=>readerTags(n.text,n.properties?.tags)):[]);
    if(design.shortcuts) {
      design.shortcuts=design.shortcuts.filter(item=>{
        if('note' in item) {
          if(!selected.has(item.note) || unlisted.has(item.note)) throw Error('Unlisted shortcut');
          return true;
        }
        switch(item.kind) {
          case 'tag': return tags.has(item.target);
          case 'folder': return listedPaths.some(path=>path.startsWith(item.target+'/'));
          case 'resource': return resourcePaths.includes(item.target) && !hiddenFiles.has(item.target);
          case 'media': return ids.includes(item.target) && !hiddenMedia.has(item.target);
        }
      }).map(({group,...item})=>item.position==='sidebar' && group?{...item,group}:item);
      if(!design.shortcuts.length) delete design.shortcuts;
    }
    if(design.homeBlocks) {
      design.homeBlocks=design.homeBlocks.filter(b=>{
        if(design.homeNote || design.homeCanvas || !design.sections?.includes(b.key)) return false;
        switch(b.kind) {
          case 'folders': return listedPaths.some(p=>p.includes('/'));
          case 'folder': return listedPaths.some(p=>p.startsWith(b.target+'/'));
          case 'tag': return tags.has(b.target);
          case 'pdf': return media.some(m=>m.id===b.target && !hiddenMedia.has(m.id) && m.mime==='application/pdf');
          case 'button': return true;
        }
      });
      if(!design.homeBlocks.length) delete design.homeBlocks;
    }
    if (design.aliases) {
      design.aliases=design.aliases.filter(a=>listedPaths.some(p=>p===a.path || p.startsWith(a.path+'/')))
        .map(a=>a.hidden?{...a,label:''}:a);
      if (!design.aliases.length || design.folders===false || design.menuMode==='manual') delete design.aliases;
    }
  }
  for (const id of [design?.coverId, design?.logoId, design?.faviconId,...(design?.projects ?? []).map(p=>p.imageId)]) {
    if (id && (hiddenMedia.has(id) || !media.some(file => file.id === id && file.mime.startsWith('image/')))) throw Error('Select a listed image');
  }
  for(const id of [design?.homeNote,design?.diffNote,design?.featuredNote]) {
    if(id && (!selected.has(id) || unlisted.has(id))) throw Error('Include each menu and homepage note');
  }
  if (design?.homeCanvas && (design.homeNote || hiddenFiles.has(design.homeCanvas) || !resourcePaths.includes(design.homeCanvas))) throw Error('Unselected homepage Canvas');
  if (design?.featuredCanvas && (hiddenFiles.has(design.featuredCanvas) || !resourcePaths.includes(design.featuredCanvas))) throw Error('Unlisted featured Canvas');
  const lessonPaths=new Set(design?.walkthrough && design.lessons?resourcePaths:[]);
  for(const board of design?.boards ?? []) if(board.guide!=='inherit') lessonPaths.delete(board.path);
  const extra = publicResources(vault.resources ?? [], resourcePaths, approved, lessonPaths,media);
  if(design?.boards?.some(b=>b.steps)) {
    const sources=new Map<string,boolean>();
    for(const n of notes) if(!unlisted.has(n.id)) sources.set(n.id,false);
    for(const m of media) if(!hiddenMedia.has(m.id)) sources.set(m.id,m.mime==='application/pdf');
    for(const p of resourcePaths) if(!hiddenFiles.has(p) && /\.base$/i.test(p)) sources.set(p,false);
    design.boards=design.boards.map(({steps,...details})=>{
      if(!steps || !lessonPaths.has(details.path)) return details;
      const resource=extra.find(f=>f.path===details.path);
      if(!resource) throw Error('Missing board');
      return {...details,steps:publicSteps(steps,resource,sources)};
    });
  }
  const listedNotes=notes.filter(n=>!unlisted.has(n.id));
  const order=vault.order && treeIndex([...listedNotes.map(n=>n.path),
    ...media.filter(m=>!hiddenMedia.has(m.id)).map(mediaPath),...resourcePaths.filter(p=>!hiddenFiles.has(p))],[],vault.order).flat;
  // Newly listed notes share the next publication date. Keep private edit
  // timestamps out of the snapshot and preserve Explorer order for navigation.
  const since=(id:string)=>vault.listedSince?.[id]?.getTime()??Number.MAX_SAFE_INTEGER;
  const recentNotes=listedNotes.map(n=>n.id).sort((a,b)=>since(b)-since(a)).slice(0,6);
  const reordered=recentNotes.some((id,i)=>listedNotes[i].id!==id);
  return { title, theme, ...(order&&{order}),...(reordered&&{recentNotes}),notes:publishedNotes,media:media.map(file=>hiddenMedia.has(file.id)?{...file,unlisted:true}:file),
    ...(vault.settings.authorReader?.sources.length && {authorReader:vault.settings.authorReader}),
    ...(design?.rss && {rssPath:`/s/${vault.publicSlug ?? vault.settings.slug}/rss.xml`}),
    ...(design && { design }), ...(extra.length && { resources: extra.map(file=>hiddenFiles.has(file.path)?{...file,unlisted:true}:file) }) };
}

function summary({ _id, name, updatedAt, publishedAt, revision, publicSlug }: WithId<Vault>) {
  return { id: _id, name, updatedAt, publishedAt, revision, publicSlug };
}

export function publicSite(vaults: Collection<Vault>): RequestHandler {
  return async (request, response) => {
    const _id = objectId(String(request.params.siteId));
    const vault = _id && await vaults.findOne({ _id, workspaceId:{$in:response.locals.publicWorkspaces} }, { projection: { live: 1 } });
    if (!vault?.live) return response.status(404).json({ error: 'This site is not published.' });
    return response.json(vault.live);
  };
}

export function vaultRouter(collections: Awaited<ReturnType<typeof openCollections>>, storage: Storage, options: UploadOptions,
  repository?:ContentRepository) {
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
  router.use('/:id/presets', presetRouter(collections));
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
      projection: { ...overview, name: 1, updatedAt: 1, revision: 1, publishedAt: 1, publicSlug:1, count: { $size: '$notes' },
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
    if(pathsConflict([...notes,...input.data.resources??[]].map(f=>f.path)))
      return response.status(400).json({error:'A file and folder cannot share a path.'});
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
    const overview=request.method==='GET'&&request.path==='/';
    const projection = overview ? {history:0,'live.notes.text':0,'live.resources.text':0,'fileHistory.text':0} :
      request.method === 'GET' && !request.path.startsWith('/history/') ? { live: 0, history: 0 } : { live: 0 };
    const vault = _id && await vaults.findOne({ _id, workspaceId: response.locals.workspaceId }, {
      projection: { ...projection, ...(request.method !== 'PATCH' && { ...(!overview&&{fileHistory:0}), fileTrash: 0 }),
        ...(request.path==='/github' && {history:0,trash:0,canvasDevices:0}) },
    });
    if (!vault) return response.status(404).json({ error: 'Vault not found.' });
    response.locals.vault = vault;
    next();
  });
  router.post('/:id/github',contentSync(collections,snapshot,repository));
  router.get('/:id', (_request, response) => {
    const vault: WithId<Vault> = response.locals.vault;
    response.json({
      ...summary(vault), notes: vault.notes, favoriteIds: vault.favoriteIds ?? [], settings: vault.settings, trash: trashList(vault.trash),
      ...(repository?.vaultId===String(vault._id) && {github:repository.name}),
      ...(!vault.previewDeployment && (vault.previewed || vault.draftPreviewRevision===vault.revision) && {draftAvailable:true}),
      media: (vault.media ?? []).map(describe), storage: mediaUsage(options,storage), resources: vault.resources ?? [],
      sharedPaths:[...sharedPaths(vault)],
      folders:vault.folders??[],order:vault.order??[],
      changedPaths:vault.publishedAt?[...new Set([
        ...vault.notes.filter(n=>vault.editedAt?.[n.id]&&vault.editedAt[n.id]>vault.publishedAt!).map(n=>n.path),
        ...(vault.fileHistory??[]).filter(h=>h.at>vault.publishedAt!).map(h=>h.path),
      ])]:[],
      livePaths:vault.live?[...vault.live.notes.map(n=>n.path),...(vault.live.media??[]).map(mediaPath),...(vault.live.resources??[]).map(f=>f.path)]:[],
      library: vault.library ?? { version: 0, entries: [] },
    });
  });
  router.get('/:id/feed-choices', async (_request,response)=>{
    const inbox=await collections.rssInboxes.findOne({_id:response.locals.workspaceId});
    const sources=publicChoices(inbox);
    response.json({sources,excluded:(inbox?.feeds.length??0)-sources.length});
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
    if ((!vault.previewed && vault.draftPreviewRevision!==vault.revision) || request.params.revision !== String(vault.revision)) {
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

  router.patch('/:id', express.json({ limit: '3mb' }), async (request, response) => {
    const vault: WithId<Vault> = response.locals.vault;
    const parsed = mutation.safeParse(request.body);
    if (!parsed.success) return response.status(400).json({ error: 'Check the note path, size (256K characters), or Studio settings.' });
    const change = parsed.data;
    if ('settings' in change && (change.settings.mediaIds.length>options.countLimit ||
      (change.settings.unlistedMedia?.length??0)>options.countLimit))
      return response.status(400).json({error:`Select at most ${options.countLimit} media files.`});
    const conflict = () => response.status(409).json({ error: 'This vault changed elsewhere. Export your edits before reloading.' });
    if (change.revision !== vault.revision) return conflict();
    if((change.action==='preview'||change.action==='saveStudio') && change.settings.authorReader) {
      // Existing snapshots stay frozen across inbox refreshes. Only newly
      // selected versions need to match the workspace's current projection.
      const saved=new Set(vault.settings.authorReader?.sources.map(s=>JSON.stringify(s)));
      const incoming=change.settings.authorReader.sources.filter(s=>!saved.has(JSON.stringify(s)));
      if(incoming.length) {
        const choices=publicChoices(await collections.rssInboxes.findOne({_id:vault.workspaceId}));
        const available=new Set(choices.map(s=>JSON.stringify(s)));
        if(incoming.some(s=>!available.has(JSON.stringify(s)))) return response.status(409).json({
          error:'Feed choices changed. Reload sources in RSS & Feeds and review the latest articles.',
        });
      }
    }

    const update: Partial<Vault> = { updatedAt: new Date(), previewed: false, previewDeployment: null };
    let preview: Site | undefined;
    let noteId: string | undefined;
    let restored: Note | undefined;
    if(change.action==='organize') {
      const result=organize(vault,change.command,update.updatedAt!);
      if(typeof result==='string')return response.status(400).json({error:result});
      const problem=validateNotes(result.update.notes);
      if(problem)return response.status(400).json({error:problem});
      if(!settings.safeParse(result.update.settings).success)
        return response.status(400).json({error:'Review conflicting folder rules or navigation labels before moving.'});
      Object.assign(update,result.update,{history:remember(vault,...result.previous)});
    } else if (change.action === 'import') {
      const merged=mergeImport(vault,change,update.updatedAt!);
      if(typeof merged==='string') return response.status(400).json({error:merged});
      Object.assign(update,merged);
    } else if (change.action === 'reviewDeployment') {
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
    } else if (change.action === 'saveStudio') {
      // Incomplete selections are valid private drafts. Never authorize publication
      // from an autosave, even if every reference already resolves.
      update.settings = change.settings;
      try {
        preview = snapshot({ ...vault, settings:change.settings });
        update.draftPreviewRevision=change.revision+1;
      } catch { /* Explicit review reports incomplete selections. */ }
    } else if (change.action === 'preview' || change.action === 'publish') {
      if (change.action === 'publish' && !vault.previewed) {
        return response.status(400).json({ error: 'Review the current selection in Site Studio first.' });
      }
      if (change.action === 'publish' && change.deployment !== (vault.previewDeployment ?? undefined)) {
        return response.status(409).json({ error: 'Review and confirm this deployment before publishing.' });
      }
      if (change.action === 'preview') vault.settings = change.settings;
      const slug = vault.settings.slug;
      if (slug && (change.action==='preview' || !vault.previewDeployment) && vault.publicSlug!==slug) {
        if (vault.publicSlug) return response.status(409).json({error:'This website already has a permanent address.'});
        if (await vaults.findOne({publicSlug:slug},{projection:{_id:1}})) {
          return response.status(409).json({error:'That address is taken. Choose another under Address.'});
        }
      }
      let site: Site | undefined;
      try {
        site = change.action === 'publish' && vault.previewDeployment
          ? await deployment(vault, vault.previewDeployment) : snapshot(vault);
      } catch(cause) {
        if(cause instanceof CanvasReferenceError)return response.status(400).json({error:`Include every file referenced by a Canvas. ${cause.message}`});
        return response.status(400).json({ error: 'Check private paths, draft: true, publish: false, YAML, Canvas cards and Base views. Include every file referenced by a Canvas and any homepage note. Lessons need paired questions and answers, 1–60 steps and unique, non-nested branch destinations after step one. Review custom step order after changing cards.' });
      }
      if (!site) return response.status(409).json({ error: 'This deployment is no longer available.' });
      if (change.action === 'preview') {
        update.settings = vault.settings;
        update.previewed = true;
        preview = site;
      } else {
        await archive(vault);
        if (slug && !vault.previewDeployment) update.publicSlug=slug;
        if (!vault.previewDeployment) update.draftPreviewRevision=change.revision+1;
        update.live = site;
        // Keep dates stable through edits, including when restoring an older snapshot.
        update.listedSince = Object.fromEntries(site.notes.filter(n=>!n.unlisted)
          .map(n=>[n.id,vault.listedSince?.[n.id] ?? update.updatedAt!]));
        update.publishedAt = update.updatedAt;
      }
    } else if (change.action === 'unpublish') {
      await archive(vault).catch(() => console.error('Deployment history unavailable during unpublish.'));
      update.live = null;
      update.listedSince = {};
      update.publishedAt = null;
    } else {
      if (change.action === 'create') {
        if (change.resources) {
          const files = resourceChanges(vault, change.resources);
          if (!files) return response.status(409).json({ error: 'File trash is full.' });
          Object.assign(update, files);
        }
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
          if (vault.settings.unlisted) update.settings.unlisted=vault.settings.unlisted.filter(id=>id!==change.id);
          const design = update.settings.design;
          if (design?.homeNote === change.id) delete design.homeNote;
          if (design?.diffNote === change.id) delete design.diffNote;
          if (design?.featuredNote === change.id) delete design.featuredNote;
          if (design?.shortcuts) design.shortcuts=design.shortcuts.filter(link=>!('note' in link) || link.note!==change.id);
          if (design?.projects) for (const project of design.projects) if(project.note===change.id) delete project.note;
          if (design?.boards) design.boards=pruneEvidence(design.boards,source=>source===change.id);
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

    if((update.notes||update.resources) && pathsConflict([
      ...(update.notes??vault.notes).map(f=>f.path),...(update.resources??vault.resources??[]).map(f=>f.path),
      ...(update.media??vault.media??[]).map(mediaPath)],update.folders??vault.folders))
      return response.status(400).json({error:'A file and folder cannot share a path.'});
    const result = await vaults.updateOne(
      { _id: vault._id, workspaceId: vault.workspaceId, revision: change.revision },
      { $set: update, $inc: { revision: 1 },
        ...(change.action === 'purge' && { $pull: { favoriteIds: change.id } }) },
    ).catch(error=>{
      if (isDuplicateKey(error) && update.publicSlug) return null;
      throw error;
    });
    if (!result) return response.status(409).json({error:'That address was just claimed. Choose another under Address.'});
    if (!result.matchedCount) return conflict();
    return response.json({
      revision: change.revision + 1, noteId, preview, publishedAt: update.publishedAt, publicSlug:update.publicSlug,
      ...(change.action==='import' && {notes:update.notes,resources:update.resources,settings:update.settings}),
      ...(change.action==='organize'&&{notes:update.notes,resources:update.resources,settings:update.settings,
        media:update.media?.map(describe),folders:update.folders,order:update.order}),
      ...(update.live!==undefined && {livePaths:update.live?[...update.live.notes.map(n=>n.path),
        ...(update.live.media??[]).map(mediaPath),...(update.live.resources??[]).map(f=>f.path)]:[]}),
      trash: update.trash && trashList(update.trash), restored,
    });
  });
  return router;
}
