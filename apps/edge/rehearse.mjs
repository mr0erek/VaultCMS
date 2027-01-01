// Optional workerd compatibility check. Load Miniflare from an isolated
// dependency directory; never load Wrangler config, credentials or bindings.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp,readFile,rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join,resolve } from 'node:path';
import { prepareReader } from './prepare.mjs';
import { d1Bundle } from '../api/dist/staticSite.js';
import { origin, simulatedD1, slug } from '../test/d1.mjs';

const {Miniflare,convertV4MiniflareOptions}=createRequire(resolve(process.argv[2]??'.','package.json'))('miniflare');
const scratch=await mkdtemp(join(tmpdir(),'vaultcms-worker-'));
const folder=join(scratch,'reader');
let worker;
try {
  await prepareReader(folder,{CF_D1_ORIGIN:origin,CF_D1_DATABASE_ID:randomUUID(),CF_D1_SLUG:slug});
  const config=JSON.parse(await readFile(join(folder,'wrangler.jsonc'),'utf8'));
  worker=new Miniflare(convertV4MiniflareOptions({
    host:'127.0.0.1',port:0,cf:false,compatibilityDate:config.compatibility_date,
    modulesRoot:folder,modules:['d1Reader.js','publicPages.js'].map(file=>({type:'ESModule',path:join(folder,file)})),
    bindings:config.vars,d1Databases:['LIVE'],
    assets:{directory:join(folder,'assets'),binding:'ASSETS',run_worker_first:true,routerConfig:{has_user_worker:true},
      assetConfig:{html_handling:'none',not_found_handling:'none'}},
    outboundService:()=>new Response(null,{status:403}),
  }));
  const db=await worker.getD1Database('LIVE');
  const schema=await readFile(join(folder,'schema.sql'),'utf8');
  for(const sql of schema.split(';').filter(s=>s.trim())) await db.prepare(sql).run();
  const get=async(path,method='GET')=>{
    const response=await worker.dispatchFetch(origin+path,{method,redirect:'manual'});
    if(response.status===500) throw Error((await response.text()).slice(0,1200));
    return response;
  };
  assert.equal((await get('/')).status,404);
  const id=randomUUID();
  const site={title:'Field notes',theme:'paper',notes:[{id,path:'Start.md',text:'# Start'}],media:[],
    design:{rss:true,discovery:'sitemap'},rssPath:'/s/research/rss.xml'};
  const {provider}=simulatedD1(async(sql,params)=>(await db.prepare(sql).bind(...params).all()).results);
  const write=await provider.inspect();
  const publish=await provider.upload(d1Bundle(site,slug).files,write);
  const remote=await publish(slug,randomUUID());
  assert.equal(await provider.status(remote),'success');
  await assert.rejects(publish(slug,randomUUID()),/changed/);
  const base='/s/research';
  const api='/api/v1/sites/'+write.publicId;
  assert.equal((await get('/')).headers.get('location'),origin+base);
  assert.deepEqual(await (await get(api)).json(),site);
  assert.match(await (await get(base+'/n/'+id)).text(),/Start · Field notes/);
  assert.match(await (await get(base+'/rss.xml')).text(),/<title>Start<\/title>/);
  assert.ok((await (await get(base+'/sitemap.xml')).text()).includes(id));
  assert.equal((await get('/reader/app.js')).status,200);
  assert.equal((await get('/reader/index.html')).status,404);
  assert.equal((await get(base,'POST')).status,405);
  assert.equal((await get('/setup')).status,404);
  const withdraw=await provider.upload(d1Bundle(undefined,slug).files,await provider.inspect());
  assert.equal(await provider.status(await withdraw(slug,randomUUID())),'success');
  assert.equal((await get(api)).status,404);
  console.log('Local workerd, D1 and reader assets passed.');
} finally {
  await worker?.dispose();
  await rm(scratch,{force:true,recursive:true,maxRetries:3});
}
