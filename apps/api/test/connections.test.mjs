import assert from 'node:assert/strict';
import { randomBytes,randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { mkdtemp,rm,writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buffer } from 'node:stream/consumers';
import { test } from 'node:test';
import { readConfig } from '../dist/config.js';
import { configureStorage,requireBackends } from '../dist/storage.js';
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
