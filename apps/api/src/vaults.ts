import express, { Router, type RequestHandler } from 'express';
import type { Collection, ObjectId } from 'mongodb';
import { z } from 'zod';
import { objectId } from './auth.js';
import type { openCollections } from './db.js';
import type { UploadOptions } from './uploads.js';
import { mediaRouter, mediaUsage, type Media, type StoredMedia } from './media.js';
import type { Storage } from './storage.js';
import type { publicProperties, Resource } from './publication.js';
import { changeNote, type file, noteMutation } from './noteDraft.js';
import { mongoNotes,mongoResources } from './mongoNotes.js';
import { mongoExplorer } from './mongoExplorer.js';
import { replaceResources,resourceMutation } from './resourceDraft.js';
import { newVault, type WorkspaceStore } from './catalog.js';
import { ownerCanvas, type CanvasFields } from './canvas.js';
import { presetRouter } from './studioPresets.js';
import { publicChoices } from './authorReader.js';
import { library,type settings } from './vaultSchema.js';
export { siteSlug,siteTheme } from './vaultSchema.js';
import { changeTree,explorerMutation } from './explorerDraft.js';
import { studio } from './studioDraft.js';
import { snapshot } from './siteSnapshot.js';
export { snapshot };
import { mongoStudio } from './mongoStudio.js';
import { contentSync } from './contentSync.js';
import type { ContentRepository } from './content.js';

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
  const { vaults } = collections;
  const sites=mongoStudio(collections);
  const review=studio(sites);
  const drafts=mongoNotes(vaults);
  const boards=mongoResources(vaults);
  const explorer=mongoExplorer(vaults);
  const draftKey=(workspaceId:ObjectId,value:string)=>{
    const id=objectId(value);
    return id && {workspaceId:String(workspaceId),vaultId:String(id)};
  };
  const router = Router();
  router.use('/:id/canvas', ownerCanvas(collections));
  router.use('/:id/presets', presetRouter(collections));
  router.use('/:id/media', mediaRouter(collections, storage, options));
  router.get('/', async (request, response) => {
    const workspace:WorkspaceStore=response.locals.workspaceStore;
    response.json({vaults:await workspace.listVaults(request.query.overview==='1')});
  });

  router.post('/', express.json({ limit: '3mb' }), async (request, response) => {
    const seed=newVault(request.body);
    if(typeof seed==='string') return response.status(400).json({error:seed});
    const workspace:WorkspaceStore=response.locals.workspaceStore;
    const id=await workspace.createVault(seed);
    if(!id) return response.status(409).json({error:'A vault with this name already exists.'});
    return response.status(201).json({id});
  });

  // A star changes neither the content revision nor an approved preview.
  router.patch('/:id/favorite', express.json({ limit: '1kb' }), async (request, response) => {
    const key=draftKey(response.locals.workspaceId,request.params.id);
    const input = z.strictObject({ id: z.uuid(), favorite: z.boolean() }).safeParse(request.body);
    if (!input.success || !key) return response.status(400).json({ error: 'Invalid favorite.' });
    const { id, favorite } = input.data;
    if (!await drafts.favorite(key,id,favorite)) return response.status(404).json({ error: 'Note not found.' });
    response.sendStatus(204);
  });

  // Saved searches and bookmark collections have an independent revision.
  router.get('/:id/library',async(request,response)=>{
    const key=draftKey(response.locals.workspaceId,request.params.id);
    const state=key && await drafts.preferences(key);
    if(!state) return response.status(404).json({error:'Vault not found.'});
    response.set('Cache-Control','no-store').json(state.library);
  });
  router.put('/:id/library', express.json({ limit: '512kb' }), async (request, response) => {
    const key=draftKey(response.locals.workspaceId,request.params.id);
    const input = library.safeParse(request.body);
    if (!key || !input.success) return response.status(400).json({ error: 'Choose up to 40 uniquely named searches and collections.' });
    const saved=await drafts.saveLibrary(key,input.data);
    if (!saved) return response.status(409).json({ error: 'Saved items changed in another tab or device. Refresh the list before saving again.' });
    response.json(saved);
  });

  // The parent workspace router has already authorized this owner. Handle
  // private file changes without loading live content or device grants.
  router.patch('/:id',express.json({limit:'3mb'}),async (req,res,next)=>{
    const schema=req.body?.action==='organize' || req.body?.action==='import'?explorerMutation:
      req.body?.resources!==undefined?resourceMutation:noteMutation;
    const parsed=schema.safeParse(req.body);
    if(!parsed.success) return next();
    const key=draftKey(res.locals.workspaceId,req.params.id);
    if(!key) return res.status(404).json({error:'Vault not found.'});
    const change=parsed.data;
    const result=change.action==='organize' || change.action==='import'?await changeTree(explorer,key,change):
      'resources' in change?await replaceResources(boards,drafts,key,change):await changeNote(drafts,key,change);
    return res.status(result.status).json('error' in result?{error:result.error}:result.body);
  });
  router.get('/:id/history/:noteId',async (req,res)=>{
    const key=draftKey(res.locals.workspaceId,req.params.id);
    const vault=key && await drafts.read(key);
    if(!vault) return res.status(404).json({error:'Vault not found.'});
    if(!vault.notes.some(n=>n.id===req.params.noteId)) return res.status(404).json({error:'Note not found.'});
    return res.json({entries:(vault.history??[]).filter(n=>n.id===req.params.noteId)});
  });
  router.get('/:id',async(req,res)=>{
    const key=draftKey(res.locals.workspaceId,req.params.id);
    const view=key && await explorer.openVault(key);
    if(!view) return res.status(404).json({error:'Vault not found.'});
    res.json({...view,storage:mediaUsage(options,storage),
      ...(repository?.vaultId===view.id && {github:repository.name})});
  });
  router.post('/:id/github', async (request, response, next) => {
    const _id = objectId(String(request.params.id));
    const vault = _id && await vaults.findOne({ _id, workspaceId: response.locals.workspaceId }, {
      projection:{live:0,history:0,trash:0,fileHistory:0,fileTrash:0,canvasDevices:0},
    });
    if (!vault) return response.status(404).json({ error: 'Vault not found.' });
    response.locals.vault = vault;
    next();
  },contentSync(collections,snapshot,repository));
  router.use('/:id',async(req,res,next)=>{
    const key=draftKey(res.locals.workspaceId,req.params.id);
    if(!key) return res.status(404).json({error:'Vault not found.'});
    res.locals.key=key;
    next();
  });
  router.get('/:id/feed-choices', async (_request,response)=>{
    if(!await sites.readStudio(response.locals.key)) return response.status(404).json({error:'Vault not found.'});
    const workspace:WorkspaceStore=response.locals.workspaceStore;
    const inbox=await workspace.inbox.read();
    const sources=publicChoices(inbox);
    response.json({sources,excluded:inbox.feeds.length-sources.length});
  });
  router.get('/:id/deployments', async (_request, response) => {
    const key=response.locals.key;
    if(!await sites.readStudio(key)) return response.status(404).json({error:'Vault not found.'});
    response.json({items:await sites.history(key)});
  });
  router.get('/:id/preview/:revision', async (request, response) => {
    const result=await review.preview(response.locals.key,request.params.revision);
    response.status(result.status).json(result.body);
  });
  router.patch('/:id', async (request, response) => {
    const result=await review.change(response.locals.workspaceStore,response.locals.key.vaultId,request.body,options.countLimit);
    response.status(result.status).json(result.body);
  });
  return router;
}
