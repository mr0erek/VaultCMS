import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { generateSync } from 'otplib';
import { sqlite } from './sqlite.mjs';
import { initializeSetup,sqlSetup } from '../dist/sqlSetup.js';
import { sqlOwner } from '../dist/sqlOwner.js';
import { signIn } from '../dist/ownerAccess.js';
import { prepareRecovery } from '../dist/sqlRecovery.js';
import { exerciseRecovery } from '../../test/recoveryContract.mjs';
import { configuration,exerciseEnrollment,setupRequests } from '../../test/enrollmentContract.mjs';
import { secret } from '../../test/editorContract.mjs';

const html=await readFile(new URL('../setup.html',import.meta.url),'utf8');
async function fixture(t) {
  const db=sqlite(t),config=configuration(),token=secret(),expires=Date.now()+1200000;
  const grant=await initializeSetup(db,config,token,expires);
  assert.ok(!JSON.stringify(grant).includes(token));
  // Recreate the handler for every request, including between claim and finish.
  const send=(url,init,changes)=>sqlSetup(db,{...config,...grant,...changes},html)(new Request(url,init));
  return {db,config,token,send,...setupRequests(send,token)};
}

test('SQL setup: one claim and one MFA enrollment across handler restarts',async t=>{
  const {db,config,token,send}=await fixture(t);
  const {credentials,codes,enrollmentCode}=await exerciseEnrollment(db,send,token);
  const store=sqlOwner(db);
  const login=code=>signIn(store,config.mfaKey,{...credentials,code},'');
  assert.ok(!await login(enrollmentCode));
  assert.ok(await login(codes[0]));
  assert.ok(!await login(codes[0]));
  await assert.rejects(initializeSetup(db,config,secret(),Date.now()+100000));
});

test('SQL recovery: replacing any credential revokes sessions and keeps the original vault',async t=>{
  const {db,config,token,send}=await fixture(t);
  await exerciseRecovery(db,config,await exerciseEnrollment(db,send,token));
});

test('SQL recovery: a failed credential write rolls back its event; locked accounts stay locked',async t=>{
  const {db,config,token,send}=await fixture(t);
  const prepare=()=>prepareRecovery(db,config);
  await assert.rejects(prepare());
  await exerciseEnrollment(db,send,token);
  const before=await sqlOwner(db).address(),pending=await prepare();
  db.connection.exec(`CREATE TRIGGER stop_rotation BEFORE UPDATE OF login_digest ON private_owner
    BEGIN SELECT RAISE(ABORT,'failure'); END;`);
  await assert.rejects(pending.rotateAddress(),/recovery unavailable/);
  assert.deepEqual(await sqlOwner(db).address(),before);
  db.connection.exec('DROP TRIGGER stop_rotation');
  for(const state of ['migrating','restoring','disabled']) {
    db.connection.prepare('UPDATE private_owner SET state=?').run(state);
    await assert.rejects(prepare());
    await assert.rejects(pending.rotateAddress());
  }
  assert.equal(db.connection.prepare('SELECT count(*) AS n FROM private_events').get().n,0);
  db.connection.exec("UPDATE private_owner SET state='active'; CREATE TABLE vaultcms_site(id INTEGER)");
  await assert.rejects(prepare());
  await assert.rejects(pending.rotateAddress());
  assert.deepEqual(await sqlOwner(db).address(),before);
});

test('SQL setup: rejects mixed databases and refuses new content after a claim',async t=>{
  const config=configuration(),db=sqlite(t);
  const init=(token=secret(),expires=Date.now()+120000)=>initializeSetup(db,config,token,expires);
  for(const token of [config.mfaKey,config.sessionSecret,'invalid']) await assert.rejects(init(token));
  await assert.rejects(init(secret(),Date.now()-1));
  await assert.rejects(init(secret(),Date.now()+3600000));
  db.connection.exec('CREATE TABLE vaultcms_site(id INTEGER); INSERT INTO vaultcms_site VALUES(1)');
  await assert.rejects(init());
  assert.equal(db.connection.prepare('SELECT id FROM vaultcms_site').get().id,1);
  assert.equal(db.connection.prepare("SELECT count(*) AS n FROM sqlite_schema WHERE name LIKE 'private_%'").get().n,0);
  for(const sql of ["INSERT INTO private_workspaces(id,owner,name,name_key) VALUES('1','1','Keep','keep')",
    'CREATE TABLE foreign_content(id INTEGER)','UPDATE private_setup SET deadline=1']) {
    const f=await fixture(t),{input,headers}=await f.grant(await f.claim());
    f.db.connection.exec(sql);
    assert.equal((await f.post('finish',input,headers)).status,403);
    assert.equal(await sqlOwner(f.db).address(),null);
  }
});

test('SQL setup: credentials and claim budgets stay pinned when handlers change',async t=>{
  const f=await fixture(t);
  for(const change of [{mfaKey:secret()},{sessionSecret:secret()},{expires:Date.now()+600000},{proof:secret()}])
    assert.equal((await f.send(f.config.origin+'/setup',{},change)).status,404);
  for(let i=0;i<20;i++) assert.equal((await f.claim(secret())).status,403);
  assert.equal((await f.claim()).status,429);
  assert.equal((await f.claim(secret())).status,429);
  assert.equal((await f.get()).status,404);
  const other=await fixture(t),grant=await other.grant(await other.claim());
  const valid=new Set([-30,0,30].map(delta=>generateSync({secret:grant.secret,epoch:Math.floor(Date.now()/1000)+delta})));
  const code=['111111','222222','333333','444444'].find(value=>!valid.has(value));
  const fail=()=>other.post('finish',{...grant.input,code},grant.headers);
  const attempts=await Promise.all(Array.from({length:8},fail));
  assert.deepEqual(attempts.map(r=>r.status).sort(),[403,403,403,422,422,422,422,429]);
  assert.equal((await other.post('finish',grant.input,grant.headers)).status,403);
  assert.equal(await sqlOwner(other.db).address(),null);
});

test('SQL setup: an expired grant during hashing or a lost commit response never releases codes',async t=>{
  for(const lost of [false,true]) {
    const f=await fixture(t),{input,headers}=await f.grant(await f.claim());
    const {db}=f;
    const batch=db.batch.bind(db);
    let reached=false;
    db.batch=async statements=>{
      reached=true;
      if(!lost) db.connection.exec('UPDATE private_setup SET deadline=1');
      const results=await batch(statements);
      if(lost) throw Error('Simulated response loss');
      return results;
    };
    const finish=()=>f.post('finish',input,headers);
    const response=await finish();
    db.batch=batch;
    assert.ok(reached);
    assert.equal(response.status,lost?503:403);
    assert.ok(!(await response.text()));
    assert.equal(!!await sqlOwner(db).address(),lost);
    assert.equal((await finish()).status,403);
    assert.equal((await f.get()).status,404);
    assert.equal((await f.claim()).status,404);
  }
});
