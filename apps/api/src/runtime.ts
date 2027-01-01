import { access } from 'node:fs/promises';
import MongoStore from 'connect-mongo';
import { MongoClient } from 'mongodb';
import { createApp, SESSION_LIFETIME } from './app.js';
import { readConfig } from './config.js';
import { openCollections } from './db.js';
import { configureStorage, requireBackends } from './storage.js';
import { createServer as https, type ServerOptions } from 'node:https';
import { createServer as http } from 'node:http';
import { activeOwner, requireInstallation } from './owner.js';
import { retryRemovals } from './uploads.js';
import { scanFile } from './scanner.js';
import { cloudflareD1, cloudflarePages, cloudflareWorkers } from './cloudflare.js';
import { githubContent } from './github.js';

export async function start(tls?: ServerOptions) {
  if(process.env.OWNER_SETUP_TOKEN || process.env.OWNER_SETUP_EXPIRES)
    throw Error('Remove temporary owner setup variables before starting the editor.');
  const config = readConfig(process.env);
  if (!!tls === config.production) throw Error('Wrong server entry point.');
  if (config.production) {
    await access(new URL('../../web/dist/index.html', import.meta.url)).catch(() => {
      throw new Error('Build the dashboard with npm run build --prefix apps before starting in production.');
    });
  }

  const client = new MongoClient(config.mongoUri, { serverSelectionTimeoutMS: 5000 });
  try {
    await client.connect();
    const db=client.db(config.database);
    const ownerId=await requireInstallation(db,config.mfaKey);
    const collections = await openCollections(db);
    const sessionStore = MongoStore.create({
      client,
      dbName: config.database,
      ttl: SESSION_LIFETIME,
    });
    const storage = configureStorage(config);
    await requireBackends(collections,storage,config.driver,config.localRoot);
    if (!config.scanner) console.warn('WARNING: CLAMAV_DISABLED=true. Uploads will not be scanned.');
    const scan=config.scanner?scanFile(config.scanner,config.fileLimit):async()=>true;
    const publishers=[];
    if(config.pages) publishers.push(cloudflarePages(config.pages));
    if(config.workers) publishers.push(cloudflareWorkers(config.workers));
    if(config.d1) publishers.push(cloudflareD1(config.d1));
    const repository=config.github?await githubContent(config.github):undefined;
    const app = createApp({ ...config, collections, sessionStore, storage, scan, publishers, repository });
    const server = tls ? https(tls,app) : http(app);
    server.requestTimeout=900000;
    const probes = http(async (req,res)=>{
      if (req.method==='GET' && req.url==='/health') return res.end('ok');
      if (req.method==='GET' && req.url==='/ready') {
        try {
          if (await collections.users.findOne({...activeOwner,_id:ownerId},{projection:{_id:1},timeoutMS:2000}))
            return res.end('ready');
        } catch { /* fail closed */ }
        return res.writeHead(503).end();
      }
      res.writeHead(404).end();
    });
    const listen=(listener:ReturnType<typeof http>,port:number,host:string)=>new Promise<void>((resolve,reject)=>{
      listener.once('error',reject);
      listener.listen(port,host,resolve);
    });
    try {
      await listen(probes,config.internalPort,'127.0.0.1');
      await listen(server,config.port,config.host);
    } catch(error) { probes.close(); throw error; }
    console.log(`VaultCMS API listening on ${config.host}:${config.port}`);

    const timer = setInterval(() => {
      void retryRemovals(collections, storage).catch(() => console.error('Media reconciliation unavailable.'));
    }, 60000).unref();
    const stop = () => { clearInterval(timer); probes.close(); server.close(() => void client.close()); };
    process.once('SIGINT', stop);
    process.once('SIGTERM', stop);
  } catch (error) {
    await client.close();
    throw error;
  }
}
