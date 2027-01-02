import type { Collection } from 'mongodb';
import { editorView } from './editorView.js';
import type { ExplorerStore } from './explorerDraft.js';
import { pruneDevices,scope } from './mongoNotes.js';
import type { Vault } from './vaults.js';

const content={
  _id:0,revision:1,updatedAt:1,notes:1,settings:1,resources:1,folders:1,order:1,editedAt:1,
  'media.id':1,'media.name':1,'media.path':1,'media.size':1,'media.mime':1,
  'canvasDevices.path':1,'canvasDevices.expires':1,
};

export function mongoExplorer(vaults:Collection<Vault>):ExplorerStore {
  return {
    async openVault(key) {
      const row=await vaults.findOne(scope(key),{projection:{
        ...content,name:1,publishedAt:1,publicSlug:1,favoriteIds:1,library:1,
        previewed:1,previewDeployment:1,draftPreviewRevision:1,
        'trash.id':1,'trash.path':1,'trash.savedAt':1,'fileHistory.at':1,'fileHistory.path':1,
        'live.notes.path':1,'live.media.name':1,'live.media.path':1,'live.resources.path':1,
      }});
      return row && editorView(key.vaultId,row);
    },
    async readTree(key) {
      return vaults.findOne(scope(key),{projection:{...content,history:1,trash:1,fileHistory:1,fileTrash:1}});
    },
    async saveTree(key,before,write) {
      const {notes,updatedAt,editedAt,history,trash,settings,resources,fileHistory,fileTrash,media,folders,order}=write;
      // Explorer can rename attachments. It cannot change their identity, bytes
      // or storage binding. Only update the name and path of moved files.
      const moved:Record<string,string>={};
      if(media) {
        if(media.length!==(before.media?.length??0)) return false;
        for(const [index,item] of media.entries()) {
          const prior=before.media?.[index];
          if(!prior || prior.id!==item.id) return false;
          if(item.name!==prior.name) moved[`media.${index}.name`]=item.name;
          if(item.path && item.path!==prior.path) moved[`media.${index}.path`]=item.path;
        }
      }
      const result=await vaults.updateOne({...scope(key),revision:before.revision},{
        $set:{notes,updatedAt,editedAt,history,settings,resources,fileHistory,fileTrash,...moved,
          ...(trash && {trash}),...(folders && {folders}),...(order && {order}),previewed:false,previewDeployment:null},
        $inc:{revision:1},$unset:{draftPreviewRevision:'',packageReview:'',gitReview:''},
        ...pruneDevices(before.resources,resources,updatedAt),
      });
      return result.matchedCount===1;
    },
  };
}
