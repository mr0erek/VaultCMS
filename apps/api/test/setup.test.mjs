import assert from 'node:assert/strict';
import { randomBytes,randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { test } from 'node:test';
import { generateSync } from 'otplib';
import { ownerSetup, setupConfig } from '../dist/ownerSetup.js';
import { digest, requireInstallation } from '../dist/owner.js';
import { start } from '../dist/runtime.js';
import { fixture,hasDatabase } from './fixture.mjs';

const key=()=>randomBytes(32).toString('hex');
const database={skip:!hasDatabase};
const settings=()=>({NODE_ENV:'production',TRUST_PROXY_HOPS:'1',MONGODB_URI:'mongodb://127.0.0.1',
  MFA_KEY:key(),SESSION_SECRET:key(),APP_ORIGIN:'https://editor.example.org',PUBLIC_ORIGIN:'https://reader.example.org',
  OWNER_SETUP_TOKEN:key(),OWNER_SETUP_EXPIRES:new Date(Date.now()+1200000).toISOString()});

test('browser enrollment requires a short, independent authorization and HTTPS proxy',()=>{
  const env=settings();
  for(const change of [{NODE_ENV:'test'},{TRUST_PROXY_HOPS:'0'},{TRUST_PROXY_HOPS:'2'},{OWNER_SETUP_TOKEN:undefined},
    {OWNER_SETUP_TOKEN:env.SESSION_SECRET},{OWNER_SETUP_TOKEN:env.MFA_KEY},{OWNER_SETUP_TOKEN:'short'},
    {OWNER_SETUP_EXPIRES:undefined},{OWNER_SETUP_EXPIRES:new Date(Date.now()-1).toISOString()},
    {OWNER_SETUP_EXPIRES:new Date(Date.now()+3600000).toISOString()}])
    assert.throws(()=>setupConfig({...env,...change}));
  const options=setupConfig(env);
  assert.ok(!JSON.stringify(options).includes(env.OWNER_SETUP_TOKEN));
});

test('the regular editor refuses temporary setup secrets before connecting to a database',async t=>{
  const previous=process.env;
  t.after(()=>{process.env=previous;});
  process.env={OWNER_SETUP_TOKEN:key()};
  await assert.rejects(start(),/Remove temporary owner setup/);
});

async function setup(t) {
  const {db}=await fixture(t,{empty:true});
  const server=createServer();
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  t.after(()=>{server.close();server.closeAllConnections();});
  const address=`127.0.0.1:${server.address().port}`;
  const origin=`https://${address}`;
  const env={...settings(),APP_ORIGIN:origin};
  const config=setupConfig(env);
  const app=await ownerSetup(db,config);
  server.on('request',app);
  const headers={'X-Forwarded-Proto':'https','X-Forwarded-For':'127.0.0.1',Origin:origin,'Content-Type':'application/json'};
  const get=(path,extra)=>fetch('http://'+address+path,{headers:{...headers,...extra}});
  const post=(action,data,extra)=>fetch('http://'+address+'/setup/'+action,{method:'POST',headers:{...headers,...extra},body:JSON.stringify(data)});
  const claim=(token=env.OWNER_SETUP_TOKEN,extra)=>post('claim',{token},extra);
  return {db,env,origin,config,get,post,claim};
}

test('one owner claim survives races and restart; enrollment binds cookie, CSRF and MFA without creating a login session',database,async t=>{
  const {db,env,origin,config,get,post,claim}=await setup(t);
  const page=await get('/setup');
  assert.equal(page.status,200);
  assert.equal(page.headers.get('cache-control'),'no-store');
  assert.equal(page.headers.get('referrer-policy'),'no-referrer');
  assert.match(page.headers.get('content-security-policy'),/frame-ancestors 'none'/);
  assert.ok(!(await page.text()).includes(env.OWNER_SETUP_TOKEN));
  for(const path of ['/','/setup?token=ignored','/setup/','/api/v1/workspaces','/reader/index.html','/api/v1/auth/register'])
    assert.equal((await get(path)).status,404);
  for(const change of [{'X-Forwarded-Proto':'http'},{'X-Forwarded-For':'127.0.0.1, 192.0.2.1'},{Forwarded:'proto=https'}])
    assert.equal((await get('/setup',change)).status,404);
  assert.equal((await claim(undefined,{Origin:env.PUBLIC_ORIGIN})).status,403);
  assert.equal((await claim(undefined,{'Content-Type':'text/plain'})).status,403);
  assert.equal((await claim(key())).status,403);
  const results=await Promise.all([claim(),claim()]);
  assert.equal(results.filter(result=>result.ok).length,1);
  const granted=results.find(result=>result.ok);
  const cookie=granted.headers.get('set-cookie');
  assert.match(cookie,/^__Host-vaultcms\.setup=.*HttpOnly; Secure; SameSite=Strict/);
  const {secret,csrf}=await granted.json();
  assert.equal((await get('/setup')).status,404);
  await assert.rejects(ownerSetup(db,config),/unavailable/);
  const Cookie=cookie.split(';')[0];
  const headers={Cookie,'X-CSRF-Token':csrf};
  const input={email:'owner@example.com',password:randomUUID(),code:generateSync({secret})};
  for(const extra of [{},{Cookie},{...headers,Cookie:Cookie+'; '+Cookie},{...headers,'X-CSRF-Token':key()},
    {...headers,Origin:env.PUBLIC_ORIGIN}]) assert.equal((await post('finish',input,extra)).status,403);
  assert.equal((await post('finish',{...input,password:'test'},headers)).status,400);
  assert.equal((await db.collection('users').countDocuments()),0);
  const attempts=await Promise.all([post('finish',input,headers),post('finish',input,headers)]);
  assert.equal(attempts.filter(r=>r.status===201).length,1);
  const {address,codes}=await attempts.find(r=>r.ok).json();
  assert.ok(address.startsWith(origin+'/'));
  assert.equal(new Set(codes).size,8);
  const owner=await db.collection('users').findOne({});
  assert.equal(owner.loginDigest,digest(address.slice(origin.length+1)));
  assert.deepEqual(owner.mfa.backup,codes.map(digest));
  assert.ok(owner._id.equals(await requireInstallation(db,env.MFA_KEY)));
  const persisted=JSON.stringify([owner,await db.collection('ownerSetupAttempts').findOne({})]);
  for(const sensitive of [env.OWNER_SETUP_TOKEN,input.password,secret,csrf,address.slice(origin.length+1),...codes])
    assert.ok(!persisted.includes(sensitive),'Enrollment secret persisted in plaintext');
  for(const name of ['sessions','workspaces']) assert.equal(await db.collection(name).countDocuments(),0);
  assert.equal((await post('finish',input,headers)).status,404);
  await assert.rejects(ownerSetup(db,setupConfig(settings())),/not empty/);
});

test('invalid claims have a database budget; repeated MFA errors close setup',database,async t=>{
  const {db,claim,config}=await setup(t);
  for(let i=0;i<20;i++) assert.equal((await claim(key())).status,403);
  assert.equal((await claim()).status,429);
  await assert.rejects(ownerSetup(db,config),/unavailable/);
  const other=await setup(t);
  const granted=await other.claim();
  const {csrf,secret}=await granted.json();
  const codes=new Set([-30,0,30].map(delta=>generateSync({secret,epoch:Math.floor(Date.now()/1000)+delta})));
  const code=['111111','222222','333333','444444'].find(value=>!codes.has(value));
  const headers={Cookie:granted.headers.get('set-cookie').split(';')[0],'X-CSRF-Token':csrf};
  const finish=()=>other.post('finish',{email:'owner@example.com',password:randomUUID(),code},headers);
  for(let i=0;i<4;i++) assert.equal((await finish()).status,422);
  assert.equal((await finish()).status,429);
  assert.equal((await finish()).status,404);
  assert.equal(await other.db.collection('users').countDocuments(),0);
});

test('setup refuses existing or orphaned content, including data added after a claim',database,async t=>{
  const {db,claim,config,post}=await setup(t);
  const granted=await claim();
  const {secret,csrf}=await granted.json();
  await db.collection('vaults').insertOne({name:'retained'});
  await assert.rejects(ownerSetup(db,config),/not empty/);
  const response=await post('finish',{email:'owner@example.com',password:randomUUID(),code:generateSync({secret})},
    {Cookie:granted.headers.get('set-cookie').split(';')[0],'X-CSRF-Token':csrf});
  assert.equal(response.status,503);
  assert.equal(await db.collection('users').countDocuments(),0);
  assert.equal(await db.collection('vaults').countDocuments(),1);
});
