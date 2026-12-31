// Run via stdin or --eval from /srv/apps in an isolated CI Compose project.
// Never emit sign-in material to the job log or include it in errors.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { request } from 'node:http';
import { buffer, json } from 'node:stream/consumers';
import { MongoClient, ObjectId } from 'mongodb';
import { generateSecret, generateSync } from 'otplib';
import { createAdmin, enroll } from './api/dist/owner.js';

const env=process.env;
assert.equal(env.APP_ORIGIN,'https://admin.example.org');
assert.equal(env.PUBLIC_ORIGIN,'https://read.example.org');
assert.equal(env.CLAMAV_DISABLED,'false');
assert.equal(env.STORAGE_DRIVER,'local');
assert.equal(env.NODE_ENV,'production');
if (process.getuid) assert.notEqual(process.getuid(),0);
assert.ok(!process.stdout.isTTY && !process.stdin.isTTY);

async function bootstrap() {
  const client=new MongoClient(env.MONGODB_URI,{serverSelectionTimeoutMS:10000});
  try {
    const db=client.db(env.MONGODB_DATABASE);
    assert.equal(await db.collection('users').countDocuments(),0);
    const id=new ObjectId(), secret=generateSecret();
    const {mfa,codes}=enroll(env.MFA_KEY,id,secret,generateSync({secret}));
    const email='owner@example.org',password=randomUUID();
    const slug=await createAdmin(db,id,email,password,mfa);
    process.stdout.write(JSON.stringify({email,password,slug,code:codes[0]}));
  } finally {
    await client.close();
  }
}

async function check() {
  const owner=await json(process.stdin);
  let cookie, csrf;
  function call(path,{method='GET',status=200,body,visitor=false,range}={}) {
    const binary=Buffer.isBuffer(body);
    const payload=body && (binary ? body : Buffer.from(JSON.stringify(body)));
    return new Promise((resolve,reject)=>{
      const req=request({hostname:'127.0.0.1',port:Number(env.PORT ?? 3001),path,method,signal:AbortSignal.timeout(60000),
        headers:{Host:visitor?'read.example.org':'admin.example.org','X-Forwarded-Proto':'https',
          ...(!visitor && {Origin:env.APP_ORIGIN,...(cookie && {Cookie:cookie}),...(csrf && {'X-CSRF-Token':csrf})}),
          ...(range && {Range:range}),
          ...(payload && {'Content-Length':payload.length,'Content-Type':binary?'application/octet-stream':'application/json'})}
      },async res=>{
        try {
          const data=await buffer(res);
          assert.equal(res.statusCode,status);
          if (!visitor && res.headers['set-cookie']) cookie=res.headers['set-cookie'][0].split(';')[0];
          resolve(res.headers['content-type']?.includes('application/json')?JSON.parse(data):data);
        } catch(error) {reject(error);}
      });
      req.on('error',reject);
      req.end(payload);
    });
  }
  for(const path of ['/health','/ready']){
    assert.equal((await fetch(`http://127.0.0.1:${env.INTERNAL_PORT ?? 3002}${path}`)).status,200);
    await call(path,{status:404});
  }
  await call('/',{status:404});
  await call('/'+owner.slug,{visitor:true,status:404});
  await call('/'+owner.slug);
  await call('/api/v1/auth/login',{method:'POST',body:owner,status:204});
  await call('/');
  csrf=(await call('/api/v1/auth/me')).csrf;
  const [{id:workspace}]=(await call('/api/v1/workspaces')).workspaces;
  const base=`/api/v1/workspaces/${workspace}/vaults`;
  const {id}=await call(base,{method:'POST',status:201,body:{name:'Private',notes:[]}});
  const media=`${base}/${id}/media`;
  const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=','base64');
  const {file}=await call(media+'?name=test.png&revision=1',{method:'POST',status:201,body:png});
  assert.deepEqual(await call(media+'/'+file.id,{range:'bytes=0-7',status:206}),png.subarray(0,8));
  await call(`/api/v1/sites/${id}/media/${file.id}`,{visitor:true,status:404});
  console.log('Compose owner, probes, scanned local upload, Range and publication boundary passed.');
}

try {
  if(env.VAULTCMS_CI==='bootstrap') await bootstrap();
  else if(env.VAULTCMS_CI==='check') await check();
  else throw Error();
} catch(error) {
  console.error('Compose verification failed.', error.name, error.code ?? '',
    error.code==='ERR_ASSERTION' && typeof error.actual==='number' ? `Received ${error.actual}` : '');
  process.exitCode=1;
}
