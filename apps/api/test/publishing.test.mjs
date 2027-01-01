import assert from 'node:assert/strict';
import { createHash,randomUUID } from 'node:crypto';
import { mkdir,mkdtemp,readFile,readdir,rm,writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname,join } from 'node:path';
import { test } from 'node:test';
import { unzipSync } from 'fflate';
import { fixture,hasDatabase } from './fixture.mjs';
import { cloudflarePages,cloudflareWorkers } from '../dist/cloudflare.js';
import { d1Bundle,textFile } from '../dist/staticSite.js';
import { localD1,origin,slug } from '../../test/d1.mjs';
import { prepareReader } from '../../edge/prepare.mjs';
import { readConfig } from '../dist/config.js';
import { fingerprint } from '../../../scripts/review-candidate.mjs';

const database={skip:!hasDatabase};
const sha=data=>createHash('sha256').update(data).digest('hex');
async function studio(t,publishers=[]) {
  const f=await fixture(t,{publishers});
  const headers=await f.login();
  const workspace=await f.collections.workspaces.findOne({});
  const root=`${f.origin}/api/v1/workspaces/${workspace._id}/vaults`;
  const create=await fetch(root,{method:'POST',headers,body:JSON.stringify({name:'PRIVATE_VAULT',notes:[
    {path:'Public.md',text:'# First page'},{path:'Private.md',text:'PRIVATE_CONTENT'},
    {path:'Extra.md',text:'Unlisted content'},
  ]})});
  const {id}=await create.json();
  for(const provider of publishers) provider.vaultId=id;
  const path=`${root}/${id}`;
  const vault=await (await fetch(path,{headers})).json();
  const settings={title:'Test </title> <script>',theme:'dusk',slug:'example',design:{rss:true},
    included:[vault.notes[0].id,vault.notes[2].id],unlisted:[vault.notes[2].id]};
  const patch=async data=>{
    const r=await fetch(path,{headers,method:'PATCH',body:JSON.stringify(data)});
    assert.equal(r.status,200);
    return r.json();
  };
  const post=(data,h=headers,suffix='')=>fetch(path+'/publishing'+suffix,{headers:h,method:'POST',body:JSON.stringify(data)});
  const history=async()=> (await (await fetch(path+'/publishing',{headers})).json()).history;
  const review=async data=>{
    const r=await post(data);
    assert.equal(r.status,200,await error(r));
    return r.json();
  };
  return {...f,headers,path,id,vault,settings,patch,post,review,history};
}
const error=r=>r.ok?'':r.text();

test('D1 configuration isolates provider credentials and prepares only the Worker and reader',async t=>{
  const {settings}=await localD1(t);
  const base={MONGODB_URI:'mongodb://localhost',SESSION_SECRET:randomUUID(),MFA_KEY:'a'.repeat(64),
    APP_ORIGIN:'https://admin.example',PUBLIC_ORIGIN:'https://public.example'};
  const env={...base,CF_D1_ACCOUNT_ID:settings.account,CF_D1_DATABASE_ID:settings.database,CF_D1_ORIGIN:origin,
    CF_D1_SLUG:slug,CF_D1_API_TOKEN:settings.token,CF_D1_VAULT_ID:settings.vaultId};
  assert.deepEqual(readConfig(env).d1,settings);
  assert.equal(readConfig({...base,CF_D1_API_TOKEN:''}).d1,undefined);
  for(const override of [{CF_D1_DATABASE_ID:''},{CF_D1_SLUG:'../path'},{CF_D1_ORIGIN:origin+'/path'},
    {CF_D1_ORIGIN:'https://example.com'},{PUBLIC_ORIGIN:origin},{CF_D1_API_TOKEN:base.SESSION_SECRET}])
    assert.throws(()=>readConfig({...env,...override}),/D1/);
  const dir=await mkdtemp(join(tmpdir(),'d1-fixture-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const project=join(dir,'worker');
  await assert.rejects(prepareReader('relative',env));
  await assert.rejects(prepareReader(join(process.cwd(),'worker'),env));
  await prepareReader(project,env);
  await assert.rejects(prepareReader(project,env));
  assert.deepEqual((await readdir(project)).sort(),['assets','d1Reader.js','publicPages.js','schema.sql','wrangler.jsonc']);
  const config=JSON.parse(await readFile(join(project,'wrangler.jsonc'),'utf8'));
  assert.equal(config.assets.run_worker_first,true);
  assert.equal(config.preview_urls,false);
  assert.deepEqual(config.vars,{SITE_ORIGIN:origin,SITE_SLUG:slug});
  assert.ok(!JSON.stringify(config).includes(settings.token));
  const files=await readdir(join(project,'assets/reader'));
  assert.ok(files.includes('endpoint.js') && files.includes('LICENSE.txt') && files.includes('NOTICE.md'));
  assert.ok(!files.some(name=>['site.json','standalone.js','static-files.json','setup.html'].includes(name)));
});

test('D1 rejects media, oversized UTF-8, changed bytes and concurrent promotions',async t=>{
  const {provider,db,row,get}=await localD1(t);
  const site={title:'Hello',notes:[],media:[],design:{discovery:'noindex'}};
  assert.throws(()=>d1Bundle({...site,media:[{}]},slug),/attachments/);
  assert.throws(()=>d1Bundle({...site,title:'€'.repeat(350000)},slug),e=>e.status===413);
  const bundle=d1Bundle(site,slug);
  const start=await provider.inspect();
  const publish=await provider.upload(bundle.files,start);
  assert.equal(row().body,null);
  const operation=randomUUID();
  const remote=await publish(slug,operation);
  await assert.rejects(publish(slug,randomUUID()),/changed/);
  assert.equal(await provider.locate(operation,bundle.fingerprint),remote);
  await assert.rejects(provider.locate(operation,'wrong'),/approved/);
  assert.equal((await get('/s/research')).headers.get('x-robots-tag'),'noindex');
  for(const path of ['/s/research/rss.xml','/s/research/sitemap.xml','/s/research?preview=x','/setup',
    '/reader/index.html','/api/v1/sites/'+'0'.repeat(24),'/api/v1/workspaces','/reader/standalone.js'])
    assert.equal((await get(path)).status,404,path);
  const replace=await provider.upload(bundle.files,await provider.inspect());
  db.exec(`UPDATE vaultcms_site SET body='{"notes":[],"media":[],"title":"Changed"}'`);
  await assert.rejects(replace(slug,randomUUID()),/changed/);
  await assert.rejects(provider.inspect(),/outside/);
  assert.equal((await get('/api/v1/sites/'+row().public_id)).status,404);
  assert.equal(JSON.parse(row().body).title,'Changed');
});

test('D1 Studio publishes only reviewed text, reconciles a lost response, rolls back and withdraws',database,async t=>{
  const {provider,row,requests,settings:connection,get,loseNext}=await localD1(t);
  const {settings,patch,post,review,history,collections,id,credentials}=await studio(t,[provider]);
  const data={kind:'d1',revision:1};
  settings.design.discovery='sitemap';
  assert.equal((await post(data)).status,409);
  const preview=async title=>{
    data.revision=(await patch({action:'preview',revision:data.revision,settings:{...settings,title}})).revision;
    return review(data);
  };
  const stale=await preview('Earlier');
  const first=await preview(settings.title);
  assert.equal((await post({...data,approval:stale.approval})).status,409);
  assert.ok(requests.every(r=>r.sql.startsWith('SELECT') && !JSON.stringify(r).includes('First page')));
  assert.equal(first.address,origin+'/s/research');
  assert.equal((await get('/')).status,404);
  assert.equal((await post({...data,approval:first.approval})).status,204);
  assert.equal((await post({...data,approval:first.approval})).status,409);
  assert.equal(row().body,first.content);
  const site=JSON.parse(first.content);
  assert.equal(site.rssPath,'/s/research/rss.xml');
  const api='/api/v1/sites/'+row().public_id;
  assert.equal(await (await get(api)).text(),first.content);
  const base='/s/research';
  const note=base+'/n/'+site.notes[0].id;
  const html=await (await get(note,{headers:{cookie:'private'}})).text();
  assert.ok(html.includes('Public · Test &lt;/title&gt; &lt;script&gt;'));
  assert.equal((await get(base+'/n/'+site.notes[1].id)).headers.get('x-robots-tag'),'noindex');
  for(const path of [base+'/rss.xml',base+'/sitemap.xml']) {
    const text=await (await get(path)).text();
    assert.ok(text.includes(origin+note) && !text.includes(site.notes[1].id));
  }
  const entry=(await history())[0];
  assert.equal(entry.status,'live');
  const next=await preview('Latest');
  assert.equal(row().body,first.content);
  loseNext();
  assert.equal((await post({...data,approval:next.approval})).status,502);
  assert.equal((await history())[0].status,'pending');
  assert.equal((await post({kind:'d1'},undefined,'/refresh')).status,204);
  assert.equal((await history())[0].status,'live');
  assert.equal(requests.filter(r=>r.sql.startsWith('UPDATE')).length,2);
  assert.equal(row().body,next.content);
  const rollback={...data,restore:entry._id};
  const plan=await review(rollback);
  assert.equal(plan.fingerprint,first.fingerprint);
  assert.equal((await post({...rollback,approval:plan.approval})).status,204);
  assert.equal(row().body,first.content);
  const withdrawal={...data,withdraw:true};
  const {approval}=await review(withdrawal);
  assert.equal((await post({...withdrawal,approval})).status,204);
  assert.equal(row().body,null);
  assert.equal((await history())[0].status,'withdrawn');
  for(const path of ['/',api,base,note,base+'/rss.xml',base+'/sitemap.xml'])
    assert.equal((await get(path)).status,404);
  const transmitted=JSON.stringify([requests,first,await history()]);
  for(const value of ['PRIVATE_',credentials.slug,id,'Private.md',connection.token,connection.database])
    assert.ok(!transmitted.includes(value),'Unexpected private material');
  assert.equal((await collections.vaults.findOne({})).live,null);
});

test('ZIP approval binds the exact files, session, revision and destination; no draft or admin data',database,async t=>{
  const f=await studio(t);
  const {settings,post,review,patch}=f;
  const file=randomUUID();
  const dir=join(f.mediaRoot,'vaultcms',f.id);
  await mkdir(dir,{recursive:true});
  await writeFile(join(dir,file),'media');
  await f.collections.vaults.updateOne({},{$set:{media:[
    {id:file,backend:'local',name:'Image.PNG',mime:'image/png',size:5},
    {id:randomUUID(),backend:'local',name:'PRIVATE_FILE.png',mime:'image/png',size:5},
  ]}});
  settings.mediaIds=[file];
  const data={kind:'zip',revision:2};
  await patch({action:'saveStudio',revision:1,settings});
  assert.equal((await post(data)).status,409);
  data.revision=(await patch({action:'preview',revision:2,settings})).revision;
  assert.equal((await post(data,{...f.headers,'X-CSRF-Token':'bad'})).status,403);
  assert.equal((await post(data,{})).status,403);
  assert.equal((await post({...data,kind:'pages'})).status,404);
  const first=await review(data);
  await writeFile(join(dir,file),'other');
  assert.equal((await post({...data,approval:first.approval})).status,409);
  const latest=await review(data);
  const approve={...data,approval:latest.approval};
  assert.equal((await post(approve,await f.login())).status,409);
  const zip=await post(approve);
  assert.equal(zip.status,200,await error(zip));
  assert.equal(zip.headers.get('content-type'),'application/zip');
  const files=unzipSync(new Uint8Array(await zip.arrayBuffer()));
  const names=Object.keys(files).sort();
  assert.deepEqual(names,latest.files.map(f=>f.name));
  assert.equal(sha(names.map(name=>JSON.stringify([name,sha(files[name])])+'\n').join('')),latest.fingerprint);
  const extracted=join(f.mediaRoot,'extracted');
  for(const name of names) {
    assert.match(name,/^(?:(?:assets|media|vendor)\/)?[\w-][\w.-]*$/);
    const output=join(extracted,name);
    await mkdir(dirname(output),{recursive:true});
    await writeFile(output,files[name],{flag:'wx'});
  }
  assert.equal(await fingerprint(extracted),latest.fingerprint);
  assert.equal(Buffer.from(files[`media/${file}.png`]).toString(),'other');
  assert.equal(Buffer.from(files['site.json']).toString(),latest.content);
  assert.equal(JSON.parse(latest.content).notes[1].unlisted,true);
  assert.ok(!files['rss.xml'] && !files['static-files.json'] && !files['standalone.js']);
  assert.ok(files['LICENSE.txt'] && files['NOTICE.md']);
  assert.ok(!Buffer.from(files['index.html']).toString().includes('<script>'));
  const all=Buffer.concat(Object.values(files));
  for(const denied of ['PRIVATE_',f.credentials.slug,f.id,'Private.md','/api/v1/',f.mfaKey,'/s/example/rss.xml'])
    assert.ok(!all.includes(denied),'Unexpected private content');
  assert.equal((await post(approve)).status,409);
  const stale=await review(data);
  await patch({action:'edit',revision:data.revision,id:f.vault.notes[0].id,note:{path:'Public.md',text:'Second'}});
  assert.equal((await post({...data,approval:stale.approval})).status,409);
  assert.equal((await f.collections.vaults.findOne({})).live,null);
});

test('hosting ZIPs bind the destination, reviewed headers, reader and attachments',database,async t=>{
  const f=await studio(t);
  const file=randomUUID();
  const dir=join(f.mediaRoot,'vaultcms',f.id);
  await mkdir(dir,{recursive:true});
  await writeFile(join(dir,file),'media');
  await f.collections.vaults.updateOne({},{$set:{media:[
    {id:file,backend:'local',name:'Sample.png',mime:'image/png',size:5},
  ]}});
  const {revision}=await f.patch({action:'preview',revision:1,settings:{...f.settings,mediaIds:[file]}});
  const fingerprints=new Set();
  for(const [kind,name] of Object.entries({vercel:'vercel.json',netlify:'_headers',render:'render.yaml'})){
    const prefix=kind==='netlify'?'':'public/';
    const input={kind,revision};
    assert.equal((await f.post({...input,withdraw:true})).status,409);
    const plan=await f.review(input);
    assert.equal(plan.config.name,name);
    assert.ok(plan.config.text.includes('no-store') && plan.config.text.includes('nosniff'));
    assert.ok(!plan.config.text.includes(f.settings.title));
    assert.ok(!JSON.stringify(plan).includes('PRIVATE_'));
    if(kind==='netlify') assert.match(plan.config.text,/^\/\*\n  Cache-Control: no-store\n/);
    if(kind==='vercel') assert.equal(JSON.parse(plan.config.text).outputDirectory,'public');
    if(kind==='render'){
      const [site]=JSON.parse(plan.config.text).services;
      assert.equal(site.runtime,'static');
      assert.equal(site.autoDeployTrigger,'off');
      assert.equal(site.staticPublishPath,'./public');
    }
    fingerprints.add(plan.fingerprint);
    const approve={...input,approval:plan.approval};
    assert.equal((await f.post({...approve,kind:'zip'})).status,409);
    const response=await f.post(approve);
    assert.equal(response.status,200);
    const files=unzipSync(new Uint8Array(await response.arrayBuffer()));
    const names=Object.keys(files).sort();
    assert.deepEqual(names,plan.files.map(item=>item.name));
    assert.equal(sha(names.map(path=>JSON.stringify([path,sha(files[path])])+'\n').join('')),plan.fingerprint);
    assert.equal(Buffer.from(files[name]).toString(),plan.config.text);
    assert.equal(Buffer.from(files[prefix+'site.json']).toString(),plan.content);
    assert.equal(Buffer.from(files[prefix+`media/${file}.png`]).toString(),'media');
    assert.ok(files[prefix+'LICENSE.txt'] && files[prefix+'index.html']);
    assert.ok(names.every(path=>path===name || path.startsWith(prefix)));
    assert.equal((await f.post(approve)).status,409);
  }
  assert.equal(fingerprints.size,3);
  assert.equal((await f.collections.vaults.findOne({})).live,null);
  assert.deepEqual(await f.history(),[]);
});

test('external history handles staging failures, lost responses, cleanup, reviewed rollback and withdrawal',database,async t=>{
  let current=null,fail=false,lost=false,removeFail=false;
  const removed=[],published=new Map();
  const provider={kind:'pages',initial:null,maxFileBytes:25*1024**2,
    inspect:async()=>({projectId:'demo',origin:'https://demo.pages.dev',current,branch:'main'}),
    status:async()=> 'success',locate:async key=>published.get(key),
    remove:async id=>{if(removeFail) throw Error('SECRET');removed.push(id);},
    upload:async files=>{
      if(fail) throw Error('SECRET');
      if(files.length>1) {
        const rss=files.find(f=>f.name==='rss.xml').data.toString();
        assert.ok(rss.includes('https://demo.pages.dev/#notes/') && !rss.includes('Unlisted'));
      }
      return async (_,key)=>{
        current=randomUUID();published.set(key,current);
        if(lost) throw Error('SECRET');
        return current;
      };
    }};
  const {patch,settings,review,post,history,collections}=await studio(t,[provider]);
  const data={kind:'pages',revision:2};
  const deploy=async (extra={},status=204)=>{
    const {approval}=await review({...data,...extra});
    const r=await post({...data,...extra,approval});
    const body=await r.text();
    assert.equal(r.status,status,body);
    assert.doesNotMatch(body,/SECRET/);
  };
  await patch({action:'preview',revision:1,settings});
  current='foreign';
  assert.equal((await post(data)).status,409);
  current=null;
  const {approval}=await review(data);
  assert.equal(published.size,0);
  assert.equal((await post({...data,kind:'zip',approval})).status,409);
  await deploy();
  const first=(await history())[0],old=current;
  assert.equal(first.status,'live');
  assert.ok(!first.site && !first.projectId && !first.remote);
  fail=true;
  await deploy({},502);
  assert.equal(current,old);
  assert.equal((await history())[0].status,'failed');
  fail=false; lost=true;
  data.revision=(await patch({action:'preview',revision:2,settings:{...settings,title:'Next'}})).revision;
  await deploy({},502);
  assert.equal((await history())[0].status,'pending');
  assert.equal((await post(data)).status,409);
  lost=false;removeFail=true;
  const refresh=()=>post({kind:'pages'},undefined,'/refresh');
  assert.equal((await refresh()).status,502);
  assert.equal((await history())[0].status,'cleanup');
  removeFail=false;
  assert.equal((await refresh()).status,204);
  assert.deepEqual(removed,[old]);
  const rollback={restore:first._id};
  assert.equal((await review({...data,...rollback})).fingerprint,first.fingerprint);
  await deploy(rollback);
  assert.equal((await history())[0].fingerprint,first.fingerprint);
  await deploy({withdraw:true});
  assert.equal((await history())[0].status,'withdrawn');
  assert.equal(removed.length,3);
  assert.equal((await collections.vaults.findOne({})).live,null);
});

test('a remote promotion is cancelled when the draft changes during upload',database,async t=>{
  let onUpload,promotions=0;
  const provider={kind:'workers',initial:'pinned',maxFileBytes:25*1024**2,
    inspect:async()=>({projectId:'worker',origin:'https://test.demo.workers.dev',current:'pinned',branch:''}),
    upload:async()=>{await onUpload();return async()=>{promotions++;return 'new';};}};
  const {settings,patch,review,post,history,collections}=await studio(t,[provider]);
  const data={kind:'workers',revision:2};
  await patch({action:'preview',revision:1,settings});
  const first=await review(data);
  await collections.vaults.updateOne({},{$set:{'packageReview.expires':new Date(0)}});
  assert.equal((await post({...data,approval:first.approval})).status,409);
  const next=await review(data);
  onUpload=()=>patch({action:'saveStudio',revision:2,settings:{...settings,title:'Different'}});
  assert.equal((await post({...data,approval:next.approval})).status,409);
  assert.equal(promotions,0);
  assert.equal((await history())[0].status,'failed');
  const id=randomUUID();
  await collections.vaults.updateOne({},{$set:{media:[
    {id,backend:'local',name:'large.pdf',mime:'application/pdf',size:25*1024**2+1},
  ]}});
  await patch({action:'preview',revision:3,settings:{...settings,mediaIds:[id]}});
  assert.equal((await post({...data,revision:4})).status,413);
});

test('Cloudflare adapters isolate upload credentials, stage before promotion and check production status',async()=>{
  const token=randomUUID(),account='a'.repeat(32),vaultId='b'.repeat(24);
  const files=[textFile('index.html','<p>Test</p>')];
  const ok=result=>Response.json({success:true,result});
  let promoted=false,deleted=false;
  const pages=cloudflarePages({token,account,vaultId,project:'demo'},async(url,init)=>{
    assert.equal(new URL(url).hostname,'api.cloudflare.com');
    assert.equal(init.redirect,'error');
    assert.equal(init.headers.Authorization,'Bearer '+(url.includes('/pages/assets/')?'jwt':token));
    if(init.method==='DELETE') {
      assert.ok(url.endsWith('/deployments/release?force=true'));
      deleted=true;
      return new Response(null,{status:204});
    }
    if(url.endsWith('/demo')) return ok({id:'demo',name:'demo',subdomain:'demo.pages.dev',production_branch:'main',canonical_deployment:null});
    if(url.endsWith('?env=production')) return ok([]);
    if(url.endsWith('upload-token')) return ok({jwt:'jwt'});
    if(url.endsWith('check-missing')) return ok(JSON.parse(init.body).hashes);
    if(url.endsWith('upload')) {
      const [asset]=JSON.parse(init.body);
      assert.equal(asset.value,files[0].data.toString('base64'));
      assert.match(asset.key,/^[a-f0-9]{32}$/);
      return ok(null);
    }
    if(url.endsWith('upsert-hashes')) return ok(true);
    if(url.endsWith('/deployments')) {
      assert.ok(JSON.parse(init.body.get('manifest'))['/index.html']);
      assert.equal(init.body.get('branch'),'main');promoted=true;
      return ok({id:'release'});
    }
    assert.ok(url.endsWith('/deployments/release'));
    if(deleted) return new Response(null,{status:404});
    return ok({id:'release',environment:'production',latest_stage:{name:'deploy',status:'success'}});
  });
  assert.equal((await pages.inspect()).origin,'https://demo.pages.dev');
  await pages.checkEmpty();
  const promote=await pages.upload(files);
  assert.equal(promoted,false);
  assert.equal(await pages.status(await promote('main',randomUUID())),'success');
  await pages.remove('release');
  assert.equal(deleted,true);
  let hash;
  const workers=cloudflareWorkers({token,account,vaultId,script:'example',initial:'old'},async(url,init)=>{
    assert.equal(init.headers.Authorization,'Bearer '+(url.includes('/assets/upload?')?'upload':token));
    if(url.endsWith('/workers/subdomain')) return ok({subdomain:'demo'});
    if(url.endsWith('/example/subdomain')) return ok({enabled:true,previews_enabled:false});
    if(url.endsWith('/assets-upload-session')) {
      hash=JSON.parse(init.body).manifest['/index.html'].hash;
      return ok({jwt:'upload',buckets:[[hash]]});
    }
    if(url.includes('/assets/upload?')) {
      assert.equal(await init.body.get(hash).text(),files[0].data.toString('base64'));
      return ok({jwt:'complete'});
    }
    if(url.endsWith('/versions')) {
      assert.equal(JSON.parse(init.body.get('metadata')).assets.jwt,'complete');
      return ok({id:'version'});
    }
    assert.ok(url.endsWith('/deployments'));
    if(!init.method) return ok({deployments:[{id:'old'}]});
    assert.deepEqual(JSON.parse(init.body).versions,[{version_id:'version',percentage:100}]);
    return ok({id:'new'});
  });
  assert.equal((await workers.inspect()).origin,'https://example.demo.workers.dev');
  assert.equal(await (await workers.upload(files))('',randomUUID()),'new');
  const base={MONGODB_URI:'mongodb://localhost',SESSION_SECRET:token,MFA_KEY:'a'.repeat(64),
    APP_ORIGIN:'https://admin.example',PUBLIC_ORIGIN:'https://public.example'};
  assert.throws(()=>readConfig({...base,CF_PAGES_API_TOKEN:token}),/all four/);
  assert.throws(()=>readConfig({...base,CF_WORKERS_API_TOKEN:token}),/all five/);
  const cloud={...base,INSTALL_PROFILE:'cloud'};
  assert.equal(readConfig(cloud).driver,'disabled');
  assert.equal(readConfig(base).driver,'local');
  assert.throws(()=>readConfig({...cloud,STORAGE_DRIVER:'local'}),/Cloud installations/);
  assert.throws(()=>readConfig({...cloud,STORAGE_DRIVER:'r2',CLAMAV_DISABLED:'true'}),/scanning/);
});

test('text-only installations refuse uploads before scanning or writing',database,async t=>{
  let scanned=false;
  const {login,origin,collections}=await fixture(t,{driver:'disabled',scan:async()=>{scanned=true;return true;}});
  const headers=await login();
  const workspace=await collections.workspaces.findOne({});
  const path=`${origin}/api/v1/workspaces/${workspace._id}/vaults`;
  const {id}=await (await fetch(path,{headers,method:'POST',body:JSON.stringify({name:'Notes',notes:[]})})).json();
  const r=await fetch(`${path}/${id}/media?name=test.png&revision=1`,{method:'POST',
    headers:{...headers,'Content-Type':'application/octet-stream'},body:Buffer.from('fixture')});
  assert.equal(r.status,403);
  assert.equal(scanned,false);
  assert.equal(await collections.uploads.countDocuments(),0);
});
