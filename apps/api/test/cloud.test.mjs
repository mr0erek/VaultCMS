import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { createServer, request as httpRequest } from 'node:http';
import { buffer } from 'node:stream/consumers';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { S3Client } from '@aws-sdk/client-s3';
import { API_PATH } from '../dist/app.js';
import { hashPassword } from '../dist/auth.js';
import { readConfig } from '../dist/config.js';
import { publicProperties, publicResources } from '../dist/publication.js';
import { bucketStore, configureStorage } from '../dist/storage.js';
import { retryRemovals, trackObject } from '../dist/uploads.js';
import { fixture, hasDatabase } from './fixture.mjs';

const exec = promisify(execFile);
const databaseTest = { skip: hasDatabase ? false : 'Set TEST_MONGODB_URI to run integration tests' };

test('reader metadata and resources only include supported public fields', () => {
  const approved = new Set(['Map.canvas', 'Trail.md', 'Table.base']);
  const properties = publicProperties({
    secret: 'private', writeup_canvas: 'Private.canvas', prerequisites: ['[[Trail]]', 'Secret.md'],
    relationships: [{ note: 'Trail.md', type: 'evidence', why: 'Map', key: 'private' }, { note: 'Secret.md', type: 'related' }],
  }, approved);
  assert.doesNotMatch(JSON.stringify(properties), /private|secret/i);
  assert.equal(properties.relationships[0].type, 'evidence');
  assert.equal(properties.prerequisites[0].note, 'Trail.md');
  const table = text => publicResources([{ path: 'Table.base', text }], ['Table.base'], approved);
  const [view] = table('filters: { and: [title] }\nviews: [{type: table, secret: private}]');
  assert.deepEqual(JSON.parse(view.text), { filters: { and: ['title'] }, views: [{ type: 'table' }] });
  assert.throws(() => table('views: [null]'));
  assert.throws(() => table('formulas: { formula: 2 }\nviews: [{type: list}]'));
  const canvas = fields => publicResources([{ path: 'Map.canvas', text: JSON.stringify({
    nodes: [{ id: 'item', width: 10, height: 10, x: 0, y: 0, ...fields }],
  }) }], ['Map.canvas'], approved);
  assert.throws(() => canvas({ type: 'link', url: 'https://name:password@example.com' }));
  assert.throws(() => canvas({ type: 'file', file: 'Secret.md' }));
  assert.throws(() => canvas({ type: 'group', background: 'Private.png' }));
  assert.doesNotMatch(canvas({ type: 'file', file: 'Trail.md', plugin: 'private' })[0].text, /private/);
  const lesson = { path: 'Map.canvas', text: JSON.stringify({
    nodes: ['a','b','c'].map(id => ({ id, type: 'text', text: id, width: 10, height: 10, x: 0, y: 0,
      lessonTitle: 'Optional lesson', lessonQuestion: 'Q', lessonAnswer: 'A', privateKey: 'hidden' })),
    edges: [{ id: 'e', fromNode: 'a', toNode: 'b', lessonBranch: 'Choice' }],
  }) };
  assert.doesNotMatch(publicResources([lesson], [lesson.path], approved)[0].text, /lesson|Choice|hidden/);
  assert.match(publicResources([lesson], [lesson.path], approved, true)[0].text, /Choice/);
  assert.doesNotMatch(publicResources([lesson], [lesson.path], approved, true)[0].text, /hidden/);
  const invalid = JSON.parse(lesson.text);
  invalid.edges.push({ id: 'nested', fromNode: 'b', toNode: 'c', lessonBranch: 'Nested' });
  assert.throws(() => publicResources([{ ...lesson, text: JSON.stringify(invalid) }], [lesson.path], approved, true));
});

test('upload staging enforces scanner decisions, shared quotas and cleanup without deleting referenced files', databaseTest, async t => {
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64');
  let verdict = false;
  let staged;
  const { origin, collections, mediaRoot } = await fixture(t, { accountMediaBytes: png.length, scan: async source => {
    staged = source;
    assert.deepEqual(await readFile(source), png);
    if (verdict === undefined) throw Error('Offline');
    return verdict;
  } });
  const url = origin + API_PATH;
  const headers = { Origin: origin, 'Content-Type': 'application/json' };
  const post = (endpoint, body) => fetch(url + endpoint, { method: 'POST', headers, body: JSON.stringify(body) });
  const auth = await post('/auth/register', { email: 'scanning@example.com', password: randomUUID() });
  headers.Cookie = auth.headers.get('set-cookie').split(';')[0];
  const workspace = await collections.workspaces.findOne({});
  const base = `/workspaces/${workspace._id}/vaults`;
  const create = async name => (await (await post(base, { name, notes: [] })).json()).id;
  const first = await create('First');
  const second = await create('Second');
  const upload = id => fetch(`${url}${base}/${id}/media?name=example.png&revision=1`, {
    method: 'POST', headers: { ...headers, 'Content-Type': 'application/octet-stream' }, body: png,
  });
  assert.equal((await upload(first)).status, 422);
  await assert.rejects(readFile(staged), { code: 'ENOENT' });
  verdict = undefined;
  assert.equal((await upload(first)).status, 503);
  verdict = true;
  await collections.uploads.insertOne({ _id: workspace.ownerId, lease: 'another-writer', expires: new Date(Date.now() + 60000) });
  assert.equal((await upload(first)).status, 429);
  await collections.uploads.deleteMany({});
  const result = await upload(first);
  assert.equal(result.status, 201);
  const { file } = await result.json();
  assert.equal((await upload(second)).status, 413);
  assert.equal(await collections.uploads.countDocuments(), 0);
  const vault = await collections.vaults.findOne({ name: 'First' });
  await trackObject(collections, vault._id, file.id, 'local');
  await trackObject(collections, vault._id, 'abandoned', 'local');
  await collections.removals.updateMany({}, { $set: { retryAt: new Date(0) } });
  const removed = [];
  await retryRemovals(collections, { local: { remove: async key => removed.push(key) } });
  assert.deepEqual(removed, [`vaultcms/${first}/abandoned`]);
  assert.deepEqual(await readFile(path.join(mediaRoot, 'vaultcms', first, file.id)), png);
  assert.equal(await collections.removals.countDocuments(), 0);
});

test('production registration is opt-in and invalid configuration is rejected', () => {
  const env = { MONGODB_URI: 'mongodb://localhost', SESSION_SECRET: randomUUID() };
  assert.equal(readConfig(env).registrationOpen, true);
  const production = { ...env, NODE_ENV: 'production', APP_ORIGIN: 'https://app.example.com' };
  assert.equal(readConfig(production).registrationOpen, false);
  assert.throws(() => readConfig({ ...production, REGISTRATION: 'open' }), /SMTP/);
  assert.equal(readConfig({ ...production, REGISTRATION: 'open', SMTP_HOST: 'example.com', SMTP_FROM: 'server@example.com',
    SMTP_USER: 'test', SMTP_PASSWORD: randomUUID() }).registrationOpen, true);
  assert.equal(readConfig({ ...env, REGISTRATION: 'closed' }).registrationOpen, false);
  assert.throws(() => readConfig({ ...env, REGISTRATION: 'unknown' }), /REGISTRATION/);
  assert.throws(() => readConfig({ ...env, NODE_ENV: 'prod' }), /NODE_ENV/);
  assert.throws(() => readConfig({ ...production, APP_ORIGIN: 'http://app.example.com' }), /HTTPS/);
  assert.throws(() => readConfig({ ...production, PUBLIC_ORIGIN: 'https://app.example.com:444' }), /PUBLIC_ORIGIN/);
  assert.throws(() => readConfig({ ...production, PUBLIC_ORIGIN: 'https://sites.example.net/other' }), /PUBLIC_ORIGIN/);
  assert.equal(readConfig({ ...production, PUBLIC_ORIGIN: 'https://sites.example.net/' }).publicOrigin, 'https://sites.example.net');
});

test('dedicated public hostname only serves published snapshots and reader assets', databaseTest, async t => {
  const publicOrigin = 'https://sites.example.net';
  const { origin, collections } = await fixture(t, { publicOrigin, production: true });
  const live = { title: 'Public', theme: 'paper', notes: [], media: [] };
  const { insertedId } = await collections.vaults.insertOne({ live, notes: [{ text: 'private' }] });
  const host = new URL(publicOrigin).host;
  const call = (path, name = host, method = 'GET') => new Promise((resolve, reject) => {
    httpRequest(origin + path, { method, headers: { Host: name } }, async response => {
      resolve({ status: response.statusCode, headers: response.headers, text: (await buffer(response)).toString() });
    }).on('error', reject).end();
  });
  const site = `${API_PATH}/sites/${insertedId}`;
  const result = await call(site);
  assert.equal(result.status, 200);
  assert.deepEqual(JSON.parse(result.text), live);
  assert.equal(result.headers['set-cookie'], undefined);
  assert.equal(result.headers['cache-control'], 'no-store');
  for (const path of ['/', '/index.html', `${API_PATH}/auth/me`, `${API_PATH}/workspaces`, `${API_PATH}/ready`]) {
    assert.equal((await call(path)).status, 404);
  }
  assert.equal((await call(`${API_PATH}/auth/login`, host, 'POST')).status, 405);
  assert.equal((await call(site, 'unknown.example.com')).status, 421);
  assert.equal((await fetch(origin + site)).status, 404);
  const path = `/reader/index.html?site=${insertedId}`;
  const redirect = await fetch(origin + path, { redirect: 'manual' });
  assert.equal(redirect.headers.get('location'), publicOrigin + path);
  assert.equal((await fetch(origin + API_PATH + '/ready')).status, 200);
  await collections.vaults.updateOne({ _id: insertedId }, { $set: { live: null } });
  assert.equal((await call(site)).status, 404);
});

test('closed registration preserves existing logins with secure cookies', databaseTest, async (t) => {
  const { origin, collections } = await fixture(t, { production: true, proxyHops: 1 });
  const email = 'existing@example.com';
  const password = randomUUID();
  await collections.users.insertOne({ email, passwordHash: await hashPassword(password) });
  const auth = (route) => fetch(`${origin}${API_PATH}/auth/${route}`, {
    method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json', 'X-Forwarded-Proto': 'https' },
    body: JSON.stringify({ email, password }),
  });
  const settings = await fetch(`${origin}${API_PATH}/auth/me`);
  assert.deepEqual(await settings.json(), { user: null, registrationOpen: false });
  assert.equal((await auth('register')).status, 403);
  const login = await auth('login');
  assert.equal(login.status, 200);
  assert.deepEqual(await login.json(), { user: { email } });
  const cookie = login.headers.get('set-cookie');
  for (const attribute of ['Secure', 'HttpOnly', 'SameSite=Lax', 'Path=/api/v1']) assert.ok(cookie.includes(attribute));
});

test('revoked, disabled and expired sessions lose access to private workspaces', databaseTest, async (t) => {
  const { origin, collections, db } = await fixture(t);
  const email = 'member@example.com';
  const credentials = { email, password: randomUUID() };
  async function send(route, cookie, body, source = origin) {
    const response = await fetch(`${origin}${API_PATH}${route}`, {
      method: body ? 'POST' : 'GET',
      headers: { Origin: source, 'Content-Type': 'application/json', ...(cookie && { Cookie: cookie }) },
      body: body && JSON.stringify(body),
    });
    const data = response.status === 204 ? null : await response.json();
    return { status: response.status, ok: response.ok, headers: response.headers, data };
  }
  async function signIn(route = '/auth/login') {
    const response = await send(route, null, credentials);
    assert.ok(response.ok);
    return response.headers.get('set-cookie').split(';')[0];
  }
  const first = await signIn('/auth/register');
  const second = await signIn();
  assert.equal((await send('/auth/logout-all', first, {}, 'https://other.example')).status, 403);
  assert.equal((await send('/workspaces', second)).status, 200);
  assert.equal((await send('/auth/logout-all', first, {})).status, 204);
  for (const cookie of [first, second]) {
    assert.equal((await send('/workspaces', cookie)).status, 401);
    assert.equal((await send('/auth/me', cookie)).data.user, null);
  }
  const fresh = await signIn();
  assert.equal((await send('/workspaces', fresh)).status, 200);
  const sessions = db.collection('sessions');
  const entry = (await sessions.find().toArray()).find((item) => JSON.parse(item.session).version === 1);
  const expired = { ...JSON.parse(entry.session), issuedAt: Date.now() - 8 * 86400000 };
  await sessions.updateOne({ _id: entry._id }, { $set: { session: JSON.stringify(expired) } });
  assert.equal((await send('/workspaces', fresh)).status, 401);
  const active = await signIn();
  await collections.users.updateOne({ email }, { $set: { disabled: true }, $inc: { sessionVersion: 1 } });
  assert.equal((await send('/workspaces', active)).status, 401);
  assert.equal((await send('/auth/login', null, credentials)).status, 401);
  await collections.users.updateOne({ email }, { $unset: { disabled: '' } });
  assert.equal((await send('/workspaces', active)).status, 401);
});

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
  const dir = await mkdtemp(path.join(tmpdir(), 'vaultcms-r2-test-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const source = path.join(dir, 'upload');
  await writeFile(source, 'abcde');
  await store.put(key, source, 'audio/mpeg', 5);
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

test('accounts isolate workspaces and recording the same release is idempotent', databaseTest, async (t) => {
  const { db, collections, mediaRoot, origin } = await fixture(t);

  async function call(route, { body, cookie, method = body === undefined ? 'GET' : 'POST', source = origin } = {}) {
    const headers = { Origin: source };
    if (cookie) headers.Cookie = cookie;
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    const response = await fetch(`${origin}${API_PATH}${route}`, {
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
  const appearance = (body, cookie) => call('/auth/appearance', { method: 'PATCH', cookie, body });
  assert.equal((await appearance({ theme: 'dark' })).status, 401);
  assert.equal((await appearance({ theme: 'invalid' }, owner)).status, 400);
  assert.equal((await appearance({ theme: 'dark', disabled: true }, owner)).status, 400);
  assert.equal((await appearance({ theme: 'dark' }, owner)).status, 204);
  assert.equal((await call('/auth/me', { cookie: owner })).data.user.theme, 'dark');
  assert.equal((await call('/auth/me', { cookie: outsider })).data.user.theme, undefined);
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
  const saveLibrary = cookie => call(`${draft}/library`, { method: 'PUT', cookie,
    body: { version: 0, entries: [{ kind: 'search', name: 'private', query: 'is:orphan' }] } });
  assert.equal((await saveLibrary(outsider)).status, 404);
  assert.equal((await saveLibrary(owner)).status, 200);
  assert.equal((await saveLibrary(owner)).status, 409);
  assert.equal((await call(draft, { cookie: owner })).data.library.version, 1);
  const overview = `${vaults}?overview=1`;
  assert.equal((await call(overview)).status, 401);
  assert.equal((await call(overview, { cookie: outsider })).status, 404);
  const star = (id, favorite, cookie = owner) => call(`${draft}/favorite`, { method: 'PATCH', cookie, body: { id, favorite } });
  assert.equal((await star(notes[0].id, true, outsider)).status, 404);
  assert.equal((await star(randomUUID(), true)).status, 404);
  assert.equal((await star(notes[0].id, 'yes')).status, 400);
  assert.equal((await star(notes[0].id, true)).status, 204);
  assert.equal((await star(notes[0].id, true)).status, 204);
  const dashboard = async () => (await call(overview, { cookie: owner })).data.vaults[0];
  const item = await dashboard();
  assert.deepEqual(item.notes, notes.map(({ id, path }) => ({ id, path })));
  assert.deepEqual(item.favoriteIds, [notes[0].id]);
  assert.equal(item.editedAt[notes[0].id], item.updatedAt);
  assert.equal(item.revision, 1);
  assert.deepEqual(item.publishedIds, []);
  assert.equal(item.history, undefined);
  assert.equal(item.live, undefined);
  assert.equal(item.settings, undefined);
  assert.deepEqual(settings.included, []);
  const update = (body, cookie = owner) => call(draft, { method: 'PATCH', cookie, body });
  const preview = { action: 'preview', revision: 1, settings: { ...settings, included: [notes[0].id] } };
  assert.equal((await update(preview, outsider)).status, 404);
  assert.equal((await update({ action: 'publish', revision: 1 })).status, 400);
  assert.equal((await update({ ...preview, settings: { ...settings, included: [notes[2].id] } })).status, 400);
  for (const design of [{ coverId: randomUUID() }, { homeNote: notes[1].id }, { accent: 'red' }, { script: 'unsupported' }]) {
    assert.equal((await update({ ...preview, settings: { ...preview.settings, design } })).status, 400);
  }
  assert.equal((await update({ action: 'create', revision: 1, note: { ...note, path: '../outside.md' } })).status, 400);
  const reviewed = await update(preview);
  assert.equal(reviewed.status, 200);
  assert.deepEqual(reviewed.data.preview.notes, [{ ...notes[0], text: '# Hello' }]);
  const privatePreview = `${draft}/preview/2`;
  assert.equal((await call(privatePreview)).status, 401);
  assert.equal((await call(privatePreview, { cookie: outsider })).status, 404);
  assert.equal((await call(`${draft}/preview/1`, { cookie: owner })).status, 409);
  assert.deepEqual((await call(privatePreview, { cookie: owner })).data, reviewed.data.preview);
  assert.equal((await call(site)).status, 404);
  assert.equal((await update({ action: 'publish', revision: 2 })).status, 200);
  assert.equal((await call(privatePreview, { cookie: owner })).status, 409);
  assert.deepEqual((await dashboard()).publishedIds, [notes[0].id]);
  assert.deepEqual(Object.keys((await call(site)).data).sort(), ['media', 'notes', 'theme', 'title']);
  assert.deepEqual((await call(site)).data, reviewed.data.preview);
  const edits = await Promise.all(['First', 'Second'].map((text) =>
    update({ action: 'edit', revision: 3, id: notes[0].id, note: { ...note, text } })));
  assert.deepEqual(edits.map(({ status }) => status).sort(), [200, 409]);
  assert.equal((await update({ action: 'publish', revision: 4 })).status, 400);
  assert.deepEqual((await call(site)).data, reviewed.data.preview);
  assert.equal((await update({ action: 'unpublish', revision: 4 })).status, 200);
  assert.equal((await call(site)).status, 404);
  const deployments = `${draft}/deployments`;
  assert.equal((await call(deployments)).status, 401);
  assert.equal((await call(deployments, { cookie: outsider })).status, 404);
  const records = (await call(deployments, { cookie: owner })).data.items;
  assert.equal(records.length, 1);
  assert.equal(records[0].revision, 4);
  assert.equal(records[0].site, undefined);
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
  assert.equal((await dashboard()).trashCount, 1);
  assert.equal((await dashboard()).editedAt[notes[0].id], undefined);
  assert.equal((await star(notes[0].id, true)).status, 404);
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
  assert.deepEqual(stored.favoriteIds, []);

  await t.test('attachments are private until published, revision checked and removed on request', async () => {
    const api = origin + API_PATH;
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
    assert.equal((await update({ action: 'reviewDeployment', deployment: 14, revision: 16 })).status, 409);
    const reviewOld = await update({ action: 'reviewDeployment', deployment: 4, revision: 16 });
    assert.deepEqual(reviewOld.data.preview, reviewed.data.preview);
    assert.equal((await update({ action: 'publish', revision: 17 })).status, 409);
    assert.equal((await call(site)).status, 404);
    assert.equal((await update({ action: 'publish', revision: 17, deployment: 4 })).status, 200);
    assert.deepEqual((await call(site)).data, reviewed.data.preview);
  });

  assert.equal((await call('/auth/logout', { cookie: owner, method: 'POST' })).status, 204);
  assert.equal((await call('/workspaces', { cookie: owner })).status, 401);
  const login = await call('/auth/login', { body: credentials });
  assert.equal(login.status, 200);
  assert.notEqual(login.cookie.split(';')[0], owner);
  assert.deepEqual((await call('/workspaces', { cookie: login.cookie.split(';')[0] })).data.workspaces, [workspace, personal]);
});
