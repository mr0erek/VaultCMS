import { isDuplicateKey,type openCollections } from './db.js';
import { scope } from './mongoNotes.js';
import type { DraftKey } from './noteDraft.js';
import { historyCutoff,historyLimit,type Deployment,type StudioDraft,type StudioStore } from './studioDraft.js';

type Collections=Pick<Awaited<ReturnType<typeof openCollections>>,'vaults'|'deployments'>;
const historyKey=(key:DraftKey)=>{
  const {_id,workspaceId}=scope(key);
  return {vaultId:_id,workspaceId};
};
const recent=(key:DraftKey)=>({...historyKey(key),archivedAt:{$gt:historyCutoff()}});

export function mongoStudio({vaults,deployments}:Collections):StudioStore {
  // Archive only an already public snapshot before replacing it. Concurrent
  // attempts at the same revision share the same immutable archive.
  async function archive(key:DraftKey,{revision,publishedAt}:StudioDraft) {
    if(!publishedAt) return;
    const current=await vaults.findOne({...scope(key),revision},{projection:{live:1}});
    if(!current?.live) return;
    const filter=historyKey(key);
    try {
      await deployments.updateOne({...filter,revision},{$setOnInsert:{
        site:current.live,publishedAt,archivedAt:new Date(),
      }},{upsert:true});
    } catch(error) {
      if(!isDuplicateKey(error)) throw error;
    }
    const cutoff=await deployments.find(filter,{projection:{revision:1}})
      .sort({revision:-1}).skip(historyLimit).limit(1).next();
    if(cutoff) await deployments.deleteMany({...filter,revision:{$lte:cutoff.revision}});
  }
  return {
    readStudio(key) {
      return vaults.findOne(scope(key),{projection:{_id:0,revision:1,notes:1,settings:1,resources:1,order:1,
        'media.id':1,'media.name':1,'media.mime':1,'media.path':1,'media.size':1,
        publicSlug:1,listedSince:1,previewed:1,previewDeployment:1,draftPreviewRevision:1,publishedAt:1}});
    },
    async addressTaken(publicSlug) {
      return !!await vaults.findOne({publicSlug},{projection:{_id:1}});
    },
    async history(key) {
      return deployments.find<Deployment>(recent(key),{projection:{_id:0,revision:1,publishedAt:1,title:'$site.title',
        notes:{$size:'$site.notes'},media:{$size:{$ifNull:['$site.media',[]]}}}})
        .sort({revision:-1}).limit(historyLimit).toArray();
    },
    async archived(key,revision) {
      return (await deployments.findOne({...recent(key),revision}))?.site??null;
    },
    async live(key) {
      return (await vaults.findOne(scope(key),{projection:{live:1}}))?.live??null;
    },
    async saveStudio(key,before,write) {
      if(write.live) await archive(key,before);
      if(write.live===null) await archive(key,before).catch(()=>console.error('Deployment history unavailable during unpublish.'));
      try {
        const result=await vaults.updateOne({...scope(key),revision:before.revision},{
          $set:write,$inc:{revision:1},$unset:{packageReview:'',gitReview:'',
            ...(write.draftPreviewRevision===undefined && {draftPreviewRevision:'' as const})},
        });
        return result.matchedCount?'saved':'conflict';
      } catch(error) {
        if(isDuplicateKey(error) && write.publicSlug) return 'taken';
        throw error;
      }
    },
  };
}
