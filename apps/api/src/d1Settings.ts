import { z } from 'zod';

export const readerSettings=z.object({
  CF_D1_DATABASE_ID:z.uuid(),
  CF_D1_ORIGIN:z.string().regex(/^https:\/\/[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.workers\.dev$/),
  CF_D1_SLUG:z.string().min(3).max(48).regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/),
});

const settings=readerSettings.extend({
  CF_D1_ACCOUNT_ID:z.string().regex(/^[a-f0-9]{32}$/i),
  CF_D1_API_TOKEN:z.string().regex(/^\S{20,512}$/),
  CF_D1_VAULT_ID:z.string().regex(/^[0-9a-f]{24}$/),
});

export function readD1(input:NodeJS.ProcessEnv) {
  if(!Object.keys(settings.shape).some(name=>input[name])) return;
  const result=settings.safeParse(input);
  if(!result.success) throw Error('Check all six CF_D1_ settings or leave them empty.');
  const data=result.data;
  return {account:data.CF_D1_ACCOUNT_ID,database:data.CF_D1_DATABASE_ID,token:data.CF_D1_API_TOKEN,
    origin:data.CF_D1_ORIGIN,slug:data.CF_D1_SLUG,vaultId:data.CF_D1_VAULT_ID};
}
