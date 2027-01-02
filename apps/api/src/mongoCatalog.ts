import { ObjectId } from 'mongodb';
import { isDuplicateKey, type openCollections } from './db.js';
import type { Catalog,VaultItem } from './catalog.js';

const oid=(value:string)=>ObjectId.createFromHexString(value);
export function mongoCatalog({workspaces,vaults,rssInboxes}:Pick<Awaited<ReturnType<typeof openCollections>>,'workspaces'|'vaults'|'rssInboxes'>):Catalog {
  return {
    async ensurePersonal(owner) {
      const ownerId=oid(owner);
      if(await workspaces.findOne({ownerId},{projection:{_id:1}})) return;
      try {
        await workspaces.updateOne({ownerId,nameKey:'personal'},{$setOnInsert:{name:'Personal'}},{upsert:true});
      } catch(error) {
        if(!isDuplicateKey(error) || !await workspaces.findOne({ownerId,nameKey:'personal'})) throw error;
      }
    },
    async list(owner) {
      const rows=await workspaces.find({ownerId:oid(owner)},{projection:{name:1}}).sort({nameKey:1}).toArray();
      return rows.map(({_id,name})=>({id:String(_id),name}));
    },
    async create(owner,name) {
      try {
        const {insertedId}=await workspaces.insertOne({ownerId:oid(owner),name,nameKey:name.toLowerCase()});
        return {id:String(insertedId),name};
      } catch(error) {
        if(isDuplicateKey(error)) return null;
        throw error;
      }
    },
    async open(owner,id) {
      const workspaceId=oid(id);
      if(!await workspaces.findOne({_id:workspaceId,ownerId:oid(owner)},{projection:{_id:1}})) return null;
      return {
        id,
        inbox:{
          async read() {
            const row=await rssInboxes.findOne({_id:workspaceId},{projection:{version:1,feeds:1}});
            return {version:row?.version??0,feeds:row?.feeds??[]};
          },
          async save(previous,feeds) {
            const next={version:previous+1,feeds};
            if(previous) return !!(await rssInboxes.updateOne({_id:workspaceId,version:previous},{$set:next})).matchedCount;
            try {
              await rssInboxes.insertOne({_id:workspaceId,...next});
              return true;
            } catch(error) {
              if(isDuplicateKey(error)) return false;
              throw error;
            }
          },
        },
        async listVaults(overview) {
          const detail=overview?{
            'notes.id':1,'notes.path':1,editedAt:1,favoriteIds:1,
            siteTitle:{$ifNull:['$live.title','$settings.title']},publishedIds:{$ifNull:['$live.notes.id',[]]},
            trashCount:{$size:{$ifNull:['$trash',[]]}},mediaCount:{$size:{$ifNull:['$media',[]]}},
          }:{};
          const rows=await vaults.find<Omit<VaultItem,'id'> & {_id:ObjectId}>({workspaceId},{projection:{
            ...detail,name:1,updatedAt:1,revision:1,publishedAt:1,publicSlug:1,count:{$size:'$notes'},mediaBytes:{$sum:'$media.size'},
          }}).sort({updatedAt:-1}).toArray();
          return rows.map(({_id,...row})=>({...row,id:String(_id)}));
        },
        async createVault(seed) {
          try {
            const {insertedId}=await vaults.insertOne({...seed,workspaceId,publishedAt:null,live:null,previewed:false,media:[]});
            return String(insertedId);
          } catch(error) {
            if(isDuplicateKey(error)) return null;
            throw error;
          }
        },
        async renameVault(vaultId,revision,name) {
          try {
            const result=await vaults.updateOne({_id:oid(vaultId),workspaceId,revision},{
              $set:{name,nameKey:name.normalize().toLowerCase(),updatedAt:new Date(),previewed:false,previewDeployment:null},
              $inc:{revision:1},$unset:{draftPreviewRevision:'',packageReview:'',gitReview:''},
            });
            return result.matchedCount?'saved':'conflict';
          } catch(error) {
            if(isDuplicateKey(error)) return 'duplicate';
            throw error;
          }
        },
      };
    },
  };
}
