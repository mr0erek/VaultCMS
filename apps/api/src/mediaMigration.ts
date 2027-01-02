import { createHash } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Writable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { Db, ObjectId, WithId } from 'mongodb';
import { z } from 'zod';
import { activeOwner, digest } from './owner.js';
import { keyFor } from './media.js';
import type { Workspace } from './db.js';
import type { Vault } from './vaults.js';
import type { ObjectStore, Storage } from './storage.js';
import { mediaTotals } from './mongoUploads.js';

export class MigrationError extends Error {}

function resolve(storage:Storage,name:string) {
  for(const backend of Object.keys(storage) as (keyof Storage)[]) {
    const store=storage[backend]!;
    if((store.connection?.name??backend)===name) return {backend,store};
  }
  throw new MigrationError('Choose two configured storage connections.');
}

// Full reads catch oversized objects that would pass an ordinary Range check.
export async function checksum(store:ObjectStore,key:string,size:number,path?:string) {
  const hash=createHash('sha256');
  let bytes=0;
  const stream=await store.read(key);
  await pipeline(stream,async function* (source){
    for await(const chunk of source) {
      bytes+=chunk.length;
      if(bytes>size) throw new MigrationError('An object exceeds its recorded size.');
      hash.update(chunk);
      yield chunk;
    }
  },path?createWriteStream(path,{flags:'wx',mode:0o600}):new Writable({write(_data,_encoding,done){done();}}),
  {signal:AbortSignal.timeout(600000)});
  if(bytes!==size) throw new MigrationError('An object is incomplete.');
  return hash.digest('hex');
}

async function existing(store:ObjectStore,key:string,size:number) {
  try { return await checksum(store,key,size); }
  catch(error) {
    // Access denied, transport errors and missing buckets must fail closed.
    if((error as NodeJS.ErrnoException).code==='ENOENT' || (error as Error).name==='NoSuchKey') return;
    throw error;
  }
}

interface Batch {
  id:ObjectId;
  snapshot:string;
  items:{hash:string;present:boolean}[];
}

// Offline operation only. A dry run must not create collections, indexes,
// temporary objects, cleanup jobs or even a migration marker in the database.
export async function transferMedia(db:Db,storage:Storage,ownerId:ObjectId,from:string,to:string,confirmation?:string) {
  const source=resolve(storage,from),target=resolve(storage,to);
  if(source.backend===target.backend || target.store.connection?.allowUploads===false)
    throw new MigrationError('Select a different writable destination.');
  const vaults=db.collection<Vault>('vaults'),workspaces=db.collection<Workspace>('workspaces');
  const scope=await workspaces.distinct('_id',{ownerId});
  const projection={workspaceId:1,revision:1,media:1};
  const fingerprint=(vault:WithId<Vault>)=>digest(JSON.stringify([vault.workspaceId,vault.revision,vault.media]));
  const reload=async(batch:Batch)=>{
    const vault=await vaults.findOne({_id:batch.id},{projection});
    if(!vault || fingerprint(vault)!==batch.snapshot) throw new MigrationError('Vault changed. Review a new dry run.');
    return vault;
  };
  const limit=target.store.connection?.quotaBytes;
  const preflight=async()=>{
    if(!await db.collection('users').findOne({...activeOwner,_id:ownerId},{projection:{_id:1}}) ||
       await db.collection('uploadSlots').findOne({$expr:{$gt:['$expires','$$NOW']}}) ||
       await db.collection('mediaRemovals').findOne({backend:{$in:[source.backend,target.backend]}}) ||
       await db.collection('staticPublications').findOne({active:true}))
      throw new MigrationError('Check ownership and finish uploads, pending cleanup and deployments before migrating.');
    return (await mediaTotals({workspaces,vaults},ownerId)).byStore.get(target.backend)??0;
  };
  const used=await preflight();
  const batches:Batch[]=[];
  let files=0,bytes=0,reusable=0;
  // A large vault can take longer than MongoDB's cursor idle timeout to read.
  // Keep only hashes between passes, and page by ID without an open cursor.
  let after:ObjectId|undefined;
  for(;;){
    const vault:WithId<Vault>|null=await vaults.findOne({workspaceId:{$in:scope},'media.backend':source.backend,
      ...(after && {_id:{$gt:after}})},{projection,sort:{_id:1}});
    if(!vault) break;
    after=vault._id;
    const items:Batch['items']=[];
    const ids=new Set<string>();
    for(const file of vault.media??[]) {
      if(ids.has(file.id) || !z.uuid().safeParse(file.id).success ||
        !Number.isSafeInteger(file.size) || file.size<1 || file.size>256*1024**2)
        throw new MigrationError('Check the vault attachment metadata before migrating.');
      ids.add(file.id);
      if(file.backend!==source.backend) continue;
      bytes+=file.size;
      if(limit!==undefined && used+bytes>limit) throw new MigrationError('Destination quota exceeded.');
      const key=keyFor(vault,file.id);
      const hash=await checksum(source.store,key,file.size);
      const previous=await existing(target.store,key,file.size);
      if(previous && previous!==hash) throw new MigrationError('Destination contains different bytes. No overwrite permitted.');
      if(previous) reusable++;
      items.push({hash,present:!!previous});
      files++;
    }
    batches.push({id:vault._id,snapshot:fingerprint(vault),items});
  }
  const report={from,to,vaults:batches.length,files,bytes,reusable,destinationUsed:used,destinationLimit:limit};
  const review=createHash('sha256').update(JSON.stringify([db.databaseName,ownerId,source.backend,source.store.identity,
    target.backend,target.store.identity,report]));
  for(const batch of batches) review.update(JSON.stringify(batch));
  const proof=review.digest('hex');
  if(confirmation===undefined) return {...report,confirmation:proof};
  if(!files || proof!==confirmation) throw new MigrationError('Empty or changed migration. Review a new dry run.');

  // Copy everything before switching any reference. Leave original objects
  // intact, including on success. Identical copies are reusable on a rerun.
  const dir=await mkdtemp(join(tmpdir(),'vaultcms-transfer-'));
  try {
    for(const batch of batches) {
      const vault=await reload(batch);
      const media=vault.media!.filter(file=>file.backend===source.backend);
      for(const [index,file] of media.entries()) {
        const {hash,present}=batch.items[index];
        const key=keyFor(vault,file.id);
        const path=join(dir,'payload');
        if(!present){
          if(await checksum(source.store,key,file.size,path)!==hash) throw new MigrationError('Source changed during copying.');
          await target.store.put(key,path,file.mime,file.size,true);
          await rm(path);
        }
        if(await checksum(target.store,key,file.size)!==hash) throw new MigrationError('Destination verification failed.');
      }
    }
  } finally { await rm(dir,{recursive:true,force:true,maxRetries:3}); }

  if(await preflight()!==used) throw new MigrationError('Destination usage changed. Review a new dry run.');
  for(const batch of batches) {
    const vault=await reload(batch);
    if(!await workspaces.findOne({_id:vault.workspaceId,ownerId},{projection:{_id:1}}))
      throw new MigrationError('Workspace ownership changed.');
    const result=await vaults.updateOne({_id:vault._id,workspaceId:vault.workspaceId,revision:vault.revision,media:vault.media},{
      $set:{'media.$[item].backend':target.backend,previewed:false,updatedAt:new Date()},
      $inc:{revision:1},$unset:{packageReview:'',gitReview:'',draftPreviewRevision:'',previewDeployment:''},
    },{arrayFilters:[{'item.backend':source.backend}]});
    if(!result.matchedCount) throw new MigrationError('Vault changed. Review remaining files with a fresh dry run.');
  }
  return {...report,transferred:true};
}
