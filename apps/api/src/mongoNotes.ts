import { ObjectId, type Collection } from 'mongodb';
import { mediaPath } from '../../vault-paths.mjs';
import type { DraftKey, NoteStore } from './noteDraft.js';
import type { Vault } from './vaults.js';
import type { ResourceStore } from './resourceDraft.js';

export function scope(key:DraftKey) {
  return {_id:ObjectId.createFromHexString(key.vaultId),workspaceId:ObjectId.createFromHexString(key.workspaceId)};
}

// Only a board present at the same path on both sides of the edit keeps
// its active device link. A restored file cannot inherit a stale grant.
export function pruneDevices(before:Vault['resources'],after:Vault['resources'],now:Date) {
  if(!after) return {};
  const previous=new Set(before?.map(f=>f.path));
  const retained=after.map(f=>f.path).filter(path=>previous.has(path));
  return {$pull:{canvasDevices:{$or:[{path:{$nin:retained}},{expires:{$lte:now}}]}}};
}

export function mongoResources(vaults:Collection<Vault>):ResourceStore {
  return {
    async readFiles(key) {
      const row=await vaults.findOne(scope(key),{projection:{
        _id:0,revision:1,resources:1,settings:1,fileHistory:1,fileTrash:1,folders:1,
        'notes.path':1,'media.path':1,'media.name':1,'canvasDevices.path':1,'canvasDevices.expires':1,
      }});
      if(!row) return null;
      const {notes,media,canvasDevices,...draft}=row;
      return {...draft,otherPaths:[...notes.map(n=>n.path),...(media??[]).map(mediaPath)],devices:canvasDevices??[]};
    },
    async saveFiles(key,before,fields,creation) {
      const {resources,settings,fileHistory,fileTrash}=fields;
      const now=new Date();
      const result=await vaults.updateOne({...scope(key),revision:before.revision},{
        $set:{...(resources && {resources}),...(settings && {settings}),...(fileHistory && {fileHistory}),
          ...(fileTrash && {fileTrash}),...(creation && {notes:creation.notes,editedAt:creation.editedAt}),
          updatedAt:creation?.updatedAt??now,previewed:false,previewDeployment:null},
        $inc:{revision:1},$unset:{draftPreviewRevision:'',packageReview:'',gitReview:''},
        // Revoke links in the same write as a deletion. No token digests
        // or owner session fields enter the portable editing code.
        ...pruneDevices(before.resources,resources,now),
      });
      return result.matchedCount===1;
    },
  };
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
    async preferences(key) {
      const row=await vaults.findOne(scope(key),{projection:{_id:0,favoriteIds:1,library:1}});
      return row && {favoriteIds:row.favoriteIds??[],library:row.library??{version:0,entries:[]}};
    },
    async favorite(key,id,enabled) {
      const result=await vaults.updateOne({...scope(key),'notes.id':id},
        enabled?{$addToSet:{favoriteIds:id}}:{$pull:{favoriteIds:id}});
      return result.matchedCount===1;
    },
    async saveLibrary(key,{version,entries}) {
      const saved={version:version+1,entries};
      const result=await vaults.updateOne({...scope(key),'library.version':version || {$exists:false}},
        {$set:{library:saved}});
      return result.matchedCount?saved:null;
    },
  };
}
