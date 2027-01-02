import assert from 'node:assert/strict';
import { test } from 'node:test';
import { sqlite } from './sqlite.mjs';
import { bindBucket } from '../../test/bucketFixture.mjs';
import { exerciseEditor,origin,prepareEditor,publicOrigin,secret } from '../../test/editorContract.mjs';
import { mediaWorkspace } from '../../test/mediaContract.mjs';
import { pixel,scanFixture } from '../../test/scanFixture.mjs';
import { exerciseAttachments } from '../../test/workerMediaContract.mjs';
import { marker } from '../dist/privateBucket.js';
import { fingerprint,maxUpload,scanAddress } from '../dist/scanProtocol.js';
import { sqlCatalog } from '../dist/sqlCatalog.js';
import { sqlEditor } from '../dist/sqlEditor.js';
import { sqlNotes } from '../dist/sqlNotes.js';
import { sqlOwner } from '../dist/sqlOwner.js';

function memoryBucket() {
  const objects=new Map();
  return {
    objects,
    async list(){return {objects:[...objects.keys()]};},
    async head(key) {
      const bytes=objects.get(key);
      return bytes?{size:bytes.length,checksums:{sha256:await crypto.subtle.digest('SHA-256',bytes)}}:null;
    },
    async get(key,{range}) {
      const bytes=objects.get(key);
      if(!bytes) return null;
      const data=range?bytes.slice(range.offset,range.offset+range.length):bytes;
      return {...await this.head(key),range,body:new Response(data).body};
    },
    async put(key,bytes,options) {
      assert.equal(options.onlyIf.etagDoesNotMatch,'*');
      assert.equal(options.sha256,await fingerprint(bytes));
      if(objects.has(key)) return null;
      objects.set(key,new Uint8Array(bytes));
      return this.head(key);
    },
    async delete(key){objects.delete(key);},
  };
}

async function fixture(t) {
  const db=sqlite(t),account=await prepareEditor(db);
  const scanner=await scanFixture(),bucket=memoryBucket();
  t.after(()=>scanner.close());
  await bindBucket(db,bucket);
  const media={bucket,scanner};
  const config={db,origin,publicOrigin,mfaKey:account.key,sessionSecret:secret(),media,loginHtml:'',asset:async()=>new Response()};
  const send=(url,init)=>sqlEditor(config)(new Request(url,init),'loopback');
  return {db,account,send,media,scanner,bucket};
}

async function authenticated(t) {
  const f=await fixture(t);
  const {db,send,account}=f;
  const login=await send(origin+'/api/v1/auth/login',{method:'POST',headers:{Origin:origin,'Content-Type':'application/json'},
    body:JSON.stringify({...account.credentials,code:account.codes[0]})});
  assert.equal(login.status,204);
  const cookie=login.headers.get('set-cookie').split(';')[0];
  const {actor}=await sqlOwner(db).resume(cookie.split('=')[1]);
  const headers={Origin:origin,Cookie:cookie,'X-CSRF-Token':actor.csrf};
  const {key}=await mediaWorkspace(sqlCatalog(db),account.id);
  const url=`${origin}/api/v1/workspaces/${key.workspaceId}/vaults/${key.vaultId}/media`;
  const upload=(extra={},revision=1,name='chart.png')=>send(`${url}?revision=${revision}&name=${name}`,{
    method:'POST',body:pixel,headers:{...headers,'Content-Type':'application/octet-stream','Content-Length':String(pixel.length),...extra}});
  const get=id=>send(url+'/'+id,{headers});
  const remove=id=>send(url+'/'+id+'?revision=2',{method:'DELETE',headers});
  const pending=()=>db.connection.prepare('SELECT count(*) AS n FROM private_removals').get().n;
  const due=()=>db.connection.exec('UPDATE private_removals SET retry_at=1');
  const revoke=()=>sqlOwner(db).revokeAll(actor,new Date());
  return {...f,key,upload,get,remove,pending,due,revoke,read:()=>sqlNotes(db).readMedia(key)};
}

test('SQL media: authenticated uploads, private ranges, approval expiry and live deletion protection',async t=>{
  const {db,account,send,bucket}=await fixture(t);
  await exerciseEditor(db,account,send,exerciseAttachments);
  assert.deepEqual([...bucket.objects.keys()],[marker]);
});

test('SQL media: size, quotas, contention and failed scan receipts block object writes',async t=>{
  const {db,account,media,bucket,scanner,upload,read,pending}=await authenticated(t);
  for(const [length,status] of [['',400],['3',400],['300',400],[String(maxUpload+1),413]])
    assert.equal((await upload({'Content-Length':length})).status,status);
  assert.equal((await upload({'Content-Encoding':'gzip'})).status,400);
  const uploads=sqlNotes(db).uploads(account.id);
  const lease=await uploads.acquire();
  const busy=await upload();
  assert.equal(busy.status,429);
  assert.equal(busy.headers.get('retry-after'),'5');
  await uploads.release(lease.token);
  const other=await mediaWorkspace(sqlCatalog(db),account.id,'Second');
  const usage=db.connection.prepare('UPDATE private_note_heads SET media_usage=? WHERE workspace=?');
  usage.run(JSON.stringify({s3:1024**3}),other.key.workspaceId);
  assert.equal((await upload()).status,413);
  usage.run('{}',other.key.workspaceId);
  media.scanner=undefined;
  assert.equal((await upload()).status,503);
  for(const bad of [()=>new Response(null,{status:204}),()=>new Response(null,{status:204,headers:{
    'X-Media-Type':'image/png','X-Scanned-SHA256':secret()}}),()=>Response.redirect(publicOrigin),()=>{throw Error('offline');}]) {
    let forwarded;
    media.scanner={async fetch(request){forwarded=request;return bad();}};
    assert.equal((await upload()).status,503);
    assert.equal(forwarded.url,scanAddress);
    assert.equal(forwarded.redirect,'manual');
    assert.deepEqual([...forwarded.headers.keys()].sort(),['content-length','content-type','x-media-type']);
  }
  assert.equal(scanner.attempts(),0);
  assert.equal(bucket.objects.size,1);
  assert.equal(pending(),0);
  assert.equal((await read()).revision,1);
});

test('SQL media: swapped bindings and damaged objects cannot serve private bytes',async t=>{
  const {db,bucket,media,upload,get,remove,read,revoke}=await authenticated(t);
  const {file}=await (await upload()).json();
  const other=memoryBucket();
  await assert.rejects(bindBucket(db,other));
  other.objects.set(marker,Buffer.alloc(32));
  media.bucket=other;
  assert.equal((await get(file.id)).status,503);
  assert.equal((await remove(file.id)).status,503);
  assert.equal((await upload({},2,'more.png')).status,503);
  assert.equal((await read()).revision,2);
  media.bucket=bucket;
  const key=[...bucket.objects.keys()].find(k=>k!==marker);
  bucket.objects.get(key)[0]^=1;
  assert.equal((await get(file.id)).status,503);
  bucket.objects.set(key,pixel);
  const original=bucket.get.bind(bucket);
  bucket.get=async(...args)=>{await revoke();return original(...args);};
  assert.equal((await get(file.id)).status,401);
});

test('SQL media: revocation or lease loss during scanning stops the write; revocation after R2 queues cleanup',async t=>{
  for(const stage of ['scan','lease','put']) {
    const {db,media,bucket,scanner,upload,read,pending,revoke}=await authenticated(t);
    const put=bucket.put.bind(bucket);
    if(stage==='put') bucket.put=async(...args)=>{const stored=await put(...args);await revoke();return stored;};
    else media.scanner={async fetch(request) {
      const response=await scanner.fetch(request);
      if(stage==='scan') await revoke();
      else db.connection.exec("UPDATE private_uploads SET token='replacement'");
      return response;
    }};
    assert.equal((await upload()).status,401);
    assert.equal((await read()).revision,1);
    assert.equal(bucket.objects.size,stage==='put'?2:1);
    assert.equal(pending(),stage==='put'?1:0);
    if(stage==='lease') assert.equal(db.connection.prepare('SELECT token FROM private_uploads').get().token,'replacement');
  }
});

test('SQL media: retries remove orphaned bytes and preserve linked files after uncertain writes',async t=>{
  const {db,bucket,upload,remove,read,pending,due}=await authenticated(t);
  const original=bucket.put.bind(bucket);
  bucket.put=async(...args)=>{await original(...args);throw Error('Lost object response');};
  assert.equal((await upload()).status,503);
  assert.equal(pending(),1);
  assert.equal((await read()).revision,1);
  const orphan=[...bucket.objects.keys()].find(k=>k!==marker);
  bucket.put=original;
  due();
  // Lose the D1 acknowledgement after the new generation is committed.
  const batch=db.batch.bind(db);
  db.batch=async statements=>{
    const results=await batch(statements);
    if(results.some(row=>row.results[0]?.generation && !row.results[0]?.body)) throw Error('Lost SQL response');
    return results;
  };
  assert.equal((await upload()).status,500);
  db.batch=batch;
  const {media:[file]}=await read();
  assert.ok(!bucket.objects.has(orphan));
  assert.equal(pending(),1);
  due();
  assert.equal((await upload({},2,'other.png')).status,201);
  assert.equal(pending(),0);
  assert.equal(bucket.objects.size,3);
  assert.equal((await remove(file.id)).status,409);
});

test('SQL media: concurrent edits during R2 writes win without retaining the rejected upload',async t=>{
  const {db,key,bucket,upload,read,pending}=await authenticated(t);
  const put=bucket.put.bind(bucket);
  bucket.put=async(...args)=>{
    const result=await put(...args);
    await sqlNotes(db).rename(key,1,'Another tab');
    return result;
  };
  assert.equal((await upload()).status,409);
  const draft=await read();
  assert.equal(draft.revision,2);
  assert.equal(draft.media?.length??0,0);
  assert.equal(pending(),0);
  assert.equal(bucket.objects.size,1);
});

test('SQL media: failed removal retries after metadata deletion',async t=>{
  const {bucket,upload,remove,get,pending,due}=await authenticated(t);
  const {file}=await (await upload()).json();
  const original=bucket.delete.bind(bucket);
  bucket.delete=async()=>{throw Error('Bucket temporarily unavailable');};
  assert.equal((await remove(file.id)).status,200);
  assert.equal((await get(file.id)).status,404);
  assert.equal(pending(),1);
  assert.equal(bucket.objects.size,2);
  bucket.delete=original;
  due();
  assert.equal((await upload({},3)).status,201);
  assert.equal(pending(),0);
  assert.equal(bucket.objects.size,2);
});
