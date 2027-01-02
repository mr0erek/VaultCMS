import { randomBytes } from 'node:crypto';
import { marker,writeObject,checkBucket } from '../api/dist/privateBucket.js';
import { fingerprint } from '../api/dist/scanProtocol.js';

// Local driver only. Require a new disposable bucket and a fresh SQL binding;
// replacing a missing marker on an existing installation is never automatic.
export async function bindBucket(db,bucket) {
  if((await bucket.list({limit:1})).objects.length ||
    (await db.prepare('SELECT slot FROM private_bucket').all()).results.length)
    throw Error('Expected unused test storage.');
  const bytes=randomBytes(32),hash=await fingerprint(bytes);
  if(!await writeObject(bucket,marker,bytes,hash)) throw Error('Cannot mark test storage.');
  await db.prepare('INSERT INTO private_bucket(slot,fingerprint) VALUES(1,?)').bind(hash).all();
  await checkBucket(db,bucket);
}
