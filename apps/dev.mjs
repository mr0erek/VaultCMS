import { readFile } from 'node:fs/promises';
import { start } from './api/dist/runtime.js';

if (process.env.NODE_ENV !== 'development' || !process.env.DEV_CERT || !process.env.DEV_KEY)
  throw Error('Set NODE_ENV=development, DEV_CERT and DEV_KEY for loopback HTTPS.');
await start({cert:await readFile(process.env.DEV_CERT),key:await readFile(process.env.DEV_KEY)});
