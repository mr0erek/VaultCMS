import { createHmac } from 'node:crypto';
import { Router, type RequestHandler } from 'express';
import { ipKeyGenerator } from 'express-rate-limit';
import { z } from 'zod';
import { establishSession } from './auth.js';
import { audit,securityInfo,sessionData,signIn,type OwnerStore } from './ownerAccess.js';

const invalidProof = { error: 'Check your password and authentication code. Use a fresh code for each request.' };
const windowMs = 15 * 60000;

// Fixed windows keyed by a pseudonymous IP subnet or the owner. The
// bucket number enforces expiration even before MongoDB's TTL sweep runs.
export function sharedLimit(store:OwnerStore, secret: string, scope: string, max: number,
  by: 'ip' | 'account' = 'ip', blocked?: RequestHandler): RequestHandler {
  return async (req, res, next) => {
    const identity = by === 'account' ? String(res.locals.ownerId) : ipKeyGenerator(req.ip ?? 'unknown');
    const now = Date.now();
    const bucket = Math.floor(now / windowMs);
    const expires = new Date((bucket + 1) * windowMs);
    const _id = createHmac('sha256', secret).update(`${scope}:${by}:${bucket}:${identity}`).digest('hex');
    const count=await store.count(_id,expires);
    if (!Number.isSafeInteger(count) || count<1 || count>max) {
      if (blocked) return blocked(req,res,next);
      res.set('Retry-After', String(Math.ceil((+expires - now) / 1000)));
      return res.status(429).json({ error: 'Too many requests. Please try again later.' });
    }
    next();
  };
}

export function accountSecurity(options: {
  store:OwnerStore; sessionSecret: string; mfaKey: string;
  ensureWorkspace: (id:string) => Promise<void>;
}) {
  const { store, sessionSecret, mfaKey, ensureWorkspace } = options;
  const router = Router();
  const authLimit = sharedLimit(store, sessionSecret, 'auth', 20);
  const ownerLimit = sharedLimit(store, sessionSecret, 'auth', 12, 'account');
  const login: RequestHandler[] = [authLimit, ownerLimit, async (req, res) => {
    const session=await signIn(store,mfaKey,req.body,req.get('user-agent')??'');
    if(!session) return res.status(401).json(invalidProof);
    try {
      await ensureWorkspace(session.userId);
      const previous=sessionData(req.session,new Date());
      if(previous) await store.revoke(previous,previous.deviceId,new Date());
      await establishSession(req,session);
    } catch(error) {
      // Do not leave a usable device if session persistence fails.
      await store.revoke(session,session.deviceId,new Date());
      throw error;
    }
    await audit(store,session.userId,'Signed in');
    res.sendStatus(204);
  }];
  router.get('/security', async (req, res) => {
    const info=await securityInfo(store,res.locals.actor);
    if(!info) return res.sendStatus(401);
    res.json(info);
  });
  router.delete('/security/devices/:id', async (req, res) => {
    const { id } = req.params;
    if (id === req.session.deviceId || !z.uuid().safeParse(id).success) return res.status(400).json({ error: 'Choose another device.' });
    if (!await store.revoke(res.locals.actor,id,new Date())) return res.status(404).json({ error: 'Device not found.' });
    await audit(store,res.locals.actor.userId,'Device signed out');
    res.sendStatus(204);
  });
  return { login, router };
}
