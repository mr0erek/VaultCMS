import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { ObjectId } from 'mongodb';
import { rehearseContent } from '../api/dist/sqlRehearsal.js';
import { sqlCatalog } from '../api/dist/sqlCatalog.js';
import { sqlNotes } from '../api/dist/sqlNotes.js';
import { sqlOwner } from '../api/dist/sqlOwner.js';
import { studio } from '../api/dist/studioDraft.js';
import { signIn } from '../api/dist/ownerAccess.js';
import { changeNote } from '../api/dist/noteDraft.js';
import { insertTestOwner } from './accessContract.mjs';

export async function exerciseMigration(db) {
  const workspaceId=new ObjectId(),vaultId=new ObjectId();
  const key={workspaceId:String(workspaceId),vaultId:String(vaultId)};
  const id=randomUUID(),now=new Date();
  const note={id,path:'Home.md',text:'Private working copy'};
  const file={id:randomUUID(),name:'map.png',mime:'image/png',size:4};
  const settings={title:'Draft',theme:'dusk',included:[id],mediaIds:[file.id]};
  const live={title:'Reviewed',theme:'dusk',notes:[{...note,text:'Reviewed copy'}],media:[file]};
  const version=4;
  const archived={_id:new ObjectId(),workspaceId,vaultId,revision:7,site:live,publishedAt:now,archivedAt:now};
  const report={workspaces:1,vaults:1,releases:1,studioPresets:1,rssInboxes:1,siteDeployments:2,
    liveSites:1,files:1,bytes:4,largestFile:4,largestVault:4,mostFiles:1};
  const load=async receiver=>{
    const send=receiver.document;
    await send('workspaces',{_id:workspaceId,name:'Archive',nameKey:'archive'});
    await send('rssInboxes',{_id:workspaceId,version,feeds:[]});
    await send('releases',{_id:new ObjectId(),workspaceId,version:1,label:'Published',createdAt:now,
      fingerprint:'b'.repeat(64),counts:{notes:1,canvases:0,bases:0,attachments:1}});
    const vault={_id:vaultId,workspaceId,name:'Research',nameKey:'research',revision:7,updatedAt:now,
      notes:[note],settings,media:[file],editedAt:{[id]:now},publicSlug:'permanent',listedSince:{[id]:now},
      history:[{...note,savedAt:now,revision:5,text:'Previous text'}],trash:[{...note,id:randomUUID(),revision:2,savedAt:now}],
      resources:[{path:'Board.canvas',text:'{}'}],fileHistory:[{path:'Board.canvas',id:randomUUID(),text:'{}',revision:2,at:now}],
      fileTrash:[],order:['Home.md'],folders:['Research'],favoriteIds:[id],library:{version,entries:[]},live,publishedAt:now};
    await receiver.attachment(vault,file,[Buffer.from('test')]);
    await send('vaults',vault);
    await send('studioPresets',{_id:vaultId,workspaceId,version,entries:[{id:randomUUID(),name:'Preset',savedAt:now,settings}]});
    await send('siteDeployments',archived);
    await send('siteDeployments',{...archived,_id:new ObjectId(),revision:2,site:{...live,title:'Older'}});
    return report;
  };
  const result=await rehearseContent(db,load);
  assert.deepEqual(result,{...report,schema:1,candidates:2,duplicates:1,sqlVerified:true});
  assert.equal(await sqlOwner(db).address(),null);
  const [{owner}]=(await db.prepare('SELECT owner FROM private_workspaces').all()).results;
  // Only the synthetic test installs a fresh owner after readback. The
  // offline CLI disposes of the database with the owner table still empty.
  const account=await insertTestOwner(db,owner);
  const access=sqlOwner(db);
  const login=await signIn(access,account.key,{...account.credentials,code:account.codes[0]},'Test');
  assert.ok(login);
  const handle=await access.bindSession(login);
  const open=async()=>{
    const session=await access.resume(handle);
    return session && sqlCatalog(db).open(session.actor.userId,key.workspaceId);
  };
  const workspace=await open();
  assert.equal(workspace.id,key.workspaceId);
  assert.equal(await sqlCatalog(db).open(String(new ObjectId()),key.workspaceId),null);
  assert.deepEqual(await workspace.inbox.read(),{version,feeds:[]});
  assert.equal((await workspace.presets(key.vaultId).read()).version,version);
  assert.equal((await workspace.releases.list(50))[0].label,'Published');
  const store=sqlNotes(db),review=studio(store);
  assert.equal(await store.live(key),null);
  assert.equal((await store.history(key)).length,2);
  const view=await store.openVault(key);
  assert.equal(view.revision,8);
  assert.deepEqual(view.notes,[note]);
  assert.equal(view.publicSlug,'permanent');
  assert.equal(view.trash[0].text,undefined);
  assert.deepEqual(view.favoriteIds,[id]);
  assert.equal((await store.read(key)).history[0].text,'Previous text');
  assert.equal((await review.preview(key,'8')).status,409);
  assert.equal((await review.change(workspace,key.vaultId,{revision:8,action:'publish'},200)).status,400);
  assert.deepEqual((await review.change(workspace,key.vaultId,
    {revision:8,action:'reviewDeployment',deployment:7},200)).body.preview,live);
  assert.equal(await store.live(key),null);
  await assert.rejects(rehearseContent(db,load));
  assert.equal((await store.openVault(key)).revision,9);
  const edit=await changeNote(store,key,{action:'edit',revision:9,id,note:{path:note.path,text:'Edited after recovery'}});
  assert.equal(edit.status,200);
  assert.equal((await review.change(await open(),key.vaultId,{revision:10,action:'publish',deployment:7},200)).status,400);
  assert.equal((await store.read(key)).history[0].text,note.text);
  assert.equal(await store.live(key),null);
  assert.equal(await access.revokeAll(login,new Date()),true);
  assert.equal(await open(),null);
}
