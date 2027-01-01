import { createInterface } from 'node:readline/promises';
import { MongoClient } from 'mongodb';
import { readConfig } from './config.js';
import { MigrationError, transferMedia } from './mediaMigration.js';
import { requireInstallation } from './owner.js';
import { configureStorage,requireBackends } from './storage.js';
import { access, constants } from 'node:fs/promises';

async function main(){
  const [from,to,flag,confirmation,...extra]=process.argv.slice(2);
  if(!from || !to || extra.length || (flag!==undefined && (flag!=='--confirm' || !/^[a-f0-9]{64}$/.test(confirmation??''))))
    throw new MigrationError('Usage: node api/dist/transfer.js FROM TO [--confirm SHA256]');
  const config=readConfig(process.env);
  const storage=configureStorage(config);
  if((from==='local'||to==='local') && config.localRoot)
    await access(config.localRoot,constants.R_OK|(to==='local'?constants.W_OK:0));
  const client=new MongoClient(config.mongoUri,{serverSelectionTimeoutMS:5000});
  try {
    const db=client.db(config.database);
    const owner=await requireInstallation(db,config.mfaKey);
    await requireBackends({vaults:db.collection('vaults'),removals:db.collection('mediaRemovals')},storage,config.driver);
    if(confirmation){
      const terminal=createInterface({input:process.stdin,output:process.stdout,historySize:0});
      try {
        if(await terminal.question('Writers stopped and backup verified? Type TRANSFER: ')!=='TRANSFER')
          throw new MigrationError('Transfer cancelled.');
      } finally {terminal.close();}
    }
    const result=await transferMedia(db,storage,owner,from,to,confirmation);
    console.log(JSON.stringify(result,null,2));
  } finally {await client.close();}
}

main().catch(error=>{
  console.error(error instanceof MigrationError?error.message:'Transfer failed. Check configuration, ownership, permissions and storage.');
  console.error('Original objects are retained. Review a fresh dry run before retrying.');
  process.exitCode=1;
});
