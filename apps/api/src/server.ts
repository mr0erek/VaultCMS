import { access } from 'node:fs/promises';
import MongoStore from 'connect-mongo';
import { MongoClient } from 'mongodb';
import { createApp, SESSION_LIFETIME } from './app.js';
import { readConfig } from './config.js';
import { openCollections } from './db.js';
import { configureStorage } from './storage.js';
import { mailer } from './mail.js';
import { retryRemovals } from './uploads.js';

try {
  const config = readConfig(process.env);
  if (config.production) {
    await access(new URL('../../web/dist/index.html', import.meta.url)).catch(() => {
      throw new Error('Build the dashboard with npm run build --prefix apps before starting in production.');
    });
  }

  const client = new MongoClient(config.mongoUri, { serverSelectionTimeoutMS: 5000 });
  try {
    await client.connect();
    const collections = await openCollections(client.db(config.database));
    const sessionStore = MongoStore.create({
      client,
      dbName: config.database,
      ttl: SESSION_LIFETIME,
    });
    const storage = configureStorage(config);
    const app = createApp({ ...config, collections, sessionStore, storage, sendMail: mailer(config.smtp) });
    const server = app.listen(config.port, config.host);
    await new Promise<void>((resolve, reject) => {
      server.once('listening', resolve);
      server.once('error', reject);
    });
    console.log(`VaultCMS API listening on ${config.host}:${config.port}`);

    const timer = setInterval(() => {
      void retryRemovals(collections, storage).catch(() => console.error('Media reconciliation unavailable.'));
    }, 60000).unref();
    const stop = () => { clearInterval(timer); server.close(() => void client.close()); };
    process.once('SIGINT', stop);
    process.once('SIGTERM', stop);
  } catch (error) {
    await client.close();
    throw error;
  }
} catch (error) {
  console.error('Could not start VaultCMS:', error instanceof Error ? error.message : error);
  process.exitCode = 1;
}
