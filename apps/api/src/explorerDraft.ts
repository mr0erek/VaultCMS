import { z } from 'zod';
import { mediaPath,pathKey,pathsConflict } from '../../vault-paths.mjs';
import { describe,type EditorSource,type EditorStore } from './editorView.js';
import { file,isPrivate,remember,trashList,validateNotes,type DraftKey } from './noteDraft.js';
import { organization,organize } from './organize.js';
import { resources } from './publication.js';
import { fileChanges } from './resourceDraft.js';
import { settings } from './vaultSchema.js';
import type { Vault } from './vaults.js';

export type ExplorerDraft=Pick<Vault,'revision'|'updatedAt'|'notes'|'editedAt'|'history'|'trash'|'resources'|
  'fileHistory'|'fileTrash'|'settings'|'folders'|'order'> & Pick<EditorSource,'media'|'canvasDevices'>;
type Write=Omit<ExplorerDraft,'revision'|'canvasDevices'> &
  Required<Pick<ExplorerDraft,'editedAt'|'history'|'resources'|'fileHistory'|'fileTrash'>>;
export interface ExplorerStore extends EditorStore {
  readTree(key:DraftKey):Promise<ExplorerDraft|null>;
  saveTree(key:DraftKey,before:ExplorerDraft,write:Write):Promise<boolean>;
}

const revision=z.number().int().positive();
export const explorerMutation=z.discriminatedUnion('action',[
  z.strictObject({revision,action:z.literal('organize'),command:organization}),
  z.strictObject({revision,action:z.literal('import'),notes:z.array(file).max(300),resources,
    replace:z.array(z.string().max(240)).max(350),shared:z.array(z.string().max(240)).max(50)}),
]);
type Change=z.infer<typeof explorerMutation>;

// Import is a patch over existing paths. Omitted files stay untouched.
function mergeImport(vault:ExplorerDraft,change:Extract<Change,{action:'import'}>,now:Date) {
  const notes=new Map(vault.notes.map(n=>[pathKey(n.path),n]));
  const files=new Map((vault.resources??[]).map(f=>[pathKey(f.path),f]));
  const seen=new Set<string>(),replace=new Set(change.replace),shared=new Set(change.shared);
  const editedAt={...vault.editedAt};
  const previous:ExplorerDraft['notes']=[];
  const accessible=new Set((vault.canvasDevices??[]).filter(d=>d.expires>now).map(d=>d.path));
  let changed=0;
  for(const item of [...change.notes,...change.resources]) {
    const name=pathKey(item.path);
    if(isPrivate(item.path) || seen.has(name)) return 'Choose unique, non-private file paths.';
    seen.add(name);
    const old=notes.get(name)??files.get(name);
    if(old?.text===item.text) continue;
    if(old && !replace.has(old.path)) return `Review replacement of ${old.path}.`;
    const path=old?.path??item.path;
    if(accessible.has(path) && !shared.has(path)) return `Confirm replacement of Obsidian-linked board ${path}.`;
    if(/\.(md|markdown)$/i.test(path)) {
      const prior=notes.get(name);
      if(prior) previous.push(prior);
      const id=prior?.id??crypto.randomUUID();
      notes.set(name,{id,path,text:item.text});
      editedAt[id]=now;
    } else files.set(name,{path,text:item.text});
    changed++;
  }
  if(!changed) return 'No changed files to import.';
  const validated=resources.safeParse([...files.values()]);
  if(!validated.success) return 'The merged vault exceeds 50 Canvas/Base files, 256 KiB each or 512 KiB combined.';
  const fields=fileChanges(vault,validated.data);
  if(!fields) return 'File trash is full. Restore or remove files first.';
  // A stale Studio draft may select a path that did not exist before import.
  const existing=new Set(vault.resources?.map(f=>f.path));
  fields.settings.resourcePaths=fields.settings.resourcePaths.filter(p=>existing.has(p));
  if(fields.settings.unlistedResources) fields.settings.unlistedResources=fields.settings.unlistedResources.filter(p=>existing.has(p));
  return {previous,update:{...fields,notes:[...notes.values()],editedAt}};
}

export async function changeTree(store:ExplorerStore,key:DraftKey,change:Change) {
  const stale={status:409,error:'This vault changed elsewhere. Export your edits before reloading.'};
  const vault=await store.readTree(key);
  if(!vault) return {status:404,error:'Vault not found.'};
  if(vault.revision!==change.revision) return stale;
  const updatedAt=new Date();
  const result=change.action==='organize'?organize(vault,change.command,updatedAt):mergeImport(vault,change,updatedAt);
  if(typeof result==='string') return {status:400,error:result};
  const write:Write={...result.update,updatedAt,history:remember(vault,...result.previous)};
  const problem=validateNotes(write.notes);
  if(problem) return {status:400,error:problem};
  if(change.action==='organize' && !settings.safeParse(write.settings).success)
    return {status:400,error:'Review conflicting folder rules or navigation labels before moving.'};
  const paths=[...write.notes,...write.resources].map(f=>f.path);
  if(pathsConflict([...paths,...(write.media??vault.media??[]).map(mediaPath)],write.folders??vault.folders))
    return {status:400,error:'A file and folder cannot share a path.'};
  if(!await store.saveTree(key,vault,write)) return stale;
  return {status:200,body:{revision:vault.revision+1,notes:write.notes,resources:write.resources,settings:write.settings,
    ...(change.action==='organize' && {media:write.media?.map(describe),folders:write.folders,order:write.order,
      trash:trashList(write.trash)})}};
}
