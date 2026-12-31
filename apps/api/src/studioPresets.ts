import { randomUUID } from 'node:crypto';
import express, { Router } from 'express';
import { z } from 'zod';
import { objectId } from './auth.js';
import { isDuplicateKey, type openCollections } from './db.js';
import type { Vault } from './vaults.js';

const name=z.string().trim().normalize().min(1).max(60);
const version=z.number().int().nonnegative();
const revision=z.number().int().positive();
const action=z.discriminatedUnion('action',[
  z.strictObject({action:z.literal('save'),version,revision,name}),
  z.strictObject({action:z.literal('update'),version,revision,id:z.uuid()}),
  z.strictObject({action:z.literal('rename'),version,id:z.uuid(),name}),
  z.strictObject({action:z.literal('delete'),version,id:z.uuid()}),
]);

function capture(settings:Vault['settings']): Vault['settings'] {
  const {slug,design,authorReader,...rest}=settings;
  if(!design) return rest;
  // Publishing permissions and independently edited project/board data
  // stay with the current draft, even when a layout is restored.
  const {discovery,rss,metadata,walkthrough,autoGuide,lessons,boards,projects,...layout}=design;
  return {...rest,design:layout};
}

export function presetRouter({vaults,studioPresets}:Awaited<ReturnType<typeof openCollections>>) {
  const router=Router({mergeParams:true});
  router.use(async (req,res,next)=>{
    const _id=objectId(String(req.params.id));
    const vault=_id && await vaults.findOne({_id,workspaceId:res.locals.workspaceId},
      {projection:{workspaceId:1,revision:1,...(req.method==='POST' && {settings:1})}});
    if(!vault) return res.status(404).json({error:'Vault not found.'});
    res.locals.vault=vault;
    next();
  });
  router.get('/',async (_req,res)=>{
    const {_id,workspaceId}=res.locals.vault;
    const saved=await studioPresets.findOne({_id,workspaceId},{projection:{_id:0,version:1,entries:1}});
    res.json(saved ?? {version:0,entries:[]});
  });
  router.post('/',express.json({limit:'2kb'}),async (req,res)=>{
    const parsed=action.safeParse(req.body);
    if(!parsed.success) return res.status(400).json({error:'Check the preset name and version.'});
    const change=parsed.data;
    const {_id,workspaceId,settings,revision}=res.locals.vault;
    if('revision' in change && revision!==change.revision)
      return res.status(409).json({error:'The draft changed. Reload the vault before saving a preset.'});
    const conflict=()=>res.status(409).json({error:'Presets changed elsewhere. Refresh the list and try again.'});
    const saved=await studioPresets.findOne({_id,workspaceId});
    if((saved?.version ?? 0)!==change.version) return conflict();
    const entries=saved?.entries ?? [];
    if('name' in change && entries.some(e=>e.name.toLowerCase()===change.name.toLowerCase() &&
        (change.action==='save' || e.id!==change.id)))
      return res.status(400).json({error:'Choose a unique preset name.'});
    if(change.action==='save') {
      if(entries.length>=10) return res.status(400).json({error:'Each vault can have up to ten presets.'});
      entries.unshift({id:randomUUID(),name:change.name,savedAt:new Date(),settings:capture(settings)});
    } else {
      const index=entries.findIndex(e=>e.id===change.id);
      if(index===-1) return conflict();
      if(change.action==='delete') entries.splice(index,1);
      else if(change.action==='rename') entries[index].name=change.name;
      else entries[index]={...entries[index],savedAt:new Date(),settings:capture(settings)};
    }
    if(Buffer.byteLength(JSON.stringify(entries))>1024*1024)
      return res.status(400).json({error:'These presets exceed the 1 MiB limit. Remove a preset or shorten custom blocks.'});
    const next={version:change.version+1,entries};
    try {
      const result=await studioPresets.updateOne({_id,workspaceId,version:change.version},
        {$set:next},{upsert:change.version===0});
      if(!result.matchedCount && !result.upsertedCount) return conflict();
    } catch(error) {
      if(isDuplicateKey(error)) return conflict();
      throw error;
    }
    res.json(next);
  });
  return router;
}
