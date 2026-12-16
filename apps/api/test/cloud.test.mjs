import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import { buffer } from 'node:stream/consumers';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import MongoStore from 'connect-mongo';
import { S3Client } from '@aws-sdk/client-s3';
import { MongoClient } from 'mongodb';
import { API_PATH, createApp, SESSION_LIFETIME } from '../dist/app.js';
import { openCollections } from '../dist/db.js';
import { readConfig } from '../dist/config.js';
import { bucketStore, configureStorage, localStore } from '../dist/storage.js';

const exec = promisify(execFile);
const origin = 'http://localhost:5173';
const mongoUri = process.env.TEST_MONGODB_URI;

test('production storage requires complete R2 credentials and never falls back to disk', () => {
  const env = { MONGODB_URI: 'mongodb://localhost', SESSION_SECRET: randomUUID(),
    NODE_ENV: 'production', APP_ORIGIN: 'https://app.example.com' };
  assert.deepEqual(configureStorage(readConfig(env)), {});
  assert.throws(() => readConfig({ ...env, R2_BUCKET: 'test-bucket' }), /R2_ACCOUNT_ID/);
  const storage = configureStorage(readConfig({ ...env, R2_ACCOUNT_ID: 'a'.repeat(32),
    R2_BUCKET: 'test-bucket', R2_ACCESS_KEY_ID: 'example', R2_SECRET_ACCESS_KEY: 'example' }));
  assert.ok(storage.r2);
  assert.equal(storage.local, undefined);
});

test('R2 adapter sends signed object requests and streams a byte range', async (t) => {
  const requests = [];
  const server = createServer(async (request, response) => {
    requests.push({ method: request.method, path: request.url.split('?')[0], headers: request.headers, body: await buffer(request) });
    if (request.method === 'GET') response.writeHead(206, { 'Content-Range': 'bytes 1-3/5' }).end('bcd');
    else response.writeHead(request.method === 'DELETE' ? 204 : 200).end();
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const client = new S3Client({
    region: 'auto', endpoint: `http://127.0.0.1:${server.address().port}`,
    credentials: { accessKeyId: 'fixture', secretAccessKey: 'fixture' },
    forcePathStyle: true, requestChecksumCalculation: 'WHEN_REQUIRED',
  });
  t.after(() => { client.destroy(); server.close(); });
  const store = bucketStore(client, 'private');
  const key = 'vaultcms/vault/file';
  await store.put(key, Buffer.from('abcde'), 'audio/mpeg');
  assert.equal((await buffer(await store.read(key, 1, 3))).toString(), 'bcd');
  await store.remove(key);
  assert.deepEqual(requests.map(({ method }) => method), ['PUT', 'GET', 'DELETE']);
  for (const request of requests) {
    assert.equal(request.path, `/private/${key}`);
    assert.match(request.headers.authorization, /AWS4-HMAC-SHA256 Credential=fixture\/\d+\/auto\/s3\//);
  }
  assert.equal(requests[0].body.toString(), 'abcde');
  assert.equal(requests[0].headers['content-type'], 'audio/mpeg');
  assert.equal(requests[1].headers.range, 'bytes=1-3');
});

test('release export contains only a fingerprint and aggregate counts', async () => {
  const directory = await mkdtemp(path.join(tmpdir(), 'vaultcms-release-test-'));
  try {
    const site = path.join(directory, 'dist');
    await mkdir(site);
    const index = { version: 1, notes: [{ body: 'fixture content' }], boards: [], bases: [], assets: [] };
    await writeFile(path.join(site, 'vault-content.json'), JSON.stringify(index));
    const script = fileURLToPath(new URL('../../export-release.mjs', import.meta.url));
    const output = path.join(directory, 'vault-release.json');
    await exec(process.execPath, [script, site, output]);
    const manifest = JSON.parse(await readFile(output, 'utf8'));
    assert.deepEqual(Object.keys(manifest).sort(), ['counts', 'fingerprint', 'version']);
    assert.deepEqual(manifest.counts, { notes: 1, canvases: 0, attachments: 0, bases: 0 });
    assert.match(manifest.fingerprint, /^[a-f0-9]{64}$/);
    await assert.rejects(exec(process.execPath, [script, site, path.join(site, 'vault-release.json')]), /outside the site directory/);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('accounts isolate workspaces and recording the same release is idempotent', {
  skip: mongoUri ? false : 'Set TEST_MONGODB_URI to run the MongoDB integration test',
}, async (t) => {
  const client = new MongoClient(mongoUri, { serverSelectionTimeoutMS: 10000 });
  const database = `vaultcms_test_${randomUUID().replaceAll('-', '')}`;
  const db = client.db(database);
  t.after(async () => {
    try {
      await db.dropDatabase();
    } finally {
      await client.close();
    }
  });
  await client.connect();
  const collections = await openCollections(db);
  const mediaRoot = await mkdtemp(path.join(tmpdir(), 'vaultcms-media-test-'));
  t.after(() => rm(mediaRoot, { recursive: true, force: true }));
  const app = createApp({
    collections,
    storage: { local: localStore(mediaRoot) },
    sessionStore: MongoStore.create({ client, dbName: database, ttl: SESSION_LIFETIME }),
    sessionSecret: randomUUID(),
    origin,
    production: false,
    proxyHops: 0,
  });
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve, reject) => server.once('listening', resolve).once('error', reject));
  t.after(() => new Promise((resolve) => server.close(resolve)));

  async function call(route, { body, cookie, method = body === undefined ? 'GET' : 'POST', source = origin } = {}) {
    const headers = { Origin: source };
    if (cookie) headers.Cookie = cookie;
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    const response = await fetch(`http://127.0.0.1:${server.address().port}${API_PATH}${route}`, {
      headers, method, body: body === undefined ? undefined : JSON.stringify(body),
    });
    return {
      status: response.status,
      cookie: response.headers.get('set-cookie'),
      data: response.status === 204 ? null : await response.json(),
    };
  }

  const credentials = { email: 'Owner@example.com', password: 'integration-test password' };
  const registered = await call('/auth/register', { body: credentials });
  assert.equal(registered.status, 201);
  assert.deepEqual(registered.data, { user: { email: 'owner@example.com' } });
  assert.match(registered.cookie, /HttpOnly/i);
  assert.match(registered.cookie, /SameSite=Lax/i);
  const owner = registered.cookie.split(';')[0];
  assert.equal(await db.collection('sessions').countDocuments(), 1);
  const account = await collections.users.findOne({ email: 'owner@example.com' });
  assert.notEqual(account.passwordHash, credentials.password);

  const second = await call('/auth/register', { body: { ...credentials, email: 'other@example.com' } });
  assert.equal(second.status, 201);
  const outsider = second.cookie.split(';')[0];
  assert.equal((await call('/auth/login', { body: { ...credentials, password: 'incorrect password' } })).status, 401);
  assert.equal((await call('/workspaces')).status, 401);
  assert.equal((await call('/workspaces', {
    cookie: owner, body: { name: 'Docs' }, source: 'https://different.example',
  })).status, 403);
  const created = await call('/workspaces', { cookie: owner, body: { name: 'Docs' } });
  assert.equal(created.status, 201);
  const { workspace } = created.data;
  const otherWorkspaces = (await call('/workspaces', { cookie: outsider })).data.workspaces;
  assert.deepEqual(otherWorkspaces.map(({ name }) => name), ['Personal']);
  const personal = (await call('/workspaces', { cookie: owner })).data.workspaces.find(({ name }) => name === 'Personal');
  assert.notEqual(personal.id, otherWorkspaces[0].id);

  const endpoint = `/workspaces/${workspace.id}/releases`;
  const manifest = {
    version: 1, fingerprint: 'a'.repeat(64), counts: { notes: 2, canvases: 1, attachments: 0, bases: 0 },
  };
  assert.equal((await call(endpoint, { cookie: outsider })).status, 404);
  assert.equal((await call(endpoint, { cookie: outsider, body: { label: 'Other', manifest } })).status, 404);
  assert.equal((await call(endpoint, {
    cookie: owner, body: { label: 'Extra data', manifest: { ...manifest, notes: ['fixture content'] } },
  })).status, 400);

  const copies = await Promise.all(['First release', 'Same build'].map((label) =>
    call(endpoint, { cookie: owner, body: { label, manifest } })));
  assert.equal(copies[0].status, 200);
  assert.equal(copies[1].status, 200);
  assert.deepEqual(copies[0].data, copies[1].data);
  const list = await call(endpoint, { cookie: owner });
  assert.deepEqual(list.data.releases, [copies[0].data.release]);
  assert.deepEqual(list.data.releases[0].counts, manifest.counts);

  const vaults = `/workspaces/${workspace.id}/vaults`;
  const note = { path: 'Guides/Start.md', text: '---\nsecret: hidden\n---\n# Hello' };
  const imported = await call(vaults, { cookie: owner, body: { name: 'Notebook', notes: [
    note, { path: 'Secret.md', text: 'Confidential' }, { path: 'Draft.md', text: '---\ndraft: true\n---\nDraft' },
  ] } });
  assert.equal(imported.status, 201);
  const draft = `${vaults}/${imported.data.id}`;
  const site = `/sites/${imported.data.id}`;
  assert.equal((await call(draft)).status, 401);
  assert.equal((await call(draft, { cookie: outsider })).status, 404);
  assert.equal((await call(`/workspaces/${otherWorkspaces[0].id}/vaults/${imported.data.id}`, { cookie: outsider })).status, 404);
  const summary = (await call(vaults, { cookie: owner })).data.vaults[0];
  assert.equal(summary.count, 3);
  assert.equal(summary.notes, undefined);
  const { notes, settings } = (await call(draft, { cookie: owner })).data;
  assert.deepEqual(settings.included, []);
  const update = (body, cookie = owner) => call(draft, { method: 'PATCH', cookie, body });
  const preview = { action: 'preview', revision: 1, settings: { ...settings, included: [notes[0].id] } };
  assert.equal((await update(preview, outsider)).status, 404);
  assert.equal((await update({ action: 'publish', revision: 1 })).status, 400);
  assert.equal((await update({ ...preview, settings: { ...settings, included: [notes[2].id] } })).status, 400);
  assert.equal((await update({ action: 'create', revision: 1, note: { ...note, path: '../outside.md' } })).status, 400);
  const reviewed = await update(preview);
  assert.equal(reviewed.status, 200);
  assert.deepEqual(reviewed.data.preview.notes, [{ ...notes[0], text: '# Hello' }]);
  assert.equal((await call(site)).status, 404);
  assert.equal((await update({ action: 'publish', revision: 2 })).status, 200);
  assert.deepEqual((await call(site)).data, reviewed.data.preview);
  const edits = await Promise.all(['First', 'Second'].map((text) =>
    update({ action: 'edit', revision: 3, id: notes[0].id, note: { ...note, text } })));
  assert.deepEqual(edits.map(({ status }) => status).sort(), [200, 409]);
  assert.equal((await update({ action: 'publish', revision: 4 })).status, 400);
  assert.deepEqual((await call(site)).data, reviewed.data.preview);
  assert.equal((await update({ action: 'unpublish', revision: 4 })).status, 200);
  assert.equal((await call(site)).status, 404);
  const move = await update({ action: 'edit', revision: 5, id: notes[0].id, note: { ...note, path: '_private/Start.md' } });
  assert.equal(move.status, 200);
  assert.deepEqual((await call(draft, { cookie: owner })).data.settings.included, []);
  assert.equal((await update({ ...preview, revision: 6 })).status, 400);

  const historyPath = `${draft}/history/${notes[0].id}`;
  assert.equal((await call(historyPath)).status, 401);
  assert.equal((await call(historyPath, { cookie: outsider })).status, 404);
  const versions = (await call(historyPath, { cookie: owner })).data.entries;
  assert.deepEqual(versions.map(({ revision }) => revision), [5, 3]);
  assert.equal(versions[1].text, note.text);
  const deleted = await update({ action: 'delete', revision: 6, id: notes[0].id });
  assert.equal(deleted.status, 200);
  assert.equal(deleted.data.trash[0].path, '_private/Start.md');
  assert.equal(deleted.data.trash[0].text, undefined);
  const afterDelete = (await call(draft, { cookie: owner })).data;
  assert.equal(afterDelete.notes.length, 2);
  assert.equal(afterDelete.history, undefined);
  assert.deepEqual(afterDelete.trash, deleted.data.trash);
  assert.equal((await call(historyPath, { cookie: owner })).status, 404);
  const restore = { action: 'restore', id: notes[0].id, path: 'Restored.md', revision: 7 };
  assert.equal((await update(restore, outsider)).status, 404);
  assert.equal((await update({ ...restore, path: 'Secret.md' })).status, 400);
  assert.equal((await update({ ...restore, revision: 6 })).status, 409);
  const restored = await update(restore);
  assert.equal(restored.status, 200);
  assert.equal(restored.data.restored.text, note.text);
  assert.equal(restored.data.restored.path, 'Restored.md');
  assert.deepEqual(restored.data.trash, []);
  assert.deepEqual((await call(draft, { cookie: owner })).data.settings.included, []);
  assert.equal((await update({ action: 'delete', revision: 8, id: notes[0].id })).status, 200);
  assert.equal((await update({ action: 'purge', revision: 9, id: notes[0].id })).status, 200);
  assert.equal((await update({ ...restore, revision: 10 })).status, 404);
  const stored = await collections.vaults.findOne({ name: 'Notebook' });
  assert.deepEqual(stored.history, []);
  assert.deepEqual(stored.trash, []);

  await t.test('attachments are private until published, revision checked and removed on request', async () => {
    const api = `http://127.0.0.1:${server.address().port}${API_PATH}`;
    const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64');
    const upload = (name, revision, body = png, cookie = owner) =>
      fetch(`${api}${draft}/media?${new URLSearchParams({ name, revision })}`, {
        method: 'POST', headers: { Origin: origin, Cookie: cookie, 'Content-Type': 'application/octet-stream' }, body,
      });
    assert.equal((await upload('image.png', 10, png, outsider)).status, 404);
    assert.equal((await upload('../image.png', 10)).status, 400);
    assert.equal((await upload('image.png', 10, Buffer.from('invalid'))).status, 415);
    assert.equal((await upload('image.pdf', 10)).status, 415);
    assert.equal((await upload('image.png', 9)).status, 409);
    const uploaded = await upload('My image.png', 10);
    assert.equal(uploaded.status, 201);
    const { file, revision } = await uploaded.json();
    assert.equal(revision, 11);
    assert.deepEqual(file, { id: file.id, name: 'My image.png', mime: 'image/png', size: png.length });
    assert.equal((await upload('my IMAGE.png', 11)).status, 409);
    const hidden = (await (await upload('private.png', 11)).json()).file;
    assert.equal((await call(vaults, { cookie: owner })).data.vaults[0].mediaBytes, png.length * 2);
    const privatePath = `${draft}/media/${file.id}`;
    const publicPath = `${site}/media/${file.id}`;
    assert.equal((await call(privatePath)).status, 401);
    assert.equal((await call(privatePath, { cookie: outsider })).status, 404);
    const range = await fetch(`${api}${privatePath}`, { headers: { Cookie: owner, Range: 'bytes=1-5' } });
    assert.equal(range.status, 206);
    assert.equal(range.headers.get('content-range'), `bytes 1-5/${png.length}`);
    assert.deepEqual(Buffer.from(await range.arrayBuffer()), png.subarray(1, 6));
    assert.equal((await fetch(`${api}${privatePath}`, { headers: { Cookie: owner, Range: 'bytes=9999-' } })).status, 416);
    const selection = { ...settings, included: [notes[1].id], mediaIds: [file.id] };
    assert.equal((await update({ action: 'preview', revision: 12, settings: { ...selection, mediaIds: [randomUUID()] } })).status, 400);
    const review = await update({ action: 'preview', revision: 12, settings: selection });
    assert.deepEqual(review.data.preview.media, [file]);
    assert.equal((await call(publicPath)).status, 404);
    assert.equal((await update({ action: 'publish', revision: 13 })).status, 200);
    assert.deepEqual((await call(site)).data.media, [file]);
    assert.equal((await call(`${site}/media/${hidden.id}`)).status, 404);
    const download = await fetch(`${api}${publicPath}?download=1`);
    assert.equal(download.headers.get('content-type'), 'image/png');
    assert.equal(download.headers.get('cache-control'), 'no-store');
    assert.match(download.headers.get('content-disposition'), /^attachment; .*My%20image.png/);
    assert.deepEqual(Buffer.from(await download.arrayBuffer()), png);
    const remove = (revision) => call(`${privatePath}?revision=${revision}`, { cookie: owner, method: 'DELETE' });
    assert.equal((await remove(14)).status, 409);
    assert.equal((await update({ action: 'unpublish', revision: 14 })).status, 200);
    assert.equal((await call(publicPath)).status, 404);
    assert.equal((await remove(14)).status, 409);
    assert.equal((await remove(15)).status, 200);
    assert.equal((await call(privatePath, { cookie: owner })).status, 404);
    assert.deepEqual((await call(draft, { cookie: owner })).data.settings.mediaIds, []);
    await assert.rejects(readFile(path.join(mediaRoot, 'vaultcms', imported.data.id, file.id)), { code: 'ENOENT' });
  });

  assert.equal((await call('/auth/logout', { cookie: owner, method: 'POST' })).status, 204);
  assert.equal((await call('/workspaces', { cookie: owner })).status, 401);
  const login = await call('/auth/login', { body: credentials });
  assert.equal(login.status, 200);
  assert.notEqual(login.cookie.split(';')[0], owner);
  assert.deepEqual((await call('/workspaces', { cookie: login.cookie.split(';')[0] })).data.workspaces, [workspace, personal]);
});
