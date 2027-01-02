import { z } from 'zod';
import { pathsConflict } from '../../vault-paths.mjs';
import { file, validateNotes } from './noteDraft.js';
import { resources } from './publication.js';
import type { Vault } from './vaults.js';
import type { InboxStore } from './feedInbox.js';
import type { PresetStore,ReleaseStore } from './workspaceRecords.js';

export type WorkspaceItem={id:string;name:string};
export type VaultItem=Pick<Vault,'name'|'revision'|'updatedAt'|'publishedAt'|'publicSlug'|'favoriteIds'|'editedAt'> & {
  id:string;count:number;mediaBytes:number;
  notes?:{id:string;path:string}[];siteTitle?:string;publishedIds?:string[];trashCount?:number;mediaCount?:number;
};
export type VaultSeed=Pick<Vault,'name'|'nameKey'|'notes'|'settings'|'revision'|'updatedAt'|'editedAt'|'resources'>;
export interface WorkspaceStore {
  id:string;
  inbox:InboxStore;
  releases:ReleaseStore;
  presets(vaultId:string):PresetStore;
  listVaults(overview:boolean):Promise<VaultItem[]>;
  createVault(seed:VaultSeed):Promise<string|null>;
  renameVault(id:string,revision:number,name:string):Promise<'saved'|'conflict'|'duplicate'>;
}
export interface Catalog {
  ensurePersonal(owner:string):Promise<void>;
  list(owner:string):Promise<WorkspaceItem[]>;
  create(owner:string,name:string):Promise<WorkspaceItem|null>;
  open(owner:string,workspace:string):Promise<WorkspaceStore|null>;
}

const create=z.strictObject({name:z.string().trim().min(1).max(80),notes:z.array(file).max(300),resources:resources.optional()});
export function newVault(input:unknown):VaultSeed|string {
  const parsed=create.safeParse(input);
  if(!parsed.success) return 'Check the vault name and file paths. Choose up to 300 Markdown notes and 50 Canvas or Base files (512 KiB combined).';
  const {name,resources=[]}=parsed.data;
  const notes=parsed.data.notes.map(item=>({...item,id:crypto.randomUUID()}));
  const problem=validateNotes(notes);
  if(problem) return problem;
  if(pathsConflict([...notes,...resources].map(f=>f.path))) return 'A file and folder cannot share a path.';
  const updatedAt=new Date();
  return {name,nameKey:name.normalize().toLowerCase(),notes,resources,revision:1,updatedAt,
    editedAt:Object.fromEntries(notes.map(({id})=>[id,updatedAt])),
    settings:{title:name,theme:'dusk',included:[],mediaIds:[]}};
}
