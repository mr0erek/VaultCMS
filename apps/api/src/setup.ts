import { createServer } from 'node:http';
import { MongoClient } from 'mongodb';
import { ownerSetup, setupConfig } from './ownerSetup.js';

async function start() {
  const options=setupConfig(process.env);
  delete process.env.OWNER_SETUP_TOKEN;
  const {config,expires}=options;
  const client=new MongoClient(config.mongoUri,{serverSelectionTimeoutMS:5000});
  try {
    const app=await ownerSetup(client.db(config.database),options);
    const server=createServer({requestTimeout:15000,headersTimeout:10000},app);
    await new Promise<void>((resolve,reject)=>{
      server.once('error',reject);
      server.listen(config.port,config.host,resolve);
    });
    console.log('Private owner setup ready. Stop this process after enrollment.');
    const stop=()=>server.close(()=>void client.close());
    setTimeout(stop,Math.max(1,expires-Date.now())).unref();
    process.once('SIGTERM',stop);
    process.once('SIGINT',stop);
  } catch(error) {
    await client.close();
    throw error;
  }
}

start().catch(()=>{
  console.error('Setup unavailable. Check private proxy settings, authorization, expiry and an empty database.');
  process.exitCode=1;
});
