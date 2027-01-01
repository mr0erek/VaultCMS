import assert from 'node:assert/strict';
import {generateKeyPairSync,randomUUID,verify} from 'node:crypto';
import {mkdtemp,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {test} from 'node:test';
import {fixture,hasDatabase} from './fixture.mjs';
import {readConfig} from '../dist/config.js';
import {documents} from '../dist/content.js';
import {githubContent} from '../dist/github.js';

const name='demo/writing', head='a'.repeat(40), next='b'.repeat(40), ref='branch-id';
test('GitHub App pins repository and branch, limits tokens and uses one conditional mutation',async t=>{
  const folder=await mkdtemp(join(tmpdir(),'vaultcms-github-'));
  t.after(()=>rm(folder,{recursive:true,force:true}));
  const {privateKey,publicKey}=generateKeyPairSync('rsa',{modulusLength:2048});
  const keyFile=join(folder,'app.pem');
  await writeFile(keyFile,privateKey.export({format:'pem',type:'pkcs8'}),{mode:0o600});
  const env={MONGODB_URI:'mongodb://localhost',MFA_KEY:'a'.repeat(64),SESSION_SECRET:randomUUID(),
    APP_ORIGIN:'https://admin.example.org',PUBLIC_ORIGIN:'https://public.example.org',
    GH_SYNC_REPOSITORY:name,GH_SYNC_REPOSITORY_ID:'42',GH_SYNC_APP_ID:'12',GH_SYNC_INSTALLATION_ID:'16',
    GH_SYNC_PRIVATE_KEY_FILE:keyFile,GH_SYNC_VAULT_ID:'1'.repeat(24)};
  assert.throws(()=>readConfig({...env,GH_SYNC_PRIVATE_KEY_FILE:''}),/six GH_SYNC/);
  assert.throws(()=>readConfig({...env,GH_SYNC_REPOSITORY:'../example'}));
  const config=readConfig(env).github;
  let token,permission,issued=0,revoked=0,writes=0,validated=false,current=head,fail=false;
  const repo={id:42,full_name:name,private:true,visibility:'private',fork:false,disabled:false,archived:false,default_branch:'main'};
  const file={path:'A.md',mode:'100644',type:'blob',size:4,sha:'c'.repeat(40)};
  const adapter=await githubContent(config,async(url,options)=>{
    assert.equal(new URL(url).origin,'https://api.github.com');
    assert.equal(options.redirect,'error');
    const path=new URL(url).pathname,body=options.body && JSON.parse(options.body);
    if(path==='/app/installations/16/access_tokens'){
      const [header,payload,sig]=options.headers.Authorization.slice(7).split('.');
      assert.ok(verify('RSA-SHA256',Buffer.from(header+'.'+payload),publicKey,Buffer.from(sig,'base64url')));
      assert.equal(JSON.parse(Buffer.from(payload,'base64url')).iss,'12');
      permission=body.permissions.contents;
      assert.deepEqual(body,{repository_ids:[42],permissions:{contents:permission}});
      issued++;
      token=randomUUID();
      return Response.json({token});
    }
    assert.equal(options.headers.Authorization,'Bearer '+token);
    if(path==='/installation/token'){
      assert.equal(options.method,'DELETE');
      revoked++;
      return new Response(null,{status:204});
    }
    const root='/repos/'+name;
    if(path===root) return Response.json(repo);
    if(path===root+'/git/ref/heads/vaultcms-content')
      return Response.json({ref:'refs/heads/vaultcms-content',node_id:ref,object:{type:'commit',sha:current}});
    if(path===root+'/git/commits/'+head) return Response.json({sha:head,tree:{sha:next}});
    if(path===root+'/git/trees/'+next)
      return Response.json({truncated:false,tree:[{type:'tree',path:'content',sha:head,mode:'040000'}]});
    if(path===root+'/git/trees/'+head) return Response.json({truncated:false,tree:[file]});
    assert.equal(path,'/graphql');
    if(body.query.startsWith('query')){
      assert.equal(permission,'read');
      assert.ok(body.query.includes(file.sha));
      return Response.json({data:{repository:{databaseId:42,isPrivate:true,
        f0:{oid:file.sha,text:'Test',isBinary:false,isTruncated:false}}}});
    }
    assert.ok(validated);
    assert.equal(permission,'write');
    const {branch,expectedHeadOid,fileChanges}=body.variables.input;
    assert.deepEqual(branch,{id:ref});
    assert.equal(expectedHeadOid,head);
    assert.deepEqual(fileChanges,{additions:['A.md','Notes/B.md'].map(path=>({path:'content/'+path,contents:'SGk='}))});
    writes++;
    return Response.json(fail?{errors:[{message:'PRIVATE_ERROR'}]}:{data:{createCommitOnBranch:{commit:{oid:next}}}});
  });
  const base=await adapter.read();
  assert.deepEqual(base,{head,ref,files:[{path:'A.md',text:'Test'}]});
  const save=()=>adapter.commit(base,[{path:'A.md',text:'Hi'},{path:'Notes/B.md',text:'Hi'}],async()=>{validated=true;});
  current=next;
  await assert.rejects(save,/branch changed/);
  assert.equal(validated,false);
  current=head;
  repo.private=false;
  await assert.rejects(save,/pinned private/);
  repo.private=true;
  repo.id=43;
  await assert.rejects(save,/pinned private/);
  repo.id=42;
  file.mode='120000';
  await assert.rejects(adapter.read,/verify GitHub/);
  assert.equal(writes,0);
  assert.equal(await save(),next);
  fail=true;
  await assert.rejects(save,/not confirmed/);
  assert.equal(writes,2);
  assert.equal(issued,revoked);
  for(const path of ['../A.md','_private/A.md','session-test.md','.github/info.md','A.pdf','foo//A.md','A.md/extra.md','a.MD'])
    assert.throws(()=>documents([{path:'A.md',text:''},{path,text:''}]));
});

test('GitHub comparisons restrict writes to the reviewed selection, owner session and remote revision',{skip:!hasDatabase},async t=>{
  let invalidate=false;
  const remote={head,ref,files:[{path:'A.md',text:'Old'},{path:'Remote.md',text:'Keep'}]};
  const writes=[];
  const repository={name,identity:'demo',read:async()=>remote,commit:async(base,files,validate)=>{
    if(invalidate) await f.collections.vaults.updateOne({},{$inc:{revision:1}});
    await validate();
    writes.push(files);
    return next;
  }};
  const f=await fixture(t,{repository});
  const headers=await f.login(),workspace=await f.collections.workspaces.findOne({});
  const root=`${f.origin}/api/v1/workspaces/${workspace._id}/vaults`;
  const send=(url,data,h=headers,method='POST')=>fetch(url,{method,headers:h,body:JSON.stringify(data)});
  const {id}=await (await send(root,{name:'PRIVATE',notes:[
    {path:'A.md',text:'---\nsecret: PRIVATE\n---\nExample'},{path:'Other.md',text:'PRIVATE'},
    {path:'B.md',text:'Chapter'}],resources:[{path:'A.canvas',text:JSON.stringify({
      nodes:[{id:'card',type:'text',x:10,y:20,width:200,height:80,text:'Card',hidden:'PRIVATE'}],edges:[]})}]})).json();
  const url=root+'/'+id;
  let revision=1;
  const post=(action,options={},h)=>send(url+'/github',{action,revision,...options},h);
  assert.equal((await post('compare')).status,404);
  repository.vaultId=id;
  const vault=await (await fetch(url,{headers})).json();
  assert.equal(vault.github,name);
  assert.equal((await post('read',{},{})).status,403);
  assert.deepEqual((await (await post('read')).json()).files,remote.files);
  assert.equal((await post('compare')).status,409);
  const settings={title:'PRIVATE',theme:'dusk',included:[vault.notes[0].id,vault.notes[2].id],
    unlisted:[vault.notes[2].id],resourcePaths:['A.canvas']};
  const preview=await send(url,{action:'preview',revision,settings},headers,'PATCH');
  assert.equal(preview.status,200);
  revision=(await preview.json()).revision;
  const compare=async()=>{
    const res=await post('compare');
    assert.equal(res.status,200);
    const plan=await res.json();
    assert.ok(!JSON.stringify(plan).includes('PRIVATE'));
    assert.deepEqual(plan.listed,['A.md','A.canvas']);
    assert.equal(plan.hasMedia,false);
    assert.deepEqual(plan.unlisted,['B.md']);
    assert.deepEqual(plan.kept,['Remote.md']);
    return {approval:plan.approval,replace:true};
  };
  const first=await compare();
  assert.equal((await post('commit',{...first,replace:false})).status,409);
  assert.equal((await post('commit',first,await f.login())).status,409);
  remote.head=next;
  assert.equal((await post('commit',first)).status,409);
  const expired=await compare();
  await f.collections.vaults.updateOne({},{$set:{'gitReview.expires':new Date(0)}});
  assert.equal((await post('commit',expired)).status,409);
  const approved=await compare();
  const results=await Promise.all([post('commit',approved),post('commit',approved)]);
  assert.deepEqual(results.map(r=>r.status).sort(),[200,409]);
  assert.equal(writes.length,1);
  assert.deepEqual(writes[0].map(f=>f.path),['A.canvas','A.md','B.md']);
  assert.equal(writes[0][1].text,'Example');
  assert.ok(!JSON.stringify(writes).includes('PRIVATE'));
  invalidate=true;
  assert.equal((await post('commit',await compare())).status,409);
  assert.equal(writes.length,1);
  repository.read=async()=>{throw Error('PRIVATE_ERROR');};
  revision++;
  const error=await post('read');
  assert.equal(error.status,502);
  assert.ok(!(await error.text()).includes('PRIVATE'));
});
