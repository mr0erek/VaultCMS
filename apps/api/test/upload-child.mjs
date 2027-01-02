import { MongoClient } from 'mongodb';
import { mongoUploads } from '../dist/mongoUploads.js';
import { PassThrough } from 'node:stream';
import { openCollections } from '../dist/db.js';
import { stageUpload } from '../dist/uploads.js';
import { hasDatabase } from './fixture.mjs';

// Deliberately killed by uploads.test during a partial HTTP body.
const [name,id]=process.argv.slice(2);
if(!hasDatabase || !/^vaultcms_test_[a-f0-9]{32}$/.test(name) || !process.send) throw Error();
const client=new MongoClient(process.env.TEST_MONGODB_URI);
const db=await openCollections(client.db(name));
const body=new PassThrough();
body.once('resume',()=>process.send('streaming'));
body.write(Buffer.alloc(10));
await stageUpload(mongoUploads(db,id),{accountMediaBytes:1000},body,async()=>false,100,()=>{throw Error()});
