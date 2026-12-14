import { parseArgs } from 'node:util';
import { buildSite } from './site-builder.mjs';
const args=parseArgs({allowPositionals:true,options:{
  review:{type:'boolean'},studio:{type:'boolean'},baseline:{type:'string'}
}});
await buildSite(args);
