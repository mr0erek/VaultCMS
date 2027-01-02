import { createHash } from 'node:crypto';
import { appendFile, mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { z } from 'zod';
import { documents, type DocumentFile } from './content.js';
import { githubReader } from './github.js';
import { textSite } from './staticSite.js';
import { siteTheme } from './vaultSchema.js';
import { snapshot } from './siteSnapshot.js';

const manifest=z.strictObject({
  title:z.string().trim().min(1).max(80),
  theme:siteTheme.default('system'),
  listed:z.array(z.string()).min(1).max(350),
  unlisted:z.array(z.string()).max(350).default([]),
  noindex:z.boolean().default(true),
});

// Only paths explicitly enumerated on the trusted default branch can enter
// a candidate. The content branch supplies data, never scripts or settings.
export async function candidate(input:unknown,source:DocumentFile[]) {
  const {title,theme,listed,unlisted,noindex}=manifest.parse(input);
  const files=new Map(documents(source).map(file=>[file.path,file]));
  const selected=documents([...listed,...unlisted].map(path=>{
    const file=files.get(path);
    if(!file) throw Error('Missing selection');
    return file;
  }));
  const notes=selected.filter(f=>/\.m(?:arkdown|d)$/i.test(f.path)).map(f=>({
    ...f,id:createHash('sha256').update(f.path).digest('hex').slice(0,32),
  }));
  const resources=selected.filter(f=>/\.(canvas|base)$/i.test(f.path));
  if(!notes.some(n=>listed.includes(n.path))) throw Error('Include a listed Markdown note');
  const site=snapshot({notes,resources,order:listed,settings:{
    title,theme,mediaIds:[],included:notes.map(n=>n.id),resourcePaths:resources.map(r=>r.path),
    unlisted:notes.filter(n=>unlisted.includes(n.path)).map(n=>n.id),
    unlistedResources:resources.filter(r=>unlisted.includes(r.path)).map(r=>r.path),
    design:{discovery:noindex?'noindex':'default'},
  }});
  return textSite(site);
}

const sha=z.string().regex(/^[a-f0-9]{40}$/);
const id=z.string().regex(/^[1-9]\d{0,14}$/);
const job=z.object({
  GITHUB_REPOSITORY:z.string().regex(/^[\w.-]+\/[\w.-]+$/),GITHUB_REPOSITORY_ID:id,
  GITHUB_ACTOR_ID:id,GITHUB_RUN_ID:id,GITHUB_RUN_ATTEMPT:z.literal('1'),
  GITHUB_EVENT_NAME:z.literal('workflow_dispatch'),GITHUB_SHA:sha,GITHUB_REF:z.string(),
  READER_SHA:sha,GH_TOKEN:z.string().min(1),RUNNER_TEMP:z.string().min(1),
  GITHUB_OUTPUT:z.string().min(1),GITHUB_STEP_SUMMARY:z.string().min(1),
  PUBLISH:z.enum(['true','false']),REVIEW_RUN:z.string(),APPROVED_SHA256:z.string(),
});

// GitHub's run history links an explicit second dispatch to a successful
// review. Require both entries in one bounded window; fail closed on gaps.
export async function buildFromActions(environment:NodeJS.ProcessEnv,send:typeof fetch=fetch) {
  const env=job.parse(environment);
  const publish=env.PUBLISH==='true';
  if(publish) {
    id.parse(env.REVIEW_RUN);
    z.string().regex(/^[a-f0-9]{64}$/).parse(env.APPROVED_SHA256);
  } else if(env.REVIEW_RUN || env.APPROVED_SHA256) throw Error('Start a fresh review');
  const repositoryId=Number(env.GITHUB_REPOSITORY_ID);
  const repository=env.GITHUB_REPOSITORY;
  const token=env.GH_TOKEN;
  const client=(privateRepo:boolean)=>githubReader({repository,repositoryId},privateRepo,send);
  const {root,call}=client(true);
  const get=(path:string)=>call(token,root+path);
  const repo=await get('');
  if(repo.id!==repositoryId || repo.full_name!==repository || repo.owner?.type!=='User' ||
     String(repo.owner.id)!==env.GITHUB_ACTOR_ID || typeof repo.private!=='boolean' ||
     repo.default_branch==='vaultcms-content' || env.GITHUB_REF!=='refs/heads/'+repo.default_branch)
    throw Error('Check repository ownership and branch');
  const reader=client(repo.private);
  const config=z.object({type:z.literal('file'),encoding:z.literal('base64'),content:z.string().max(256*1024)})
    .parse(await get('/contents/website.json?ref='+env.GITHUB_SHA));
  const remote=await reader.read(token);
  const bundle=await candidate(JSON.parse(Buffer.from(config.content,'base64').toString()),remote.files);
  const binding=createHash('sha256').update(JSON.stringify([
    'github-pages',repositoryId,repository,repo.private,env.GITHUB_SHA,env.READER_SHA,remote.head,bundle.fingerprint,
  ])).digest('hex');
  const artifact='vaultcms-'+binding;
  if(publish) {
    if(env.APPROVED_SHA256!==bundle.fingerprint) throw Error('Package changed');
    const runs=await get('/actions/workflows/vaultcms-pages.yml/runs?event=workflow_dispatch&per_page=100');
    const list=z.array(z.object({id:z.number(),display_title:z.string(),head_sha:z.string(),run_attempt:z.number(),
      actor:z.object({id:z.number()}),updated_at:z.string(),conclusion:z.string().nullable()})).parse(runs.workflow_runs);
    const review=list.find(r=>String(r.id)===env.REVIEW_RUN);
    const uses=list.filter(r=>r.display_title==='VaultCMS publish '+env.REVIEW_RUN);
    const elapsed=Date.now()-Date.parse(review?.updated_at??'');
    if(!review || review.conclusion!=='success' || review.display_title!=='VaultCMS review' ||
      review.run_attempt!==1 || String(review.actor.id)!==env.GITHUB_ACTOR_ID || review.head_sha!==env.GITHUB_SHA ||
      !(elapsed>=0 && elapsed<900000) || uses.length!==1 || String(uses[0].id)!==env.GITHUB_RUN_ID)
      throw Error('Review expired, changed or already used');
    const stored=await get(`/actions/runs/${env.REVIEW_RUN}/artifacts`);
    if(stored.total_count!==1 || stored.artifacts[0].name!==artifact || stored.artifacts[0].expired!==false)
      throw Error('Review artifact unavailable or changed');
  }
  const branch=await get('/git/ref/heads/'+encodeURIComponent(repo.default_branch));
  if(branch.object?.sha!==env.GITHUB_SHA || (await reader.head(token)).head!==remote.head) throw Error('Review again');
  const folder=join(env.RUNNER_TEMP,'vaultcms-site');
  await mkdir(folder);
  for(const {name,data} of bundle.files) {
    if(!Buffer.isBuffer(data)) throw Error('Unexpected media');
    const path=join(folder,name);
    await mkdir(dirname(path),{recursive:true});
    await writeFile(path,data,{flag:'wx'});
  }
  await appendFile(env.GITHUB_OUTPUT,`artifact=${artifact}\n`);
  await appendFile(env.GITHUB_STEP_SUMMARY,
    `### ${publish?'Approved for GitHub Pages':'Review the downloaded site before publishing'}\n\n`+
    `Run ID: \`${env.GITHUB_RUN_ID}\`\n\nPackage SHA-256: \`${bundle.fingerprint}\`\n\n`+
    `${bundle.files.length} files · ${bundle.bytes} bytes. All content in site.json is public when deployed, including unlisted entries.\n`);
}

if(import.meta.main) {
  try { await buildFromActions(process.env); }
  catch {
    // Never forward Zod issues, API errors, filenames or document fragments to job logs.
    console.error('Site build refused. Check the owner, branches, website.json, selected documents and review. Start a new review after changes or expiry.');
    process.exitCode=1;
  }
}
