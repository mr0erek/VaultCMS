import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { parse } from 'yaml';
import { readConfig } from '../dist/config.js';
import { fixture,hasDatabase } from './fixture.mjs';

const key=()=>randomBytes(32).toString('hex');
const settings={APP_ORIGIN:'https://editor.example.org',PUBLIC_ORIGIN:'https://site.example.org',
  MONGODB_URI:'mongodb+srv://cluster.example.org/',MONGODB_DATABASE:'example',
  SESSION_SECRET:key(),MFA_KEY:key(),ADMIN_INGRESS_KEY:key(),PUBLIC_INGRESS_KEY:key()};
const template=name=>readFile(new URL('../../../ops/managed/'+name,import.meta.url),'utf8');

test('managed proxy binds separate key files and replaces forwarding headers on both hosts',async()=>{
  const proxy=await template('proxy.conf');
  assert.match(proxy,/access_log off;/);
  assert.match(proxy,/error_log \/dev\/null;/);
  assert.doesNotMatch(proxy,/proxy_add_x_forwarded_for|listen 80\b|[a-f0-9]{64}/);
  const [,fallback,editor,reader]=proxy.split(/^server \{/m);
  assert.match(fallback,/ssl_reject_handshake on;/);
  for(const [block,host,role] of [[editor,'editor.example.org','admin'],[reader,'reader.example.org','public']]){
    for(const line of [`server_name ${host};`,`if ($ssl_server_name != ${host})`,`if ($http_host != ${host})`,
      `proxy_set_header Host ${host};`,`include /run/vaultcms/${role}-header.conf;`,
      'proxy_set_header X-Forwarded-For $remote_addr;','proxy_set_header X-Forwarded-Proto https;',
      'proxy_set_header X-Forwarded-Host "";','proxy_set_header Forwarded "";','proxy_pass http://127.0.0.1:13001;'])
      assert.ok(block.includes(line),line);
    assert.equal(block.match(/-header\.conf;/g)?.length,1);
  }
  assert.match(reader,/proxy_set_header Cookie "";/);
});

test('managed templates isolate ingress and keep credentials out of provider configuration',async()=>{
  const {services:[service],previews}=parse(await template('render.yaml'));
  assert.equal(previews.generation,'off');
  assert.equal(service.type,'pserv');
  assert.equal(service.runtime,'image');
  assert.match(service.image.url,/@sha256:[a-f0-9]{64}$/);
  const render=Object.fromEntries(service.envVars.filter(v=>v.value).map(v=>[v.key,v.value]));
  assert.deepEqual(service.envVars.filter(v=>v.sync===false).map(v=>v.key).sort(),Object.keys(settings).sort());
  const railway=await template('railway.ts');
  assert.ok(railway.includes(service.image.url));
  assert.doesNotMatch(railway,/domains:|autoUpdates:/);
  for(const name of Object.keys(settings)) assert.ok(railway.includes(`'${name}'`));
  const variables=Object.fromEntries([...railway.matchAll(/^\s+([A-Z_]+): '([^']+)',$/gm)].map(m=>[m[1],m[2]]));
  for(const env of [{...settings,...render,RENDER_SERVICE_TYPE:'pserv'},
    {...settings,...variables,RAILWAY_SERVICE_ID:'example'}]){
    const config=readConfig(env);
    assert.equal(config.profile,'cloud');
    assert.equal(config.driver,'disabled');
    assert.equal(config.host,env.MANAGED_HOST==='render'?'0.0.0.0':'::');
    assert.deepEqual(config.ingress,{admin:settings.ADMIN_INGRESS_KEY,reader:settings.PUBLIC_INGRESS_KEY});
    for(const change of [
      {PUBLIC_INGRESS_KEY:undefined},{ADMIN_INGRESS_KEY:settings.MFA_KEY},{PUBLIC_INGRESS_KEY:settings.ADMIN_INGRESS_KEY},
      {TRUST_PROXY_HOPS:'2'},{MANAGED_HOST:undefined},{INSTALL_PROFILE:'self-hosted'},
      {NODE_ENV:undefined},{NODE_ENV:'test'},{RAILWAY_TCP_PROXY_DOMAIN:'example.proxy.rlwy.net'},{RAILWAY_TCP_PROXY_PORT:'10000'},
      {RENDER_EXTERNAL_URL:'https://example.onrender.com'},{RAILWAY_PUBLIC_DOMAIN:'example.up.railway.app'},
      {RENDER_SERVICE_TYPE:'web'},{MONGODB_URI:'mongodb://localhost/'},{NODE_TLS_REJECT_UNAUTHORIZED:'0'},
      {MONGODB_URI:settings.MONGODB_URI+'?tls=false'},
      {MONGODB_URI:settings.MONGODB_URI+'?tlsAllowInvalidHostnames=true'},
      {MONGODB_URI:settings.MONGODB_URI+'?tlsAllowInvalidCertificates=true'},
      {MONGODB_URI:settings.MONGODB_URI+'?tlsInsecure=true'},
      {S3_ENDPOINT:'http://objects.example.org',S3_REGION:'test',S3_ACCESS_KEY_ID:key(),S3_SECRET_ACCESS_KEY:key(),S3_BUCKET:'test'},
    ]) assert.throws(()=>readConfig({...env,...change}),error=>error instanceof Error &&
      !Object.values(settings).some(value=>error.message.includes(value)));
  }
});

test('managed ingress authenticates the host before login, sessions and reader routes',{skip:!hasDatabase},async t=>{
  const ingress={admin:key(),reader:key()};
  const f=await fixture(t,{ingress});
  const proxy={'X-VaultCMS-Ingress':ingress.admin,'X-Forwarded-For':'192.0.2.3'};
  const login=f.origin+'/'+f.credentials.slug;
  for(const headers of [{}, {...proxy,'X-VaultCMS-Ingress':ingress.reader},
    {...proxy,'X-Forwarded-For':'192.0.2.3, 192.0.2.4'}, {...proxy,Forwarded:'proto=https'},
    {...proxy,'X-Forwarded-Host':'example.org'}]) {
    const denied=await fetch(login,{headers});
    assert.equal(denied.status,404);
    assert.equal(denied.headers.get('set-cookie'),null);
    assert.equal(await denied.text(),'');
  }
  assert.equal((await fetch(login,{headers:proxy})).status,200);
  const url=f.origin+'/api/v1/auth/login';
  const headers={...proxy,Origin:f.origin,'Content-Type':'application/json'};
  const body=JSON.stringify({...f.credentials,code:f.codes.pop()});
  const response=await fetch(url,{method:'POST',headers,body});
  assert.equal(response.status,204);
  const Cookie=response.headers.get('set-cookie').split(';')[0];
  const me=f.origin+'/api/v1/auth/me';
  assert.equal((await fetch(me,{headers:{Cookie}})).status,404);
  const account=await fetch(me,{headers:{Cookie,...proxy}});
  assert.equal(account.status,200);
  assert.ok(!(await account.text()).includes(ingress.admin));
  const reader=f.publicOrigin+'/reader/index.html';
  assert.equal((await fetch(reader,{headers:proxy})).status,404);
  const publicHeaders={...proxy,'X-VaultCMS-Ingress':ingress.reader};
  assert.equal((await fetch(reader,{headers:publicHeaders})).status,200);
  assert.equal((await fetch(f.publicOrigin+'/api/v1/auth/me',{headers:{...publicHeaders,Cookie}})).status,404);
});
