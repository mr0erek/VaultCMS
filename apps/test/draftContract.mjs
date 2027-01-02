import assert from 'node:assert/strict';
import { randomBytes,randomUUID } from 'node:crypto';
import { changeNote,noteMutation } from '../api/dist/noteDraft.js';
import { draftSchema,sqlNotes } from '../api/dist/sqlNotes.js';
import { sqlCatalog } from '../api/dist/sqlCatalog.js';
import { exerciseCatalog } from './catalogContract.mjs';
import { exerciseExplorer } from './explorerContract.mjs';
import { exerciseInbox } from './inboxContract.mjs';
import { exerciseMedia } from './mediaContract.mjs';
import { exerciseStudio,largeSite } from './studioContract.mjs';

const identifier=()=>randomBytes(12).toString('hex');
export const key=()=>({workspaceId:identifier(),vaultId:identifier()});
export async function sqlKey(db) {
  const workspace=await sqlCatalog(db).create(identifier(),'Private');
  return {workspaceId:workspace.id,vaultId:identifier()};
}

export function sample() {
  const id=randomUUID();
  const updatedAt=new Date('2025-01-01T00:00:00.000Z');
  return {revision:1,updatedAt,notes:[{id,path:'Start.md',text:'Initial'}],editedAt:{[id]:updatedAt},
    settings:{title:'Research',theme:'dusk',included:[id],mediaIds:[],design:{
      homeNote:id,featuredNote:id,shortcuts:[{note:id,label:'Start',position:'sidebar'}],
      boards:[{path:'Plan.canvas',steps:[{node:'step',evidence:{source:id}}]}],
    }},folders:['Folder.md'],otherPaths:['Plan.canvas','Media/test.png']};
}

export async function exerciseNotes(store,scope,initial) {
  const {id}=initial.notes[0];
  const read=()=>store.read(scope);
  const prefs=()=>store.preferences(scope);
  const entries=[{kind:'search',name:'Private query',query:'path:Research is:favorite'},
    {kind:'collection',name:'My bookmarks',ids:[id]}];
  const change=(revision,action,fields={})=>changeNote(store,scope,noteMutation.parse({revision,action,...fields}));
  assert.deepEqual(await read(),initial);
  assert.deepEqual(await prefs(),{favoriteIds:[],library:{version:0,entries:[]}});
  for(const wrong of [{...scope,workspaceId:identifier()},{...scope,vaultId:identifier()}]) {
    assert.equal(await store.read(wrong),null);
    assert.equal(await store.preferences(wrong),null);
    assert.equal(await store.favorite(wrong,id,true),false);
    assert.equal(await store.saveLibrary(wrong,{version:0,entries}),null);
    assert.equal((await changeNote(store,wrong,{action:'delete',revision:1,id})).status,404);
  }
  assert.equal(await store.favorite(scope,randomUUID(),true),false);
  for(const enabled of [true,true,false,false,true]) {
    assert.equal(await store.favorite(scope,id,enabled),true);
    assert.deepEqual((await prefs()).favoriteIds,enabled?[id]:[]);
  }
  const attempts=await Promise.all([entries,[]].map(items=>store.saveLibrary(scope,{version:0,entries:items})));
  assert.equal(attempts.filter(Boolean).length,1);
  assert.deepEqual((await prefs()).library,attempts.find(Boolean));
  assert.deepEqual(await read(),initial);
  for(const path of ['START.md','folder.md','Plan.canvas/Page.md','Media/test.png/Readme.md'])
    assert.equal((await change(1,'create',{note:{path,text:'ignored'}})).status,400);
  const stale=await read();
  const [library,...race]=await Promise.all([store.saveLibrary(scope,{version:1,entries}),
    ...['First','Second'].map(text=>change(1,'edit',{id,note:{path:'Start.md',text}}))]);
  assert.deepEqual(library,{version:2,entries});
  assert.deepEqual(race.map(r=>r.status).sort(),[200,409]);
  assert.equal(await store.save(scope,stale,{notes:[],updatedAt:new Date(),editedAt:{}},id),false);
  const edited=await read();
  assert.equal(await store.saveLibrary(scope,{version:1,entries:[]}),null);
  assert.deepEqual(await prefs(),{favoriteIds:[id],library});
  assert.equal(edited.revision,2);
  assert.equal(edited.history.length,1);
  assert.equal(edited.history[0].text,'Initial');
  assert.deepEqual(edited.history[0].savedAt,initial.updatedAt);
  assert.ok(edited.editedAt[id] instanceof Date);
  assert.deepEqual(edited.editedAt[id],edited.updatedAt);
  const privateText='Private notes\n研究 🧭';
  assert.equal((await change(2,'edit',{id,note:{path:'_private/Start.md',text:privateText}})).status,200);
  const moved=await read();
  assert.deepEqual(moved.settings.included,[]);
  assert.equal(moved.settings.design.homeNote,undefined);
  assert.equal(moved.settings.design.featuredNote,undefined);
  assert.deepEqual(moved.settings.design.shortcuts,[]);
  assert.deepEqual(moved.settings.design.boards[0].steps,[{node:'step'}]);
  const deleted=await change(3,'delete',{id});
  assert.equal(deleted.status,200);
  assert.equal(deleted.body.trash[0].text,undefined);
  assert.equal(await store.favorite(scope,id,false),false);
  assert.deepEqual((await prefs()).favoriteIds,[id]);
  assert.ok((await read()).trash[0].savedAt instanceof Date);
  assert.equal((await change(3,'restore',{id,path:'New.md'})).status,409);
  const restored=await change(4,'restore',{id,path:'New.md'});
  assert.deepEqual(restored.body.restored,{id,path:'New.md',text:privateText});
  assert.equal(await store.favorite(scope,id,true),true);
  assert.deepEqual((await read()).settings.included,[]);
  const created=await change(5,'create',{note:{path:'Separate.md',text:'Keep me'}});
  assert.equal(created.status,200);
  assert.equal(await store.favorite(scope,created.body.noteId,true),true);
  assert.equal((await change(6,'delete',{id})).status,200);
  assert.equal((await change(7,'purge',{id})).status,200);
  const last=await read();
  assert.equal(last.revision,8);
  assert.deepEqual(last.notes,[{id:created.body.noteId,path:'Separate.md',text:'Keep me'}]);
  assert.deepEqual(last.history,[]);
  assert.deepEqual(last.trash,[]);
  assert.equal(last.editedAt[id],undefined);
  assert.deepEqual(await prefs(),{favoriteIds:[created.body.noteId],library});
  assert.equal(await store.favorite(scope,id,true),false);
  assert.equal((await change(8,'restore',{id,path:'New.md'})).status,404);
}

export async function exerciseSql(db) {
  await db.batch(draftSchema.map(sql=>db.prepare(sql)));
  const store=sqlNotes(db);
  await exerciseCatalog(sqlCatalog(db),store,store,store);
  await exerciseInbox(sqlCatalog(db));
  await exerciseMedia(sqlCatalog(db),store,store,store,(kind,owner)=>db.prepare(kind==='lease'
    ?'UPDATE private_uploads SET expires=0 WHERE owner=?'
    :'UPDATE private_removals SET retry_at=0 WHERE workspace IN (SELECT id FROM private_workspaces WHERE owner=?)')
    .bind(owner).all());
  await exerciseStudio(sqlCatalog(db),store,store,store,store);
  await largeSite(sqlCatalog(db),store);
  await exerciseExplorer(sqlCatalog(db),store,store);
  const scope=await sqlKey(db),draft=sample();
  assert.equal(await store.initialize(scope,draft,'Notes'),true);
  assert.equal(await store.initialize(scope,sample(),'Another'),false);
  await exerciseNotes(store,scope,draft);

  // Exercise a recovery history larger than a single D1 row, including a
  // supplementary character spanning the intended first chunk boundary.
  const large=sample(),target=await sqlKey(db);
  const saved={...large.notes[0],savedAt:large.updatedAt,revision:1};
  large.history=Array.from({length:12},()=>({...saved,text:'x'.repeat(200000)}));
  large.history[2].text='chunk boundary';
  const offset=JSON.stringify(large).indexOf('chunk boundary');
  assert.ok(offset>0 && offset<512*1024);
  large.history[2].text='x'.repeat(512*1024-1-offset)+'🧭';
  assert.equal(JSON.stringify(large).slice(512*1024-1,512*1024+1),'🧭');
  assert.equal(await store.initialize(target,large,'Large'),true);
  assert.deepEqual(await store.read(target),large);
  assert.deepEqual((await store.openVault(target)).notes,large.notes);
  const edit={action:'edit',revision:1,id:saved.id,note:{path:'Start.md',text:'Current'}};
  assert.equal((await changeNote(store,target,edit)).status,200);
  const after=await store.read(target);
  assert.equal(after.notes[0].text,'Current');
  assert.deepEqual(after.history.slice(1),large.history);
  const parts=await db.prepare('SELECT length(CAST(body AS BLOB)) AS size FROM private_note_parts WHERE workspace=? AND vault=?')
    .bind(target.workspaceId,target.vaultId).all();
  assert.ok(parts.results.length>1 && parts.results.every(r=>r.size<2_000_000));
  await db.prepare(`UPDATE private_note_parts SET body='changed' WHERE workspace=? AND vault=? AND position=0`)
    .bind(target.workspaceId,target.vaultId).all();
  await assert.rejects(store.read(target),/invalid private note draft/);
  await assert.rejects(store.openVault(target),/invalid private note draft/);
  assert.equal((await store.read(scope)).revision,8);
}
