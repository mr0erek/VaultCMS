import { createCipheriv, createDecipheriv, createHash, createHmac, hkdfSync, randomBytes } from 'node:crypto';
import { Router, type RequestHandler } from 'express';
import { ipKeyGenerator } from 'express-rate-limit';
import type { ObjectId, WithId } from 'mongodb';
import { generateSecret, verifySync } from 'otplib';
import { z } from 'zod';
import { establishSession, generation, hashPassword, validPassword } from './auth.js';
import { isDuplicateKey, type openCollections, type User } from './db.js';
import type { SendMail } from './mail.js';
import { credentials } from './validation.js';

type Collections = Awaited<ReturnType<typeof openCollections>>;
const digest = (value: string) => createHash('sha256').update(value).digest('hex');
const ticket = z.string().regex(/^[A-Za-z0-9_-]{43}$/);
const password = credentials.shape.password;
const code = z.string().trim().max(32);
const invalidLink = { error: 'This link is invalid or expired. Request a new one.' };
const invalidProof = { error: 'Check your password and authentication code. Use a fresh code for each request.' };
const windowMs = 15 * 60000;

// Fixed windows keyed by a pseudonymous IP subnet, account or email. The
// bucket number enforces expiration even before MongoDB's TTL sweep runs.
export function sharedLimit({ limits }: Collections, secret: string, scope: string, max: number,
  by: 'ip' | 'account' | 'email' = 'ip'): RequestHandler {
  return async (req, res, next) => {
    const identity = by === 'account' ? String(res.locals.ownerId) : by === 'email'
      ? String(typeof req.body?.email === 'string' ? req.body.email : '').trim().toLowerCase()
      : ipKeyGenerator(req.ip ?? 'unknown');
    const now = Date.now();
    const bucket = Math.floor(now / windowMs);
    const expires = new Date((bucket + 1) * windowMs);
    const _id = createHmac('sha256', secret).update(`${scope}:${by}:${bucket}:${identity}`).digest('hex');
    const item = await limits.findOneAndUpdate({ _id }, { $inc: { count: 1 }, $setOnInsert: { expires } },
      { upsert: true, returnDocument: 'after' });
    if (!item || item.count > max) {
      res.set('Retry-After', String(Math.ceil((+expires - now) / 1000)));
      return res.status(429).json({ error: 'Too many requests. Please try again later.' });
    }
    next();
  };
}

export function accountSecurity(options: {
  collections: Collections; sessionSecret: string; mfaKey?: string; production: boolean;
  origin: string; sendMail?: SendMail; registrationOpen: boolean; requireAccount: RequestHandler;
  ensureWorkspace: (id: ObjectId) => Promise<void>;
}) {
  const { collections, sessionSecret, mfaKey, production, origin, sendMail, registrationOpen, requireAccount, ensureWorkspace } = options;
  const { users, tickets, events } = collections;
  const router = Router();
  const authLimit = sharedLimit(collections, sessionSecret, 'auth', 20);
  const perEmail = sharedLimit(collections, sessionSecret, 'auth', 12, 'email');
  const emailLimit = sharedLimit(collections, sessionSecret, 'mail', 4, 'email');
  const proofLimit = sharedLimit(collections, sessionSecret, 'proof', 10, 'account');
  const key = mfaKey ? Buffer.from(mfaKey, 'hex') : production ? undefined
    : Buffer.from(hkdfSync('sha256', sessionSecret, '', 'VaultCMS development TOTP', 32));
  function seal(secret: string, owner: ObjectId) {
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', key!, iv);
    cipher.setAAD(owner.id);
    const data = Buffer.concat([cipher.update(secret), cipher.final()]);
    return Buffer.concat([iv, cipher.getAuthTag(), data]).toString('base64');
  }
  function stepFor(encrypted: string, owner: ObjectId, token: string, last?: number) {
    if (!key || !/^\d{6}$/.test(token)) return;
    try {
      const data = Buffer.from(encrypted, 'base64');
      const cipher = createDecipheriv('aes-256-gcm', key, data.subarray(0, 12));
      cipher.setAAD(owner.id);
      cipher.setAuthTag(data.subarray(12, 28));
      const secret = Buffer.concat([cipher.update(data.subarray(28)), cipher.final()]).toString();
      const result = verifySync({ secret, token, epochTolerance: 30, afterTimeStep: last });
      if (result.valid && 'timeStep' in result) return result.timeStep;
    } catch { /* Missing or changed key: only a recovery code can authenticate. */ }
  }
  const audit = async (userId: ObjectId, event: string) => {
    await events.insertOne({ userId, event, at: new Date() }).catch(() => console.error('Security event storage unavailable.'));
  };
  const active = (user: WithId<User>) => ({ _id: user._id, disabled: { $ne: true }, ...generation(user.sessionVersion) });
  async function useFactor(user: WithId<User>, token: string) {
    if (!user.mfa) return false;
    const backup = digest(token);
    if (user.mfa.backup.includes(backup)) {
      const used = await users.updateOne({ ...active(user), 'mfa.backup': backup }, { $pull: { 'mfa.backup': backup } });
      if (used.modifiedCount) await audit(user._id, 'Recovery code used');
      return !!used.modifiedCount;
    }
    const step = stepFor(user.mfa.encrypted, user._id, token, user.mfa.step);
    if (step === undefined) return false;
    const used = await users.updateOne({ ...active(user), 'mfa.step': { $lt: step } }, { $set: { 'mfa.step': step } });
    return !!used.modifiedCount;
  }
  async function issue(purpose: 'signup' | 'reset' | 'verify', email: string, user?: WithId<User>) {
    const token = randomBytes(32).toString('base64url');
    const minutes = purpose === 'reset' ? 20 : 60;
    const subject = purpose === 'signup' ? 'Create your VaultCMS account' :
      purpose === 'reset' ? 'Reset your VaultCMS password' : 'Verify your VaultCMS email';
    await tickets.insertOne({ _id: digest(token), purpose, email, userId: user?._id, version: user?.sessionVersion ?? 0,
      expires: new Date(Date.now() + minutes * 60000) });
    await sendMail!({ to: email, subject, text: `${subject}:\n${origin}/#/${purpose}/${token}\n\nThis link expires in ${minutes} minutes. If you did not request it, ignore this email.` });
  }
  // Respond before delivery to avoid disclosing account existence or mail server timing.
  function deliver(job: Promise<void>) {
    void job.catch(() => console.error('Account email could not be delivered.'));
  }
  router.post('/register', authLimit, emailLimit, async (req, res) => {
    if (!registrationOpen || (production && !sendMail)) return res.status(403).json({ error: 'Registration is closed. Sign in with an existing account.' });
    if (sendMail) {
      const input = credentials.pick({ email: true }).safeParse(req.body);
      if (!input.success) return res.status(400).json({ error: 'Enter a valid email.' });
      const { email } = input.data;
      if (!await users.findOne({ email }, { projection: { _id: 1 } })) deliver(issue('signup', email));
      return res.status(202).json({ sent: true });
    }
    const input = credentials.safeParse(req.body);
    if (!input.success) return res.status(400).json({ error: 'Enter a valid email and a password of 12–128 characters.' });
    const { email, password } = input.data;
    const passwordHash = await hashPassword(password);
    try {
      const { insertedId } = await users.insertOne({ email, passwordHash });
      await ensureWorkspace(insertedId);
      await establishSession(req, users, insertedId);
      return res.status(201).json({ user: { email } });
    } catch (error) {
      if (!isDuplicateKey(error)) throw error;
      return res.status(409).json({ error: 'An account with this email already exists.' });
    }
  });
  router.post('/login', authLimit, perEmail, async (req, res) => {
    const input = credentials.extend({ code: code.optional() }).safeParse(req.body);
    if (!input.success) return res.status(400).json({ error: 'Check your email and password.' });
    const user = await users.findOne({ email: input.data.email });
    const valid = await validPassword(input.data.password, user?.passwordHash);
    if (!user || !valid || user.disabled) return res.status(401).json({ error: 'Email or password is incorrect.' });
    if (user.mfa) {
      if (!input.data.code) return res.status(202).json({ factorRequired: true });
      if (!await useFactor(user, input.data.code)) return res.status(401).json(invalidProof);
    }
    await ensureWorkspace(user._id);
    await establishSession(req, users, user._id, user.sessionVersion);
    await audit(user._id, 'Signed in');
    return res.json({ user: { email: user.email, theme: user.theme } });
  });
  router.post('/forgot', authLimit, emailLimit, async (req, res) => {
    if (!sendMail) return res.status(503).json({ error: 'Email delivery is not configured.' });
    const input = credentials.pick({ email: true }).safeParse(req.body);
    if (!input.success) return res.status(400).json({ error: 'Enter a valid email.' });
    const user = await users.findOne({ email: input.data.email, verifiedAt: { $exists: true }, disabled: { $ne: true } });
    if (user) deliver(issue('reset', user.email, user));
    res.status(202).json({ sent: true });
  });
  router.post('/complete', authLimit, async (req, res) => {
    const input = z.strictObject({ token: ticket, purpose: z.enum(['signup', 'verify', 'reset']), password: password.optional() }).safeParse(req.body);
    if (!input.success || (input.data.purpose !== 'verify' && !input.data.password)) return res.status(400).json(invalidLink);
    if (!sendMail) return res.status(503).json({ error: 'Email actions are disabled on this server.' });
    const { token, purpose } = input.data;
    if (purpose === 'signup' && (!registrationOpen || !sendMail)) return res.status(403).json({ error: 'Registration is closed.' });
    const record = await tickets.findOneAndDelete({ _id: digest(token), purpose, expires: { $gt: new Date() } });
    if (!record) return res.status(400).json(invalidLink);
    if (purpose === 'signup') {
      try {
        const { insertedId } = await users.insertOne({ email: record.email, passwordHash: await hashPassword(input.data.password!), verifiedAt: new Date() });
        await ensureWorkspace(insertedId);
        await audit(insertedId, 'Email verified');
      } catch (error) {
        if (!isDuplicateKey(error)) throw error;
        return res.status(400).json(invalidLink);
      }
    } else {
      if (!record.userId) return res.status(400).json(invalidLink);
      const filter = { _id: record.userId, email: record.email, disabled: { $ne: true }, ...generation(record.version) };
      const result = purpose === 'verify'
        ? await users.updateOne(filter, { $set: { verifiedAt: new Date() } })
        : await users.updateOne({ ...filter, verifiedAt: { $exists: true } },
          { $set: { passwordHash: await hashPassword(input.data.password!), devices: [] }, $inc: { sessionVersion: 1 } });
      if (!result.matchedCount) return res.status(400).json(invalidLink);
      await audit(record.userId, purpose === 'verify' ? 'Email verified' : 'Password reset');
    }
    res.sendStatus(204);
  });
  router.use('/security', requireAccount);
  router.get('/security', async (req, res) => {
    const user = await users.findOne({ _id: res.locals.ownerId });
    if (!user) return res.sendStatus(401);
    const devices = (user.devices ?? []).filter(d => d.version === req.session.version &&
      Date.now() - +d.started < 7 * 86400000 && Date.now() - +d.lastSeen < 86400000)
      .map(({ id, label, started, lastSeen }) => ({ id, label, started, lastSeen, current: id === req.session.deviceId }));
    const recent = await events.find({ userId: user._id }, { projection: { _id: 0, at: 1, event: 1 } }).sort({ at: -1 }).limit(10).toArray();
    res.json({ devices, recent, verified: !!user.verifiedAt, mail: !!sendMail, mfa: !!user.mfa, canEnroll: !!key, remaining: user.mfa?.backup.length });
  });
  router.delete('/security/devices/:id', async (req, res) => {
    const { id } = req.params;
    if (id === req.session.deviceId || !z.uuid().safeParse(id).success) return res.status(400).json({ error: 'Choose another device.' });
    const result = await users.updateOne({ _id: res.locals.ownerId, 'devices.id': id }, { $pull: { devices: { id } } });
    if (!result.modifiedCount) return res.status(404).json({ error: 'Device not found.' });
    await audit(res.locals.ownerId, 'Device signed out');
    res.sendStatus(204);
  });
  router.post('/security/verify', sharedLimit(collections, sessionSecret, 'verify', 4, 'account'), async (_req, res) => {
    const user = await users.findOne({ _id: res.locals.ownerId });
    if (!user || user.verifiedAt || !sendMail) return res.status(400).json({ error: 'Email verification unavailable.' });
    await issue('verify', user.email, user);
    res.sendStatus(204);
  });
  router.post('/security/mfa', proofLimit, async (req, res) => {
    const input = z.strictObject({ action: z.enum(['start', 'confirm', 'disable']), password: password.optional(), code: code.optional() }).safeParse(req.body);
    if (!input.success) return res.status(400).json(invalidProof);
    const user = await users.findOne({ _id: res.locals.ownerId, disabled: { $ne: true }, ...generation(req.session.version) });
    if (!user) return res.status(401).json(invalidProof);
    const { action, code: token = '' } = input.data;
    if (action !== 'confirm' && !await validPassword(input.data.password ?? '', user.passwordHash)) return res.status(403).json(invalidProof);
    if (action === 'start') {
      if (!key || user.mfa) return res.status(400).json({ error: 'Authenticator setup unavailable.' });
      const secret = generateSecret();
      req.session.enrollment = { encrypted: seal(secret, user._id), expires: Date.now() + 600000 };
      return res.json({ secret });
    }
    let backup: string[] | undefined;
    let result;
    if (action === 'confirm') {
      const setup = req.session.enrollment;
      if (user.mfa || !setup || setup.expires <= Date.now()) return res.status(400).json({ error: 'Start authenticator setup again.' });
      const step = stepFor(setup.encrypted, user._id, token);
      if (step === undefined) return res.status(403).json(invalidProof);
      backup = Array.from({ length: 8 }, () => randomBytes(12).toString('hex'));
      result = await users.updateOne({ ...active(user), mfa: { $exists: false } }, {
        $set: { mfa: { encrypted: setup.encrypted, step, backup: backup.map(digest) }, devices: [] }, $inc: { sessionVersion: 1 },
      });
    } else {
      if (!await useFactor(user, token)) return res.status(403).json(invalidProof);
      result = await users.updateOne(active(user), { $unset: { mfa: '' }, $set: { devices: [] }, $inc: { sessionVersion: 1 } });
    }
    if (!result.modifiedCount) return res.status(409).json({ error: 'Security settings changed. Sign in again.' });
    await establishSession(req, users, user._id, (user.sessionVersion ?? 0) + 1);
    await audit(user._id, backup ? 'Two-factor authentication enabled' : 'Two-factor authentication disabled');
    return res.json({ backup });
  });
  return router;
}
