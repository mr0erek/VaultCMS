import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { access, constants, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { isDeepStrictEqual } from 'node:util';
import { ObjectId, type Db, type Document, type WithId } from 'mongodb';
import { BackupError, readBackup, type Inventory, type Receiver } from './backupArchive.js';
import type { readConfig } from './config.js';
import { openCollections, type User } from './db.js';
import { keyFor } from './media.js';
import { checksum } from './mediaMigration.js';
import { activeOwner, digest, requireInstallation } from './owner.js';
import { configureStorage } from './storage.js';
import { scanFile } from './scanner.js';

type Config=ReturnType<typeof readConfig>;

// An age recipient is public. Anyone with it can create another valid file.
// Require the original, separately protected digest before trusting any BSON.
export async function withVerifiedBackup<T>(path:string,identity:string,sha256:string,
  run:(report:Inventory,copy:string,dir:string)=>Promise<T>) {
  const dir=await mkdtemp(join(tmpdir(),'vaultcms-restore-'));
  try {
    const copy=join(dir,'verified.age');
    const hash=createHash('sha256');
    await pipeline(createReadStream(path),async function* (source) {
      for await(const part of source) {hash.update(part);yield part;}
    },createWriteStream(copy,{flags:'wx',mode:0o600}));
    if(hash.digest('hex')!==sha256) throw new BackupError('Backup does not match the trusted SHA-256.');
    return await run(await readBackup(copy,identity),copy,dir);
  } finally {await rm(dir,{recursive:true,force:true,maxRetries:3});}
}

async function empty(db:Db) {
  if(await db.collection('users').countDocuments({})!==1)
    throw new BackupError('Restore requires one newly enrolled owner.');
  for(const name of ['workspaces','releases','vaults','rssInboxes','siteDeployments','staticPublications',
    'studioPresets','uploadSlots','mediaRemovals','sessions','securityEvents','accountTickets','requestLimits']) {
    if(await db.collection(name).findOne({},{projection:{_id:1}}))
      throw new BackupError('Restore requires an empty installation before first login.');
  }
}

export async function restoreBackup(db:Db,config:Config,path:string,identity:string,sha256:string,confirmation?:string) {
  return withVerifiedBackup(path,identity,sha256,async(report,copy,dir)=>{
    const owner=await requireInstallation(db,config.mfaKey);
    await empty(db);
    if(await db.collection('users').findOne({_id:owner,'devices.0':{$exists:true}},{projection:{_id:1}}))
      throw new BackupError('Use a fresh owner before first login.');
    const {driver,scanner,fileLimit,vaultLimit,countLimit,accountMediaBytes}=config;
    const target=driver==='disabled'?undefined:configureStorage(config)[driver];
    const quota=target?.connection?.quotaBytes;
    if(report.files) {
      if(!target || target.connection?.allowUploads===false) throw new BackupError('Configure a writable restore destination.');
      if(driver==='local') {
        if(!config.localRoot) throw new BackupError('Set an explicit local restore path.');
        await access(config.localRoot,constants.R_OK|constants.W_OK);
      }
      if(report.bytes>Math.min(accountMediaBytes,quota??Infinity) || report.mostFiles>countLimit ||
        report.largestFile>fileLimit || report.largestVault>vaultLimit)
        throw new BackupError('The archive exceeds the target media limits.');
    }
    const plan={...report,destination:target?.connection?.name??driver,scanning:!!scanner,sha256};
    const proof=digest(JSON.stringify([plan,db.databaseName,owner,config.origin,config.publicOrigin,
      driver,target?.identity,quota,scanner,fileLimit,vaultLimit,countLimit,accountMediaBytes]));
    if(confirmation===undefined) return {...plan,confirmation:proof};
    if(confirmation!==proof) throw new BackupError('Restore plan changed. Review a fresh dry run.');

    // A failed write leaves the disposable destination locked. Never try to
    // repair, delete or roll back an operator's database or bucket in place.
    const users=db.collection<User>('users');
    const lock=await users.updateOne({...activeOwner,_id:owner,'devices.0':{$exists:false}},
      {$set:{restoring:proof}});
    if(!lock.matchedCount) throw new BackupError('Restore target changed.');
    await empty(db);
    await openCollections(db);
    const scan=scanner && scanFile(scanner,fileLimit);
    const insert=async(name:string,row:WithId<Document>)=>{
      const collection=db.collection(name);
      await collection.insertOne(row);
      const saved=await collection.findOne({_id:row._id});
      if(!isDeepStrictEqual(saved,row)) throw new BackupError('Database readback failed.');
    };
    const receiver:Receiver={
      async attachment(vault,file,bytes) {
        const temp=join(dir,'attachment');
        const hash=createHash('sha256');
        await pipeline(bytes,async function* (source) {
          for await(const part of source) {hash.update(part);yield part;}
        },createWriteStream(temp,{flags:'wx',mode:0o600}));
        if(scan && !await scan(temp)) throw new BackupError('Attachment rejected by the scanner.');
        const key=keyFor(vault,file.id);
        await target!.put(key,temp,file.mime,file.size,true);
        if(await checksum(target!,key,file.size)!==hash.digest('hex'))
          throw new BackupError('Attachment readback failed.');
        await rm(temp);
      },
      async document(name,row) {
        if(name==='workspaces') row.ownerId=owner;
        if(name==='vaults') {
          for(const file of row.media??[]) file.backend=driver;
          // Preserve the last live snapshot as a private rollback candidate.
          // It must pass the normal Studio preview and publication workflow.
          if(row.live) {
            await insert('siteDeployments',{_id:new ObjectId(),workspaceId:row.workspaceId,vaultId:row._id,
              revision:row.revision,publishedAt:row.publishedAt,archivedAt:new Date(),site:row.live});
          }
          Object.assign(row,{live:null,publishedAt:null,previewed:false,revision:row.revision+1});
        }
        if(name==='siteDeployments') {
          // An interrupted publication may already have archived this revision.
          const duplicate=await db.collection(name).findOne({vaultId:row.vaultId,revision:row.revision});
          if(duplicate && isDeepStrictEqual(duplicate.site,row.site)) return;
        }
        await insert(name,row);
      },
    };
    const restored=await readBackup(copy,identity,receiver);
    if(!isDeepStrictEqual(restored,report)) throw new BackupError('Restore inventory changed.');
    const result=await users.updateOne({_id:owner,restoring:proof},{$unset:{restoring:''},$inc:{sessionVersion:1}});
    if(!result.matchedCount) throw new BackupError('Restore activation failed.');
    return {...plan,restored:true};
  });
}
