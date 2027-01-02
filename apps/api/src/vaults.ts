import express, { Router, type RequestHandler } from 'express';
import type { Collection, ObjectId } from 'mongodb';
import { parse } from 'yaml';
import { z } from 'zod';
import { objectId } from './auth.js';
import type { openCollections } from './db.js';
import type { UploadOptions } from './uploads.js';
import { describe, mediaRouter, mediaUsage, type Media, type StoredMedia } from './media.js';
import type { Storage } from './storage.js';
import { publicProperties, publicResources, publicSteps, type Resource } from './publication.js';
import { changeNote, file, isPrivate, noteMutation } from './noteDraft.js';
import { mongoNotes,mongoResources } from './mongoNotes.js';
import { mongoExplorer } from './mongoExplorer.js';
import { replaceResources,resourceMutation } from './resourceDraft.js';
import { newVault, type WorkspaceStore } from './catalog.js';
import { ownerCanvas, type CanvasFields } from './canvas.js';
import { presetRouter } from './studioPresets.js';
import { readerTags } from '../../reader-tags.mjs';
import { publicChoices } from './authorReader.js';
import { library,settings } from './vaultSchema.js';
export { siteSlug,siteTheme } from './vaultSchema.js';
import { mediaPath,treeIndex } from '../../vault-paths.mjs';
import { changeTree,explorerMutation } from './explorerDraft.js';
import { studio,type StudioSource } from './studioDraft.js';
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

export function snapshot(vault:StudioSource): Site {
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
  const review=studio(sites,snapshot);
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
