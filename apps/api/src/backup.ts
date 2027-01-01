import { readFile, stat, writeFile } from 'node:fs/promises';
import { isAbsolute } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { generateIdentity, identityToRecipient } from 'age-encryption';
import { MongoClient } from 'mongodb';
import { BackupError, createBackup } from './backupArchive.js';
import { readConfig } from './config.js';
import { requireInstallation } from './owner.js';
import { restoreBackup, withVerifiedBackup } from './restoreBackup.js';
import { configureStorage } from './storage.js';

const usage=`Use absolute paths:
  backup.js keygen IDENTITY.key RECIPIENT.pub
  backup.js create ARCHIVE.age RECIPIENT.pub
  backup.js verify ARCHIVE.age IDENTITY.key SHA256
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
    (!['verify','restore'].includes(command) || !key.endsWith('.key') || !fingerprint.test(sha256??'') ||
      (flag!==undefined && (command!=='restore' || flag!=='--confirm' || !fingerprint.test(plan??'')))))
    throw new BackupError(usage);
  const info=await stat(key);
  if(!info.isFile() || info.size>16384) throw new BackupError('Check the key file.');
  const material=(await readFile(key,'utf8')).trim();
  if(command==='verify') return withVerifiedBackup(path,material,sha256,async report=>({...report,verified:true}));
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
