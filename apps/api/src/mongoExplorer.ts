import { ObjectId,type Collection } from 'mongodb';
import { editorView,type EditorStore } from './editorView.js';
import type { DraftKey } from './noteDraft.js';
import type { Vault } from './vaults.js';

function scope(key:DraftKey) {
  return {_id:ObjectId.createFromHexString(key.vaultId),workspaceId:ObjectId.createFromHexString(key.workspaceId)};
}

const content={
  _id:0,revision:1,updatedAt:1,notes:1,settings:1,resources:1,folders:1,order:1,editedAt:1,
  'media.id':1,'media.name':1,'media.path':1,'media.size':1,'media.mime':1,
  'canvasDevices.path':1,'canvasDevices.expires':1,
};

export function mongoExplorer(vaults:Collection<Vault>):EditorStore {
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
  };
}
