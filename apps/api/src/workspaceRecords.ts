import { z } from 'zod';
import type { ReleaseManifest } from '../../release-manifest.mjs';
import type { Vault } from './vaults.js';

export type ReleaseEntry=ReleaseManifest & {id:string;label:string;createdAt:Date};
export const releaseHistoryLimit=50;
export function serializeRelease({id,label,fingerprint,counts,createdAt}:ReleaseEntry) {
  return {id,label,fingerprint,counts,createdAt:createdAt.toISOString()};
}
export interface ReleaseStore {
  list(limit:number):Promise<ReleaseEntry[]>;
  record(label:string,manifest:ReleaseManifest):Promise<ReleaseEntry>;
}

export type Presets={version:number;entries:{id:string;name:string;savedAt:Date;settings:Vault['settings']}[]};
export interface PresetStore {
  read():Promise<Presets|null>;
  capture(revision:number):Promise<Vault['settings']|null>;
  save(previous:number,entries:Presets['entries'],revision?:number):Promise<boolean>;
}

const name=z.string().trim().normalize().min(1).max(60);
const version=z.int().nonnegative();
const revision=z.int().positive();
const action=z.discriminatedUnion('action',[
  z.strictObject({action:z.literal('save'),version,revision,name}),
  z.strictObject({action:z.literal('update'),version,revision,id:z.uuid()}),
  z.strictObject({action:z.literal('rename'),version,id:z.uuid(),name}),
  z.strictObject({action:z.literal('delete'),version,id:z.uuid()}),
]);

export function captureLayout(settings:Vault['settings']):Vault['settings'] {
  const {slug,design,authorReader,...rest}=settings;
  if(!design) return rest;
  // Leave publication permissions, feeds, projects and boards in the draft.
  const {discovery,rss,metadata,walkthrough,autoGuide,lessons,boards,projects,...layout}=design;
  return {...rest,design:layout};
}

const fail=(status:number,error:string)=>({status,body:{error}});
const conflict=()=>fail(409,'Presets changed elsewhere. Refresh the list and try again.');
export async function changePreset(store:PresetStore,body:unknown) {
  const parsed=action.safeParse(body);
  if(!parsed.success) return fail(400,'Check the preset name and version.');
  const change=parsed.data;
  const saved=await store.read();
  if(!saved) return fail(404,'Vault not found.');
  if(saved.version!==change.version) return conflict();
  const {entries}=saved;
  if('name' in change && entries.some(e=>e.name.toLowerCase()===change.name.toLowerCase() &&
    (change.action==='save' || e.id!==change.id))) return fail(400,'Choose a unique preset name.');
  if('revision' in change) {
    const settings=await store.capture(change.revision);
    if(!settings) return fail(409,'The draft changed. Reload the vault before saving a preset.');
    const fields={savedAt:new Date(),settings:captureLayout(settings)};
    if(change.action==='save') {
      if(entries.length>=10) return fail(400,'Each vault can have up to ten presets.');
      entries.unshift({id:crypto.randomUUID(),name:change.name,...fields});
    } else {
      const entry=entries.find(e=>e.id===change.id);
      if(!entry) return conflict();
      Object.assign(entry,fields);
    }
  } else {
    const index=entries.findIndex(e=>e.id===change.id);
    if(index===-1) return conflict();
    if(change.action==='delete') entries.splice(index,1);
    else entries[index].name=change.name;
  }
  if(new TextEncoder().encode(JSON.stringify(entries)).length>1024*1024)
    return fail(400,'These presets exceed the 1 MiB limit. Remove a preset or shorten custom blocks.');
  if(!await store.save(change.version,entries,'revision' in change?change.revision:undefined)) return conflict();
  return {status:200,body:{version:change.version+1,entries}};
}
