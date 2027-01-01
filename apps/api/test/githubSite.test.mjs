import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parse } from 'yaml';
import { candidate, buildFromActions } from '../dist/githubSite.js';
import { fingerprint } from '../../../scripts/review-candidate.mjs';

test('GitHub site selection shares Studio draft, frontmatter, unlisted and resource filtering',async()=>{
  const source=[
    {path:'Intro.md',text:'---\nprivate: PRIVATE\n---\n# Intro'},
    {path:'Other.md',text:'PRIVATE'},
    {path:'Unlisted.md',text:'Unlisted'},
    {path:'Map.canvas',text:JSON.stringify({nodes:[{type:'file',id:'item',x:0,y:0,width:100,height:100,
      file:'Intro.md',extra:'PRIVATE'}]})},
    {path:'Table.base',text:'views: [{type: list}]\nextra: PRIVATE'},
  ];
  const config={title:'Blog',listed:['Intro.md','Table.base'],unlisted:['Unlisted.md','Map.canvas']};
  const bundle=await candidate(config,source);
  const site=JSON.parse(bundle.files.find(f=>f.name==='site.json').data);
  assert.equal(site.notes.length,2);
  assert.equal(site.notes.find(n=>n.path==='Unlisted.md').unlisted,true);
  assert.equal(site.resources.find(n=>n.path==='Map.canvas').unlisted,true);
  assert.ok(!JSON.stringify(site).includes('PRIVATE'));
  assert.ok(bundle.files.find(f=>f.name==='index.html').data.toString().includes('content="noindex"'));
  assert.equal((await candidate(config,[...source].reverse())).fingerprint,bundle.fingerprint);
  for(const listed of [[],['Other.md'],['Intro.md','Intro.md'],['Intro.md','missing.md'],['Map.canvas'],['../Intro.md']])
    await assert.rejects(candidate({...config,listed},source));
  await assert.rejects(candidate({...config,all:true},source));
  for(const directive of ['draft: true','publish: false'])
    await assert.rejects(candidate(config,[{path:'Intro.md',text:`---\n${directive}\n---\nBody`},...source.slice(1)]));
});

test('GitHub Actions rebuilds only a recent owner review with matching source, reader and package',async t=>{
  const base=await mkdtemp(join(tmpdir(),'vaultcms-action-'));
  t.after(()=>rm(base,{recursive:true,force:true}));
  const sha='a'.repeat(40),file='b'.repeat(40),tree='c'.repeat(40);
  let contentHead='d'.repeat(40),body='Hello',artifact,used=false;
  const review={id:7,display_title:'VaultCMS review',head_sha:sha,run_attempt:1,actor:{id:12},
    updated_at:new Date().toISOString(),conclusion:'success'};
  const publish={...review,id:8,display_title:'VaultCMS publish 7',conclusion:null};
  const repository='example/docs',root='https://api.github.com/repos/'+repository;
  const config=Buffer.from(JSON.stringify({title:'Blog',listed:['Intro.md']})).toString('base64');
  const send=async(url,options)=>{
    assert.equal(options.redirect,'error');
    if(url==='https://api.github.com/graphql') return Response.json({data:{repository:{databaseId:100,
      isPrivate:true,f0:{text:body,oid:file,isBinary:false,isTruncated:false}}}});
    assert.ok(url.startsWith(root));
    assert.equal(options.method,'GET');
    const path=url.slice(root.length);
    switch(path){
      case '':return Response.json({id:100,full_name:repository,owner:{type:'User',id:12},private:true,default_branch:'main'});
      case '/contents/website.json?ref='+sha:return Response.json({type:'file',encoding:'base64',content:config});
      case '/git/ref/heads/main':return Response.json({object:{sha}});
      case '/git/ref/heads/vaultcms-content':return Response.json({ref:'refs/heads/vaultcms-content',node_id:'content',
        object:{type:'commit',sha:contentHead}});
      case '/git/commits/'+contentHead:return Response.json({sha:contentHead,tree:{sha:tree}});
      case '/git/trees/'+tree:return Response.json({truncated:false,tree:[{path:'content',type:'tree',mode:'040000',sha}]});
      case '/git/trees/'+sha+'?recursive=1':return Response.json({truncated:false,tree:[
        {path:'Intro.md',type:'blob',mode:'100644',sha:file,size:body.length}]});
      case '/actions/workflows/vaultcms-pages.yml/runs?event=workflow_dispatch&per_page=100':
        return Response.json({workflow_runs:[publish,review,...(used?[{...publish,id:9}]:[])]});
      case '/actions/runs/7/artifacts':return Response.json({total_count:1,artifacts:[{name:artifact,expired:false}]});
      default: assert.fail('Unexpected GitHub request');
    }
  };
  async function run(overrides={}) {
    const folder=await mkdtemp(join(base,'job-'));
    await buildFromActions({GITHUB_REPOSITORY:repository,GITHUB_REPOSITORY_ID:'100',GITHUB_ACTOR_ID:'12',
      GITHUB_RUN_ID:'7',GITHUB_RUN_ATTEMPT:'1',GITHUB_EVENT_NAME:'workflow_dispatch',GITHUB_SHA:sha,
      GITHUB_REF:'refs/heads/main',READER_SHA:sha,GH_TOKEN:'simulated',RUNNER_TEMP:folder,
      GITHUB_OUTPUT:join(folder,'output'),GITHUB_STEP_SUMMARY:join(folder,'summary'),
      PUBLISH:'false',REVIEW_RUN:'',APPROVED_SHA256:'',...overrides},send);
    return folder;
  }
  const first=await run();
  artifact=(await readFile(join(first,'output'),'utf8')).trim().slice('artifact='.length);
  assert.match(artifact,/^vaultcms-[a-f0-9]{64}$/);
  const hash=await fingerprint(join(first,'vaultcms-site'));
  const summary=await readFile(join(first,'summary'),'utf8');
  assert.ok(summary.includes(hash) && !summary.includes(body) && !summary.includes('Intro.md'));
  const approve={PUBLISH:'true',REVIEW_RUN:'7',APPROVED_SHA256:hash,GITHUB_RUN_ID:'8'};
  for(const bad of [{GITHUB_ACTOR_ID:'13'},{GITHUB_RUN_ATTEMPT:'2'},{GITHUB_EVENT_NAME:'push'},
    {GITHUB_REF:'refs/heads/vaultcms-content'},{READER_SHA:file},{APPROVED_SHA256:'a'.repeat(64)}])
    await assert.rejects(run({...approve,...bad}));
  body='Changed';
  await assert.rejects(run(approve),/Package changed/);
  body='Hello';
  const original=contentHead;
  contentHead=tree;
  await assert.rejects(run(approve),/artifact/);
  contentHead=original;
  review.updated_at=new Date(Date.now()-901000).toISOString();
  await assert.rejects(run(approve),/expired/);
  review.updated_at=new Date().toISOString();
  const second=await run(approve);
  assert.equal(await fingerprint(join(second,'vaultcms-site')),hash);
  used=true;
  await assert.rejects(run(approve),/already used/);
});

test('GitHub workflow is manual and isolates Pages permissions from the build',async()=>{
  const workflow=parse(await readFile(new URL('../../../ops/vaultcms-pages.yml',import.meta.url),'utf8'));
  assert.deepEqual(Object.keys(workflow.on),['workflow_dispatch']);
  assert.equal(workflow.on.workflow_dispatch.inputs.publish.default,false);
  const {build,deploy}=workflow.jobs;
  assert.deepEqual(build.permissions,{contents:'read',actions:'read'});
  assert.deepEqual(deploy.permissions,{pages:'write','id-token':'write'});
  assert.equal(deploy.needs,'build');
  assert.match(deploy.if,/inputs.publish/);
  for(const step of [...build.steps,...deploy.steps]) if(step.uses) assert.match(step.uses,/@[0-9a-f]{40}$/);
});
