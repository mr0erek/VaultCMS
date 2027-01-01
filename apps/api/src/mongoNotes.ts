import { ObjectId, type Collection } from 'mongodb';
import { mediaPath } from '../../vault-paths.mjs';
import type { DraftKey, NoteStore } from './noteDraft.js';
import type { Vault } from './vaults.js';

function scope(key:DraftKey) {
  return {_id:ObjectId.createFromHexString(key.vaultId),workspaceId:ObjectId.createFromHexString(key.workspaceId)};
}

export function mongoNotes(vaults:Collection<Vault>):NoteStore {
  return {
    async read(key) {
      const row=await vaults.findOne(scope(key),{projection:{
        _id:0,revision:1,updatedAt:1,notes:1,settings:1,editedAt:1,history:1,trash:1,folders:1,
        'resources.path':1,'media.path':1,'media.name':1,
      }});
      if(!row) return null;
      const {resources,media,...draft}=row;
      return {...draft,otherPaths:[...(resources??[]).map(f=>f.path),...(media??[]).map(mediaPath)]};
    },
    async save(key,before,write,purge) {
      const {notes,updatedAt,editedAt,settings,history,trash}=write;
      const result=await vaults.updateOne({...scope(key),revision:before.revision},{
        $set:{notes,updatedAt,editedAt,...(settings && {settings}),...(history && {history}),...(trash && {trash}),
          previewed:false,previewDeployment:null},
        $inc:{revision:1},$unset:{draftPreviewRevision:'',packageReview:'',gitReview:''},
        ...(purge && {$pull:{favoriteIds:purge}}),
      });
      return result.matchedCount===1;
    },
  };
}
