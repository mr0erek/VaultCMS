import { createHmac } from 'node:crypto';
import { activeOwner, digest, unseal } from './owner.js';
import { Router, type RequestHandler } from 'express';
import { ipKeyGenerator } from 'express-rate-limit';
import type { ObjectId, WithId } from 'mongodb';
import { verifySync } from 'otplib';
import { z } from 'zod';
import { establishSession, generation, validPassword } from './auth.js';
import { type openCollections, type User } from './db.js';
import { credentials } from './validation.js';

type Collections = Awaited<ReturnType<typeof openCollections>>;
const code = z.string().trim().max(32);
const invalidProof = { error: 'Check your password and authentication code. Use a fresh code for each request.' };
const windowMs = 15 * 60000;

// Fixed windows keyed by a pseudonymous IP subnet, account or email. The
// bucket number enforces expiration even before MongoDB's TTL sweep runs.
export function sharedLimit({ limits }: Collections, secret: string, scope: string, max: number,
  by: 'ip' | 'account' = 'ip', blocked?: RequestHandler): RequestHandler {
  return async (req, res, next) => {
    const identity = by === 'account' ? String(res.locals.ownerId) : ipKeyGenerator(req.ip ?? 'unknown');
    const now = Date.now();
    const bucket = Math.floor(now / windowMs);
    const expires = new Date((bucket + 1) * windowMs);
    const _id = createHmac('sha256', secret).update(`${scope}:${by}:${bucket}:${identity}`).digest('hex');
    const item = await limits.findOneAndUpdate({ _id }, { $inc: { count: 1 }, $setOnInsert: { expires } },
      { upsert: true, returnDocument: 'after' });
    if (!item || item.count > max) {
      if (blocked) return blocked(req,res,next);
      res.set('Retry-After', String(Math.ceil((+expires - now) / 1000)));
      return res.status(429).json({ error: 'Too many requests. Please try again later.' });
    }
    next();
  };
}

export function accountSecurity(options: {
  collections: Collections; sessionSecret: string; mfaKey: string;
  ensureWorkspace: (id: ObjectId) => Promise<void>;
}) {
  const { collections, sessionSecret, mfaKey, ensureWorkspace } = options;
  const { users, events } = collections;
  const router = Router();
  const authLimit = sharedLimit(collections, sessionSecret, 'auth', 20);
  const ownerLimit = sharedLimit(collections, sessionSecret, 'auth', 12, 'account');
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
    if (!/^\d{6}$/.test(token)) return false;
    const result = verifySync({ secret: unseal(mfaKey, user), token, epochTolerance: 30, afterTimeStep: user.mfa.step });
    if (!result.valid || !('timeStep' in result)) return false;
    const step = result.timeStep;
    const used = await users.updateOne({ ...active(user), 'mfa.step': { $lt: step } }, { $set: { 'mfa.step': step } });
    return !!used.modifiedCount;
  }
  const login: RequestHandler[] = [authLimit, ownerLimit, async (req, res) => {
    const input = credentials.extend({ code, slug: z.string() }).safeParse(req.body);
    if (!input.success) return res.status(401).json(invalidProof);
    const user = await users.findOne({ ...activeOwner, loginDigest: digest(input.data.slug), email: input.data.email });
    const valid = await validPassword(input.data.password, user?.passwordHash);
    if (!user || !valid || !await useFactor(user, input.data.code)) return res.status(401).json(invalidProof);
    await ensureWorkspace(user._id);
    await establishSession(req, users, user._id, user.sessionVersion);
    await audit(user._id, 'Signed in');
    res.sendStatus(204);
  }];
  router.get('/security', async (req, res) => {
    const user = await users.findOne({ _id: res.locals.ownerId });
    if (!user) return res.sendStatus(401);
    const devices = (user.devices ?? []).filter(d => d.version === req.session.version &&
      Date.now() - +d.started < 7 * 86400000 && Date.now() - +d.lastSeen < 86400000)
      .map(({ id, label, started, lastSeen }) => ({ id, label, started, lastSeen, current: id === req.session.deviceId }));
    const recent = await events.find({ userId: user._id }, { projection: { _id: 0, at: 1, event: 1 } }).sort({ at: -1 }).limit(10).toArray();
    res.json({ devices, recent, remaining: user.mfa!.backup.length });
  });
  router.delete('/security/devices/:id', async (req, res) => {
    const { id } = req.params;
    if (id === req.session.deviceId || !z.uuid().safeParse(id).success) return res.status(400).json({ error: 'Choose another device.' });
    const result = await users.updateOne({ _id: res.locals.ownerId, 'devices.id': id }, { $pull: { devices: { id } } });
    if (!result.modifiedCount) return res.status(404).json({ error: 'Device not found.' });
    await audit(res.locals.ownerId, 'Device signed out');
    res.sendStatus(204);
  });
  return { login, router };
}
