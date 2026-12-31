import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { ObjectId } from 'mongodb';
import { generateSecret, generateSync } from 'otplib';
import { fixture, hasDatabase } from './fixture.mjs';
import { createAdmin, enroll, migrationReport, migrateAdmin, requireInstallation, recover, digest, unseal } from '../dist/owner.js';
import { validPassword } from '../dist/auth.js';

const key = () => randomBytes(32).toString('hex');
const origin = 'https://public.example.org';
const command = fileURLToPath(new URL('../dist/admin.js', import.meta.url));
function invoke(db, mfaKey, operation='create-admin') {
  const child = spawn(process.execPath, [command,operation], {
    env: { SystemRoot:process.env.SystemRoot, NODE_ENV:'production', MONGODB_URI: process.env.TEST_MONGODB_URI, MONGODB_DATABASE: db.databaseName,
      MFA_KEY: mfaKey, SESSION_SECRET: key(), APP_ORIGIN:'https://admin.example.org', PUBLIC_ORIGIN: origin, STORAGE_DRIVER:'local' },
  });
  let output = '';
  const password = randomUUID();
  child.stdout.on('data', data => {
    output += data;
    if (output.endsWith('Owner email: ')) child.stdin.write(`${randomUUID()}@example.org\n`);
    if (output.endsWith('characters): ') || output.endsWith('Repeat password: ')) child.stdin.write(password+'\n');
    if (output.endsWith('Six-digit code: ')) child.stdin.write(generateSync({secret: output.match(/setup key: (\w+)/)[1]})+'\n');
  });
  return new Promise((resolve, reject) => {
    child.once('error', reject);
    child.once('close', status => resolve({status,output,password}));
  });
}
test('concurrent create-admin processes activate exactly one owner; only the winner gets the slug', {skip:!hasDatabase,timeout:180000}, async t => {
  const {db,collections} = await fixture(t,{empty:true});
  const mfaKey = key();
  const runs = await Promise.all([invoke(db,mfaKey),invoke(db,mfaKey)]);
  assert.deepEqual(runs.map(r=>r.status).sort(), [0,1]);
  const urls = runs.map(r=>r.output).join('').match(/https:\/\/admin\.example\.org\/[\w-]{43}/g);
  assert.equal(urls?.length,1);
  const slug = new URL(urls[0]).pathname.slice(1);
  const owner = await collections.users.findOne({});
  assert.equal(owner.loginDigest,digest(slug));
  assert.ok(!JSON.stringify(owner).includes(slug));
  assert.equal(await collections.users.countDocuments(),1);
  await assert.rejects(requireInstallation(db,key()),/MFA_KEY/);
  assert.ok((await requireInstallation(db,mfaKey)).equals(owner._id));
  assert.equal((await invoke(db,mfaKey)).status,1);
});

test('password, authenticator and address recovery commands each invalidate prior sessions',
  {skip:!hasDatabase,timeout:120000},async t=>{
  const {db,collections,login,mfaKey,origin,credentials,secret,codes}=await fixture(t);
  for (const op of ['reset-password','reset-mfa','rotate-login-slug']) {
    const headers=await login();
    const result=await invoke(db,mfaKey,op);
    assert.equal(result.status,0);
    const owner=await collections.users.findOne({});
    assert.equal((await fetch(origin+'/api/v1/workspaces',{headers})).status,401);
    if(op==='reset-password'){
      assert.equal(await validPassword(credentials.password,owner.passwordHash),false);
      assert.equal(await validPassword(result.password,owner.passwordHash),true);
      credentials.password=result.password;
    } else if(op==='reset-mfa'){
      assert.ok(unseal(mfaKey,owner)!==secret);
      const replacements=result.output.match(/^[a-f0-9]{32}$/gm);
      assert.equal(replacements.length,8);
      assert.ok(!owner.mfa.backup.includes(digest(codes[0])));
      codes.splice(0,codes.length,...replacements);
    } else {
      assert.equal((await fetch(origin+'/'+credentials.slug)).status,404);
      credentials.slug=result.output.match(/admin\.example\.org\/([\w-]{43})/)[1];
      assert.equal((await fetch(origin+'/'+credentials.slug)).status,200);
    }
  }
  await login();
});

test('migration requires a current report and preserves quarantined users and live snapshots', {skip:!hasDatabase}, async t=>{
  const {db,collections:c}=await fixture(t,{empty:true});
  const id=new ObjectId(), other=new ObjectId(), workspaceId=new ObjectId(), mfaKey=key();
  await c.users.insertMany([{_id:id,email:'a@example.org'},{_id:other,email:'b@example.org',canvasCode:randomUUID()}]);
  await c.workspaces.insertOne({_id:workspaceId,ownerId:other,name:'Other'});
  const live={title:'Other site',notes:[]};
  await c.vaults.insertOne({workspaceId,publicSlug:'articles',live,canvasEditors:[{}],canvasDevices:[{}]});
  const secret=generateSecret();
  const {mfa}=enroll(mfaKey,id,secret,generateSync({secret}));
  await assert.rejects(createAdmin(db,id,'a@example.org',randomUUID(),mfa));
  const inspect=()=>migrationReport(db,id,origin);
  const dry=await inspect();
  assert.equal(dry.report.sites[0].address,origin+'/s/articles');
  assert.equal(dry.report.sites[0].status,'GOES OFFLINE');
  assert.equal(await c.users.countDocuments({owner:true}),0);
  await c.vaults.updateOne({},{$set:{revision:9}});
  const apply=hash=>migrateAdmin(db,id,origin,hash,randomUUID(),mfa);
  await assert.rejects(apply(dry.confirmation),/report changed/);
  await c.users.updateOne({_id:id},{$set:{owner:true,migrating:'interrupted'}});
  await assert.rejects(requireInstallation(db,mfaKey));
  await apply((await inspect()).confirmation);
  assert.equal(await c.users.countDocuments(),2);
  assert.deepEqual((await c.vaults.findOne({})).live,live);
  assert.ok((await c.workspaces.findOne({})).ownerId.equals(other));
  assert.equal((await c.vaults.findOne({})).canvasEditors,undefined);
  const user=await c.users.findOne({_id:id});
  await recover(db,user,{loginDigest:digest(randomUUID())});
  await assert.rejects(recover(db,user,{loginDigest:digest(randomUUID())}));
  await assert.rejects(inspect());
});
