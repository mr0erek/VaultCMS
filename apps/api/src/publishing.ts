import { randomBytes, randomUUID } from 'node:crypto';
import { Router, type RequestHandler, type ErrorRequestHandler } from 'express';
import type { ObjectId, WithId } from 'mongodb';
import { z } from 'zod';
import { generation, objectId } from './auth.js';
import { activeOwner, digest } from './owner.js';
import { isDuplicateKey } from './db.js';
import type { Collections } from './uploads.js';
import type { Destination, PublicationSource, Publisher, Target } from './providers.js';
import type { Site, Vault } from './vaults.js';
import { d1Bundle, downloads, downloadSite, packageLimit, PublishingError, textFile, withStaticSite, type StaticSite } from './staticSite.js';

export interface Publication {
  workspaceId:ObjectId;
  vaultId:ObjectId;
  kind:Destination;
  projectId:string;
  origin:string;
  previous:string|null;
  operation:string;
  remote?:string;
  revision:number;
  fingerprint:string;
  createdAt:Date;
  active:boolean;
  status:'staging'|'pending'|'cleanup'|'failed'|'live'|'withdrawn'|'replaced';
  withdraw:boolean;
  site?:Site;
}
const destination=z.enum(['pages','workers','d1']);
const selection=z.strictObject({
  kind:z.enum([...downloads.options,...destination.options]),revision:z.number().int().positive(),
  restore:z.string().regex(/^[a-f0-9]{24}$/).optional(),withdraw:z.literal(true).optional(),
  approval:z.string().regex(/^[\w-]{43}$/).optional(),
});
const expired=()=>new PublishingError('The review expired or the files or destination changed. Review again.');
const changed=()=>new PublishingError('The destination changed outside VaultCMS. Verify the dedicated site before continuing.');
const pending=()=>new PublishingError('A deployment is in progress. Refresh its status before publishing again.');
const age=15*60000;
const offline=textFile('index.html','<!doctype html><meta name="robots" content="noindex"><title>Offline</title><p>This site is offline.</p>');
const withdrawal:StaticSite={files:[offline],bytes:offline.size,fingerprint:digest(JSON.stringify([offline.name,offline.checksum])+'\n')};

// A lost response from the provider is not evidence of a failed deployment.
// Recover the operation by its random marker; never submit a second promotion.
async function reconcile({publications}:Collections,provider:Publisher,row:WithId<Publication>) {
  const filter={_id:row._id,active:true};
  const fail=()=>publications.updateOne({...filter,status:row.status},
    {$set:{active:false,status:'failed'},$unset:{site:''}});
  const target=await provider.inspect();
  if(target.projectId!==row.projectId || target.origin!==row.origin) throw changed();
  const stale=Date.now()-row.createdAt.getTime()>age;
  if(row.status==='staging') {
    if(stale) await fail();
    return;
  }
  const remote=row.remote ?? await provider.locate(row.operation,row.fingerprint);
  if(!remote) {
    if(stale && target.current===row.previous) await fail();
    return;
  }
  if(remote===row.previous || (target.current!==row.previous && target.current!==remote)) throw changed();
  const state=await provider.status(remote);
  if(state==='failed') { await fail();return; }
  if(state!=='success' || target.current!==remote) return;
  const scope={vaultId:row.vaultId,workspaceId:row.workspaceId,kind:row.kind,projectId:row.projectId};
  const next=await publications.updateOne({...filter,status:{$in:['pending','cleanup']}},{$set:{status:'cleanup',remote}});
  if(!next.matchedCount) return;
  // A Pages deployment has its own public URL even after the production alias
  // moves. Remove only the previous deployment we recorded as ours.
  if(provider.remove && row.previous) await provider.remove(row.previous);
  if(row.previous) await publications.updateMany({...scope,status:{$in:['live','withdrawn']},remote:row.previous},{$set:{status:'replaced'}});
  await publications.updateOne({...filter,status:'cleanup'},{$set:{status:row.withdraw?'withdrawn':'live',active:false}});
  const older=await publications.find({...scope,site:{$exists:true},active:false},{projection:{_id:1}})
    .sort({createdAt:-1}).skip(5).toArray();
  if(older.length) await publications.updateMany({_id:{$in:older.map(d=>d._id)}},{$unset:{site:''}});
}

export function publishing(db:Collections,source:PublicationSource,publishers:Publisher[],reserved:string[],limit:RequestHandler) {
  const router=Router({mergeParams:true});
  router.use(async(req,res,next)=>{
    const vaultId=objectId((req.params as {vaultId?:string}).vaultId);
    const projection=req.method==='POST' && req.path==='/' ?
      {workspaceId:1,revision:1,previewed:1,previewDeployment:1,settings:1,notes:1,order:1,resources:1,
        media:1,listedSince:1,publicSlug:1} : {workspaceId:1};
    const vault=vaultId && await db.vaults.findOne({_id:vaultId,workspaceId:res.locals.workspaceId},{projection});
    if(!vault) return res.status(404).json({error:'Vault not found.'});
    res.locals.vault=vault;
    next();
  });
  const available=(vault:WithId<Vault>)=>publishers.filter(p=>p.vaultId===String(vault._id));
  const scope=(vault:WithId<Vault>)=>({workspaceId:vault.workspaceId,vaultId:vault._id});
  router.get('/',async (_req,res)=>{
    const vault:WithId<Vault>=res.locals.vault;
    const destinations=available(vault).map(p=>p.kind);
    const history=[];
    for(const kind of destination.options) {
      // Repeated failed submissions must never push the live site (or its
      // withdrawal control) out of the visible history.
      const projection={kind:1,status:1,origin:1,revision:1,fingerprint:1,createdAt:1,active:1,withdraw:1,
        restorable:{$eq:[{$type:'$site'},'object']}};
      const rows=await db.publications.find({...scope(vault),kind,status:{$nin:['failed','replaced']}},{projection})
        .sort({active:-1,createdAt:-1}).toArray();
      const older=await db.publications.find({...scope(vault),kind,status:{$in:['failed','replaced']}},{projection})
        .sort({createdAt:-1}).limit(15).toArray();
      // Keep pending work first and otherwise show the most recent attempt,
      // including a failed update that left an earlier deployment live.
      history.push(...[...rows,...older].sort((a,b)=>Number(b.active)-Number(a.active) || +b.createdAt-+a.createdAt));
    }
    res.json({destinations,history});
  });
  router.post('/refresh',limit,async(req,res)=>{
    const vault:WithId<Vault>=res.locals.vault;
    const provider=available(vault).find(p=>p.kind===req.body?.kind);
    if(!provider) return res.sendStatus(404);
    const row=await db.publications.findOne({...scope(vault),kind:provider.kind,active:true});
    if(row) await reconcile(db,provider,row);
    res.sendStatus(204);
  });
  let building=false;
  router.post('/',limit,async(req,res)=>{
    const input=selection.safeParse(req.body);
    if(!input.success) return res.status(400).json({error:'Check the publication selection.'});
    const {kind,revision,restore,withdraw,approval}=input.data;
    const vault:WithId<Vault>=res.locals.vault;
    const key={_id:vault._id,workspaceId:vault.workspaceId,revision};
    const format=downloads.safeParse(kind).data;
    if(vault.revision!==revision || (withdraw && restore) || (format && (restore||withdraw))) throw expired();
    const provider=available(vault).find(p=>p.kind===kind);
    if(!format && !provider) throw new PublishingError('Destination unavailable.',404);
    const target=await provider?.inspect();
    if(provider && target) {
      if(reserved.some(origin=>new URL(origin).hostname===new URL(target.origin).hostname)) throw changed();
      const filter={...scope(vault),kind:provider.kind};
      if(await db.publications.findOne({...filter,active:true})) throw pending();
      const prior=await db.publications.findOne({...filter,status:{$in:['live','withdrawn']}});
      if(prior && (prior.projectId!==target.projectId || prior.origin!==target.origin)) throw changed();
      if((prior?prior.remote:provider.initial)!==target.current) throw changed();
      if(!target.current) await provider.checkEmpty?.();
      if(withdraw && prior?.status!=='live') throw expired();
    }
    let site:Site|undefined,expected:string|undefined;
    if(restore && provider) {
      const archived=await db.publications.findOne({...scope(vault),kind:provider.kind,_id:objectId(restore)!,
        projectId:target!.projectId,status:'replaced'});
      site=archived?.site;
      expected=archived?.fingerprint;
      if(!site) throw new PublishingError('This snapshot is no longer available.');
    } else if(!withdraw) {
      if(!vault.previewed || vault.previewDeployment) throw expired();
      try { site=source.snapshot(vault); } catch { throw expired(); }
    }
    const checkOwner=async()=>{
      if(res.destroyed || !req.session.issuedAt || Date.now()-req.session.issuedAt>=7*86400000 ||
        !await db.users.findOne({_id:res.locals.ownerId,...activeOwner,...generation(req.session.version),
          'devices.id':req.session.deviceId},{projection:{_id:1}})) throw expired();
    };
    const run=async(bundle:StaticSite)=>{
      if(restore && bundle.fingerprint!==expected)
        throw new PublishingError('The reader or attachments changed. This exact version cannot be restored.');
      const token=approval ?? randomBytes(32).toString('base64url');
      const proof=digest(JSON.stringify([token,req.session.deviceId,key,kind,target,restore,withdraw,bundle.fingerprint]));
      await checkOwner();
      if(!approval) {
        const saved=await db.vaults.updateOne(key,{$set:{packageReview:{digest:proof,expires:new Date(Date.now()+age)}}});
        if(!saved.matchedCount) throw expired();
        const content=bundle.files.find(f=>f.name==='site.json'||f.name==='public/site.json')?.data;
        const config=bundle.files.find(f=>['vercel.json','render.yaml','_headers'].includes(f.name));
        res.json({approval:token,fingerprint:bundle.fingerprint,bytes:bundle.bytes,origin:target?.origin,
          ...(kind==='d1' && {address:`${target!.origin}/s/${target!.branch}`}),
          files:bundle.files.map(({name,size,checksum})=>({name,size,checksum})),
          ...(config && Buffer.isBuffer(config.data) && {config:{name:config.name,text:config.data.toString()}}),
          content:!withdraw && Buffer.isBuffer(content)?content.toString():undefined});
        return;
      }
      const claim=await db.vaults.updateOne({...key,'packageReview.digest':proof,'packageReview.expires':{$gt:new Date()}},
        {$unset:{packageReview:''}});
      if(!claim.matchedCount) throw expired();
      if(!provider || !target) return downloadSite(bundle,res);
      await deploy(db,provider,target,bundle,{...scope(vault),revision,withdraw:!!withdraw,...(site && {site})},async()=>{
        await checkOwner();
        if(!await db.vaults.findOne(key,{projection:{_id:1}})) throw expired();
      });
      res.sendStatus(204);
    };
    if(kind==='d1') return run(d1Bundle(site,target!.branch));
    if(!site) return run(withdrawal);
    if(building) throw new PublishingError('Another site package is being built. Try again shortly.',429);
    building=true;
    try { await withStaticSite(vault,site,source.media,provider?.maxFileBytes??packageLimit,run,target?.origin,format); }
    finally { building=false; }
  });
  const handleError:ErrorRequestHandler=(err,_req,res,_next)=>{
    if(res.headersSent) return res.destroy();
    if(err instanceof PublishingError) return res.status(err.status).json({error:err.message});
    res.status(502).json({error:'Could not verify publication. Check storage and refresh deployment status before retrying.'});
  };
  router.use(handleError);
  return router;
}

async function deploy(db:Collections,provider:Publisher,target:Target,bundle:StaticSite,
  source:Pick<Publication,'workspaceId'|'vaultId'|'revision'|'withdraw'|'site'>,validate:()=>Promise<void>) {
  const row:Publication={...source,kind:provider.kind,projectId:target.projectId,origin:target.origin,
    previous:target.current,operation:randomUUID(),fingerprint:bundle.fingerprint,
    createdAt:new Date(),active:true,status:'staging'};
  const {insertedId:_id}=await db.publications.insertOne(row).catch(err=>{
    if(isDuplicateKey(err)) throw pending();
    throw err;
  });
  let promote;
  try {
    promote=await provider.upload(bundle.files,target);
    const current=await provider.inspect();
    if(JSON.stringify(target)!==JSON.stringify(current)) throw changed();
    if(!current.current) await provider.checkEmpty?.();
    await validate();
    const ready=await db.publications.updateOne({_id,status:'staging',active:true},{$set:{status:'pending'}});
    if(!ready.matchedCount) throw expired();
  } catch(err) {
    await db.publications.updateOne({_id,status:'staging'},{$set:{status:'failed',active:false},$unset:{site:''}});
    throw err;
  }
  const remote=await promote(target.branch,row.operation);
  await db.publications.updateOne({_id,active:true},{$set:{remote}});
  await reconcile(db,provider,{...row,_id,remote,status:'pending'});
}
