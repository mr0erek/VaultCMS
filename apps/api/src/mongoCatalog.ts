import { ObjectId } from 'mongodb';
import { isDuplicateKey, type openCollections,type Release } from './db.js';
import type { Catalog,VaultItem } from './catalog.js';

const oid=(value:string)=>ObjectId.createFromHexString(value);
const entry=({_id,label,version,counts,createdAt,fingerprint}:Release & {_id:ObjectId})=>
  ({id:String(_id),label,version,counts,createdAt,fingerprint});
export function mongoCatalog({workspaces,vaults,rssInboxes,releases,studioPresets}:Awaited<ReturnType<typeof openCollections>>):Catalog {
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
        releases:{
          async list(limit) {
            return (await releases.find({workspaceId}).sort({createdAt:-1,_id:-1}).limit(limit).toArray()).map(entry);
          },
          async record(label,{fingerprint,counts,version}) {
            const identity={workspaceId,fingerprint};
            let release;
            try {
              release=await releases.findOneAndUpdate(identity,{$setOnInsert:{label,counts,version,createdAt:new Date()}},
                {upsert:true,returnDocument:'after'});
            } catch(error) {
              if(!isDuplicateKey(error)) throw error;
              release=await releases.findOne(identity);
            }
            if(!release) throw Error('Release could not be loaded after import.');
            return entry(release);
          },
        },
        presets(vaultId) {
          const key={_id:oid(vaultId),workspaceId};
          return {
            async read() {
              if(!await vaults.findOne(key,{projection:{_id:1}})) return null;
              return await studioPresets.findOne(key,{projection:{_id:0,version:1,entries:1}})??{version:0,entries:[]};
            },
            async capture(revision) {
              return (await vaults.findOne({...key,revision},{projection:{settings:1}}))?.settings??null;
            },
            async save(version,entries,revision) {
              if(!await vaults.findOne({...key,...(revision!==undefined && {revision})},{projection:{_id:1}})) return false;
              try {
                const result=await studioPresets.updateOne({...key,version},{$set:{entries,version:version+1}},{upsert:version===0});
                return !!(result.matchedCount || result.upsertedCount);
              } catch(error) {
                if(isDuplicateKey(error)) return false;
                throw error;
              }
            },
          };
        },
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
