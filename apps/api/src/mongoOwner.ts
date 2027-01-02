import { ObjectId } from 'mongodb';
import { generation } from './auth.js';
import { activeOwner } from './owner.js';
import { deviceLimit,idleMs,lifetimeMs,seenIntervalMs,type Actor,type OwnerStore } from './ownerAccess.js';
import type { openCollections } from './db.js';

type Collections=Pick<Awaited<ReturnType<typeof openCollections>>,'users'|'events'|'limits'>;
const oid=(id:string)=>ObjectId.createFromHexString(id);
function active(actor:Actor,now:Date) {
  return {...activeOwner,_id:oid(actor.userId),...generation(actor.version),devices:{$elemMatch:{
    id:actor.deviceId,version:actor.version,started:{$gt:new Date(+now-lifetimeMs)},
    lastSeen:{$gt:new Date(+now-idleMs)},
  }}};
}

export function mongoOwner({users,events,limits}:Collections):OwnerStore {
  return {
    async address() {
      const row=await users.findOne(activeOwner,{projection:{loginDigest:1}});
      return row && {id:String(row._id),loginDigest:row.loginDigest!};
    },
    async login(email,loginDigest) {
      const row=await users.findOne({...activeOwner,email,loginDigest},
        {projection:{sessionVersion:1,passwordHash:1,mfa:1}});
      return row && {id:String(row._id),version:row.sessionVersion??0,passwordHash:row.passwordHash,mfa:row.mfa!};
    },
    async claim(record,factor,device) {
      const filter={...activeOwner,_id:oid(record.id),...generation(record.version),'mfa.encrypted':record.mfa.encrypted};
      const $push={devices:{$each:[device],$slice:-deviceLimit}};
      const result='backup' in factor
        ?await users.updateOne({...filter,'mfa.backup':factor.backup},{$push,$pull:{'mfa.backup':factor.backup}})
        :await users.updateOne({...filter,'mfa.step':{$lt:factor.step}},{$push,$set:{'mfa.step':factor.step}});
      return result.modifiedCount===1;
    },
    async current(actor,now) {
      const filter=active(actor,now);
      const row=await users.findOne(filter,{projection:{email:1,theme:1,'devices.$':1}});
      const device=row?.devices?.[0];
      if(!row || !device || device.id!==actor.deviceId || device.version!==actor.version) return null;
      if(+now-+device.lastSeen>=seenIntervalMs) {
        const result=await users.updateOne(filter,{$max:{'devices.$.lastSeen':now}});
        if(!result.matchedCount) return null;
      }
      return {email:row.email,theme:row.theme};
    },
    async security(actor,now) {
      const row=await users.findOne(active(actor,now),{projection:{devices:1,'mfa.backup':1}});
      if(!row) return null;
      const recent=await events.find({userId:row._id},{projection:{_id:0,at:1,event:1}})
        .sort({at:-1}).limit(10).toArray();
      return {recent,devices:row.devices??[],remaining:row.mfa!.backup.length};
    },
    async revoke(actor,target,now) {
      const result=await users.updateOne(active(actor,now),{$pull:{devices:{id:target,version:actor.version}}});
      return result.modifiedCount===1;
    },
    async revokeAll(actor,now) {
      const result=await users.updateOne(active(actor,now),{$inc:{sessionVersion:1},$set:{devices:[]}});
      return result.modifiedCount===1;
    },
    async appearance(actor,theme,now) {
      return (await users.updateOne(active(actor,now),{$set:{theme}})).matchedCount===1;
    },
    async audit(userId,event) {
      await events.insertOne({userId:oid(userId),event,at:new Date()});
    },
    async count(_id,expires) {
      const row=await limits.findOneAndUpdate({_id},{$inc:{count:1},$setOnInsert:{expires}},
        {upsert:true,returnDocument:'after'});
      if(!row) throw Error('Rate limiter unavailable.');
      return row.count;
    },
  };
}
