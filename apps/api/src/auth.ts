import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import type { Request } from 'express';
import { ObjectId } from 'mongodb';

declare module 'express-session' {
  interface SessionData {
    userId?: string;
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

export async function establishSession(request: Request, userId: ObjectId) {
  await new Promise<void>((resolve, reject) => {
    request.session.regenerate((error) => error ? reject(error) : resolve());
  });
  request.session.userId = userId.toHexString();
  await new Promise<void>((resolve, reject) => {
    request.session.save((error) => error ? reject(error) : resolve());
  });
}
