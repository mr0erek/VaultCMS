// Production entry point behind a disposable HTTPS proxy. All connections
// stay on loopback. The fixture validates the database URI before we use it.
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { request } from 'node:http';
import { createServer as https } from 'node:https';
import { connect, createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer as tls } from 'node:tls';
import { fileURLToPath } from 'node:url';
import { fixture } from '../api/test/fixture.mjs';

const loop='127.0.0.1';
async function listen(server) {
  server.listen(0,loop);
  await once(server,'listening');
  return server.address().port;
}

export async function managedEditor(t,{enroll=false}={}) {
  const f=await fixture(t,{empty:enroll});
  const folder=await mkdtemp(join(tmpdir(),'vaultcms-tls-'));
  t.after(()=>rm(folder,{recursive:true,force:true,maxRetries:3}));
  const cert=join(folder,'cert.pem'),key=join(folder,'key.pem');
  const gitSSL='C:\\Program Files\\Git\\usr\\bin\\openssl.exe';
  const openssl=process.platform==='win32' && existsSync(gitSSL)?gitSSL:'openssl';
  execFileSync(openssl,['req','-x509','-newkey','rsa:2048','-nodes','-days','1','-subj','/CN=localhost',
    '-addext','subjectAltName=IP:127.0.0.1,DNS:editor.localhost,DNS:reader.localhost','-keyout',key,'-out',cert],
    {stdio:'ignore',windowsHide:true});
  const pem={cert:await readFile(cert),key:await readFile(key)};
  // Terminate a verified database TLS connection without changing the
  // shared test mongod or weakening the driver's verification settings.
  const mongo=new URL(process.env.TEST_MONGODB_URI.trim());
  const tunnel=tls(pem,client=>{
    const db=connect(Number(mongo.port||27017),mongo.hostname.replace(/^\[|\]$/g,''));
    client.on('error',()=>db.destroy()).on('close',()=>db.destroy());
    db.on('error',()=>client.destroy()).on('close',()=>client.destroy());
    client.pipe(db).pipe(client);
  });
  const dbPort=await listen(tunnel);
  t.after(()=>tunnel.close());
  const admin=randomBytes(32).toString('hex'),reader=randomBytes(32).toString('hex');
  const proxy=https(pem,(req,res)=>{
    const host=req.headers.host;
    if(host!==adminHost && host!==readerHost) return res.writeHead(421).end();
    const upstream=request({host:loop,port:web,path:req.url,method:req.method,headers:{
      ...req.headers,'x-forwarded-proto':'https','x-forwarded-for':req.socket.remoteAddress,
      'x-vaultcms-ingress':host===adminHost?admin:reader,
    }},response=>{
      res.writeHead(response.statusCode,response.headers);
      response.pipe(res);
    });
    upstream.on('error',()=>res.destroy());
    req.pipe(upstream);
  });
  const port=await listen(proxy);
  t.after(()=>proxy.close());
  const adminHost=`editor.localhost:${port}`,readerHost=`reader.localhost:${port}`;
  const origin='https://'+adminHost,publicOrigin='https://'+readerHost;
  const a=createServer(),b=createServer();
  const web=await listen(a),internal=await listen(b);
  a.close();b.close();
  const env={SystemRoot:process.env.SystemRoot,NODE_ENV:'production',INSTALL_PROFILE:'cloud',
    MANAGED_HOST:'render',RENDER_SERVICE_TYPE:'pserv',TRUST_PROXY_HOPS:'1',HOST:loop,PORT:web,INTERNAL_PORT:internal,
    MONGODB_URI:`mongodb://${loop}:${dbPort}/?tls=true`,MONGODB_DATABASE:f.db.databaseName,NODE_EXTRA_CA_CERTS:cert,
    MFA_KEY:f.mfaKey??randomBytes(32).toString('hex'),SESSION_SECRET:randomBytes(32).toString('hex'),ADMIN_INGRESS_KEY:admin,PUBLIC_INGRESS_KEY:reader,
    APP_ORIGIN:origin,PUBLIC_ORIGIN:publicOrigin};
  const sensitive=[admin,reader,env.MONGODB_URI,env.MONGODB_DATABASE,env.SESSION_SECRET,env.MFA_KEY,'Private-test-document'];
  let log='',stop;
  async function launch(script,options={}) {
    const child=spawn(process.execPath,[fileURLToPath(new URL('../api/dist/'+script,import.meta.url))],{env:{...env,...options}});
    for(const stream of [child.stdout,child.stderr]) stream.on('data',chunk=>{log+=chunk;});
    const closed=once(child,'close');
    stop=async()=>{child.kill();await closed;};
    await Promise.race([once(child.stdout,'data'),closed.then(()=>{throw Error('Managed service failed to start');})]);
  }
  t.after(async()=>{
    await stop?.();
    for(const value of sensitive) assert.ok(!log.includes(value),'Private value in process output');
  });
  async function startEditor() {
    await stop?.();
    await launch('server.js');
    assert.equal((await fetch(`http://${loop}:${internal}/ready`)).status,200);
    assert.equal((await fetch(`http://${loop}:${web}/ready`)).status,404);
  }
  if(enroll) {
    const token=randomBytes(32).toString('hex');
    sensitive.push(token);
    await launch('setup.js',{OWNER_SETUP_TOKEN:token,OWNER_SETUP_EXPIRES:new Date(Date.now()+900000).toISOString()});
    return {origin,publicOrigin,token,sensitive,startEditor};
  }
  sensitive.push(f.credentials.slug,f.credentials.password);
  await startEditor();
  return {origin,publicOrigin,credentials:f.credentials,code:f.codes.pop()};
}
