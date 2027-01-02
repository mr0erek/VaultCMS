import { fork } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes,randomUUID } from 'node:crypto';
import { fixture,hasDatabase } from './fixture.mjs';
import { readConfig } from '../dist/config.js';
import { requireBackends,configureStorage } from '../dist/storage.js';
import { scanFile } from '../dist/scanner.js';

const env={MONGODB_URI:'mongodb://localhost',SESSION_SECRET:randomUUID(),MFA_KEY:randomBytes(32).toString('hex'),
  APP_ORIGIN:'https://owner.example.org',PUBLIC_ORIGIN:'https://read.example.org'};
const max=256*1024**2;
const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64');
test('media defaults and ceilings, driver selection and explicit scan opt-out',()=>{
  const defaults=readConfig(env);
  assert.deepEqual([defaults.fileLimit,defaults.vaultLimit,defaults.countLimit,defaults.accountMediaBytes],
    [25*1024**2,250*1024**2,200,1024**3]);
  assert.equal(defaults.scanner.port,3310);
  assert.equal(readConfig({...env,CLAMAV_DISABLED:'true'}).scanner,undefined);
  for(const invalid of [{MEDIA_FILE_MIB:'257'},{VAULT_MEDIA_FILES:'1001'},{VAULT_MEDIA_MIB:'24'},
    {ACCOUNT_MEDIA_MIB:'249'},{VAULT_MEDIA_MIB:'10241'},{CLAMAV_DISABLED:'1'},{STORAGE_DRIVER:'s3'}])
    assert.throws(()=>readConfig({...env,...invalid}));
  assert.equal(readConfig({...env,MEDIA_FILE_MIB:'256',VAULT_MEDIA_MIB:'256'}).fileLimit,max);
  const s3=configureStorage(readConfig({...env,STORAGE_DRIVER:'s3',S3_ENDPOINT:'http://minio:9000',
    S3_FORCE_PATH_STYLE:'true',S3_BUCKET:'private',S3_REGION:'us-east-1',S3_ACCESS_KEY_ID:'fixture',S3_SECRET_ACCESS_KEY:randomUUID()}));
  assert.ok(s3.s3);
});

test('clamd INSTREAM frames a 256 MiB file and rejects FOUND, incomplete or unavailable scans',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'vcms-scan-'));
  const path=join(dir,'payload');
  let verdict='stream: OK\0',bytes;
  const server=createServer(socket=>{
    let pending=Buffer.alloc(0),command=false;
    bytes=0;
    socket.on('error',()=>{});
    socket.on('data',chunk=>{
      pending=Buffer.concat([pending,chunk]);
      if(!command){
        if(pending.length<10) return;
        assert.equal(pending.subarray(0,10).toString(),'zINSTREAM\0');
        pending=pending.subarray(10);
        command=true;
      }
      while(pending.length>=4){
        const n=pending.readUInt32BE();
        if(!n) return socket.end(verdict);
        assert.ok(n<=65536);
        if(pending.length<n+4)return;
        bytes+=n;
        pending=pending.subarray(4+n);
      }
    });
  });
  t.after(async()=>{server.close();await rm(dir,{recursive:true,force:true});});
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  const scan=scanFile({host:'127.0.0.1',port:server.address().port},max);
  await writeFile(path,Buffer.alloc(max));
  assert.equal(await scan(path),true);
  assert.equal(bytes,max);
  await writeFile(path,png);
  verdict='stream: Eicar-Test-Signature FOUND\0';
  assert.equal(await scan(path),false);
  for(verdict of ['stream: OK','stream: size exceeded ERROR\0','']) await assert.rejects(scan(path));
  server.close();
  await assert.rejects(scan(path));
});

// Opt in only with an isolated, authorized test daemon. This sends an
// antivirus test string to loopback; no production credentials are read.
const port=Number(process.env.TEST_CLAMD_PORT);
test('real clamd accepts a maximum-size upload and detects the EICAR test signature',
  {skip:!port||!hasDatabase,timeout:420000},async t=>{
    const scan=scanFile({host:'127.0.0.1',port},max);
    const f=await fixture(t,{fileLimit:max,vaultLimit:max,scan});
    const upload=await uploader(f);
    const body=Buffer.alloc(max);
    png.copy(body);
    assert.equal((await upload(body)).status,201);
    const path=join(f.mediaRoot,'test-signature');
    const eicar=['X5O!P%@AP[4\\PZX54(P^)7CC)7}', '$EICAR-STANDARD-ANTIVIRUS-TEST-FILE!','$H+H*'].join('');
    await writeFile(path,eicar);
    assert.equal(await scan(path),false);
  });

async function uploader(f){
  const headers=await f.login();
  const workspace=await f.collections.workspaces.findOne({});
  const base=f.origin+'/api/v1/workspaces/'+workspace._id+'/vaults';
  const {id}=await (await fetch(base,{method:'POST',headers,body:JSON.stringify({name:'Upload',notes:[]})})).json();
  return (body=png,revision=1)=>fetch(`${base}/${id}/media?revision=${revision}&name=${randomUUID()}.png`,
    {method:'POST',headers:{...headers,'Content-Type':'application/octet-stream'},body});
}
test('device revocation during scanning stops the upload before storing bytes',{skip:!hasDatabase},async t=>{
  const f=await fixture(t,{scan:async()=>{
    await f.collections.users.updateOne({},{$set:{devices:[]}});
    return true;
  }});
  const upload=await uploader(f);
  assert.equal((await upload()).status,401);
  assert.equal((await f.collections.vaults.findOne({})).revision,1);
  assert.equal(await f.collections.removals.countDocuments(),0);
  assert.equal(await f.collections.uploads.countDocuments(),0);
});

test('configured limits, stale worker, recorded storage and pending cleanup checks',{skip:!hasDatabase},async t=>{
  let steal=true;
  const f=await fixture(t,{countLimit:1,vaultLimit:png.length,fileLimit:png.length,scan:async()=>{
    if(steal) await f.collections.uploads.updateOne({},{$set:{lease:'replacement'}});
    return true;
  }});
  const upload=await uploader(f);
  assert.equal((await upload(Buffer.concat([png,Buffer.alloc(1)]))).status,413);
  assert.equal((await upload()).status,401);
  assert.equal((await f.collections.uploads.findOne({})).lease,'replacement');
  steal=false;
  await f.collections.uploads.deleteMany({});
  assert.equal((await upload()).status,201);
  assert.equal((await upload(png,2)).status,413);
  const storage={s3:{}};
  await assert.rejects(requireBackends(f.collections,storage,'s3'));
  storage.local={};
  await requireBackends(f.collections,storage,'s3');
  await f.collections.removals.insertOne({backend:'r2'});
  await assert.rejects(requireBackends(f.collections,storage,'s3'));
});

test('raising count above 200 supports Studio and Explorer; a lower limit preserves reads',
  {skip:!hasDatabase},async t=>{
    const f=await fixture(t,{countLimit:201});
    const headers=await f.login();
    const workspace=await f.collections.workspaces.findOne({});
    const base=f.origin+'/api/v1/workspaces/'+workspace._id+'/vaults';
    const call=(url,body,method='PATCH')=>fetch(url,{method,headers,body:JSON.stringify(body)});
    const {id}=await (await call(base,{name:'Gallery',notes:[{path:'Home.md',text:'Hello'}]},'POST')).json();
    const vault=base+'/'+id;
    const info=await (await fetch(vault,{headers})).json();
    assert.equal(info.storage.countLimit,201);
    const media=Array.from({length:202},(_,i)=>({name:`image-${i}.png`,id:randomUUID(),size:png.length,mime:'image/png',backend:'local'}));
    await f.collections.vaults.updateOne({},{$set:{media}});
    const settings={...info.settings,included:[info.notes[0].id],mediaIds:media.map(m=>m.id)};
    const preview=()=>call(vault,{action:'preview',revision:1,settings});
    assert.equal((await preview()).status,400);
    settings.mediaIds.pop();
    settings.unlistedMedia=settings.mediaIds.slice();
    assert.equal((await preview()).status,200);
    const draft=await (await fetch(vault,{headers})).json();
    assert.equal(draft.media.length,202);
    assert.equal(draft.settings.mediaIds.length,201);
    const move=await call(vault,{action:'organize',revision:2,command:{operation:'move',
      paths:media.map(m=>'Media/'+m.name),destination:'Pictures'}});
    assert.equal(move.status,200);
  });

test('killing a streaming process frees its renewed lease in one minute',{skip:!hasDatabase,timeout:150000},async t=>{
  const f=await fixture(t);
  const upload=await uploader(f);
  const directory=await mkdtemp(join(tmpdir(),'vcms-kill-'));
  const child=fork(new URL('upload-child.mjs',import.meta.url),[f.db.databaseName,String(f.ownerId)],{
    env:{SystemRoot:process.env.SystemRoot,TEST_MONGODB_URI:process.env.TEST_MONGODB_URI,TEMP:directory,TMP:directory,TMPDIR:directory},
  });
  t.after(async()=>{child.kill();await rm(directory,{recursive:true,force:true,maxRetries:3});});
  await once(child,'message',{signal:AbortSignal.timeout(40000)});
  const initial=await f.collections.uploads.findOne({});
  assert.equal((await upload()).status,429);
  await delay(18000);
  const renewed=await f.collections.uploads.findOne({});
  assert.ok(renewed.expires>initial.expires);
  const exit=once(child,'exit');
  child.kill('SIGKILL');
  await exit;
  await delay(61000);
  assert.equal((await upload()).status,201);
});
