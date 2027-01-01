import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomBytes,randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { mkdtemp,readFile,rm,writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buffer } from 'node:stream/consumers';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { ObjectId } from 'mongodb';
import { unzipSync } from 'fflate';
import { readConfig } from '../dist/config.js';
import { configureStorage,requireBackends,localStore } from '../dist/storage.js';
import { transferMedia } from '../dist/mediaMigration.js';
import { retryRemovals } from '../dist/uploads.js';
import { fixture,hasDatabase } from './fixture.mjs';

const key=()=>randomBytes(32).toString('hex');
const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=','base64');
const primary={kind:'s3',name:'store-main',bucket:'private-example',region:'us-east-1',accessKeyId:key(),
  secretAccessKey:key(),forcePathStyle:true,allowUploads:true,quotaMiB:1};
const secondary={kind:'r2',name:'store-backup',account:randomBytes(16).toString('hex'),bucket:'private-example',
  accessKeyId:key(),secretAccessKey:key(),quotaMiB:2};
const database={skip:!hasDatabase};

async function settings(t){
  const dir=await mkdtemp(join(tmpdir(),'vcms-storage-'));
  t.after(()=>rm(dir,{recursive:true,force:true,maxRetries:3}));
  const env={NODE_ENV:'production',MONGODB_URI:'mongodb://localhost',SESSION_SECRET:key(),MFA_KEY:key(),
    APP_ORIGIN:'https://editor.example.org',PUBLIC_ORIGIN:'https://reader.example.org',
    STORAGE_CONNECTIONS_FILE:join(dir,'storage-connections.json'),STORAGE_DRIVER:primary.name};
  const save=items=>writeFile(env.STORAGE_CONNECTIONS_FILE,JSON.stringify(items),{mode:0o600});
  return {env,save};
}

test('named storage validates secret files and binds locations independently of rotating keys',async t=>{
  const {env,save}=await settings(t);
  assert.throws(()=>readConfig(env),/connections file/);
  for(const change of [{name:'__proto__'},{name:'local'},{bucket:'../a'},{quotaMiB:0},{quotaMiB:1.5},
    {secretAccessKey:''},{kind:'local'},{endpoint:'https://user@example.org/'},{endpoint:'https://example.org/path'},
    {endpoint:'https://example.org/?private=1'},{allowUploads:false},{unknown:true}]){
    await save([{...primary,...change}]);
    assert.throws(()=>readConfig(env),e=>!e.message.includes(primary.secretAccessKey) && !e.message.includes(env.STORAGE_CONNECTIONS_FILE));
  }
  await save([primary,primary]);
  assert.throws(()=>readConfig(env),/connections file/);
  await save([{...primary,endpoint:'http://127.0.0.1:3000'}]);
  assert.throws(()=>readConfig({...env,INSTALL_PROFILE:'cloud'}));
  await save([primary,secondary]);
  const config=readConfig({...env,INSTALL_PROFILE:'cloud'});
  assert.throws(()=>readConfig({...env,INSTALL_PROFILE:'cloud',CLAMAV_DISABLED:'true'}));
  assert.throws(()=>readConfig({...env,STORAGE_DRIVER:secondary.name}));
  assert.equal(configureStorage(config)[config.driver].connection.name,primary.name);
  assert.equal(configureStorage(config)[config.connections[1].backend].connection.kind,'r2');
  await save([{...primary,quotaMiB:4,accessKeyId:key(),secretAccessKey:key()}]);
  assert.equal(readConfig(env).driver,config.driver);
  await save([{...primary,bucket:'different'}]);
  assert.notEqual(readConfig(env).driver,config.driver);
});

// Minimal signed S3 transport on loopback, with real Range reads.
async function stores(t){
  const {env,save}=await settings(t);
  const objects=new Map(),requests=[];
  const server=createServer(async(req,res)=>{
    const path=req.url.split('?')[0];
    requests.push({method:req.method,path,conditional:req.headers['if-none-match']});
    if(!req.headers.authorization?.startsWith('AWS4-HMAC-SHA256 ')) return res.writeHead(403).end();
    if(req.method==='PUT'){
      const bytes=await buffer(req);
      if(req.headers['if-none-match']==='*' && objects.has(path)) return res.writeHead(412).end();
      objects.set(path,bytes);
      return res.end();
    }
    if(req.method==='DELETE'){objects.delete(path);return res.writeHead(204).end();}
    const bytes=objects.get(path);
    if(!bytes) return res.writeHead(404).end('<Error><Code>NoSuchKey</Code></Error>');
    if(!req.headers.range) return res.end(bytes);
    const [start,end]=req.headers.range.slice(6).split('-').map(Number);
    res.writeHead(206,{'Content-Range':`bytes ${start}-${end}/${bytes.length}`}).end(bytes.subarray(start,end+1));
  });
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  t.after(()=>{server.close();server.closeAllConnections();});
  const main={...primary,endpoint:`http://127.0.0.1:${server.address().port}`};
  await save([main,{...main,name:'store-alternate'},{...main,name:'store-old',allowUploads:false}]);
  const config=readConfig(env);
  return {env,main,save,config,storage:configureStorage(config),requests,objects};
}

async function library(f){
  const headers=await f.login();
  const ws=await f.collections.workspaces.findOne({});
  const base=`${f.origin}/api/v1/workspaces/${ws._id}/vaults`;
  const {id}=await (await fetch(base,{method:'POST',headers,body:JSON.stringify({name:randomUUID(),notes:[{path:'First.md',text:'Hi'}]})})).json();
  const url=`${base}/${id}`;
  const get=async path=>(await fetch(url+path,{headers})).json();
  const upload=(revision,connection='',body=png)=>fetch(`${url}/media?revision=${revision}&name=${randomUUID()}.png`+
    (connection?'&connection='+connection:''),{method:'POST',headers:{...headers,'Content-Type':'application/octet-stream'},body});
  return {get,headers,id,url,upload};
}

test('private connection picker enforces per-store and total quotas, pinning, Range and cleanup',database,async t=>{
  const {config,storage,objects,save,main,env}=await stores(t);
  let scans=0;
  const f=await fixture(t,{storage,driver:config.driver,accountMediaBytes:1024**2+png.length,scan:async()=>{scans++;return true;}});
  const first=await library(f),other=await library(f);
  for(const target of ['local','store-old','store-unknown','__proto__'])
    assert.equal((await first.upload(1,target)).status,403);
  assert.equal((await first.upload(1,config.driver)).status,400);
  const data=Buffer.alloc(1024**2);
  png.copy(data);
  const result=await first.upload(1,'',data);
  assert.equal(result.status,201);
  const {file}=await result.json();
  assert.equal((await other.upload(1)).status,413);
  assert.equal(scans,1);
  assert.equal((await other.upload(1,'store-alternate')).status,201);
  assert.equal((await other.upload(2,'store-alternate')).status,413);
  assert.equal(scans,2);
  const overview=await first.get('/media');
  assert.equal(overview.used,data.length+png.length);
  assert.equal(overview.locations[file.id],primary.name);
  assert.equal(overview.connections.find(c=>c.selected).used,data.length);
  assert.equal(overview.connections.find(c=>c.name==='store-old').writable,false);
  const visible=JSON.stringify([overview,await first.get(''),file]);
  for(const secret of [primary.secretAccessKey,primary.accessKeyId,main.endpoint,primary.bucket,config.driver])
    assert.ok(!visible.includes(secret));
  const path=`/private-example/store-main/vaultcms/${first.id}/${file.id}`;
  assert.ok(objects.has(path));
  const range=await fetch(`${first.url}/media/${file.id}`,{headers:{...first.headers,Range:'bytes=1-3'}});
  assert.equal(range.status,206);
  assert.deepEqual(Buffer.from(await range.arrayBuffer()),png.subarray(1,4));
  await save([{...main,bucket:'replacement'}]);
  await assert.rejects(requireBackends(f.collections,configureStorage(readConfig(env)),'disabled'));
  const vault=await f.collections.vaults.findOne({'media.id':file.id});
  const job={vaultId:vault._id,fileId:file.id,backend:config.driver,retryAt:new Date(0)};
  await f.collections.removals.insertOne({...job});
  await retryRemovals(f.collections,storage);
  assert.ok(objects.has(path));
  assert.equal((await fetch(`${first.url}/media/${file.id}?revision=2`,{method:'DELETE',headers:first.headers})).status,200);
  assert.ok(!objects.has(path));
  assert.equal(objects.size,1);
  assert.equal((await first.get('/media')).used,png.length);
  await f.collections.removals.insertOne(job);
  await assert.rejects(requireBackends(f.collections,{local:storage.local,[config.connections[1].backend]:storage[config.connections[1].backend]},'disabled'));
});

test('named storage stays private across reviewed exports and cannot bypass disabled uploads',database,async t=>{
  const {storage,config,objects,main}=await stores(t);
  const disabled=await fixture(t,{storage,driver:'disabled'});
  const restricted=await library(disabled);
  assert.equal((await restricted.upload(1,primary.name)).status,403);
  assert.ok((await restricted.get('/media')).connections.every(c=>!c.writable));
  assert.equal(objects.size,0);
  const f=await fixture(t,{storage,driver:config.driver});
  const {upload,get,url,headers}=await library(f);
  const {file}=await (await upload(1,'store-alternate')).json();
  const {file:privateFile}=await (await upload(2)).json();
  const {notes}=await get('');
  const preview=await fetch(url,{method:'PATCH',headers,body:JSON.stringify({action:'preview',revision:3,settings:{
    title:'Published',theme:'dusk',included:[notes[0].id],mediaIds:[file.id],
  }})});
  assert.equal(preview.status,200);
  const {revision}=await preview.json();
  const publish=approval=>fetch(url+'/publishing',{method:'POST',headers,body:JSON.stringify({kind:'zip',revision,approval})});
  const plan=await (await publish()).json();
  const result=await publish(plan.approval);
  assert.equal(result.status,200);
  const files=unzipSync(new Uint8Array(await result.arrayBuffer()));
  assert.deepEqual(Buffer.from(files[`media/${file.id}.png`]),png);
  const content=Buffer.concat([Buffer.from(JSON.stringify(plan)),...Object.values(files)]);
  for(const secret of [privateFile.id,privateFile.name,primary.name,'store-alternate',primary.bucket,main.endpoint,
    primary.accessKeyId,primary.secretAccessKey,...config.connections.map(c=>c.backend)])
    assert.ok(!content.includes(secret),'Unexpected private storage information');
});

test('offline transfer CLI verifies bytes before switching and preserves published media and original copies',database,async t=>{
  const {storage,config,env,objects,requests}=await stores(t);
  const f=await fixture(t,{storage});
  const {id,upload}=await library(f);
  const {file}=await (await upload(1)).json();
  const vaultId=new ObjectId(id);
  const live={title:'Live',media:[file],notes:[]};
  await f.collections.vaults.updateOne({_id:vaultId},{$set:{live,previewed:true,packageReview:{digest:'review'},gitReview:{digest:'review'}}});
  const other=new ObjectId();
  await f.collections.vaults.insertOne({_id:other,workspaceId:new ObjectId(),nameKey:'other',media:[{...file,backend:'local'}]});
  const run=async (confirmation,answer='TRANSFER')=>{
    const child=spawn(process.execPath,[fileURLToPath(new URL('../dist/transfer.js',import.meta.url)),'local',primary.name,
      ...(confirmation?['--confirm',confirmation]:[])],{env:{SystemRoot:process.env.SystemRoot,TEMP:tmpdir(),TMP:tmpdir(),...env,
        MONGODB_URI:process.env.TEST_MONGODB_URI,MONGODB_DATABASE:f.db.databaseName,MFA_KEY:f.mfaKey,LOCAL_STORAGE_PATH:f.mediaRoot}});
    let log='';
    child.stdout.on('data',chunk=>{
      log+=chunk;
      if(log.endsWith('Type TRANSFER: ')) child.stdin.end(answer+'\n');
    });
    child.stderr.on('data',chunk=>{log+=chunk;});
    const [status]=await once(child,'close');
    for(const secret of [primary.secretAccessKey,primary.accessKeyId,f.mfaKey,f.db.databaseName,f.mediaRoot,id,file.name,file.id,config.driver])
      assert.ok(!log.includes(secret),'Private transfer data in output');
    return {status,log};
  };
  const before=await f.collections.vaults.findOne({_id:vaultId});
  const dry=await run();
  assert.equal(dry.status,0,dry.log);
  const report=JSON.parse(dry.log);
  assert.equal(report.files,1);
  assert.equal(report.bytes,png.length);
  assert.equal((await run(report.confirmation,'NO')).status,1);
  assert.deepEqual(await f.collections.vaults.findOne({_id:vaultId}),before);
  assert.equal(objects.size,0);
  const done=await run(report.confirmation);
  assert.equal(done.status,0,done.log);
  assert.match(done.log,/"transferred": true/);
  assert.equal(requests.find(r=>r.method==='PUT').conditional,'*');
  const vault=await f.collections.vaults.findOne({_id:vaultId});
  assert.deepEqual(vault.live,before.live);
  assert.equal(vault.revision,before.revision+1);
  assert.ok(!vault.previewed && !vault.packageReview && !vault.gitReview);
  assert.equal(vault.media[0].backend,config.driver);
  assert.equal((await f.collections.vaults.findOne({_id:other})).media[0].backend,'local');
  const original=join(f.mediaRoot,'vaultcms',id,file.id);
  assert.deepEqual(await readFile(original),png);
  const url=`${f.publicOrigin}/api/v1/sites/${id}/media/${file.id}`;
  const response=await fetch(url,{headers:{Range:'bytes=1-3'}});
  assert.equal(response.status,206);
  assert.deepEqual(Buffer.from(await response.arrayBuffer()),png.subarray(1,4));
  const back=confirmation=>transferMedia(f.db,{...storage,local:localStore(f.mediaRoot)},f.ownerId,primary.name,'local',confirmation);
  const rollback=await back();
  assert.equal(rollback.reusable,1);
  await back(rollback.confirmation);
  assert.equal(objects.size,1);
  assert.equal((await f.collections.vaults.findOne({_id:vaultId})).media[0].backend,'local');
});

test('transfer rejects stale plans, active jobs, quota overflow, mismatched copies and corrupt readback',database,async t=>{
  const {storage,config,objects}=await stores(t);
  const f=await fixture(t);
  storage.local=localStore(f.mediaRoot);
  const {id,upload}=await library(f);
  const {file}=await (await upload(1)).json();
  const dest=storage[config.driver],path=`/private-example/store-main/vaultcms/${id}/${file.id}`;
  const migrate=confirmation=>transferMedia(f.db,storage,f.ownerId,'local',primary.name,confirmation);
  const {vaults,uploads,removals}=f.collections;
  const plan=await migrate();
  await uploads.insertOne({_id:f.ownerId,expires:new Date(Date.now()+60000)});
  await assert.rejects(migrate(),/finish uploads/);
  await uploads.deleteMany({});
  await removals.insertOne({backend:'local'});
  await assert.rejects(migrate(),/pending cleanup/);
  await removals.deleteMany({});
  dest.connection.quotaBytes=1;
  await assert.rejects(migrate(),/quota/);
  dest.connection.quotaBytes=1024**2;
  await vaults.updateOne({},{$inc:{revision:1}});
  await assert.rejects(migrate(plan.confirmation),/changed migration/);
  assert.equal(objects.size,0);
  const now=await migrate();
  const original=join(f.mediaRoot,'vaultcms',id,file.id);
  const different=Buffer.alloc(png.length);
  await writeFile(original,different);
  await assert.rejects(migrate(now.confirmation),/changed migration/);
  await writeFile(original,png);
  objects.set(path,different);
  await assert.rejects(migrate(),/different bytes/);
  objects.set(path,Buffer.concat([png,different]));
  await assert.rejects(migrate(),/recorded size/);
  objects.clear();
  const put=dest.put;
  dest.put=async(...args)=>{await put(...args);objects.set(path,different);};
  await assert.rejects(migrate(now.confirmation),/verification failed/);
  assert.equal((await vaults.findOne({})).media[0].backend,'local');
  assert.deepEqual(await readFile(original),png);
  objects.clear();
  dest.put=async(...args)=>{await put(...args);await vaults.updateOne({},{$inc:{revision:1}});};
  await assert.rejects(migrate(now.confirmation),/Vault changed/);
  assert.equal((await vaults.findOne({})).media[0].backend,'local');
  const resumed=await migrate();
  assert.equal(resumed.reusable,1);
  await migrate(resumed.confirmation);
  assert.equal((await vaults.findOne({})).media[0].backend,config.driver);
});

test('a failed second copy leaves both vaults on their source and a reviewed retry reuses the first',database,async t=>{
  const {storage,config,objects}=await stores(t);
  const f=await fixture(t);
  storage.local=localStore(f.mediaRoot);
  const a=await library(f),b=await library(f);
  for(const vault of [a,b]) assert.equal((await vault.upload(1)).status,201);
  const transfer=confirmation=>transferMedia(f.db,storage,f.ownerId,'local',primary.name,confirmation);
  const plan=await transfer();
  assert.equal(plan.vaults,2);
  const store=storage[config.driver];
  const put=store.put;
  store.put=async(...args)=>{
    if(objects.size) throw Error('Interrupted');
    return put(...args);
  };
  await assert.rejects(transfer(plan.confirmation),/Interrupted/);
  assert.equal(objects.size,1);
  assert.equal(await f.collections.vaults.countDocuments({'media.backend':'local',revision:2}),2);
  store.put=put;
  const resume=await transfer();
  assert.equal(resume.reusable,1);
  await assert.rejects(transfer(plan.confirmation),/changed migration/);
  await transfer(resume.confirmation);
  assert.equal(objects.size,2);
  assert.equal(await f.collections.vaults.countDocuments({'media.backend':config.driver,revision:3}),2);
  assert.equal((await transfer()).files,0);
});
