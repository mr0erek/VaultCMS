import type { Request } from 'express';
import { ObjectId } from 'mongodb';
import type { OwnerSession } from './ownerAccess.js';
export { hashPassword,validPassword } from './proof.js';

declare module 'express-session' {
  interface SessionData {
    userId?: string;
    issuedAt?: number;
    version?: number;
    deviceId?: string;
    csrf?: string;
  }
}

export function objectId(value?: string) {
  return value && /^[a-f0-9]{24}$/i.test(value) ? new ObjectId(value) : null;
}

export function generation(version = 0) {
  return version ? { sessionVersion: version } : { $or: [{ sessionVersion: 0 }, { sessionVersion: { $exists: false } }] };
}

export async function establishSession(request:Request,session:OwnerSession) {
  await new Promise<void>((resolve, reject) => {
    request.session.regenerate((error) => error ? reject(error) : resolve());
  });
  Object.assign(request.session,session);
  await new Promise<void>((resolve, reject) => {
    request.session.save((error) => error ? reject(error) : resolve());
  });
}
