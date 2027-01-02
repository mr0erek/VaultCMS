import { z } from 'zod';
import { pathsConflict } from '../../vault-paths.mjs';
import { pruneEvidence } from './publication.js';
import type { Vault } from './vaults.js';

// Scope comes from the authorized workspace, never from the mutation body.
export type DraftKey={workspaceId:string;vaultId:string};
export type NoteDraft=Pick<Vault,'revision'|'updatedAt'|'notes'|'settings'|'editedAt'|'history'|'trash'|'folders'> & {
  otherPaths:string[];
};
type Note=NoteDraft['notes'][number];
type SavedNote=NonNullable<NoteDraft['history']>[number];
export type NoteWrite=Pick<NoteDraft,'notes'|'updatedAt'|'editedAt'> &
  Partial<Pick<NoteDraft,'history'|'trash'|'settings'>>;
export type Library=NonNullable<Vault['library']>;
export interface NoteStore {
  read(key:DraftKey):Promise<NoteDraft|null>;
  // Atomically advance exactly one revision and invalidate all reviews.
  // Purging must remove that favorite without overwriting concurrent stars.
  save(key:DraftKey,before:NoteDraft,write:NoteWrite,purge?:string):Promise<boolean>;
  // Owner preferences are independent of the content revision and reviews.
  preferences(key:DraftKey):Promise<{favoriteIds:string[];library:Library}|null>;
  favorite(key:DraftKey,id:string,enabled:boolean):Promise<boolean>;
  saveLibrary(key:DraftKey,input:Library):Promise<Library|null>;
}

const path=z.string().trim().min(1).max(240).refine(value=>
  /\.(md|markdown)$/i.test(value) && !/[\\:*?"<>|\x00-\x1f]/.test(value) &&
  value.split('/').every(part=>part && !part.startsWith('.') && !/[. ]$/.test(part)));
export const file=z.strictObject({path,text:z.string().max(256*1024)});
const revision=z.number().int().positive();
export const noteMutation=z.discriminatedUnion('action',[
  z.strictObject({revision,action:z.literal('create'),note:file}),
  z.strictObject({revision,action:z.literal('edit'),id:z.uuid(),note:file}),
  z.strictObject({revision,action:z.literal('delete'),id:z.uuid()}),
  z.strictObject({revision,action:z.literal('restore'),id:z.uuid(),path}),
  z.strictObject({revision,action:z.literal('purge'),id:z.uuid()}),
]);
type Mutation=z.infer<typeof noteMutation>;
const bytes=(value:unknown)=>new TextEncoder().encode(JSON.stringify(value)).length;

// Newest first. Bound recovery data separately from active notes and the published snapshot.
export function remember(vault:Pick<NoteDraft,'updatedAt'|'revision'|'history'>,...notes:Note[]) {
  const saved=notes.map(note=>({...note,revision:vault.revision,savedAt:vault.updatedAt}));
  const entries=[...saved,...(vault.history??[])];
  let remaining=4*1024*1024;
  const versions=new Map<string,number>();
  return entries.filter((entry,i)=>{
    const count=(versions.get(entry.id)??0)+1;
    versions.set(entry.id,count);
    if(i>=500 || count>20) return false;
    remaining-=bytes(entry)+1;
    return remaining>=0;
  });
}

export function trashList(items:Pick<SavedNote,'id'|'path'|'savedAt'>[]=[]) {
  return items.map(({id,path,savedAt})=>({id,path,savedAt}));
}

export function validateNotes(notes:Note[]) {
  if(notes.length>300 || bytes(notes)>2*1024*1024) return 'This vault exceeds 300 notes or 2 MiB of note data.';
  const paths=new Set(notes.map(note=>note.path.normalize().toLowerCase()));
  if(paths.size!==notes.length) return 'Note paths must be unique, including capitalization variants.';
  for(const name of paths) {
    const parts=name.split('/');
    while(parts.length>1) {
      parts.pop();
      if(paths.has(parts.join('/'))) return 'A note and a folder cannot have the same path.';
    }
  }
}

export function isPrivate(path:string) {
  return path.split('/').some(part=>/^[._]/.test(part)) || /(^|\/)session-[^/]+\.(md|markdown)$/i.test(path);
}

function deselect(settings:NoteDraft['settings'],id:string) {
  const copy=structuredClone(settings);
  copy.included=copy.included.filter(value=>value!==id);
  if(copy.unlisted) copy.unlisted=copy.unlisted.filter(value=>value!==id);
  const design=copy.design;
  if(design?.homeNote===id) delete design.homeNote;
  if(design?.diffNote===id) delete design.diffNote;
  if(design?.featuredNote===id) delete design.featuredNote;
  if(design?.shortcuts) design.shortcuts=design.shortcuts.filter(link=>!('note' in link) || link.note!==id);
  if(design?.projects) for(const project of design.projects) if(project.note===id) delete project.note;
  if(design?.boards) design.boards=pruneEvidence(design.boards,source=>source===id);
  return copy;
}

const conflict={status:409,error:'This vault changed elsewhere. Export your edits before reloading.'};
export async function changeNote(store:NoteStore,key:DraftKey,change:Mutation) {
  const vault=await store.read(key);
  if(!vault) return {status:404,error:'Vault not found.'};
  if(vault.revision!==change.revision) return conflict;
  const notes=vault.notes.slice();
  const updatedAt=new Date();
  const editedAt={...vault.editedAt};
  const write:NoteWrite={updatedAt,notes,editedAt};
  const id=change.action==='create'?crypto.randomUUID():change.id;
  let restored:Note|undefined;
  if(change.action==='create') {
    notes.push({...change.note,id});
  } else if(change.action==='restore' || change.action==='purge') {
    const item=vault.trash?.find(n=>n.id===id);
    if(!item) return {status:404,error:'This note is no longer in the trash.'};
    write.trash=vault.trash!.filter(n=>n.id!==id);
    if(change.action==='restore') {
      restored={path:change.path,text:item.text,id};
      notes.push(restored);
    } else write.history=(vault.history??[]).filter(n=>n.id!==id);
  } else {
    const index=notes.findIndex(note=>note.id===id);
    if(index===-1) return {status:404,error:'Note not found.'};
    if(change.action==='delete' || isPrivate(change.note.path)) write.settings=deselect(vault.settings,id);
    if(change.action==='delete') {
      write.trash=[{...notes[index],savedAt:updatedAt,revision:vault.revision},...(vault.trash??[])];
      if(write.trash.length>300 || bytes(write.trash)>2*1024*1024)
        return {status:400,error:'Trash is full. Remove or restore a trashed note first.'};
      notes.splice(index,1);
    } else {
      write.history=remember(vault,notes[index]);
      notes[index]={...change.note,id};
    }
  }
  const problem=validateNotes(notes);
  if(problem) return {status:400,error:problem};
  if(pathsConflict([...notes.map(n=>n.path),...vault.otherPaths],vault.folders))
    return {status:400,error:'A file and folder cannot share a path.'};
  if(change.action==='delete' || change.action==='purge') delete editedAt[id];
  else editedAt[id]=updatedAt;
  if(!await store.save(key,vault,write,change.action==='purge'?id:undefined)) return conflict;
  return {status:200,body:{revision:change.revision+1,noteId:change.action==='create'?id:undefined,
    trash:write.trash && trashList(write.trash),restored}};
}
