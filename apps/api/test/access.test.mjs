import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ObjectId } from 'mongodb';
import { fixture,hasDatabase } from './fixture.mjs';
import { sqlite } from './sqlite.mjs';
import { exerciseAccess,exerciseSqlAccess,seedSqlOwner,syntheticOwner } from '../../test/accessContract.mjs';
import { mongoOwner } from '../dist/mongoOwner.js';
import { sqlOwner } from '../dist/sqlOwner.js';
import { authorize,signIn } from '../dist/ownerAccess.js';
import { accountSecurity } from '../dist/security.js';

test('owner access: MongoDB single-use MFA, session expiry, revocation and concurrent limits',
  {skip:!hasDatabase},async t=>{
    const {collections}=await fixture(t,{empty:true});
    const data=await syntheticOwner();
    const _id=new ObjectId(data.id);
    // Include the legacy generation-zero case with no devices array.
    await collections.users.insertOne({_id,owner:true,...data.fields});
    await exerciseAccess(mongoOwner(collections),data,async state=>{
      const $unset={disabled:'',restoring:'',migrating:''};
      const $set={};
      if(state!=='active') {
        delete $unset[state];
        $set[state]=state==='disabled'?true:'pending';
      }
      await collections.users.updateOne({_id},{$set,$unset});
    });
  });

test('owner access: SQLite single-use MFA, device limits and private session persistence',async t=>{
  await exerciseSqlAccess(sqlite(t));
});

test('owner access: a failed device write leaves the recovery code unused',async t=>{
  const db=sqlite(t),store=sqlOwner(db);
  const {credentials,codes,key}=await seedSqlOwner(db);
  db.connection.exec(`CREATE TRIGGER stop_device AFTER UPDATE OF devices ON private_owner
    BEGIN SELECT RAISE(ABORT,'test rollback'); END;`);
  const login=()=>signIn(store,key,{...credentials,code:codes[0]},'');
  await assert.rejects(login(),/test rollback/);
  const row=db.connection.prepare('SELECT devices,json_array_length(backup) AS remaining FROM private_owner').get();
  assert.equal(row.devices,'[]');
  assert.equal(row.remaining,8);
  db.connection.exec('DROP TRIGGER stop_device');
  assert.ok(await login());
});

test('owner access: failure to persist the browser session revokes the claimed device',async t=>{
  const db=sqlite(t),store=sqlOwner(db);
  const {credentials,codes,key}=await seedSqlOwner(db);
  const routes=accountSecurity({store,mfaKey:key,sessionSecret:crypto.randomUUID(),ensureWorkspace:async()=>{}});
  const body={...credentials,code:codes[0]};
  const session={regenerate:done=>done(),save:done=>done(Error('test save failure'))};
  await assert.rejects(routes.login.at(-1)({body,get:()=>'',session},{}),/test save failure/);
  assert.ok(session.deviceId);
  assert.ok(!await authorize(store,session));
  assert.ok(!await signIn(store,key,body,''));
  const row=db.connection.prepare('SELECT devices,json_array_length(backup) AS remaining FROM private_owner').get();
  assert.equal(row.devices,'[]');
  assert.equal(row.remaining,7);
});
