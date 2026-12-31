import { randomBytes, randomUUID, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import type { Request } from 'express';
import { ObjectId, type Collection } from 'mongodb';
import type { User } from './db.js';

declare module 'express-session' {
  interface SessionData {
    userId?: string;
    issuedAt?: number;
    version?: number;
    deviceId?: string;
    csrf?: string;
  }
}

const derive = promisify(scrypt);
const keyLength = 64;
const placeholderSalt = randomBytes(16).toString('hex');

export async function hashPassword(password: string) {
  const salt = randomBytes(16).toString('hex');
  const key = (await derive(password, salt, keyLength)) as Buffer;
  return `${salt}:${key.toString('hex')}`;
}

export async function validPassword(password: string, hash?: string) {
  const [salt, encoded] = hash ? hash.split(':') : [placeholderSalt, ''];
  const candidate = (await derive(password, salt, keyLength)) as Buffer;
  const expected = Buffer.from(encoded, 'hex');
  return expected.length === candidate.length && timingSafeEqual(expected, candidate);
}

export function objectId(value?: string) {
  return value && /^[a-f0-9]{24}$/i.test(value) ? new ObjectId(value) : null;
}

export function generation(version = 0) {
  return version ? { sessionVersion: version } : { $or: [{ sessionVersion: 0 }, { sessionVersion: { $exists: false } }] };
}

function deviceName(agent: string) {
  const browser = /Edg\//.test(agent) ? 'Edge' : /Firefox/.test(agent) ? 'Firefox'
    : /Chrome/.test(agent) ? 'Chrome' : /Safari/.test(agent) ? 'Safari' : 'Browser';
  const os = /Android|Windows|iPhone|iPad|Macintosh|Linux/.exec(agent)?.[0];
  return os ? `${browser} · ${os}` : browser;
}

export async function establishSession(request: Request, users: Collection<User>, userId: ObjectId, version = 0) {
  const id = randomUUID();
  const started = new Date();
  const device = { id, label: deviceName(request.get('user-agent') ?? ''), started, lastSeen: started, version };
  const result = await users.updateOne({ _id: userId, disabled: { $ne: true }, ...generation(version) }, {
    $push: { devices: { $each: [device], $slice: -25 } },
  });
  if (!result.matchedCount) throw Error('Account changed during login.');
  if (request.session.deviceId) {
    const previous = objectId(request.session.userId);
    if (previous) await users.updateOne({ _id: previous }, { $pull: { devices: { id: request.session.deviceId } } });
  }
  await new Promise<void>((resolve, reject) => {
    request.session.regenerate((error) => error ? reject(error) : resolve());
  });
  request.session.userId = userId.toHexString();
  request.session.issuedAt = Date.now();
  request.session.version = version;
  request.session.deviceId = id;
  request.session.csrf = randomBytes(32).toString('base64url');
  await new Promise<void>((resolve, reject) => {
    request.session.save((error) => error ? reject(error) : resolve());
  });
}
