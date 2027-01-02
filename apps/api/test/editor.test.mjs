import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { sqlite } from './sqlite.mjs';
import { sqlEditor } from '../dist/sqlEditor.js';
import { sqlOwner } from '../dist/sqlOwner.js';
import { exerciseEditor,origin,prepareEditor,publicOrigin,secret } from '../../test/editorContract.mjs';

async function setup(t) {
  const db=sqlite(t),account=await prepareEditor(db);
  const options={db,origin,publicOrigin,mfaKey:account.key,sessionSecret:secret(),
    loginHtml:await readFile(new URL('../login.html',import.meta.url),'utf8'),
    asset:async()=>new Response('Private workspace')};
  const run=sqlEditor(options);
  const send=(url,init)=>run(new Request(url,init),'loopback');
  const login=(code=account.codes[0])=>send(origin+'/api/v1/auth/login',{method:'POST',
    headers:{Origin:origin,'Content-Type':'application/json'},body:JSON.stringify({...account.credentials,code})});
  return {db,account,options,send,login};
}

test('SQL editor: authenticated Fetch commands, private previews and revocation during a draft save',async t=>{
  const {db,account,send}=await setup(t);
  await exerciseEditor(db,account,send);
});

test('SQL editor: disabled owners, delayed request bodies and failed bindings cannot commit changes',async t=>{
  const {db,send,login,account}=await setup(t);
  const {connection}=db;
  const devices=()=>JSON.parse(connection.prepare('SELECT devices FROM private_owner').get().devices);
  connection.exec(`CREATE TRIGGER stop_bind BEFORE UPDATE OF devices ON private_owner
    WHEN json_type(NEW.devices,'$[0].session') IS NOT NULL BEGIN SELECT RAISE(ABORT,'test failure'); END;`);
  const failed=await login();
  assert.equal(failed.status,500);
  assert.ok(!failed.headers.has('set-cookie'));
  assert.deepEqual(await failed.json(),{error:'Private editor unavailable.'});
  assert.equal(devices().length,0);
  connection.exec('DROP TRIGGER stop_bind');
  assert.equal((await login()).status,401);
  const ok=await login(account.codes[1]);
  assert.equal(ok.status,204);
  const cookie=ok.headers.get('set-cookie').split(';')[0];
  const {actor}=await sqlOwner(db).resume(cookie.split('=')[1]);
  const headers={Cookie:cookie,'X-CSRF-Token':actor.csrf,Origin:origin,'Content-Type':'application/json'};
  const url=origin+'/api/v1/workspaces';
  const workspaces=async()=>await (await send(url,{headers})).json();
  const before=await workspaces();
  const delayed=callback=>send(url,{method:'POST',headers,duplex:'half',body:new ReadableStream({
    async pull(controller) {
      await callback();
      controller.enqueue(new TextEncoder().encode('{"name":"Interrupted"}'));
      controller.close();
    },
  },{highWaterMark:0})});
  const disable=()=>connection.exec("UPDATE private_owner SET state='disabled'");
  assert.equal((await delayed(disable)).status,401);
  connection.exec("UPDATE private_owner SET state='active'");
  assert.deepEqual(await workspaces(),before);
  assert.equal((await delayed(()=>sqlOwner(db).revokeAll(actor,new Date()))).status,401);
  assert.equal(connection.prepare('SELECT count(*) AS n FROM private_workspaces').get().n,1);
  assert.equal(devices().length,0);
});

test('SQL editor: rate limits survive new handlers and block MFA consumption',async t=>{
  const {db,options,account,login,send}=await setup(t);
  assert.throws(()=>sqlEditor({...options,publicOrigin:origin}));
  assert.throws(()=>sqlEditor({...options,origin:'http://editor.example.org'}));
  assert.throws(()=>sqlEditor({...options,sessionSecret:options.mfaKey}));
  assert.equal((await send(origin+'/'+account.credentials.slug,{headers:{Host:'reader.example.net'}})).status,404);
  const before=db.connection.prepare('SELECT backup FROM private_owner').get().backup;
  // Freeze the window across the boundary check; send malformed codes so
  // no time-sensitive authenticator value is needed.
  t.mock.timers.enable({apis:['Date'],now:Date.now()});
  for(let i=0;i<12;i++) assert.equal((await login('')).status,401);
  const request=()=>new Request(origin+'/api/v1/auth/login',{method:'POST',
    headers:{Origin:origin,'Content-Type':'application/json'},
    body:JSON.stringify({...account.credentials,code:account.codes[0]})});
  const blocked=await sqlEditor(options)(request(),'another-client');
  assert.equal(blocked.status,429);
  assert.ok(Number(blocked.headers.get('retry-after'))>0);
  assert.ok(db.connection.prepare('SELECT backup FROM private_owner').get().backup===before);
  t.mock.timers.tick(15*60000);
  assert.equal((await sqlEditor(options)(request(),'another-client')).status,204);
});
