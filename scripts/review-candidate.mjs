import { createHash } from 'node:crypto';
import { lstat, readdir, rename } from 'node:fs/promises';
import path from 'node:path';
import { fileChecksum } from './vault-review.mjs';

export async function measureCandidate(root) {
  const hash=createHash('sha256');
  let bytes=0;
  async function visit(relative) {
    const entries=await readdir(path.join(root,relative),{withFileTypes:true});
    for(const entry of entries.sort((a,b)=>a.name<b.name?-1:a.name>b.name?1:0)) {
      const file=path.posix.join(relative,entry.name);
      if(entry.isDirectory()) await visit(file);
      else if(entry.isFile()) {
        const filename=path.join(root,file);
        bytes+=(await lstat(filename)).size;
        hash.update(JSON.stringify([file,await fileChecksum(filename)])+'\n');
      }
      else throw Error('Candidate contains a non-regular path: '+file);
    }
  }
  await visit('');
  return {fingerprint:hash.digest('hex'),bytes};
}

export async function fingerprint(root) {
  return (await measureCandidate(root)).fingerprint;
}

export async function replaceDirectory(candidate,destination,backup) {
  const exists=await lstat(destination).catch(error=>{
    if(error.code==='ENOENT') return null;
    throw error;
  });
  if(exists) await rename(destination,backup);
  try { await rename(candidate,destination); }
  catch(error) {
    if(exists) await rename(backup,destination);
    throw error;
  }
}
