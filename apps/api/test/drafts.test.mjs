import assert from 'node:assert/strict';
import { test } from 'node:test';
import { sqlite } from './sqlite.mjs';
import { ObjectId } from 'mongodb';
import { fixture,hasDatabase } from './fixture.mjs';
import { mongoNotes,mongoResources } from '../dist/mongoNotes.js';
import { mongoCatalog } from '../dist/mongoCatalog.js';
import { mongoExplorer } from '../dist/mongoExplorer.js';
import { mongoMedia } from '../dist/mongoMedia.js';
import { mongoStudio } from '../dist/mongoStudio.js';
import { exerciseStudio,largeSite } from '../../test/studioContract.mjs';
import { exerciseMedia,mediaWorkspace,limits } from '../../test/mediaContract.mjs';
import { planAttachment } from '../dist/mediaDraft.js';
import { reconcile,trackObject } from '../dist/uploadStore.js';
import { sqlCatalog } from '../dist/sqlCatalog.js';
import { newVault } from '../dist/catalog.js';
import { fileMutation,replaceResources } from '../dist/resourceDraft.js';
import { exerciseCatalog } from '../../test/catalogContract.mjs';
import { exerciseExplorer } from '../../test/explorerContract.mjs';
import { changeTree,explorerMutation } from '../dist/explorerDraft.js';
import { changeNote,noteMutation,remember } from '../dist/noteDraft.js';
import { draftSchema,sqlNotes } from '../dist/sqlNotes.js';
import { exerciseNotes,exerciseSql,key,sample,sqlKey } from '../../test/draftContract.mjs';

test('private draft storage: SQLite catalog, feeds, media, Markdown, Canvas, Bases and multi-row history',async t=>{
  await exerciseSql(sqlite(t));
});

test('private draft storage: MongoDB attachment metadata stays bound through Explorer changes',
  {skip:!hasDatabase},async t=>{
    const {collections}=await fixture(t,{empty:true});
    await exerciseMedia(mongoCatalog(collections),mongoMedia(collections),
      mongoExplorer(collections.vaults),mongoNotes(collections.vaults),(kind,owner)=>kind==='lease'
        ?collections.uploads.updateOne({_id:new ObjectId(owner)},{$set:{expires:new Date(0)}})
        :collections.removals.updateMany({},{$set:{retryAt:new Date(0)}}));
  });

test('private draft storage: MongoDB publishes reviewed snapshots, rolls back and withdraws',
  {skip:!hasDatabase},async t=>{
    const {collections}=await fixture(t,{empty:true});
    const {vaults}=collections;
    await exerciseStudio(mongoCatalog(collections),mongoStudio(collections),mongoMedia(collections),
      mongoExplorer(vaults),mongoNotes(vaults));
  });

test('private draft storage: SQL attachment failure rolls back usage and leaves cleanup retryable',async t=>{
  const db=sqlite(t);
  await db.batch(draftSchema.map(sql=>db.prepare(sql)));
  const store=sqlNotes(db);
  const {key,owner}=await mediaWorkspace(sqlCatalog(db));
  const uploads=store.uploads(owner),lease=await uploads.acquire();
  const before=await store.readMedia(key);
  const {file}=planAttachment(before,{revision:1,name:'diagram.png'},80,'store-private',limits);
  await trackObject(uploads,key,file.id,file.backend);
  db.connection.exec(`CREATE TRIGGER stop_attachment BEFORE INSERT ON private_note_parts
    BEGIN SELECT RAISE(ABORT,'test rollback'); END;`);
  await assert.rejects(store.attach(key,1,file,lease),/test rollback/);
  assert.deepEqual(await store.readMedia(key),before);
  assert.deepEqual(await uploads.totals(),{bytes:0,byStore:new Map()});
  await uploads.release(lease.token);
  db.connection.exec('UPDATE private_removals SET retry_at=0');
  const removed=[];
  await reconcile(uploads,async(backend,path)=>removed.push({backend,path}));
  assert.deepEqual(removed,[{backend:file.backend,path:`vaultcms/${key.vaultId}/${file.id}`}]);
  assert.equal(db.connection.prepare('SELECT count(*) AS jobs FROM private_removals').get().jobs,0);
});

test('private draft storage: SQL rolls back failed publication and rejects damaged snapshot parts',async t=>{
  const db=sqlite(t);
  await db.batch(draftSchema.map(sql=>db.prepare(sql)));
  const store=sqlNotes(db);
  const {key,change,settings}=await largeSite(sqlCatalog(db),store);
  assert.equal((await change(3,'preview',{settings:{...settings,title:'Update'}})).status,200);
  db.connection.exec(`CREATE TRIGGER stop_publish BEFORE INSERT ON private_site_parts
    WHEN NEW.position=1 BEGIN SELECT RAISE(ABORT,'test rollback'); END;`);
  await assert.rejects(change(4,'publish'),/test rollback/);
  assert.equal((await store.live(key)).title,'Large');
  assert.equal((await store.readStudio(key)).revision,4);
  assert.deepEqual(await store.history(key),[]);
  db.connection.exec('DROP TRIGGER stop_publish');
  assert.equal((await change(4,'publish')).status,200);
  assert.equal((await store.live(key)).title,'Update');
  db.connection.exec(`UPDATE private_site_parts SET body='damaged' WHERE revision=0 AND position=1`);
  await assert.rejects(store.live(key),/invalid site snapshot/);
  assert.equal((await store.archived(key,4)).title,'Large');
  db.connection.exec(`UPDATE private_site_parts SET archived_at='2000-01-01T00:00:00.000Z' WHERE revision>0`);
  assert.deepEqual(await store.history(key),[]);
  assert.equal(await store.archived(key,4),null);
});

test('private draft storage: MongoDB catalog, Markdown, Canvas and Bases share one vault revision',
  {skip:!hasDatabase},async t=>{
    const {collections}=await fixture(t,{empty:true});
    await exerciseCatalog(mongoCatalog(collections),mongoNotes(collections.vaults),mongoResources(collections.vaults),
      mongoExplorer(collections.vaults));
  });

test('private draft storage: MongoDB Explorer imports, links, copies and conflicting writes',
  {skip:!hasDatabase},async t=>{
    const {collections}=await fixture(t,{empty:true});
    await exerciseExplorer(mongoCatalog(collections),mongoNotes(collections.vaults),mongoExplorer(collections.vaults));
  });

test('private draft storage: SQL creation and rename roll back catalog and content together',async t=>{
  const db=sqlite(t);
  await db.batch(draftSchema.map(sql=>db.prepare(sql)));
  const catalog=sqlCatalog(db),owner=key().workspaceId;
  const workspace=await catalog.open(owner,(await catalog.create(owner,'Private')).id);
  const seed=newVault({name:'Research',notes:[],resources:[{path:'Data.base',text:'views: []'}]});
  const fail=`CREATE TRIGGER stop_write BEFORE INSERT ON private_note_parts
    BEGIN SELECT RAISE(ABORT, 'test rollback'); END;`;
  db.connection.exec(fail);
  await assert.rejects(workspace.createVault(seed),/test rollback/);
  assert.deepEqual(await workspace.listVaults(true),[]);
  db.connection.exec('DROP TRIGGER stop_write');
  const vaultId=await workspace.createVault(seed);
  const before=await workspace.listVaults(true);
  db.connection.exec(fail);
  await assert.rejects(workspace.renameVault(vaultId,1,'Lost'),/test rollback/);
  assert.deepEqual(await workspace.listVaults(true),before);
  const scope={workspaceId:workspace.id,vaultId};
  const store=sqlNotes(db);
  await assert.rejects(replaceResources(store,store,scope,{action:'create',revision:1,
    note:{path:'Card.md',text:'Text'},resources:[{path:'New.canvas',text:'{}'}]}),/test rollback/);
  assert.deepEqual((await store.read(scope)).notes,[]);
  const original=await store.openVault(scope);
  for(const change of [
    {action:'organize',revision:1,command:{operation:'move',paths:['Data.base'],destination:'Docs'}},
    {action:'import',revision:1,notes:[{path:'New.md',text:'Text'}],resources:[],replace:[],shared:[]},
  ]) {
    await assert.rejects(changeTree(store,scope,change),/test rollback/);
    assert.deepEqual(await store.openVault(scope),original);
    assert.deepEqual(await workspace.listVaults(true),before);
  }
  const data=await store.readFiles(scope);
  assert.deepEqual(data.resources,seed.resources);
  assert.equal(data.revision,1);
});

test('private draft storage: vault and file commands reject path collisions, grants and owner overrides',()=>{
  const input={name:'Private',notes:[{path:'Start.md',text:''}]};
  for(const extra of [{ownerId:key().workspaceId},{canvasDevices:[]},{live:{}},{revision:9},
    {resources:[{path:'START.md/Bad.base',text:''}]}])
    assert.equal(typeof newVault({...input,...extra}),'string');
  for(const extra of [{workspaceId:key().workspaceId},{canvasDevices:[]},{files:[{path:'../Bad.canvas',text:''}]}])
    assert.equal(fileMutation.safeParse({action:'save',files:[],revision:1,...extra}).success,false);
  for(const extra of [{workspaceId:key().workspaceId},{live:{}},{media:[]},{settings:{}},{canvasDevices:[]}])
    assert.equal(explorerMutation.safeParse({action:'import',revision:1,notes:[],resources:[],replace:[],shared:[],...extra}).success,false);
});

test('private draft storage: a failed SQL batch rolls back head, parts and favorites',async t=>{
  const db=sqlite(t);
  await db.batch(draftSchema.map(sql=>db.prepare(sql)));
  const store=sqlNotes(db),scope=await sqlKey(db),draft=sample();
  const id=draft.notes[0].id;
  await store.initialize(scope,draft,'Rollback');
  assert.equal(await store.favorite(scope,id,true),true);
  await changeNote(store,scope,{action:'delete',revision:1,id});
  const before=await store.read(scope);
  db.connection.exec(`CREATE TRIGGER stop_purge BEFORE DELETE ON private_note_favorites
    BEGIN SELECT RAISE(ABORT, 'test rollback'); END;`);
  await assert.rejects(changeNote(store,scope,{action:'purge',revision:2,id}),/test rollback/);
  assert.deepEqual(await store.read(scope),before);
  assert.equal((await db.prepare('SELECT * FROM private_note_favorites').all()).results.length,1);
  db.connection.exec('DELETE FROM private_note_parts');
  await assert.rejects(store.read(scope),/invalid private note draft/);
});

test('private draft storage: MongoDB keeps grants and publications separate and expires approvals',
  {skip:!hasDatabase},async t=>{
    const {collections:{vaults}}=await fixture(t,{empty:true});
    const store=mongoNotes(vaults),scope=key(),initial=sample();
    const {otherPaths,...fields}=initial;
    const _id=new ObjectId(scope.vaultId);
    const live={notes:[{path:'Old.md',text:'Previously published'}],media:[{name:'old.png'}],
      resources:[{path:'Old.canvas',text:'Previous board'}]},publishedAt=new Date();
    const review={digest:'fixture',expires:new Date(Date.now()+10000)};
    const grants=[{path:'Plan.canvas',digest:'fixture',expires:new Date(Date.now()+60000)}];
    await vaults.insertOne({...fields,_id,workspaceId:new ObjectId(scope.workspaceId),name:'Test',nameKey:'test',
      media:[{name:'test.png',backend:'local'}],resources:[{path:otherPaths[0],text:'{}'}],
      canvasDevices:grants,live,publishedAt,previewed:true,previewDeployment:1,draftPreviewRevision:1,
      gitReview:review,packageReview:review});
    const view=await mongoExplorer(vaults).openVault(scope);
    assert.deepEqual(view.livePaths,['Old.md','Media/old.png','Old.canvas']);
    assert.deepEqual(view.sharedPaths,['Plan.canvas']);
    assert.equal(view.draftAvailable,undefined);
    assert.doesNotMatch(JSON.stringify(view),/Previously published|Previous board|fixture|backend|previewDeployment/);
    await exerciseNotes(store,scope,initial);
    const saved=await vaults.findOne({_id});
    assert.deepEqual(saved.live,live);
    assert.deepEqual(saved.publishedAt,publishedAt);
    assert.deepEqual(saved.canvasDevices,grants);
    assert.deepEqual(saved.favoriteIds,[saved.notes[0].id]);
    assert.equal(saved.previewed,false);
    assert.equal(saved.previewDeployment,null);
    for(const name of ['gitReview','packageReview','draftPreviewRevision']) assert.ok(!(name in saved));
  });

test('private preferences preserve approved previews and stay outside reviewed public content',
  {skip:!hasDatabase},async t=>{
    const {collections,origin,login}=await fixture(t);
    const headers=await login();
    const workspace=await collections.workspaces.findOne({});
    const base=`${origin}/api/v1/workspaces/${workspace._id}/vaults`;
    const send=(url,method,data)=>fetch(url,{method,headers,body:JSON.stringify(data)});
    const create=await send(base,'POST',{name:'Test',notes:[{path:'Start.md',text:'Public text'}]});
    assert.equal(create.status,201);
    const url=base+'/'+(await create.json()).id;
    const vault=await (await fetch(url,{headers})).json();
    const id=vault.notes[0].id;
    const preview=await send(url,'PATCH',{action:'preview',revision:1,settings:{...vault.settings,included:[id]}});
    const {revision}=await preview.json();
    const select={kind:'zip',revision};
    const plan=await (await send(url+'/publishing','POST',select)).json();
    assert.ok(plan.approval);
    const saved={version:0,entries:[{kind:'search',name:'Private query',query:'is:orphan'},
      {kind:'collection',name:'Private collection',ids:[id]}]};
    assert.equal((await send(url+'/favorite','PATCH',{id,favorite:true})).status,204);
    assert.equal((await send(url+'/library','PUT',saved)).status,200);
    assert.equal((await send(url+'/library','PUT',saved)).status,409);
    const refreshed=await fetch(url+'/library',{headers});
    assert.equal(refreshed.headers.get('cache-control'),'no-store');
    assert.deepEqual(await refreshed.json(),{...saved,version:1});
    const other=await collections.workspaces.insertOne({ownerId:workspace.ownerId,nameKey:'another',name:'Another'});
    assert.equal((await fetch(url.replace(String(workspace._id),String(other.insertedId))+'/library',{headers})).status,404);
    const current=await (await fetch(url,{headers})).json();
    assert.equal(current.revision,revision);
    assert.deepEqual(current.favoriteIds,[id]);
    assert.deepEqual(current.library,{...saved,version:1});
    const snapshot=await fetch(url+'/preview/'+revision,{headers});
    assert.equal(snapshot.status,200);
    assert.doesNotMatch(await snapshot.text(),/Private query|is:orphan|Private collection|favoriteIds|library/);
    const approved=await send(url+'/publishing','POST',{...select,approval:plan.approval});
    assert.equal(approved.status,200);
    await approved.arrayBuffer();
    assert.equal((await collections.vaults.findOne({})).live,null);
  });

test('private draft storage: strict commands reject ownership, publication and path overrides',()=>{
  const command={action:'create',revision:1,note:{path:'Note.md',text:'Text'}};
  for(const extra of [{workspaceId:key().workspaceId},{previewed:true},{live:{}},{note:{path:'../Note.md',text:''}},
    {note:{path:'Large.md',text:'x'.repeat(256*1024+1)}}])
    assert.equal(noteMutation.safeParse({...command,...extra}).success,false);
  const draft=sample();
  for(let i=0;i<24;i++) draft.history=remember(draft,{...draft.notes[0],text:String(i)});
  assert.equal(draft.history.length,20);
  assert.equal(draft.history[0].text,'23');
});
