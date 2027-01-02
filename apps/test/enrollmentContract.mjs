import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { generateSync } from 'otplib';
import { digest } from '../api/dist/proof.js';
import { origin,publicOrigin,secret } from './editorContract.mjs';

export const configuration=()=>({origin,publicOrigin,mfaKey:secret(),sessionSecret:secret()});
export const ownerInput=()=>({email:'owner@example.org',password:randomUUID()});

export function setupRequests(send,token) {
  const get=(path='/setup',host=origin)=>send(host+path,{method:'GET'});
  const post=(action,data,headers={})=>send(origin+'/setup/'+action,{method:'POST',
    headers:{Origin:origin,'Content-Type':'application/json',...headers},body:JSON.stringify(data)});
  const claim=(value=token,headers)=>post('claim',{token:value},headers);
  const grant=async response=>{
    assert.equal(response.status,200);
    const cookie=response.headers.get('set-cookie');
    assert.ok(/^__Host-vaultcms\.setup=[\w-]{43}; Path=\/; HttpOnly; Secure; SameSite=Strict; Max-Age=\d+$/.test(cookie));
    const {secret,csrf,until,profile,uploads}=await response.json();
    assert.ok(until>Date.now() && until<=Date.now()+601000 && profile==='cloud' && uploads===false);
    const headers={Cookie:cookie.split(';')[0],'X-CSRF-Token':csrf};
    return {secret,headers,input:{...ownerInput(),code:generateSync({secret})}};
  };
  return {get,post,claim,grant};
}

export async function exerciseEnrollment(db,send,token) {
  const {get,claim,grant,post}=setupRequests(send,token);
  for(const path of ['/','/setup?x=1','/setup/','/api/v1/auth/me','/reader/index.html'])
    assert.equal((await get(path)).status,404);
  assert.equal((await get('/setup',publicOrigin)).status,404);
  const page=await get();
  assert.equal(page.status,200);
  assert.match(page.headers.get('content-security-policy'),/frame-ancestors 'none'/);
  assert.match(page.headers.get('cache-control'),/no-store/);
  assert.equal(page.headers.get('referrer-policy'),'no-referrer');
  assert.ok(!(await page.text()).includes(token));
  assert.equal((await claim(token,{Origin:publicOrigin})).status,403);
  assert.equal((await claim(secret())).status,403);
  const race=await Promise.all([claim(),claim()]);
  assert.deepEqual(race.map(r=>r.status).sort(),[200,404]);
  const {secret:factor,headers,input}=await grant(race.find(r=>r.ok));
  assert.equal((await get()).status,404);
  const {Cookie}=headers;
  const sensitive=[token,factor,headers['X-CSRF-Token'],Cookie.split('=')[1],input.password];
  const pending=JSON.stringify((await db.prepare('SELECT * FROM private_setup').all()).results);
  assert.ok(sensitive.every(value=>!pending.includes(value)));
  for(const h of [{},{Cookie},{...headers,Cookie:`${Cookie}; ${Cookie}`},{...headers,'X-CSRF-Token':secret()},
    {...headers,Origin:publicOrigin}]) assert.equal((await post('finish',input,h)).status,403);
  assert.equal((await post('finish',{...input,password:'short'},headers)).status,400);
  const finish=()=>post('finish',input,headers);
  const attempts=await Promise.all([finish(),finish()]);
  assert.deepEqual(attempts.map(r=>r.status).sort(),[201,403]);
  const created=attempts.find(r=>r.ok);
  assert.match(created.headers.get('set-cookie'),/^__Host-vaultcms\.setup=; .*Max-Age=0$/);
  const {address,codes}=await created.json();
  assert.ok(address.startsWith(origin+'/') && address.length===origin.length+44);
  const slug=address.slice(origin.length+1);
  assert.equal(new Set(codes).size,8);
  const [owner]=(await db.prepare('SELECT * FROM private_owner').all()).results;
  assert.ok(owner.login_digest===digest(slug) && owner.devices==='[]');
  assert.ok(owner.backup===JSON.stringify(codes.map(digest)));
  assert.ok([...sensitive,...codes,slug].every(value=>!JSON.stringify(owner).includes(value)));
  for(const table of ['private_workspaces','private_setup'])
    assert.equal((await db.prepare(`SELECT * FROM ${table}`).all()).results.length,0);
  assert.equal((await finish()).status,403);
  assert.equal((await claim()).status,404);
  return {id:owner.id,credentials:{email:input.email,password:input.password,slug},codes,secret:factor,enrollmentCode:input.code};
}
