import { mediaPath,pathsConflict } from '../../vault-paths.mjs';
import type { StoredMedia } from './media.js';
import type { DraftKey } from './noteDraft.js';
import type { Vault } from './vaults.js';
import type { Lease,UploadStore } from './uploadStore.js';
import { pruneEvidence } from './publication.js';
import { z } from 'zod';

export type MediaDraft=Pick<Vault,'revision'|'folders'|'settings'|'media'> & {
  notes:{path:string}[];resources?:{path:string}[];live?:{media:{id:string}[]}|null;
};
// The caller owns scanning, quota leases, the object write and cleanup.
// The store only commits server-created metadata for a verified object.
export interface MediaStore {
  uploads(owner:string):UploadStore;
  readMedia(key:DraftKey):Promise<MediaDraft|null>;
  attach(key:DraftKey,revision:number,file:StoredMedia,lease:Lease):Promise<boolean>;
  detach(key:DraftKey,before:MediaDraft,file:StoredMedia):Promise<boolean>;
}

export const samsung='application/vnd.samsung.sdocx';
export const uploadInput=z.object({
  path:z.string().max(240).optional(),
  connection:z.string().max(40).optional(),
  name:z.string().trim().min(1).max(150).refine(name=>!/^[._]|[\\/:*?"<>|#\[\]\x00-\x1f\x7f]/.test(name)),
  revision:z.coerce.number().int().positive(),
});
const supported=new Map([
  ['sdocx',samsung],['png','image/png'],['jpg','image/jpeg'],['jpeg','image/jpeg'],['gif','image/gif'],
  ['webp','image/webp'],['pdf','application/pdf'],['mp3','audio/mpeg'],['wav','audio/wav'],
  ['m4a','audio/mp4'],['mp4','video/mp4'],['webm','video/webm'],
]);
export const mediaTypes=new Set(supported.values());
export function disposition(file:{name:string;mime:string},download:boolean) {
  const mode=download || file.mime===samsung?'attachment':'inline';
  return `${mode}; filename*=UTF-8''${encodeURIComponent(file.name).replaceAll("'",'%27')}`;
}
export const mediaConflict='This vault changed elsewhere. Reload before managing files.';
export function planAttachment(vault:MediaDraft,input:{name:string;path?:string;revision:number},size:number,
  backend:StoredMedia['backend'],limits:{fileLimit:number;vaultLimit:number;countLimit:number}) {
  const {name,revision}=input;
  const {countLimit,vaultLimit,fileLimit}=limits;
  if(revision!==vault.revision) return {status:409,error:mediaConflict};
  if(!Number.isSafeInteger(size) || size<=0 || size>fileLimit) return {status:413,error:'Invalid attachment size.'};
  const existing=vault.media??[];
  if(existing.some(item=>item.name.normalize().toLowerCase()===name.normalize().toLowerCase()))
    return {status:409,error:`${name} already exists. Rename the file before uploading.`};
  if(existing.length>=countLimit || existing.reduce((sum,item)=>sum+item.size,size)>vaultLimit)
    return {status:413,error:`Vault attachment limit reached (${countLimit} files / ${vaultLimit/1024**2} MiB).`};
  const mime=supported.get(name.split('.').at(-1)!.toLowerCase());
  if(!mime) return {status:415,error:'Unsupported media.'};
  const path=input.path??`Media/${name}`;
  if(!name || name.length>150 || name.trim()!==name || path.length>240 || path.split('/').at(-1)!==name ||
    path.split('/').some(p=>!p||/^[._]|[. ]$|[\\:*?"<>|#\[\]\x00-\x1f\x7f]/.test(p)) ||
    pathsConflict([path,...vault.notes.map(f=>f.path),...(vault.resources??[]).map(f=>f.path),...existing.map(mediaPath)],vault.folders))
    return {status:400,error:'Choose a valid attachment folder.'};
  return {file:{id:crypto.randomUUID(),name,size,mime,backend,...(input.path&&{path})} satisfies StoredMedia};
}

export function withoutAttachment(current:Vault['settings'],id:string) {
  const settings=structuredClone(current);
  settings.mediaIds=(settings.mediaIds??[]).filter(value=>value!==id);
  if(settings.unlistedMedia) settings.unlistedMedia=settings.unlistedMedia.filter(value=>value!==id);
  const design=settings.design;
  if(design) {
    for(const key of ['coverId','logoId','faviconId'] as const) if(design[key]===id) delete design[key];
    for(const project of design.projects??[]) if(project.imageId===id) delete project.imageId;
    if(design.shortcuts) design.shortcuts=design.shortcuts.filter(s=>!('kind' in s) || s.kind!=='media' || s.target!==id);
    if(design.homeBlocks) design.homeBlocks=design.homeBlocks.filter(b=>b.kind!=='pdf' || b.target!==id);
    if(design.boards) design.boards=pruneEvidence(design.boards,source=>source===id);
  }
  return settings;
}
