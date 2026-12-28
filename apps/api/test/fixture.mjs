import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import MongoStore from 'connect-mongo';
import express from 'express';
import { MongoClient } from 'mongodb';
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

export async function fixture(t, { web = false, ...options } = {}) {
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
  const collections = await openCollections(db);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const origin = `http://127.0.0.1:${server.address().port}`;
  const app = createApp({
    production: false, proxyHops: 0, ...options, origin, collections,
    storage: { local: localStore(mediaRoot) },
    sessionStore: MongoStore.create({ client, dbName: db.databaseName, ttl: SESSION_LIFETIME }),
    sessionSecret: randomUUID(),
  });
  if (web) app.use(express.static(fileURLToPath(new URL('../../web/dist/', import.meta.url))));
  server.on('request', app);
  return { db, collections, mediaRoot, origin };
}
