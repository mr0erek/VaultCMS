import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { newVault } from '../api/dist/catalog.js';
import { planAttachment,withoutAttachment } from '../api/dist/mediaDraft.js';
import { changeTree } from '../api/dist/explorerDraft.js';

export const limits={fileLimit:100,vaultLimit:150,countLimit:2};
export const expiry=()=>new Date(Date.now()+60000);
export async function mediaWorkspace(catalog) {
  const owner=randomBytes(12).toString('hex');
  const {id}=await catalog.create(owner,'Attachments');
  const workspace=await catalog.open(owner,id);
  const seed=newVault({name:'Research',notes:[{path:'Article.md',text:'![[Media/diagram.png]]'}]});
  const vaultId=await workspace.createVault(seed);
  return {workspace,key:{workspaceId:id,vaultId},seed};
}
export async function exerciseMedia(catalog,store,editor,notes) {
  const {workspace,key}=await mediaWorkspace(catalog);
  const before=await store.readMedia(key);
  assert.equal(before.notes[0].text,undefined);
  const input={name:'diagram.png',revision:1};
  const plan=(changes={},size=100)=>planAttachment(before,{...input,...changes},size,'store-private',limits);
  for(const path of ['.hidden/diagram.png','Article.md/diagram.png','/diagram.png','../diagram.png','different.png'])
    assert.equal(plan({path}).status,400);
  assert.equal(plan({revision:2}).status,409);
  assert.equal(plan({},101).status,413);
  assert.equal(plan({name:'page.html'}).status,415);
  const {file}=plan();
  const foreign={...key,workspaceId:randomBytes(12).toString('hex')};
  assert.equal(await store.readMedia(foreign),null);
  assert.equal(await store.attach(foreign,1,file,expiry()),false);
  assert.equal(await store.attach(key,1,file,new Date(0)),false);
  assert.equal(await store.attach(key,1,file,expiry()),true);
  assert.equal(await store.attach(key,1,plan().file,expiry()),false);
  const saved=await store.readMedia(key);
  assert.deepEqual(saved.media,[file]);
  assert.equal(planAttachment(saved,{name:'diagram.PNG',revision:2},5,'s3',limits).status,409);
  assert.equal(planAttachment(saved,{name:'next.png',revision:2},51,'s3',limits).status,413);
  const [summary]=await workspace.listVaults(true);
  assert.equal(summary.mediaBytes,100);
  assert.equal(summary.mediaCount,1);
  for(const view of [summary,await editor.openVault(key),await editor.readTree(key),await notes.read(key)])
    assert.doesNotMatch(JSON.stringify(view),/store-private|backend/);
  assert.ok((await notes.read(key)).otherPaths.includes('Media/diagram.png'));
  const move=await changeTree(editor,key,{revision:2,action:'organize',
    command:{operation:'move',paths:['Media/diagram.png'],destination:'',name:'map.png'}});
  assert.equal(move.status,200);
  assert.equal(move.body.notes[0].text,'![[map.png]]');
  assert.equal(move.body.media[0].backend,undefined);
  const moved=await store.readMedia(key);
  assert.deepEqual(moved.media,[{...file,path:'map.png',name:'map.png'}]);
  assert.equal(await store.detach(key,saved,file),false);
  assert.equal(await store.detach(key,moved,{...file,backend:'r2'}),false);
  assert.equal(await store.detach(key,moved,file),true);
  assert.deepEqual((await editor.openVault(key)).media,[]);
  assert.equal((await workspace.listVaults(false))[0].mediaBytes,0);
  const id=file.id;
  const settings={mediaIds:[id],unlistedMedia:[id],design:{coverId:id,logoId:id,faviconId:id,
    projects:[{imageId:id}],shortcuts:[{kind:'media',target:id}],homeBlocks:[{kind:'pdf',target:id}],
    boards:[{steps:[{node:'paper',evidence:{source:id}}]}]}};
  assert.ok(!JSON.stringify(withoutAttachment(settings,id)).includes(id));
  assert.equal(settings.design.coverId,id);
}
