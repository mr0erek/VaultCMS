import assert from 'node:assert/strict';
import { test } from 'node:test';
import { once } from 'node:events';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { createServer } from 'node:net';
import { request } from 'node:http';
import { fileURLToPath } from 'node:url';
import { cp, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buffer } from 'node:stream/consumers';
import { BSON } from 'mongodb';
import { fixture,hasDatabase } from './fixture.mjs';
import { readConfig } from '../dist/config.js';

const loop='127.0.0.1';
const localConfig={NODE_ENV:'development',MONGODB_URI:'mongodb://127.0.0.1',MFA_KEY:'b'.repeat(64),
  SESSION_SECRET:randomUUID(),APP_ORIGIN:'https://admin.localhost:3001',PUBLIC_ORIGIN:'https://read.localhost:3001'};
test('development requires separate local TLS names and a loopback listener',()=>{
  assert.equal(readConfig(localConfig).host,loop);
  for(const bad of [{HOST:'0.0.0.0'},{TRUST_PROXY_HOPS:1},{PUBLIC_ORIGIN:'https://read.example.org:3001'},
    {APP_ORIGIN:'http://admin.localhost:3001'},{NODE_ENV:'production',DEV_KEY:'key'}])
    assert.throws(()=>readConfig({...localConfig,...bad}));
});

async function port(){
  const server=createServer().listen(0,loop);
  await once(server,'listening');
  const result=server.address().port;
  await new Promise(resolve=>server.close(resolve));
  return result;
}

test('restore a quiescent BSON and media copy into an isolated production process with private probes',
  {skip:!hasDatabase,timeout:120000},async t=>{
    const source=await fixture(t);
    const headers=await source.login();
    const w=await source.collections.workspaces.findOne({});
    const path='/api/v1/workspaces/'+w._id+'/vaults';
    const {id}=await (await fetch(source.origin+path,{method:'POST',headers,
      body:JSON.stringify({name:'Restore',notes:[{path:'Secret.md',text:'Private'}]})})).json();
    const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=','base64');
    const url=source.origin+path+'/'+id+'/media?revision=1&name=restore.png';
    const {file}=await (await fetch(url,{headers:{...headers,'Content-Type':'application/octet-stream'},method:'POST',body:png})).json();
    const {db}=await fixture(t,{empty:true});
    const root=await mkdtemp(join(tmpdir(),'vcms-restore-'));
    t.after(()=>rm(root,{recursive:true,force:true,maxRetries:3}));
    for(const {name} of await source.db.listCollections().toArray()){
      const docs=await source.db.collection(name).find().toArray();
      if(docs.length) await db.collection(name).insertMany(docs.map(d=>BSON.deserialize(BSON.serialize(d))));
    }
    await cp(source.mediaRoot,root,{recursive:true});
    const web=await port(),internal=await port();
    const env={SystemRoot:process.env.SystemRoot,NODE_ENV:'production',APP_ORIGIN:'https://admin.example.org',
      PUBLIC_ORIGIN:'https://read.example.org',TRUST_PROXY_HOPS:'1',HOST:loop,PORT:String(web),INTERNAL_PORT:String(internal),
      SESSION_SECRET:randomUUID(),MFA_KEY:source.mfaKey,CLAMAV_DISABLED:'true',LOCAL_STORAGE_PATH:root,
      MONGODB_URI:process.env.TEST_MONGODB_URI,MONGODB_DATABASE:db.databaseName};
    const child=spawn(process.execPath,[fileURLToPath(new URL('../dist/server.js',import.meta.url))],{env});
    let log='';
    child.stderr.on('data',d=>{log+=d;});
    t.after(()=>child.kill());
    await Promise.race([once(child.stdout,'data'),once(child,'exit').then(()=>{throw Error('Server exited before listening');})]);
    assert.match(log,/WARNING: CLAMAV_DISABLED/);
    for(const probe of ['/health','/ready']) assert.equal((await fetch(`http://${loop}:${internal}${probe}`)).status,200);
    const call=(url,{host=env.APP_ORIGIN,body,cookie,range}={})=>new Promise((resolve,reject)=>{
      const req=request({host:loop,port:web,path:url,method:body?'POST':'GET',headers:{Host:new URL(host).host,
        Origin:env.APP_ORIGIN,'X-Forwarded-Proto':'https',...(cookie&&{Cookie:cookie}),...(range&&{Range:range}),
        ...(body&&{'Content-Type':'application/json'})}},async res=>{
        resolve({status:res.statusCode,bytes:await buffer(res),cookie:res.headers['set-cookie']?.[0].split(';')[0]});
      });
      req.once('error',reject);
      req.end(body&&JSON.stringify(body));
    });
    assert.equal((await call('/ready')).status,404);
    assert.equal((await call('/',{cookie:headers.Cookie})).status,404);
    const login=await call('/api/v1/auth/login',{body:{...source.credentials,code:source.codes.pop()}});
    assert.equal(login.status,204);
    const result=await call(path+'/'+id+'/media/'+file.id,{cookie:login.cookie,range:'bytes=0-7'});
    assert.equal(result.status,206);
    assert.deepEqual(result.bytes,png.subarray(0,8));
    assert.equal((await call('/api/v1/sites/'+id,{host:env.PUBLIC_ORIGIN})).status,404);
    assert.ok(!log.includes(source.credentials.slug));
    child.kill();
    await once(child,'exit');
  });
