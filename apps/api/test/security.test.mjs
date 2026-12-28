import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once, EventEmitter } from 'node:events';
import { test } from 'node:test';
import { generateSync } from 'otplib';
import { fixture, hasDatabase } from './fixture.mjs';
import { hashPassword } from '../dist/auth.js';
import { sharedLimit } from '../dist/security.js';

const requireDb = { skip: !hasDatabase };
const email = 'member@example.com';
const password = randomUUID();

async function setup(t) {
  const inbox = new EventEmitter();
  const { origin, collections } = await fixture(t, { sendMail: async (message) => inbox.emit('mail', message) });
  async function call(path, body, cookie, method = body ? 'POST' : 'GET') {
    const response = await fetch(`${origin}/api/v1/auth/${path}`, {
      method, body: body && JSON.stringify(body),
      headers: { Origin: origin, 'Content-Type': 'application/json', ...(cookie && { Cookie: cookie }) },
    });
    return {
      status: response.status, cookie: response.headers.get('set-cookie')?.split(';')[0],
      data: response.status === 204 ? null : await response.json(),
    };
  }
  async function link(path, body, cookie) {
    const received = once(inbox, 'mail', { signal: AbortSignal.timeout(10000) });
    assert.ok([202, 204].includes((await call(path, body, cookie)).status));
    const [message] = await received;
    assert.equal(message.to, email);
    const url = new URL(message.text.split('\n')[1]);
    assert.equal(url.origin, origin);
    const [, purpose, token] = url.hash.split('/');
    assert.equal(await collections.tickets.countDocuments({ _id: token }), 0);
    return { purpose, token };
  }
  return { call, collections, link };
}

test('verified signup and reset use expiring single-use links; reset invalidates other links and sessions', requireDb, async t => {
  const { call, collections, link } = await setup(t);
  const signup = await link('register', { email });
  assert.equal(await collections.users.countDocuments(), 0);
  assert.equal((await call('complete', { ...signup, password })).status, 204);
  assert.equal((await call('complete', { ...signup, password })).status, 400);
  const session = (await call('login', { email, password })).cookie;
  assert.equal((await call('security', null, session)).data.verified, true);
  const unknown = await call('forgot', { email: 'unknown@example.com' });
  assert.equal(unknown.status, 202);
  assert.deepEqual(unknown.data, { sent: true });
  const expired = await link('forgot', { email });
  await collections.tickets.updateMany({}, { $set: { expires: new Date(0) } });
  assert.equal((await call('complete', { ...expired, password })).status, 400);
  const first = await link('forgot', { email });
  const other = await link('forgot', { email });
  const next = randomUUID();
  const results = await Promise.all([first, first].map(action => call('complete', { ...action, password: next })));
  assert.deepEqual(results.map(r => r.status).sort(), [204, 400]);
  assert.equal((await call('complete', { ...other, password })).status, 400);
  assert.equal((await call('security', null, session)).status, 401);
  assert.equal((await call('login', { email, password })).status, 401);
  assert.equal((await call('login', { email, password: next })).status, 200);
});

test('legacy verification, device revocation, TOTP replay prevention, one-time recovery and MFA disable', requireDb, async t => {
  const { collections, call, link } = await setup(t);
  await collections.users.insertOne({ email, passwordHash: await hashPassword(password) });
  const login = code => call('login', { email, password, code });
  const a = (await login()).cookie;
  const b = (await login()).cookie;
  const info = (await call('security', null, a)).data;
  assert.equal(info.verified, false);
  assert.equal(info.devices.length, 2);
  const other = info.devices.find(d => !d.current);
  assert.equal((await call(`security/devices/${other.id}`, null, a, 'DELETE')).status, 204);
  assert.equal((await call('security', null, b)).status, 401);
  const verify = await link('security/verify', {}, a);
  assert.equal((await call('complete', verify)).status, 204);
  const before = (await login()).cookie;
  const enrollment = await call('security/mfa', { action: 'start', password }, a);
  const secret = enrollment.data.secret;
  const code = generateSync({ secret });
  const enabled = await call('security/mfa', { action: 'confirm', code }, a);
  assert.equal(enabled.status, 200);
  assert.equal((await call('security', null, before)).status, 401);
  const [one, two, three] = enabled.data.backup;
  const stored = JSON.stringify(await collections.users.findOne({ email }));
  assert.ok(!stored.includes(secret) && !stored.includes(one));
  assert.equal((await login()).data.factorRequired, true);
  assert.equal((await login(code)).status, 401);
  const attempts = await Promise.all([login(one), login(one)]);
  assert.deepEqual(attempts.map(r => r.status).sort(), [200, 401]);
  const reset = await link('forgot', { email });
  assert.equal((await call('complete', { ...reset, password })).status, 204);
  assert.equal((await login()).data.factorRequired, true);
  const current = (await login(two)).cookie;
  assert.equal((await call('security/mfa', { action: 'disable', password, code: three }, current)).status, 200);
  assert.equal((await login()).status, 200);
  assert.equal((await collections.events.find().toArray()).some(event => JSON.stringify(event).includes(email)), false);
});

test('API replicas share abuse counters without storing email addresses', requireDb, async t => {
  const { collections } = await fixture(t);
  const secret = randomUUID();
  const replica = () => sharedLimit(collections, secret, 'test', 1, 'email');
  const response = { set() {}, status(status) { return { json: () => status }; } };
  const send = () => replica()({ body: { email } }, response, () => {});
  assert.equal(await send(), undefined);
  assert.equal(await send(), 429);
  assert.ok(!JSON.stringify(await collections.limits.find().toArray()).includes(email));
});
