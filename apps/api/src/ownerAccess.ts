import { randomBytes,randomUUID } from 'node:crypto';
import { verifySync } from 'otplib';
import { z } from 'zod';
import { digest,openFactor,validPassword } from './proof.js';
import { credentials } from './validation.js';

export const idleMs=86400000;
export const lifetimeMs=7*idleMs;
export const deviceLimit=25;
export const seenIntervalMs=60000;
export type Device={id:string;label:string;started:Date;lastSeen:Date;version:number};
export type Profile={email:string;theme?:'system'|'dark'|'light'};
export type LoginRecord={id:string;version:number;passwordHash:string;
  mfa:{encrypted:string;step:number;backup:string[]}};
export type Factor={step:number}|{backup:string};
export type SecurityEvent='Recovery code used'|'Signed in'|'Device signed out';
export type SecurityInfo={devices:Device[];remaining:number;recent:{event:string;at:Date}[]};
const sessionFields=z.object({
  userId:z.string().regex(/^[0-9a-f]{24}$/),version:z.int().nonnegative(),deviceId:z.uuid(),
  issuedAt:z.int().positive(),csrf:z.string().regex(/^[\w-]{43}$/),
});
export type OwnerSession=z.infer<typeof sessionFields>;
export type Actor=Pick<OwnerSession,'userId'|'version'|'deviceId'>;
export interface OwnerStore {
  address():Promise<{id:string;loginDigest:string}|null>;
  login(email:string,loginDigest:string):Promise<LoginRecord|null>;
  // Claim the factor and register exactly one device in a single transaction.
  claim(record:LoginRecord,factor:Factor,device:Device):Promise<boolean>;
  current(actor:Actor,now:Date):Promise<Profile|null>;
  security(actor:Actor,now:Date):Promise<SecurityInfo|null>;
  revoke(actor:Actor,target:string,now:Date):Promise<boolean>;
  revokeAll(actor:Actor,now:Date):Promise<boolean>;
  appearance(actor:Actor,theme:NonNullable<Profile['theme']>,now:Date):Promise<boolean>;
  audit(userId:string,event:SecurityEvent):Promise<void>;
  count(key:string,expires:Date):Promise<number>;
}

const loginInput=credentials.extend({code:z.string().trim().max(32),slug:z.string().regex(/^[\w-]{43}$/)});
function deviceName(agent:string) {
  const browser=/Edg\//.test(agent)?'Edge':/Firefox/.test(agent)?'Firefox'
    :/Chrome/.test(agent)?'Chrome':/Safari/.test(agent)?'Safari':'Browser';
  const os=/Android|Windows|iPhone|iPad|Macintosh|Linux/.exec(agent)?.[0];
  return os?`${browser} · ${os}`:browser;
}

export async function audit(store:OwnerStore,id:string,event:SecurityEvent) {
  try { await store.audit(id,event); }
  catch { console.error('Security event storage unavailable.'); }
}

export async function signIn(store:OwnerStore,mfaKey:string,body:unknown,agent:string):Promise<OwnerSession|null> {
  const parsed=loginInput.safeParse(body);
  if(!parsed.success) return null;
  const {email,slug,password,code}=parsed.data;
  const record=await store.login(email,digest(slug));
  const valid=await validPassword(password,record?.passwordHash);
  if(!record || !valid) return null;
  const backup=digest(code);
  let factor:Factor;
  if(record.mfa.backup.includes(backup)) factor={backup};
  else {
    if(!/^\d{6}$/.test(code)) return null;
    const secret=openFactor(mfaKey,record.id,record.mfa.encrypted);
    const result=verifySync({secret,token:code,epochTolerance:30,afterTimeStep:record.mfa.step});
    if(!result.valid || !('timeStep' in result)) return null;
    factor={step:result.timeStep};
  }
  const started=new Date();
  const device={id:randomUUID(),label:deviceName(agent),started,lastSeen:started,version:record.version};
  if(!await store.claim(record,factor,device)) return null;
  if('backup' in factor) await audit(store,record.id,'Recovery code used');
  return {userId:record.id,version:record.version,deviceId:device.id,issuedAt:+started,
    csrf:randomBytes(32).toString('base64url')};
}

export function sessionData(value:unknown,now:Date) {
  const parsed=sessionFields.safeParse(value);
  if(!parsed.success || parsed.data.issuedAt>+now || +now-parsed.data.issuedAt>=lifetimeMs) return null;
  return parsed.data;
}

export async function authorize(store:OwnerStore,value:unknown,now=new Date()) {
  const actor=sessionData(value,now);
  if(!actor) return null;
  const profile=await store.current(actor,now);
  return profile && {actor,profile};
}

export async function securityInfo(store:OwnerStore,actor:Actor,now=new Date()) {
  const info=await store.security(actor,now);
  if(!info) return null;
  const devices=info.devices.filter(d=>d.version===actor.version &&
    +now-+d.started<lifetimeMs && +now-+d.lastSeen<idleMs)
    .map(({id,label,started,lastSeen})=>({id,label,started,lastSeen,current:id===actor.deviceId}));
  return {devices,recent:info.recent,remaining:info.remaining};
}
