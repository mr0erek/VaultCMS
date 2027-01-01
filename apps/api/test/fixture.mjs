import { randomUUID, randomBytes } from 'node:crypto';
import { generateSecret, generateSync } from 'otplib';
import { createAdmin, enroll } from '../dist/owner.js';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import MongoStore from 'connect-mongo';
import { MongoClient, ObjectId } from 'mongodb';
import { createApp, SESSION_LIFETIME } from '../dist/app.js';
import { openCollections } from '../dist/db.js';
import { localStore } from '../dist/storage.js';

// Never load the API .env or accept cloud credentials in the automated suites.
const uri = process.env.TEST_MONGODB_URI?.trim();
export const hasDatabase = Boolean(uri);
if (process.env.CI && !uri) throw Error('CI must supply TEST_MONGODB_URI for integration tests.');
if (uri && !/^mongodb:\/\/(?:127\.0\.0\.1|localhost|\[::1\])(?::\d{1,5})?\/?$/.test(uri)) {
  throw Error('Use a disposable loopback MongoDB instance for TEST_MONGODB_URI.');
}

export async function fixture(t, { empty = false, ...options } = {}) {
  if (!uri) throw Error('Set TEST_MONGODB_URI to a disposable loopback MongoDB instance.');
  const client = new MongoClient(uri, { serverSelectionTimeoutMS: 30000 });
  const db = client.db(`vaultcms_test_${randomUUID().replaceAll('-', '')}`);
  const server = createServer();
  const mediaRoot = await mkdtemp(join(tmpdir(), 'vaultcms-test-'));
  let connected = false;
  t.after(async () => {
    if (server.listening) {
      // Drain responses, including pending session writes, before dropping the DB.
      await new Promise((resolve, reject) => server.close((err) => err ? reject(err) : resolve()));
    }
    try {
      if (connected) await db.dropDatabase();
    } finally {
      await client.close();
      await rm(mediaRoot, { recursive: true, force: true, maxRetries: 3 });
    }
  });
  await client.connect();
  connected = true;
  if(empty) return {db,collections:await openCollections(db)};
  const mfaKey=randomBytes(32).toString('hex');
  const ownerId=new ObjectId(), secret=generateSecret();
  const {mfa,codes}=enroll(mfaKey,ownerId,secret,generateSync({secret}));
  const email='owner@example.com', password=randomUUID();
  const slug=await createAdmin(db,ownerId,email,password,mfa);
  const collections = await openCollections(db);
  const credentials={email,password,slug};
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const origin = `http://127.0.0.1:${server.address().port}`;
  const publicOrigin=options.publicOrigin??`http://localhost:${server.address().port}`;
  const app = createApp({
    fileLimit:25*1024**2,vaultLimit:250*1024**2,countLimit:200,accountMediaBytes:1024**3,driver:'local',
    production: false, proxyHops: 1, publicOrigin, scan:async()=>true, ...options, origin, collections, mfaKey,
    storage: { local: localStore(mediaRoot), ...options.storage },
    sessionStore: MongoStore.create({ client, dbName: db.databaseName, ttl: SESSION_LIFETIME }),
    sessionSecret: randomUUID(),
  });
  server.on('request', (req,res)=>{
    req.headers['x-forwarded-proto']='https';
    app(req,res);
  });
  const login=async (code=codes.pop())=>{
    const headers={Origin:origin,'Content-Type':'application/json'};
    const res=await fetch(origin+'/api/v1/auth/login',{method:'POST',headers,body:JSON.stringify({...credentials,code})});
    if(res.status!==204) throw Error('Login failed: '+res.status);
    headers.Cookie=res.headers.get('set-cookie').split(';')[0];
    const me=await fetch(origin+'/api/v1/auth/me',{headers});
    headers['X-CSRF-Token']=(await me.json()).csrf;
    return headers;
  };
  return { db, collections, mediaRoot, origin, publicOrigin, ownerId, credentials, secret, codes, login, mfaKey };
}
