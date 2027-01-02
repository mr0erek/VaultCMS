import type { Collection } from 'mongodb';
import type { Vault } from './vaults.js';
import { scope } from './mongoNotes.js';
import { withoutAttachment,type MediaStore } from './mediaDraft.js';

export function mongoMedia(vaults:Collection<Vault>):MediaStore {
  const invalidate=()=>({
    $set:{updatedAt:new Date(),previewed:false,previewDeployment:null},
    $inc:{revision:1},$unset:{draftPreviewRevision:'',packageReview:'',gitReview:''} as const,
  });
  return {
    readMedia(key) {
      return vaults.findOne(scope(key),{projection:{_id:0,media:1,revision:1,'live.media.id':1,settings:1,
        'notes.path':1,'resources.path':1,folders:1}});
    },
    async attach(key,revision,file,expires) {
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
