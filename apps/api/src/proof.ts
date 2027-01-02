import { createCipheriv,createDecipheriv,createHash,randomBytes,scrypt,timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { verifySync } from 'otplib';

const derive=promisify(scrypt);
const keyLength=64;

export async function hashPassword(password:string) {
  const salt=randomBytes(16).toString('hex');
  const key=await derive(password,salt,keyLength) as Buffer;
  return `${salt}:${key.toString('hex')}`;
}

export async function validPassword(password:string,hash?:string) {
  const [salt,encoded]=hash?hash.split(':'):[randomBytes(16).toString('hex'),''];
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
function ownerBytes(id:string) {
  if(!/^[a-f0-9]{24}$/.test(id)) throw Error('Invalid owner ID.');
  return Buffer.from(id,'hex');
}

export class InvalidEnrollmentCode extends Error {}

export function enrollFactor(key:string,id:string,secret:string,code:string) {
  const result=verifySync({secret,token:code,epochTolerance:30});
  if(!result.valid || !('timeStep' in result)) throw new InvalidEnrollmentCode('Invalid enrollment code.');
  const iv=randomBytes(12);
  const cipher=createCipheriv('aes-256-gcm',Buffer.from(key,'hex'),iv);
  cipher.setAAD(ownerBytes(id));
  // Pass the exact UTF-8 bytes on both Node and workerd.
  const data=Buffer.concat([cipher.update(Buffer.from(secret,'utf8')),cipher.final()]);
  const encrypted=Buffer.concat([iv,cipher.getAuthTag(),data]).toString('base64');
  const codes=Array.from({length:8},()=>randomBytes(16).toString('hex'));
  return {codes,mfa:{encrypted,step:result.timeStep,backup:codes.map(digest)}};
}

export function openFactor(key:string,id:string,encrypted:string) {
  const data=Buffer.from(encrypted,'base64');
  const cipher=createDecipheriv('aes-256-gcm',Buffer.from(key,'hex'),data.subarray(0,12));
  cipher.setAAD(ownerBytes(id));
  cipher.setAuthTag(data.subarray(12,28));
  return Buffer.concat([cipher.update(data.subarray(28)),cipher.final()]).toString();
}
