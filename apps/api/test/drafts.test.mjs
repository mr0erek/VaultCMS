import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { ObjectId } from 'mongodb';
import { fixture,hasDatabase } from './fixture.mjs';
import { mongoNotes } from '../dist/mongoNotes.js';
import { changeNote,noteMutation,remember } from '../dist/noteDraft.js';
import { draftSchema,sqlNotes } from '../dist/sqlNotes.js';
import { exerciseNotes,exerciseSql,key,sample } from '../../test/draftContract.mjs';

function sqlite(t) {
  const connection=new DatabaseSync(':memory:');
  t.after(()=>connection.close());
  const prepare=sql=>{
    const query=connection.prepare(sql);
    const bind=(...values)=>({bind,all:()=>({success:true,results:query.all(...values)})});
    return bind();
  };
  return {prepare,connection,async batch(statements) {
    connection.exec('BEGIN');
    try {
      const results=[];
      for(const statement of statements) results.push(statement.all());
      connection.exec('COMMIT');
      return results;
    } catch(error) {
      connection.exec('ROLLBACK');
      throw error;
    }
  }};
}

test('private draft storage: SQLite preserves Markdown history, dates, scope and multi-row data',async t=>{
  await exerciseSql(sqlite(t));
});

test('private draft storage: a failed SQL batch rolls back head, parts and favorites',async t=>{
  const db=sqlite(t);
  await db.batch(draftSchema.map(sql=>db.prepare(sql)));
  const store=sqlNotes(db),scope=key(),draft=sample();
  const id=draft.notes[0].id;
  await store.initialize(scope,draft);
  await db.prepare('INSERT INTO private_note_favorites VALUES(?,?,?)').bind(scope.workspaceId,scope.vaultId,id).all();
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
    const live={notes:[{text:'Previously published'}]},publishedAt=new Date();
    const review={digest:'fixture',expires:new Date(Date.now()+10000)};
    const grants=[{path:'Plan.canvas',digest:'fixture'}];
    const kept=crypto.randomUUID();
    await vaults.insertOne({...fields,_id,workspaceId:new ObjectId(scope.workspaceId),name:'Test',nameKey:'test',
      media:[{name:'test.png',backend:'local'}],resources:[{path:otherPaths[0],text:'{}'}],
      canvasDevices:grants,live,publishedAt,previewed:true,previewDeployment:1,draftPreviewRevision:1,
      gitReview:review,packageReview:review,favoriteIds:[fields.notes[0].id,kept]});
    await exerciseNotes(store,scope,initial);
    const saved=await vaults.findOne({_id});
    assert.deepEqual(saved.live,live);
    assert.deepEqual(saved.publishedAt,publishedAt);
    assert.deepEqual(saved.canvasDevices,grants);
    assert.deepEqual(saved.favoriteIds,[kept]);
    assert.equal(saved.previewed,false);
    assert.equal(saved.previewDeployment,null);
    for(const name of ['gitReview','packageReview','draftPreviewRevision']) assert.ok(!(name in saved));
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
