// Local binding only: no public reader, deployed Worker, credentials or real vault.
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { exerciseSql } from './draftContract.mjs';
import { exerciseSqlAccess } from './accessContract.mjs';

const {Miniflare,convertV4MiniflareOptions}=createRequire(resolve(process.argv[2]??'.','package.json'))('miniflare');
const worker=new Miniflare(convertV4MiniflareOptions({
  host:'127.0.0.1',port:0,cf:false,compatibilityDate:'2026-06-01',
  modules:true,script:'export default {fetch(){return new Response(null,{status:404})}}',
  d1Databases:['PRIVATE_TEST'],outboundService:()=>new Response(null,{status:403}),
}));
try {
  const db=await worker.getD1Database('PRIVATE_TEST');
  await exerciseSqlAccess(db);
  console.log('Owner access, MFA, revocation and session contracts passed using disposable local D1.');
  await exerciseSql(db);
  console.log('Private catalog, editor, Explorer, imports, Markdown, Canvas and Base contracts passed using disposable local D1.');
} finally {
  await worker.dispose();
}
