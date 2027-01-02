import { ObjectId } from 'mongodb';
import { isDuplicateKey } from './db.js';
import { scope } from './mongoNotes.js';
import { cleanupDelay,leaseMs,type UploadStore } from './uploadStore.js';
import type { Collections } from './uploads.js';
import type { Backend } from './connections.js';

export async function mediaTotals(db:Pick<Collections,'workspaces'|'vaults'>,ownerId:ObjectId) {
  const ids=await db.workspaces.distinct('_id',{ownerId});
  const rows=await db.vaults.aggregate<{_id:Backend;bytes:number}>([
    {$match:{workspaceId:{$in:ids}}},
    {$project:{'media.backend':1,'media.size':1}},
    {$unwind:'$media'},
    {$group:{_id:'$media.backend',bytes:{$sum:'$media.size'}}},
  ]).toArray();
  return {bytes:rows.reduce((n,row)=>n+row.bytes,0),byStore:new Map(rows.map(row=>[row._id,row.bytes]))};
}

const newExpiry={$add:['$$NOW',leaseMs]};
export function mongoUploads(db:Collections,owner:string):UploadStore {
  const ownerId=ObjectId.createFromHexString(owner);
  const {uploads,removals,vaults,workspaces}=db;
  // Reconciliation uses one store per sweep. Resolve the owner's vaults
  // once for legacy cleanup records that contain only a vault id.
  let ids:ObjectId[]|undefined;
  const pending=new Set<string>();
  return {
    async acquire() {
      const token=crypto.randomUUID();
      try {
        const slot=await uploads.findOneAndUpdate({_id:ownerId},[
          {$replaceWith:{$cond:[{$lte:[{$ifNull:['$expires',new Date(0)]},'$$NOW']},
            {_id:ownerId,lease:token,expires:newExpiry},'$$ROOT']}},
        ],{upsert:true,returnDocument:'after'});
        if(slot?.lease===token) return {owner,token,expires:slot.expires};
      } catch(error) {
        if(!isDuplicateKey(error)) throw error;
      }
    },
    async renew(token) {
      const slot=await uploads.findOneAndUpdate({_id:ownerId,lease:token,$expr:{$gt:['$expires','$$NOW']}},
        [{$set:{expires:newExpiry}}],{returnDocument:'after',timeoutMS:10000});
      if(slot) return {owner,token,expires:slot.expires};
    },
    async release(token) {
      await uploads.deleteOne({_id:ownerId,lease:token});
    },
    totals:()=>mediaTotals(db,ownerId),
    async track(key,fileId,backend) {
      const {_id:vaultId,workspaceId}=scope(key);
      if(!await workspaces.findOne({_id:workspaceId,ownerId},{projection:{_id:1}}) ||
         !await vaults.findOne({_id:vaultId,workspaceId},{projection:{_id:1}})) throw Error('Unknown attachment vault.');
      const {insertedId}=await removals.insertOne({vaultId,fileId,backend,retryAt:new Date(Date.now()+cleanupDelay)});
      pending.add(String(insertedId));
      return String(insertedId);
    },
    async claim() {
      ids??=await vaults.distinct('_id',{workspaceId:{$in:await workspaces.distinct('_id',{ownerId})}});
      const job=await removals.findOneAndUpdate({vaultId:{$in:ids},retryAt:{$lte:new Date()}},
        {$set:{retryAt:new Date(Date.now()+leaseMs)}},{sort:{retryAt:1}});
      if(!job) return null;
      const {vaultId,fileId,backend}=job;
      const linked=await vaults.findOne({_id:vaultId,$or:[{'media.id':fileId},{'live.media.id':fileId}]},{projection:{_id:1}});
      pending.add(String(job._id));
      return {id:String(job._id),vaultId:String(vaultId),fileId,backend,linked:!!linked};
    },
    async acknowledge(id) {
      if(!pending.has(id)) return;
      await removals.deleteOne({_id:ObjectId.createFromHexString(id)});
      pending.delete(id);
    },
  };
}
