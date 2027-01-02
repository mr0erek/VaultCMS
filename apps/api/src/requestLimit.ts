import { createHmac } from 'node:crypto';
import type { OwnerStore } from './ownerAccess.js';

const windowMs=15*60000;

// Preserve the existing bucket keys across transports and replicas. Expiry
// does not depend on the database having cleaned up the previous window.
export async function retryAfter(store:OwnerStore,secret:string,scope:string,max:number,
  by:'ip'|'account',identity:string) {
  const now=Date.now(),bucket=Math.floor(now/windowMs);
  const expires=new Date((bucket+1)*windowMs);
  const key=createHmac('sha256',secret).update(`${scope}:${by}:${bucket}:${identity}`).digest('hex');
  const count=await store.count(key,expires);
  return Number.isSafeInteger(count) && count>=1 && count<=max?0:Math.ceil((+expires-now)/1000);
}
