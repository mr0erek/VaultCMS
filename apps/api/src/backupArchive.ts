import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { open, rm } from 'node:fs/promises';
import { Readable } from 'node:stream';
import { Decrypter, Encrypter } from 'age-encryption';
import { BSON, ObjectId, type Db, type Document, type WithId } from 'mongodb';
import { z } from 'zod';
import { describe, keyFor, type Media } from './media.js';
import { activeOwner } from './owner.js';
import type { Storage } from './storage.js';
import type { Vault } from './vaults.js';

export class BackupError extends Error {}
const version='vaultcms-content-1';
const maximum=16*1024**2+1024;
const totals=()=>({workspaces:0,releases:0,rssInboxes:0,vaults:0,studioPresets:0,siteDeployments:0,
  liveSites:0,files:0,bytes:0,largestFile:0,largestVault:0,mostFiles:0});
export type Inventory=ReturnType<typeof totals>;
type Collection='workspaces'|'releases'|'rssInboxes'|'vaults'|'studioPresets'|'siteDeployments';
export interface Receiver {
  document(collection:Collection,row:WithId<Document>):Promise<void>;
  attachment(vault:WithId<Vault>,file:Media,bytes:AsyncIterable<Buffer>):Promise<void>;
}

// Only these fields travel. In particular, never copy owner, device, review,
// session, storage binding or external publication control records.
const fields={
  workspaces:'name nameKey',
  releases:'workspaceId label createdAt version fingerprint counts',
  rssInboxes:'version feeds',
  vaults:'workspaceId name nameKey updatedAt revision notes resources editedAt favoriteIds library media settings trash history publicSlug listedSince live publishedAt folders order fileHistory fileTrash',
  studioPresets:'workspaceId version entries',
  siteDeployments:'workspaceId vaultId revision publishedAt archivedAt site',
};
function portable(type:Collection,row:WithId<Document>) {
  const result:WithId<Document>={_id:row._id};
  for(const key of fields[type].split(' ')) if(Object.hasOwn(row,key)) result[key]=row[key];
  if(type==='vaults' && result.media) result.media=result.media.map(describe);
  return result;
}
function inventory(report:Inventory,type:Collection,row:WithId<Document>) {
  if(!(row._id instanceof ObjectId)) throw new BackupError('Invalid record ID.');
  report[type]++;
  if(type!=='vaults') return;
  if(!Number.isSafeInteger(row.revision) || row.revision<1 || !Array.isArray(row.notes) || !row.settings)
    throw new BackupError('Invalid vault.');
  const ids=new Set<string>();
  let size=0;
  for(const file of row.media??[]) {
    if(!z.uuid().safeParse(file.id).success || ids.has(file.id) || !Number.isSafeInteger(file.size) ||
      file.size<1 || file.size>256*1024**2 || typeof file.name!=='string' || typeof file.mime!=='string')
      throw new BackupError('Invalid attachment metadata.');
    ids.add(file.id);
    size+=file.size;
    report.largestFile=Math.max(report.largestFile,file.size);
  }
  if(row.live) {
    if(!row.publishedAt || row.live.media?.some((file:Media)=>!ids.has(file.id)))
      throw new BackupError('Incomplete published snapshot.');
    report.liveSites++;
  }
  report.files+=ids.size;
  report.bytes+=size;
  report.largestVault=Math.max(report.largestVault,size);
  report.mostFiles=Math.max(report.mostFiles,ids.size);
}

async function quiet(db:Db,owner:ObjectId) {
  if(!await db.collection('users').findOne({...activeOwner,_id:owner},{projection:{_id:1}}) ||
     await db.collection('uploadSlots').findOne({$expr:{$gt:['$expires','$$NOW']}}) ||
     await db.collection('staticPublications').findOne({active:true}))
    throw new BackupError('Check owner and finish pending uploads and publications first.');
}

// Page by ID: streaming a vault's attachments can outlast a Mongo cursor.
async function* rows(db:Db,type:Collection,filter:Document) {
  let after:ObjectId|undefined;
  for(;;) {
    const row:WithId<Document>|null=await db.collection(type).findOne(
      {...filter,...(after && {_id:{$gt:after}})},{sort:{_id:1}});
    if(!row) return;
    yield row;
    after=row._id;
  }
}
async function* encode(db:Db,owner:ObjectId,storage:Storage,report:Inventory) {
  const record=(type:Collection,row:WithId<Document>)=>{
    const data=portable(type,row);
    inventory(report,type,data);
    return BSON.serialize({type,data});
  };
  await quiet(db,owner);
  yield BSON.serialize({version});
  for await(const workspace of rows(db,'workspaces',{ownerId:owner})) {
    yield record('workspaces',workspace);
    const workspaceId=workspace._id;
    const inbox=await db.collection('rssInboxes').findOne({_id:workspaceId});
    if(inbox) yield record('rssInboxes',inbox);
    for await(const release of rows(db,'releases',{workspaceId})) yield record('releases',release);
    for await(const row of rows(db,'vaults',{workspaceId})) {
      const vault=row as WithId<Vault>;
      yield record('vaults',row);
      for(const file of vault.media??[]) {
        const store=storage[file.backend];
        if(!store || !Object.hasOwn(storage,file.backend)) throw new BackupError('Missing attachment storage.');
        const hash=createHash('sha256');
        let remaining=file.size;
        for await(const chunk of await store.read(keyFor(vault,file.id))) {
          remaining-=chunk.length;
          if(remaining<0) throw new BackupError('Oversized attachment.');
          hash.update(chunk);
          yield chunk as Buffer;
        }
        if(remaining) throw new BackupError('Incomplete attachment.');
        yield BSON.serialize({sha256:hash.digest('hex')});
      }
      const preset=await db.collection('studioPresets').findOne({workspaceId,_id:vault._id});
      if(preset) yield record('studioPresets',preset);
      for await(const site of rows(db,'siteDeployments',{workspaceId,vaultId:vault._id}))
        yield record('siteDeployments',site);
      if(!await db.collection('vaults').findOne({workspaceId,_id:vault._id,revision:vault.revision},{projection:{_id:1}}))
        throw new BackupError('Vault changed during backup. Stop writers and retry.');
    }
    if(!await db.collection('workspaces').findOne({_id:workspaceId,ownerId:owner},{projection:{_id:1}}))
      throw new BackupError('Workspace changed during backup.');
  }
  await quiet(db,owner);
  yield BSON.serialize({end:report});
}

function web(stream:Readable) {
  return Readable.toWeb(stream,{strategy:{highWaterMark:1}}) as ReadableStream<Uint8Array>;
}

export async function createBackup(db:Db,owner:ObjectId,storage:Storage,path:string,recipient:string) {
  const encrypt=new Encrypter();
  encrypt.addRecipient(recipient);
  const report=totals();
  const hash=createHash('sha256');
  const output=await open(path,'wx',0o600);
  const source=Readable.from(encode(db,owner,storage,report),{objectMode:false});
  try {
    const reader=(await encrypt.encrypt(web(source))).getReader();
    try {
      for(;;) {
        const {done,value}=await reader.read();
        if(done) break;
        hash.update(value);
        await output.writeFile(value);
      }
      await output.sync();
      await output.close();
    } finally {await reader.cancel().catch(()=>{});}
    return {...report,sha256:hash.digest('hex')};
  } catch(error) {
    await output.close();
    await rm(path,{force:true});
    throw error;
  } finally {source.destroy();}
}

// The plaintext is a sequence of bounded BSON records. A vault is immediately
// followed by each file's exact bytes and a BSON checksum, in metadata order.
// Collection names must be on the fixed allowlist. Paths never come from
// document names, and all IDs used in queries and storage keys are validated.
async function decode(reader:ReadableStreamDefaultReader<Uint8Array>,receiver?:Receiver) {
  let chunk=Buffer.alloc(0) as Buffer;
  async function take(length:number) {
    const out=Buffer.allocUnsafe(length);
    let offset=0;
    while(offset<length) {
      if(!chunk.length) {
        const next=await reader.read();
        if(next.done) throw new BackupError('Incomplete archive.');
        chunk=Buffer.from(next.value);
      }
      const copied=chunk.copy(out,offset);
      chunk=chunk.subarray(copied);
      offset+=copied;
    }
    return out;
  }
  async function record() {
    const prefix=await take(4);
    const length=prefix.readInt32LE();
    if(length<5 || length>maximum) throw new BackupError('Invalid archive record.');
    return BSON.deserialize(Buffer.concat([prefix,await take(length-4)]));
  }
  if((await record()).version!==version) throw new BackupError('Unsupported backup format.');
  const report=totals();
  let workspace:ObjectId|undefined,vault:ObjectId|undefined;
  for(;;) {
    const {type,data,end}=await record();
    if(end) {
      if(JSON.stringify(end)!==JSON.stringify(report) || chunk.length || !(await reader.read()).done)
        throw new BackupError('Invalid archive inventory or trailing data.');
      return report;
    }
    if(typeof type!=='string' || !Object.hasOwn(fields,type) || !(data?._id instanceof ObjectId))
      throw new BackupError('Unexpected archive record.');
    const collection=type as Collection;
    const row=portable(collection,data);
    if(collection==='workspaces') {
      workspace=row._id;
      vault=undefined;
    } else {
      const parent=collection==='rssInboxes'?row._id:row.workspaceId;
      if(!(parent instanceof ObjectId) || !parent.equals(workspace)) throw new BackupError('Incorrect workspace.');
      if(collection==='vaults') vault=row._id;
      if((collection==='studioPresets' && !row._id.equals(vault)) ||
        (collection==='siteDeployments' && (!(row.vaultId instanceof ObjectId) || !row.vaultId.equals(vault) ||
          !Number.isSafeInteger(row.revision) || row.revision<1)))
        throw new BackupError('Incorrect vault.');
    }
    inventory(report,collection,row);
    if(collection==='vaults') for(const file of row.media??[]) {
      const hash=createHash('sha256');
      async function* bytes() {
        let remaining=file.size;
        while(remaining) {
          const part=await take(Math.min(remaining,65536));
          remaining-=part.length;
          hash.update(part);
          yield part;
        }
        if((await record()).sha256!==hash.digest('hex')) throw new BackupError('Attachment checksum mismatch.');
      }
      if(receiver) await receiver.attachment(row as WithId<Vault>,file,bytes());
      else for await(const _ of bytes()) { /* verify every byte */ }
    }
    await receiver?.document(collection,row);
  }
}

export async function readBackup(path:string,identity:string,receiver?:Receiver) {
  const decrypt=new Decrypter();
  decrypt.addIdentity(identity);
  const source=createReadStream(path);
  try {
    const reader=(await decrypt.decrypt(web(source))).getReader();
    try {return await decode(reader,receiver);}
    finally {await reader.cancel().catch(()=>{});}
  } finally {source.destroy();}
}
