import { cp, mkdtemp, readFile, rm } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { fingerprint, replaceDirectory } from './review-candidate.mjs';

const project=fileURLToPath(new URL('..',import.meta.url));
const review=path.join(project,'.vault-review');
const report=JSON.parse(await readFile(path.join(review,'report.json'),'utf8'));
if(report.blocking.length) throw Error('Resolve the build errors in Vault Publish Review before approving.');
const staging=await mkdtemp(path.join(project,'.vault-build-'));
try {
  const candidate=path.join(staging,'site');
  await cp(path.join(review,'site'),candidate,{recursive:true});
  if(await fingerprint(candidate)!==report.fingerprint) throw Error('The candidate changed. Run npm run review again.');
  await replaceDirectory(candidate,path.join(project,'dist'),path.join(staging,'previous-build'));
  console.log('The reviewed build is now in dist/ and ready for deployment.');
} finally { await rm(staging,{recursive:true,force:true}); }
