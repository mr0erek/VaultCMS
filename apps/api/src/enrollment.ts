import { timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import { digest } from './proof.js';
import { credentials } from './validation.js';

export const setupCookie='__Host-vaultcms.setup';
export const claimLimit=20;
export const factorLimit=5;
export const claimLifetime=10*60000;
const token=z.string().regex(/^[a-f0-9]{64}$/);
const claim=z.strictObject({token});
export const complete=credentials.extend({code:z.string().regex(/^\d{6}$/)});

export function setupProof(value:unknown,expires:number,keys:(string|undefined)[]) {
  const key=token.safeParse(value);
  const now=Date.now();
  if(!key.success || !Number.isSafeInteger(expires) || expires<=now || expires>now+30*60000 ||
    keys.some(other=>other?.toLowerCase()===key.data)) throw Error('Invalid setup configuration.');
  return digest(key.data);
}

export function validClaim(body:unknown,proof:string) {
  const input=claim.safeParse(body);
  return input.success && timingSafeEqual(Buffer.from(proof),Buffer.from(digest(input.data.token)));
}
