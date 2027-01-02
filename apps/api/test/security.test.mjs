import assert from 'node:assert/strict';
import { test } from 'node:test';
import { randomUUID } from 'node:crypto';
import { readdir } from 'node:fs/promises';
import { ObjectId } from 'mongodb';
import { generateSync } from 'otplib';
import { fixture, hasDatabase } from './fixture.mjs';
import { recover, digest, newSlug } from '../dist/owner.js';

const dbTest={skip:!hasDatabase};
const api='/api/v1';
test('session required for every private method, gated assets, no signup or public admin',dbTest,async t=>{
  const {origin,publicOrigin,credentials,login,collections}=await fixture(t);
  const headers=await login();
  const w='/workspaces/'+(await collections.workspaces.findOne({}))._id;
  const v=w+'/vaults/'+new ObjectId();
  const id=randomUUID();
  const routes={
    GET:['/auth/me','/auth/security','/workspaces',w+'/releases',w+'/rss',w+'/vaults',v,
      ...['library','feed-choices','deployments','publishing','preview/1','history/'+id,'presets','canvas','canvas/history','media','media/'+id].map(p=>v+'/'+p)],
    POST:['/auth/logout-all','/workspaces',w+'/releases',w+'/vaults',v+'/presets',v+'/canvas/obsidian',v+'/media',
      v+'/publishing',v+'/publishing/refresh',v+'/github'],
    PATCH:['/auth/appearance',w+'/rss',v,v+'/favorite'],
    PUT:[v+'/library',v+'/canvas'],DELETE:['/auth/security/devices/'+id,v+'/media/'+id],
  };
  routes.HEAD=routes.GET;
  for(const [method,paths] of Object.entries(routes)) for (const path of paths) {
    const opts={method,headers:{Origin:origin,Range:'bytes=0-2'}};
    const res=await fetch(origin+api+path,opts);
    assert.equal(res.status,401,method+' '+path);
    assert.equal((await fetch(publicOrigin+api+path,opts)).status,['GET','HEAD'].includes(method)?404:405);
  }
  for (const method of ['GET','PUT','DELETE'])
    assert.equal((await fetch(origin+api+'/obsidian/canvas',{method,headers})).status,404);
  for(const path of ['register','forgot','complete','security/verify','security/mfa'])
    assert.equal((await fetch(origin+api+'/auth/'+path,{method:'POST',headers:{Origin:origin}})).status,404);
  for(const path of ['/health','/ready','/login','/admin','/index.html','/reader/index.html?preview=x','/']){
    for(const host of [origin,publicOrigin]) assert.equal((await fetch(host+path)).status,404);
  }
  assert.equal((await fetch(publicOrigin+'/'+credentials.slug)).status,404);
  assert.equal((await fetch(origin+'/',{headers})).status,200);
  const assets=await readdir(new URL('../../web/dist/assets/',import.meta.url));
  assert.ok(assets.some(a=>a.includes('worker')));
  for(const name of assets){
    for(const host of [origin,publicOrigin]) assert.equal((await fetch(host+'/assets/'+name)).status,404);
    assert.equal((await fetch(origin+'/assets/'+name,{headers,method:'HEAD'})).status,200);
  }
  const other=new ObjectId();
  await collections.workspaces.insertOne({_id:other,ownerId:new ObjectId(),nameKey:'old'});
  const {insertedId}=await collections.vaults.insertOne({workspaceId:other,publicSlug:'old',live:{
    title:'Quarantined',design:{discovery:'sitemap',rss:true},notes:[],media:[{id}]}});
  assert.equal((await fetch(origin+api+'/workspaces/'+other+'/vaults',{headers})).status,404);
  for(const path of ['/s/old','/s/old/rss.xml','/s/old/sitemap.xml',api+'/sites/'+insertedId,api+'/sites/'+insertedId+'/media/'+id])
    assert.equal((await fetch(publicOrigin+path)).status,404);
});

test('invalid addresses have a separate IP budget; valid login requires MFA and prevents replay',dbTest,async t=>{
  const {origin,collections,credentials,secret,codes}=await fixture(t);
  const url=origin+api+'/auth/login';
  const post=body=>fetch(url,{method:'POST',headers:{Origin:origin,'Content-Type':'application/json'},body:JSON.stringify(body)});
  for(const slug of [null,'','bad',undefined,...Array.from({length:32},()=>newSlug())]){
    const res=await post({...credentials,slug,code:codes[0]});
    assert.equal(res.status,404);
    assert.equal(await res.text(),'Not Found');
    assert.equal(res.headers.get('retry-after'),null);
  }
  assert.equal(await collections.limits.countDocuments(),1);
  const page=await fetch(origin+'/'+credentials.slug);
  assert.equal(page.headers.get('referrer-policy'),'no-referrer');
  assert.equal(page.headers.get('cache-control'),'no-store');
  const html=await page.text();
  assert.ok(html.includes('Owner sign-in')&&!html.includes(credentials.slug)&&!html.includes('/assets/'));
  assert.equal((await post(credentials)).status,401);
  await collections.users.updateOne({},{$set:{'mfa.step':0}});
  for (const code of [generateSync({secret}),codes[0]]) {
    const res=await post({...credentials,code});
    assert.equal(res.status,204);
    const cookie=res.headers.get('set-cookie');
    for(const part of ['__Host-','Path=/','Secure','HttpOnly','SameSite=Strict']) assert.ok(cookie.includes(part));
    assert.doesNotMatch(cookie,/Domain=/i);
    assert.equal((await post({...credentials,code})).status,401);
  }
  for(let i=0;i<8;i++) await post(credentials);
  assert.equal((await post(credentials)).status,429);
  assert.ok(!JSON.stringify(await collections.limits.find().toArray()).includes(credentials.email));
});

test('CSRF, device revocation, absolute expiry, stale logout, logout-all and CLI rotation',dbTest,async t=>{
  const {origin,login,db,collections,credentials}=await fixture(t);
  const call=(path,headers,method='GET')=>fetch(origin+api+path,{headers,method});
  const first=await login(), second=await login();
  const logout='/auth/logout';
  assert.equal((await call(logout,{...first,Origin:'https://other.example'},'POST')).status,403);
  assert.equal((await call(logout,{...first,'X-CSRF-Token':'wrong'},'POST')).status,403);
  const info=await (await call('/auth/security',first)).json();
  const other=info.devices.find(d=>!d.current);
  assert.equal((await call('/auth/security/devices/'+other.id,first,'DELETE')).status,204);
  assert.equal((await call('/auth/me',second)).status,401);
  const sessions=db.collection('sessions');
  for(const entry of await sessions.find().toArray()){
    const session={...JSON.parse(entry.session),issuedAt:Date.now()-8*86400000};
    await sessions.updateOne({_id:entry._id},{$set:{session:JSON.stringify(session)}});
  }
  assert.equal((await call('/workspaces',first)).status,401);
  for(const Cookie of [first.Cookie,'']){
    const res=await call(logout,{Origin:origin,Cookie},'POST');
    assert.equal(res.status,204);
    assert.match(res.headers.get('set-cookie'),/Expires=.*1970/);
  }
  const a=await login(), b=await login();
  assert.equal((await call(logout+'-all',a,'POST')).status,204);
  for(const h of [a,b]) assert.equal((await call('/workspaces',h)).status,401);
  const active=await login();
  const slug=newSlug();
  await recover(db,await collections.users.findOne({}),{loginDigest:digest(slug)});
  assert.equal((await call('/workspaces',active)).status,401);
  assert.equal((await fetch(origin+'/'+credentials.slug)).status,404);
  assert.equal((await fetch(origin+'/'+slug)).status,200);
  await collections.users.updateOne({},{$set:{disabled:true}});
  assert.equal((await fetch(origin+'/'+slug)).status,404);
});
