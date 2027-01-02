// Local binding only: no public reader, deployed Worker, credentials or real vault.
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { exerciseSql } from './draftContract.mjs';
import { exerciseSqlAccess } from './accessContract.mjs';
import { exerciseMigration } from './migrationContract.mjs';

const {Miniflare,convertV4MiniflareOptions}=createRequire(resolve(process.argv[2]??'.','package.json'))('miniflare');
const worker=new Miniflare(convertV4MiniflareOptions({
  host:'127.0.0.1',port:0,cf:false,compatibilityDate:'2026-06-01',
  modules:true,script:'export default {fetch(){return new Response(null,{status:404})}}',
  d1Databases:['PRIVATE_TEST','MIGRATION_TEST'],outboundService:()=>new Response(null,{status:403}),
}));
try {
  const db=await worker.getD1Database('PRIVATE_TEST');
  await exerciseSqlAccess(db);
  console.log('Owner access, MFA, revocation and session contracts passed using disposable local D1.');
  await exerciseSql(db);
  console.log('Catalog, private editing, RSS, media metadata and reviewed publication passed using disposable local D1.');
  await exerciseMigration(await worker.getD1Database('MIGRATION_TEST'));
  console.log('Private SQL content rehearsal passed on a second disposable local D1 database.');
} finally {
  await worker.dispose();
}
