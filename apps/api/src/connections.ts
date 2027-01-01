import { createHash } from 'node:crypto';
import { readFileSync, statSync } from 'node:fs';
import { z } from 'zod';

export type Backend='local'|'r2'|'s3'|`store-${string}`;
export const connectionName=z.string().regex(/^store-[a-z][a-z0-9-]{0,30}$/);
const common={
  name:connectionName,
  bucket:z.string().regex(/^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/).refine(value=>!value.includes('..')),
  accessKeyId:z.string().min(1).max(512),
  secretAccessKey:z.string().min(1).max(2048),
  quotaMiB:z.number().int().positive().max(1048576),
  allowUploads:z.boolean().default(false),
};
const schema=z.array(z.discriminatedUnion('kind',[
  z.strictObject({...common,kind:z.literal('r2'),account:z.string().regex(/^[a-f0-9]{32}$/)}),
  z.strictObject({...common,kind:z.literal('s3'),region:z.string().regex(/^[a-z0-9-]{1,64}$/),
    endpoint:z.url({protocol:/^https?$/}).optional(),forcePathStyle:z.boolean().default(false)}),
])).min(1).max(16);

// Persist a stable binding to the provider location. Credential rotation and
// quota changes leave the binding intact. A different bucket cannot silently
// inherit existing attachments or pending deletions.
export function locationDigest(...values:unknown[]) {
  return createHash('sha256').update(JSON.stringify(values)).digest('hex');
}

export function readConnections(path:string|undefined,cloud:boolean) {
  if(!path) return [];
  try {
    const file=statSync(path);
    if(!file.isFile() || file.size>65536) throw Error();
    const names=new Set<string>();
    return schema.parse(JSON.parse(readFileSync(path,'utf8'))).map(item=>{
      const {name,kind,bucket,accessKeyId,secretAccessKey,allowUploads}=item;
      if(names.has(name)) throw Error();
      names.add(name);
      const region=item.kind==='r2'?'auto':item.region;
      const forcePathStyle=item.kind==='r2'||item.forcePathStyle;
      const url=item.kind==='r2'?new URL(`https://${item.account}.r2.cloudflarestorage.com`):
        item.endpoint?new URL(item.endpoint):undefined;
      if(url && (url.username || url.password || url.search || url.hash || url.pathname!=='/' ||
        (cloud && url.protocol!=='https:'))) throw Error();
      const endpoint=url?.origin;
      const backend=`store-${locationDigest(name,kind,region,endpoint,forcePathStyle,bucket)}` as const;
      return {backend,bucket,connection:{name,kind,allowUploads,quotaBytes:item.quotaMiB*1024**2},
        settings:{region,endpoint,forcePathStyle,credentials:{accessKeyId,secretAccessKey}}};
    });
  } catch {
    throw Error('Check the private storage connections file, unique names, quotas and endpoints.');
  }
}

export type Connection=ReturnType<typeof readConnections>[number]['connection'];
