import { mediaPath } from '../../vault-paths.mjs';
import type { Media } from './media.js';
import { trashList,type DraftKey } from './noteDraft.js';
import type { Vault } from './vaults.js';

export type EditorSource=Pick<Vault,'name'|'revision'|'updatedAt'|'publishedAt'|'publicSlug'|'notes'|'settings'|
  'resources'|'folders'|'order'|'favoriteIds'|'library'|'editedAt'|'previewed'|'previewDeployment'|'draftPreviewRevision'> & {
  media?:Media[];
  canvasDevices?:{path:string;expires:Date}[];
  trash?:{id:string;path:string;savedAt:Date}[];
  fileHistory?:{at:Date;path:string}[];
  live?:{notes:{path:string}[];resources?:{path:string}[];media?:{name:string;path?:string}[]}|null;
};

export interface EditorStore {
  openVault(key:DraftKey):Promise<ReturnType<typeof editorView>|null>;
}

export function describe({id,name,size,mime,path}:Media):Media {
  return {id,name,size,mime,...(path && {path})};
}

// One consistent private view. Keep service configuration in the HTTP layer,
// and never return recovery bodies, storage locations or device grants.
export function editorView(id:string,vault:EditorSource) {
  const {name,revision,updatedAt,publishedAt,publicSlug,notes,settings,live}=vault;
  const shared=new Set((vault.canvasDevices??[]).filter(d=>d.expires>new Date()).map(d=>d.path));
  return {
    id,name,revision,updatedAt,publishedAt,publicSlug,notes,settings,
    favoriteIds:vault.favoriteIds??[],library:vault.library??{version:0,entries:[]},
    trash:trashList(vault.trash),
    ...(!vault.previewDeployment && (vault.previewed || vault.draftPreviewRevision===revision) && {draftAvailable:true}),
    media:(vault.media??[]).map(describe),
    resources:vault.resources??[],sharedPaths:[...shared],folders:vault.folders??[],order:vault.order??[],
    changedPaths:publishedAt?[...new Set([
      ...notes.filter(n=>vault.editedAt?.[n.id] && vault.editedAt[n.id]>publishedAt).map(n=>n.path),
      ...(vault.fileHistory??[]).filter(h=>h.at>publishedAt).map(h=>h.path),
    ])]:[],
    livePaths:live?[...live.notes.map(n=>n.path),...(live.media??[]).map(mediaPath),...(live.resources??[]).map(f=>f.path)]:[],
  };
}
