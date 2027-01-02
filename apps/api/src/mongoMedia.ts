import { ObjectId } from 'mongodb';
import type { Collections } from './uploads.js';
import { mongoUploads } from './mongoUploads.js';
import { scope } from './mongoNotes.js';
import { withoutAttachment,type MediaStore } from './mediaDraft.js';

export function mongoMedia(db:Collections):MediaStore {
  const {vaults}=db;
  const invalidate=()=>({
    $set:{updatedAt:new Date(),previewed:false,previewDeployment:null},
    $inc:{revision:1},$unset:{draftPreviewRevision:'',packageReview:'',gitReview:''} as const,
  });
  return {
    uploads:owner=>mongoUploads(db,owner),
    readMedia(key) {
      return vaults.findOne(scope(key),{projection:{_id:0,media:1,revision:1,'live.media.id':1,settings:1,
        'notes.path':1,'resources.path':1,folders:1}});
    },
    async attach(key,revision,file,{owner,token,expires}) {
      const ownerId=ObjectId.createFromHexString(owner);
      if(!await db.workspaces.findOne({_id:scope(key).workspaceId,ownerId},{projection:{_id:1}}) ||
         !await db.uploads.findOne({_id:ownerId,lease:token,expires:{$gte:expires}},{projection:{_id:1}})) return false;
      // The slot cannot be taken over until the database clock reaches
      // this deadline, even if the writer pauses after checking the token.
      const result=await vaults.updateOne({...scope(key),revision,'media.id':{$ne:file.id},
        $expr:{$lt:['$$NOW',expires]}},{...invalidate(),$push:{media:file}},{timeoutMS:30000});
      return result.matchedCount===1;
    },
    async detach(key,before,file) {
      const {id,backend}=file;
      const change=invalidate();
      const result=await vaults.updateOne({...scope(key),revision:before.revision,
        media:{$elemMatch:{id,backend}},'live.media.id':{$ne:id}},{
        ...change,$pull:{media:{id}},$set:{...change.$set,settings:withoutAttachment(before.settings,id)},
      });
      return result.matchedCount===1;
    },
  };
}
