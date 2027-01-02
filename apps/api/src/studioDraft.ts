import { z } from 'zod';
import { mediaPath } from '../../vault-paths.mjs';
import { publicChoices } from './authorReader.js';
import type { WorkspaceStore } from './catalog.js';
import type { Media } from './media.js';
import type { DraftKey } from './noteDraft.js';
import { CanvasReferenceError } from './publication.js';
import { snapshot } from './siteSnapshot.js';
import { settings,title } from './vaultSchema.js';
import type { Site,Vault } from './vaults.js';

export type StudioSource=Pick<Vault,'notes'|'settings'|'resources'|'publicSlug'|'listedSince'|'order'> & {media?:Media[]};
export type StudioDraft=StudioSource & Pick<Vault,'revision'|'previewed'|'previewDeployment'|'draftPreviewRevision'|'publishedAt'>;
export type StudioWrite=Pick<Vault,'updatedAt'|'previewed'|'previewDeployment'> &
  Partial<Pick<Vault,'settings'|'draftPreviewRevision'|'live'|'publicSlug'|'listedSince'|'publishedAt'>>;
export type Deployment={revision:number;publishedAt:Date;title:string;notes:number;media:number};
export interface StudioStore {
  readStudio(key:DraftKey):Promise<StudioDraft|null>;
  addressTaken(slug:string):Promise<boolean>;
  history(key:DraftKey):Promise<Deployment[]>;
  archived(key:DraftKey,revision:number):Promise<Site|null>;
  live(key:DraftKey):Promise<Site|null>;
  saveStudio(key:DraftKey,before:StudioDraft,write:StudioWrite):Promise<'saved'|'conflict'|'taken'>;
}
export const historyLimit=5;
export const historyCutoff=()=>new Date(Date.now()-30*86400000);
const revision=z.int().positive();
const mutation=z.discriminatedUnion('action',[
  z.strictObject({revision,action:z.literal('rename'),name:title}),
  z.strictObject({revision,action:z.literal('reviewDeployment'),deployment:revision}),
  z.strictObject({revision,action:z.literal('preview'),settings}),
  z.strictObject({revision,action:z.literal('saveStudio'),settings}),
  z.strictObject({revision,action:z.literal('publish'),deployment:revision.optional()}),
  z.strictObject({revision,action:z.literal('unpublish')}),
]);
const fail=(status:number,error:string)=>({status,body:{error}});
const conflict=()=>fail(409,'This vault changed elsewhere. Export your edits before reloading.');
const missing=()=>fail(409,'This deployment is no longer available.');
const paths=(site:Site|null)=>site?[...site.notes.map(n=>n.path),...(site.media??[]).map(mediaPath),
  ...(site.resources??[]).map(f=>f.path)]:[];

// The snapshot builder is also used by GitHub and static destinations.
export function studio(store:StudioStore) {
  async function deployment(key:DraftKey,vault:StudioDraft,revision:number) {
    const site=await store.archived(key,revision);
    if(!site || site.media?.some(file=>!vault.media?.some(current=>current.id===file.id))) return;
    return site;
  }
  async function preview(key:DraftKey,revision:string) {
    const vault=await store.readStudio(key);
    if(!vault) return fail(404,'Vault not found.');
    if((!vault.previewed && vault.draftPreviewRevision!==vault.revision) || revision!==String(vault.revision))
      return fail(409,'Preview expired. Build a new preview in Site Studio.');
    if(vault.previewDeployment) {
      const site=await deployment(key,vault,vault.previewDeployment);
      return site?{status:200,body:site}:missing();
    }
    try { return {status:200,body:snapshot(vault)}; }
    catch { return fail(400,'Review your selection in Site Studio.'); }
  }
  async function change(workspace:WorkspaceStore,vaultId:string,body:unknown,countLimit:number) {
    const key={workspaceId:workspace.id,vaultId};
    const vault=await store.readStudio(key);
    if(!vault) return fail(404,'Vault not found.');
    const parsed=mutation.safeParse(body);
    if(!parsed.success) return fail(400,'Check the note path, size (256K characters), or Studio settings.');
    const change=parsed.data;
    if('settings' in change && (change.settings.mediaIds.length>countLimit ||
      (change.settings.unlistedMedia?.length??0)>countLimit)) return fail(400,`Select at most ${countLimit} media files.`);
    if(change.revision!==vault.revision) return conflict();
    if(change.action==='rename') {
      const result=await workspace.renameVault(vaultId,change.revision,change.name);
      if(result==='conflict') return conflict();
      if(result==='duplicate') return fail(409,'A vault with this name already exists.');
      return {status:200,body:{revision:change.revision+1}};
    }
    if('settings' in change && change.settings.authorReader) {
      // Previously selected articles stay frozen. New versions must be a
      // current public projection of this workspace's private subscriptions.
      const saved=new Set(vault.settings.authorReader?.sources.map(s=>JSON.stringify(s)));
      const incoming=change.settings.authorReader.sources.filter(s=>!saved.has(JSON.stringify(s)));
      if(incoming.length) {
        const choices=publicChoices(await workspace.inbox.read());
        const available=new Set(choices.map(s=>JSON.stringify(s)));
        if(incoming.some(s=>!available.has(JSON.stringify(s))))
          return fail(409,'Feed choices changed. Reload sources in RSS & Feeds and review the latest articles.');
      }
    }
    const update:StudioWrite={updatedAt:new Date(),previewed:false,previewDeployment:null};
    let preview:Site|undefined;
    if(change.action==='reviewDeployment') {
      preview=await deployment(key,vault,change.deployment);
      if(!preview) return fail(409,'This deployment has expired or a referenced attachment was deleted.');
      update.previewDeployment=change.deployment;
      update.previewed=true;
    } else if(change.action==='saveStudio') {
      update.settings=change.settings;
      try {
        preview=snapshot({...vault,settings:change.settings});
        update.draftPreviewRevision=change.revision+1;
      } catch { /* An incomplete private draft can still be saved. */ }
    } else if(change.action==='preview' || change.action==='publish') {
      if(change.action==='publish' && !vault.previewed)
        return fail(400,'Review the current selection in Site Studio first.');
      if(change.action==='publish' && change.deployment!==(vault.previewDeployment??undefined))
        return fail(409,'Review and confirm this deployment before publishing.');
      const selected=change.action==='preview'?change.settings:vault.settings;
      const slug=selected.slug;
      if(slug && (change.action==='preview' || !vault.previewDeployment) && vault.publicSlug!==slug) {
        if(vault.publicSlug) return fail(409,'This website already has a permanent address.');
        if(await store.addressTaken(slug)) return fail(409,'That address is taken. Choose another under Address.');
      }
      let site:Site|undefined;
      if(change.action==='publish' && vault.previewDeployment) {
        site=await deployment(key,vault,vault.previewDeployment);
      } else {
        try { site=snapshot({...vault,settings:selected}); }
        catch(cause) {
          if(cause instanceof CanvasReferenceError) return fail(400,`Include every file referenced by a Canvas. ${cause.message}`);
          return fail(400,'Check private paths, draft: true, publish: false, YAML, Canvas cards and Base views. Include every file referenced by a Canvas and any homepage note. Lessons need paired questions and answers, 1–60 steps and unique, non-nested branch destinations after step one. Review custom step order after changing cards.');
        }
      }
      if(!site) return missing();
      if(change.action==='preview') {
        update.settings=selected;
        update.previewed=true;
        preview=site;
      } else {
        if(slug && !vault.previewDeployment) update.publicSlug=slug;
        if(!vault.previewDeployment) update.draftPreviewRevision=change.revision+1;
        update.live=site;
        update.listedSince=Object.fromEntries(site.notes.filter(n=>!n.unlisted)
          .map(n=>[n.id,vault.listedSince?.[n.id]??update.updatedAt]));
        update.publishedAt=update.updatedAt;
      }
    } else {
      update.live=null;
      update.listedSince={};
      update.publishedAt=null;
    }
    const result=await store.saveStudio(key,vault,update);
    if(result==='taken') return fail(409,'That address was just claimed. Choose another under Address.');
    if(result==='conflict') return conflict();
    return {status:200,body:{revision:change.revision+1,preview,publishedAt:update.publishedAt,publicSlug:update.publicSlug,
      ...(update.live!==undefined && {livePaths:paths(update.live)})}};
  }
  return {preview,change};
}
