import { createDecipheriv,createHash,randomBytes,scrypt,timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';

const derive=promisify(scrypt);
const keyLength=64;
const placeholderSalt=randomBytes(16).toString('hex');

export async function hashPassword(password:string) {
  const salt=randomBytes(16).toString('hex');
  const key=await derive(password,salt,keyLength) as Buffer;
  return `${salt}:${key.toString('hex')}`;
}

export async function validPassword(password:string,hash?:string) {
  const [salt,encoded]=hash?hash.split(':'):[placeholderSalt,''];
  const candidate=await derive(password,salt,keyLength) as Buffer;
  const expected=Buffer.from(encoded,'hex');
  return expected.length===candidate.length && timingSafeEqual(expected,candidate);
}

export const digest=(value:string)=>createHash('sha256').update(value).digest('hex');
export const newSlug=()=>randomBytes(32).toString('base64url');
export function matchesSlug(value:unknown,expected?:string) {
  return typeof value==='string' && /^[\w-]{43}$/.test(value) && !!expected &&
    /^[a-f0-9]{64}$/.test(expected) && timingSafeEqual(Buffer.from(digest(value)),Buffer.from(expected));
}

// Existing installations authenticate the 12 raw owner ID bytes as GCM AAD.
export function openFactor(key:string,id:string,encrypted:string) {
  if(!/^[a-f0-9]{24}$/.test(id)) throw Error('Invalid owner ID.');
  const data=Buffer.from(encrypted,'base64');
  const cipher=createDecipheriv('aes-256-gcm',Buffer.from(key,'hex'),data.subarray(0,12));
  cipher.setAAD(Buffer.from(id,'hex'));
  cipher.setAuthTag(data.subarray(12,28));
  return Buffer.concat([cipher.update(data.subarray(28)),cipher.final()]).toString();
}
