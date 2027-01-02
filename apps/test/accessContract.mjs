import assert from 'node:assert/strict';
import { randomBytes,randomUUID } from 'node:crypto';
import { generateSecret,generateSync } from 'otplib';
import { authorize,deviceLimit,idleMs,lifetimeMs,securityInfo,signIn } from '../api/dist/ownerAccess.js';
import { digest,enrollFactor,hashPassword,newSlug,openFactor } from '../api/dist/proof.js';
import { ownerSchema,sqlOwner } from '../api/dist/sqlOwner.js';

const identifier=()=>randomBytes(12).toString('hex');
export async function syntheticOwner(id=identifier()) {
  const key=randomBytes(32).toString('hex'),secret=generateSecret();
  const credentials={slug:newSlug(),email:'owner@example.org',password:randomUUID()};
  const {mfa,codes}=enrollFactor(key,id,secret,generateSync({secret}));
  assert.throws(()=>openFactor(key,identifier(),mfa.encrypted));
  const fields={email:credentials.email,loginDigest:digest(credentials.slug),
    passwordHash:await hashPassword(credentials.password),mfa:{...mfa,step:0}};
  return {id,key,secret,credentials,codes,fields};
}

export async function exerciseAccess(store,fixture,setState) {
  const {id,key,secret,credentials,codes,fields}=fixture;
  const login=(code,extra={},adapter=store)=>signIn(adapter,key,{...credentials,code,...extra},'Firefox Linux private-agent');
  const read=()=>store.login(fields.email,fields.loginDigest);
  assert.deepEqual(await store.address(),{id,loginDigest:fields.loginDigest});
  for(const fields of [{password:randomUUID()},{email:'other@example.org'},{slug:newSlug()},{owner:true},{code:''}])
    assert.ok(!await login(codes[0],fields));
  assert.equal((await read()).mfa.backup.length,8);

  // Both requests have the same pre-claim snapshot, even on synchronous SQLite.
  async function compete(code) {
    const record=await read();
    const attempt=()=>login(code,{},{...store,login:async()=>record});
    const winners=(await Promise.all([attempt(),attempt()])).filter(Boolean);
    assert.equal(winners.length,1);
    assert.ok(!await login(code));
    return winners[0];
  }
  const a=await compete(generateSync({secret})),b=await compete(codes[0]);
  const now=new Date();
  assert.ok(a.csrf!==b.csrf && a.deviceId!==b.deviceId);
  assert.ok(await store.appearance(a,'dark',now));
  assert.deepEqual((await authorize(store,b)).profile,{email:fields.email,theme:'dark'});
  const info=await securityInfo(store,a);
  assert.equal(info.devices.length,2);
  assert.equal(info.devices.filter(d=>d.current).length,1);
  assert.equal(info.remaining,7);
  assert.deepEqual(info.recent.map(e=>e.event),['Recovery code used']);
  assert.doesNotMatch(JSON.stringify(info),/csrf|password|encrypted|backup|loginDigest|private-agent|version/);
  for(const extra of [{deviceId:randomUUID()},{userId:identifier()},{version:a.version+1},{csrf:undefined},
    {issuedAt:+now+1},{issuedAt:+now-lifetimeMs}]) assert.ok(!await authorize(store,{...a,...extra},now));
  assert.ok(!await authorize(store,a,new Date(a.issuedAt+idleMs)));
  const record=await read();
  const device={id:randomUUID(),label:'test',started:now,lastSeen:now,version:record.version};
  const claim=()=>store.claim(record,{backup:digest(codes[1])},device);
  for(const state of ['disabled','migrating','restoring']) {
    await setState(state);
    assert.ok(!await store.address());
    assert.ok(!await read());
    assert.ok(!await claim());
    assert.ok(!await authorize(store,b));
    assert.ok(!await store.revokeAll(a,now));
  }
  await setState('active');
  assert.ok(await store.revoke(a,b.deviceId,now));
  assert.ok(!await authorize(store,b));
  assert.ok(!await securityInfo(store,b));
  assert.ok(!await store.appearance(b,'light',now));
  assert.ok(!await store.revoke(b,a.deviceId,now));
  assert.ok(!await store.revokeAll(b,now));
  for(let day=1;day<=7;day++) {
    const when=new Date(a.issuedAt+day*(idleMs-1000));
    assert.ok(await authorize(store,a,when));
    assert.equal(+(await securityInfo(store,a,when)).devices[0].lastSeen,+when);
  }
  assert.ok(!await authorize(store,a,new Date(a.issuedAt+lifetimeMs)));
  assert.ok(await store.revokeAll(a,new Date(a.issuedAt+lifetimeMs-1)));
  assert.ok(!await claim());
  assert.ok(!await authorize(store,a));
  const c=await login(codes[1]);
  assert.equal(c.version,a.version+1);
  assert.ok(!await store.revokeAll(a,now));
  assert.equal((await securityInfo(store,c)).remaining,6);

  const bucket=digest(randomUUID()),expires=new Date(Date.now()+600000);
  const counts=await Promise.all([store.count(bucket,expires),store.count(bucket,expires)]);
  assert.deepEqual(counts.sort(),[1,2]);
  assert.equal(await store.count(digest(randomUUID()),expires),1);

  const fresh=await read();
  let last;
  for(let index=1;index<=deviceLimit;index++) {
    const item={...device,version:fresh.version,id:randomUUID()};
    assert.ok(await store.claim(fresh,{step:fresh.mfa.step+index},item));
    last={...c,deviceId:item.id};
  }
  assert.ok(!await authorize(store,c));
  assert.equal((await securityInfo(store,last)).devices.length,deviceLimit);
}

export async function seedSqlOwner(db,fixture) {
  await db.batch(ownerSchema.map(sql=>db.prepare(sql)));
  return insertTestOwner(db,undefined,fixture);
}

export async function insertTestOwner(db,ownerId,fixture) {
  fixture??=await syntheticOwner(ownerId);
  const {id,fields:{email,passwordHash,loginDigest,mfa}}=fixture;
  await db.prepare(`INSERT INTO private_owner(slot,id,state,email,password_hash,login_digest,encrypted,step,backup,version)
    VALUES(1,?,'active',?,?,?,?,0,?,1)`).bind(id,email,passwordHash,loginDigest,mfa.encrypted,JSON.stringify(mfa.backup)).all();
  return fixture;
}

export async function exerciseSqlAccess(db) {
  const fixture=await seedSqlOwner(db);
  const store=sqlOwner(db);
  const state=value=>db.prepare('UPDATE private_owner SET state=?').bind(value).all();
  await exerciseAccess(store,fixture,state);
  const {credentials,codes,key,secret}=fixture;
  const login=code=>signIn(store,key,{...credentials,code},'Edge');
  const a=await login(codes[2]),b=await login(codes[3]);
  const handles=await Promise.all([store.bindSession(a),store.bindSession(a)]);
  assert.equal(handles.filter(Boolean).length,1);
  const handle=handles.find(Boolean),other=await store.bindSession(b);
  assert.ok(other && other!==handle);
  const saved=JSON.stringify((await db.prepare('SELECT * FROM private_owner').all()).results);
  for(const value of [handle,other,credentials.password,credentials.slug,key,secret,...codes]) assert.ok(!saved.includes(value));
  const resumed=await sqlOwner(db).resume(handle);
  assert.ok(resumed.actor.csrf===a.csrf && resumed.actor.deviceId===a.deviceId);
  const info=JSON.stringify(await securityInfo(store,a));
  for(const value of [a.csrf,b.csrf,digest(handle),digest(other)]) assert.ok(!info.includes(value));
  assert.ok(!await store.resume(newSlug()));
  assert.ok(!await store.resume(handle,new Date(a.issuedAt+idleMs)));
  await state('restoring');
  assert.ok(!await store.resume(handle));
  await state('active');
  assert.ok(await store.revoke(a,b.deviceId,new Date()));
  assert.ok(!await store.resume(other));
  assert.ok(!await store.bindSession(b));
  assert.ok(await store.revokeAll(a,new Date()));
  assert.ok(!await store.resume(handle));
}
