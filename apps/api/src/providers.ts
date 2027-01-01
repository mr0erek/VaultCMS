import type { StaticFile } from './staticSite.js';
import type { Vault, Site } from './vaults.js';
import type { Storage } from './storage.js';

// Capabilities are independent of billing and authentication. A managed Node
// installation uses the same content and media contracts as a private server.
export const profiles = {
  desktop: { content:'obsidian', media:['filesystem'], publishing:['zip','wrangler'] },
  'self-hosted': { content:'mongodb', media:['local','r2','s3','disabled'], publishing:['server','zip','vercel','netlify','render','pages','workers','d1'] },
  cloud: { content:'mongodb', media:['r2','s3','disabled'], publishing:['server','zip','vercel','netlify','render','pages','workers','d1'] },
} as const;
export interface PublicationSource {
  snapshot(vault:Vault):Site;
  media:Storage;
}
export type Destination = 'pages'|'workers'|'d1';
export interface Target {
  projectId:string;
  origin:string;
  current:string|null;
  branch:string;
  publicId?:string;
}
export interface Publisher {
  kind:Destination;
  vaultId:string;
  maxFileBytes:number;
  initial:string|null;
  inspect():Promise<Target>;
  checkEmpty?():Promise<void>;
  // Stage bytes without changing traffic. The returned function is the only
  // operation allowed to make the staged site public.
  upload(files:StaticFile[],target:Target):Promise<(branch:string,operation:string)=>Promise<string>>;
  status(id:string):Promise<'success'|'failed'|'pending'>;
  locate(operation:string,fingerprint:string):Promise<string|undefined>;
  remove?(id:string):Promise<void>;
}
