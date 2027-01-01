import { randomBytes } from 'node:crypto';
import type { RequestHandler } from 'express';
import type { WithId } from 'mongodb';
import { z } from 'zod';
import { activeOwner,digest } from './owner.js';
import { generation } from './auth.js';
import { ContentError,contentBranch,documents,selectedText,textFingerprint,type ContentRepository } from './content.js';
import type { Collections } from './uploads.js';
import type { Vault,Site } from './vaults.js';

const revision=z.number().int().positive();
const action=z.discriminatedUnion('action',[
  z.strictObject({action:z.literal('read'),revision}),
  z.strictObject({action:z.literal('compare'),revision}),
  z.strictObject({action:z.literal('commit'),revision,approval:z.string().regex(/^[\w-]{43}$/),replace:z.boolean()}),
]);
const stale=()=>new ContentError('The vault, session or GitHub revision changed. Review the files again.');

export function contentSync(db:Collections,snapshot:(vault:Vault)=>Site,repo?:ContentRepository):RequestHandler {
  return async(req,res)=>{
    const vault:WithId<Vault>=res.locals.vault;
    if(!repo || String(vault._id)!==repo.vaultId) return res.status(404).json({error:'GitHub is not connected to this vault.'});
    const parsed=action.safeParse(req.body);
    if(!parsed.success) return res.status(400).json({error:'Check the GitHub request.'});
    const input=parsed.data;
    const key={_id:vault._id,workspaceId:vault.workspaceId,revision:input.revision};
    const validate=async()=>{
      if(res.destroyed || !req.session.issuedAt || Date.now()-req.session.issuedAt>=7*86400000 ||
        !await db.users.findOne({_id:res.locals.ownerId,...activeOwner,...generation(req.session.version),
          'devices.id':req.session.deviceId},{projection:{_id:1}})) throw stale();
    };
    try {
      if(vault.revision!==input.revision) throw stale();
      if(input.action!=='read' && (!vault.previewed || vault.previewDeployment))
        throw new ContentError('Preview your current selection in Site Studio first.');
      const remote=await repo.read();
      await validate();
      const target={repository:repo.name,branch:contentBranch,head:remote.head};
      if(input.action==='read') return res.json({...target,files:remote.files});
      let site:Site;
      try {site=snapshot(vault);} catch {throw stale();}
      const outgoing=selectedText(site);
      const previous=new Map(remote.files.map(f=>[f.path,f.text]));
      const changes=outgoing.filter(file=>previous.get(file.path)!==file.text);
      const keep=remote.files.filter(file=>!outgoing.some(f=>f.path===file.path));
      // Omission is never permission to delete a remote file. Validate the
      // resulting folder too, including collisions after case folding.
      documents([...keep,...outgoing]);
      const token=input.action==='commit'?input.approval:randomBytes(32).toString('base64url');
      const fingerprint=textFingerprint(outgoing);
      const proof=digest(JSON.stringify([token,req.session.deviceId,key,repo.identity,contentBranch,
        remote.ref,remote.head,textFingerprint(remote.files),fingerprint]));
      const filter={...key,previewed:true,previewDeployment:null};
      if(input.action==='compare') {
        const result=await db.vaults.updateOne(filter,{$set:{gitReview:{digest:proof,expires:new Date(Date.now()+900000)}}});
        if(!result.matchedCount) throw stale();
        const paths=[...site.notes,...site.resources??[]];
        const listed=paths.filter(f=>!f.unlisted).map(f=>f.path);
        return res.json({...target,approval:token,fingerprint,
          changes:changes.map(f=>({...f,previous:previous.get(f.path)})),kept:keep.map(f=>f.path),
          unchanged:outgoing.length-changes.length,listed,unlisted:paths.filter(f=>f.unlisted).map(f=>f.path),
          hasMedia:site.media.length>0});
      }
      if(vault.gitReview?.digest!==proof || vault.gitReview.expires<=new Date() ||
        !changes.length || (!input.replace && changes.some(f=>previous.has(f.path)))) throw stale();
      const commit=await repo.commit(remote,changes,async()=>{
        await validate();
        const result=await db.vaults.updateOne({...filter,'gitReview.digest':proof,'gitReview.expires':{$gt:new Date()}},
          {$unset:{gitReview:''}});
        if(!result.matchedCount) throw stale();
      });
      return res.json({...target,head:commit,count:changes.length});
    } catch(err) {
      if(err instanceof ContentError) return res.status(err.status).json({error:err.message});
      // Provider errors can include headers, user content or installation data.
      return res.status(502).json({error:'GitHub could not confirm this operation. Compare again before retrying.'});
    }
  };
}
