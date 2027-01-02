import { readFile, stat, writeFile } from 'node:fs/promises';
import { isAbsolute } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { generateIdentity, identityToRecipient } from 'age-encryption';
import { MongoClient } from 'mongodb';
import { BackupError, createBackup,readBackup } from './backupArchive.js';
import { readConfig } from './config.js';
import { requireInstallation } from './owner.js';
import { restoreBackup, withVerifiedBackup } from './restoreBackup.js';
import { configureStorage } from './storage.js';

const usage=`Use absolute paths:
  backup.js keygen IDENTITY.key RECIPIENT.pub
  backup.js create ARCHIVE.age RECIPIENT.pub
  backup.js verify ARCHIVE.age IDENTITY.key SHA256
  backup.js rehearse-sql ARCHIVE.age IDENTITY.key SHA256
  backup.js restore ARCHIVE.age IDENTITY.key SHA256 [--confirm PLAN]`;
const fingerprint=/^[a-f0-9]{64}$/;

async function main() {
  const [command,path,key,sha256,flag,plan,...extra]=process.argv.slice(2);
  if(!path || !key || !isAbsolute(path) || !isAbsolute(key) || extra.length ||
    (command==='keygen'?!path.endsWith('.key'):!path.endsWith('.age'))) throw new BackupError(usage);
  if(command==='keygen' && sha256===undefined && key.endsWith('.pub')) {
    const identity=await generateIdentity();
    const recipient=await identityToRecipient(identity);
    await writeFile(path,identity+'\n',{flag:'wx',mode:0o600});
    await writeFile(key,recipient+'\n',{flag:'wx',mode:0o600});
    return {created:true};
  }
  if(command==='create' ? (sha256!==undefined || !key.endsWith('.pub')) :
    (!['verify','restore','rehearse-sql'].includes(command) || !key.endsWith('.key') || !fingerprint.test(sha256??'') ||
      (flag!==undefined && (command!=='restore' || flag!=='--confirm' || !fingerprint.test(plan??'')))))
    throw new BackupError(usage);
  const info=await stat(key);
  if(!info.isFile() || info.size>16384) throw new BackupError('Check the key file.');
  const material=(await readFile(key,'utf8')).trim();
  if(command==='verify') return withVerifiedBackup(path,material,sha256,async report=>({...report,verified:true}));
  if(command==='rehearse-sql') return withVerifiedBackup(path,material,sha256,async(report,copy)=>{
    const {memorySqlite}=await import('./memorySqlite.js');
    const {rehearseContent}=await import('./sqlRehearsal.js');
    const db=memorySqlite();
    let stage='schema';
    try {
      return await rehearseContent(db,async receiver=>{
        // Only print fixed collection names from the archive allowlist.
        // Driver and schema errors can include private text or identifiers.
        stage='inventory';
        const checked=await readBackup(copy,material,{
          async document(type,row) {
            stage=type;
            await receiver.document(type,row);
            stage='inventory';
          },
          async attachment(vault,file,stream) {
            stage='attachments';
            await receiver.attachment(vault,file,stream);
            stage='inventory';
          },
        });
        if(JSON.stringify(checked)!==JSON.stringify(report)) throw new BackupError('Backup inventory changed.');
        return checked;
      });
    } catch {
      throw new BackupError(`SQL rehearsal failed during ${stage}. Check archive compatibility and available memory. No changes were saved.`);
    } finally {db.connection.close();}
  });
  const config=readConfig(process.env);
  const client=new MongoClient(config.mongoUri,{serverSelectionTimeoutMS:5000});
  try {
    const db=client.db(config.database);
    if(command==='create') {
      const owner=await requireInstallation(db,config.mfaKey);
      return await createBackup(db,owner,configureStorage(config),path,material);
    }
    if(plan) {
      const terminal=createInterface({input:process.stdin,output:process.stdout,historySize:0});
      try {
        if(await terminal.question('Isolated empty target, writers stopped? Type RESTORE: ')!=='RESTORE')
          throw new BackupError('Restore cancelled.');
      } finally {terminal.close();}
    }
    return await restoreBackup(db,config,path,material,sha256,plan);
  } finally {await client.close();}
}

main().then(report=>console.log(JSON.stringify(report,null,2))).catch(error=>{
  console.error(error instanceof BackupError?error.message:'Backup operation failed. Check keys, archive, configuration, permissions and storage.');
  if(process.argv[2]==='restore') console.error('Keep a failed target offline. Use a fresh installation if writes began.');
  process.exitCode=1;
});
