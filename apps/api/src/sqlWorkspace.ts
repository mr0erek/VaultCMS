import { z } from 'zod';
import { publicChoices } from './authorReader.js';
import { newVault } from './catalog.js';
import { empty,fail,input,json,missing } from './editorHttp.js';
import { changeFiles,fileMutation,fileState } from './resourceDraft.js';
import { sqlCatalog } from './sqlCatalog.js';
import { mediaRequest,mediaUsage,type PrivateMedia } from './sqlMedia.js';
import { sqlNotes,type Database } from './sqlNotes.js';
import { releaseInput,workspaceInput } from './validation.js';
import { vaultCommands } from './vaultCommands.js';
import { library } from './vaultSchema.js';
import { changePreset,releaseHistoryLimit as limit,serializeRelease } from './workspaceRecords.js';

const identifier=/^[a-f0-9]{24}$/;
const favorite=z.strictObject({id:z.uuid(),favorite:z.boolean()});
const absent=()=>fail(404,'Vault not found.');

// The session guard applies to the same workspace used to construct every
// draft key. Request bodies can never choose the owner or a different parent.
export async function workspaceRequest(request:Request,url:URL,owner:string,scope:(workspace?:string)=>Database,media?:PrivateMedia) {
  const {method}=request;
  const path=url.pathname.slice('/api/v1/workspaces'.length);
  if(!path) {
    const catalog=sqlCatalog(scope());
    if(method==='GET') return json({workspaces:await catalog.list(owner)});
    if(method!=='POST') return missing();
    const parsed=workspaceInput.safeParse(await input(request,16));
    if(!parsed.success) return fail(400,'Enter a workspace name of 1–80 characters.');
    const workspace=await catalog.create(owner,parsed.data.name);
    return workspace?json({workspace},201):fail(409,'You already have a workspace with this name.');
  }
  const [,workspaceId,collection,vaultId,...rest]=path.split('/');
  if(!identifier.test(workspaceId) || path.endsWith('/') || path.includes('//')) return missing();
  const db=scope(workspaceId);
  const workspace=await sqlCatalog(db).open(owner,workspaceId);
  if(!workspace) return missing();
  if(collection==='rss' && !vaultId && method==='GET') return json(await workspace.inbox.read());
  if(collection==='releases' && !vaultId) {
    if(method==='GET') return json({releases:(await workspace.releases.list(limit)).map(serializeRelease),limit});
    if(method!=='POST') return missing();
    const parsed=releaseInput.safeParse(await input(request,16));
    if(!parsed.success) return fail(400,'Choose a label and a valid release manifest.');
    const {label,manifest}=parsed.data;
    return json({release:serializeRelease(await workspace.releases.record(label,manifest))});
  }
  if(collection!=='vaults') return missing();
  if(!vaultId) {
    if(method==='GET') return json({vaults:await workspace.listVaults(url.searchParams.get('overview')==='1')});
    if(method!=='POST') return missing();
    const seed=newVault(await input(request,3072));
    if(typeof seed==='string') return fail(400,seed);
    const id=await workspace.createVault(seed);
    return id?json({id},201):fail(409,'A vault with this name already exists.');
  }
  if(!identifier.test(vaultId)) return missing();
  const key={workspaceId,vaultId},store=sqlNotes(db);
  if(rest[0]==='media' && rest.length<=2) return mediaRequest(request,url,db,owner,key,store,media,rest[1]);
  const storage=mediaUsage(media);
  const commands=vaultCommands(store,store,store,store,storage.countLimit);
  const route=rest.join('/');
  if(method==='GET') {
    if(!route) {
      const view=await store.openVault(key);
      return view?json({...view,storage}):absent();
    }
    if(route==='library' || route==='presets') {
      const data=route==='library'?(await store.preferences(key))?.library:await workspace.presets(vaultId).read();
      return data?json(data):absent();
    }
    if(route==='canvas' || route==='canvas/history') {
      const files=await store.readFiles(key);
      if(!files) return absent();
      if(route==='canvas/history') return json({entries:files.fileHistory?.filter(f=>f.path===url.searchParams.get('path'))??[]});
      return String(files.revision)===url.searchParams.get('since')?empty():json(fileState(files));
    }
    if(rest.length===2 && rest[0]==='history') {
      const draft=await store.read(key);
      if(!draft?.notes.some(n=>n.id===rest[1])) return fail(404,'Note not found.');
      return json({entries:draft.history?.filter(n=>n.id===rest[1])??[]});
    }
    if(rest.length===2 && rest[0]==='preview') {
      const result=await commands.preview(key,rest[1]);
      return json(result.body,result.status);
    }
    if(route==='deployments' || route==='feed-choices') {
      if(!await store.readStudio(key)) return absent();
      if(route==='deployments') return json({items:await store.history(key)});
      const inbox=await workspace.inbox.read(),sources=publicChoices(inbox);
      return json({sources,excluded:inbox.feeds.length-sources.length});
    }
  }
  if(method==='PATCH' && !route) {
    const result=await commands.change(workspace,vaultId,await input(request,3072));
    return json(result.body,result.status);
  }
  if(method==='PATCH' && route==='favorite') {
    const parsed=favorite.safeParse(await input(request,1));
    if(!parsed.success) return fail(400,'Invalid favorite.');
    return await store.favorite(key,parsed.data.id,parsed.data.favorite)?empty():fail(404,'Note not found.');
  }
  if(method==='PUT' && route==='library') {
    const parsed=library.safeParse(await input(request,512));
    if(!parsed.success) return fail(400,'Check your saved items.');
    const saved=await store.saveLibrary(key,parsed.data);
    return saved?json(saved):fail(409,'Saved items changed. Refresh the list before saving again.');
  }
  if(method==='PUT' && route==='canvas') {
    const parsed=fileMutation.safeParse(await input(request,600));
    if(!parsed.success) return fail(400,'Check the file changes.');
    const files=await store.readFiles(key);
    if(!files) return absent();
    const result=await changeFiles(store,key,files,parsed.data);
    return 'error' in result?fail(result.status,result.error):json(result.body,result.status);
  }
  if(method==='POST' && route==='presets') {
    const result=await changePreset(workspace.presets(vaultId),await input(request,2));
    return json(result.body,result.status);
  }
  return missing();
}
