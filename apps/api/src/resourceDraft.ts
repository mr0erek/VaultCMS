import { z } from 'zod';
import { pathsConflict } from '../../vault-paths.mjs';
import { pruneEvidence, resources, type Resource } from './publication.js';
import { file,validateNotes,type DraftKey,type NoteStore,type NoteWrite } from './noteDraft.js';
import type { Vault } from './vaults.js';

type Fields=Pick<Vault,'resources'|'fileTrash'|'fileHistory'|'settings'>;
type Snapshot=NonNullable<Fields['fileTrash']>[number];
type Creation=Pick<NoteWrite,'notes'|'editedAt'|'updatedAt'>;
export type ResourceDraft=Fields & {revision:number;otherPaths:string[];folders?:string[];
  devices:{path:string;expires:Date}[]};
export interface ResourceStore {
  readFiles(key:DraftKey):Promise<ResourceDraft|null>;
  saveFiles(key:DraftKey,before:ResourceDraft,fields:Partial<Fields>,creation?:Creation):Promise<boolean>;
}
const version=z.number().int().positive();
export const resourceMutation=z.discriminatedUnion('action',[
  z.strictObject({action:z.literal('resources'),revision:version,resources}),
  z.strictObject({action:z.literal('create'),revision:version,note:file,resources}),
]);
export const fileMutation=z.discriminatedUnion('action',[
  z.strictObject({action:z.literal('save'),revision:version,files:resources}),
  z.strictObject({action:z.literal('delete'),revision:version,path:z.string().max(240)}),
  z.strictObject({action:z.literal('restore'),revision:version,id:z.uuid()}),
  z.strictObject({action:z.literal('purge'),revision:version,id:z.uuid()}),
]);
const bytes=(value:unknown)=>new TextEncoder().encode(JSON.stringify(value)).length;

export function fileChanges(vault:Fields & {revision:number},files:Resource[]) {
  const paths=new Map(files.map(file=>[file.path,file.text]));
  const deleted:Snapshot[]=[],modified:Snapshot[]=[];
  for(const file of vault.resources??[]) {
    if(paths.get(file.path)===file.text) continue;
    (paths.has(file.path)?modified:deleted).push({...file,id:crypto.randomUUID(),at:new Date(),revision:vault.revision});
  }
  const fileTrash=[...deleted,...(vault.fileTrash??[])];
  if(fileTrash.length>50 || bytes(fileTrash)>600*1024) return;
  let remaining=1024*1024;
  const fileHistory=[...modified,...(vault.fileHistory??[])].slice(0,100).filter(item=>{
    remaining-=bytes(item)+1;
    return remaining>=0;
  });
  const settings={...vault.settings,resourcePaths:vault.settings.resourcePaths?.filter(path=>paths.has(path))??[]};
  if(settings.unlistedResources) settings.unlistedResources=settings.unlistedResources.filter(path=>paths.has(path));
  if(settings.design?.boards) settings.design={...settings.design,boards:pruneEvidence(
    settings.design.boards.filter(b=>paths.has(b.path)),source=>/\.base$/i.test(source) && !paths.has(source))};
  if(settings.design?.shortcuts) settings.design={...settings.design,shortcuts:settings.design.shortcuts.filter(s=>
    !('kind' in s) || s.kind!=='resource' || paths.has(s.target))};
  if(settings.design?.homeCanvas && !paths.has(settings.design.homeCanvas)) {
    settings.design={...settings.design};
    delete settings.design.homeCanvas;
  }
  if(settings.design?.featuredCanvas && !paths.has(settings.design.featuredCanvas)) {
    settings.design={...settings.design};
    delete settings.design.featuredCanvas;
  }
  if(settings.design?.projects) {
    settings.design={...settings.design,projects:settings.design.projects.map(project=>{
      if(!project.board || paths.has(project.board)) return project;
      const copy={...project};
      delete copy.board;
      return copy;
    })};
  }
  return {resources:files,fileHistory,fileTrash,settings};
}

export function fileState(vault:ResourceDraft) {
  const files=vault.resources??[];
  return {revision:vault.revision,files,
    devices:vault.devices.filter(d=>d.expires>new Date() && files.some(f=>f.path===d.path)).map(({path,expires})=>({path,expires})),
    trash:(vault.fileTrash??[]).map(({id,at,path})=>({id,at,path}))};
}

// The Canvas editor can create a Markdown file and link it in one request.
// Both projections must match the requested revision before the single write.
export async function replaceResources(store:ResourceStore,notes:NoteStore,key:DraftKey,change:z.infer<typeof resourceMutation>) {
  const stale={status:409,error:'This vault changed elsewhere. Export your edits before reloading.'};
  const vault=await store.readFiles(key);
  if(!vault) return {status:404,error:'Vault not found.'};
  if(vault.revision!==change.revision) return stale;
  const fields=fileChanges(vault,change.resources);
  if(!fields) return {status:409,error:'File trash is full. Remove or restore files first.'};
  const paths=[...vault.otherPaths,...fields.resources.map(f=>f.path)];
  let creation:Creation|undefined;
  let noteId:string|undefined;
  if(change.action==='create') {
    const current=await notes.read(key);
    if(!current || current.revision!==vault.revision) return stale;
    noteId=crypto.randomUUID();
    const next=[...current.notes,{...change.note,id:noteId}];
    const problem=validateNotes(next);
    if(problem) return {status:400,error:problem};
    paths.push(change.note.path);
    const updatedAt=new Date();
    creation={notes:next,updatedAt,editedAt:{...current.editedAt,[noteId]:updatedAt}};
  }
  if(pathsConflict(paths,vault.folders)) return {status:400,error:'A file and folder cannot share a path.'};
  if(!await store.saveFiles(key,vault,fields,creation)) return stale;
  return {status:200,body:{revision:vault.revision+1,noteId}};
}

export async function changeFiles(store:ResourceStore,key:DraftKey,vault:ResourceDraft,action:z.infer<typeof fileMutation>) {
  const stale={status:409,error:'This board changed. Refresh changes before saving.'};
  const missing={status:404,error:'Canvas unavailable or access revoked.'};
  if(action.revision!==vault.revision) return stale;
  let fields:Partial<Fields>;
  if(action.action==='save' || action.action==='delete') {
    const current=vault.resources??[];
    const files=action.action==='save'?action.files:current.filter(file=>file.path!==action.path);
    if(action.action==='delete' && files.length===current.length) return missing;
    const changes=fileChanges(vault,files);
    if(!changes) return {status:400,error:'File trash is full. Restore or permanently delete a file first.'};
    fields=changes;
  } else {
    const item=vault.fileTrash?.find(entry=>entry.id===action.id);
    if(!item) return missing;
    fields={fileTrash:vault.fileTrash!.filter(entry=>entry.id!==action.id)};
    if(action.action==='restore') {
      const restored=resources.safeParse([...(vault.resources??[]),{path:item.path,text:item.text}]);
      if(!restored.success) return {status:400,error:'Free space or resolve the duplicate file path before restoring.'};
      fields.resources=restored.data;
    } else fields.fileHistory=vault.fileHistory?.filter(entry=>entry.path!==item.path || entry.revision>item.revision)??[];
  }
  if(fields.resources && pathsConflict([...vault.otherPaths,...fields.resources.map(f=>f.path)],vault.folders))
    return {status:400,error:'A file and folder cannot share a path.'};
  if(!await store.saveFiles(key,vault,fields)) return stale;
  const devices=vault.devices.filter(d=>vault.resources?.some(f=>f.path===d.path));
  return {status:200,body:fileState({...vault,...fields,devices,revision:vault.revision+1})};
}
