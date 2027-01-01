import type { StaticFile } from './staticSite.js';
import type { Vault, Site } from './vaults.js';
import type { ObjectStore } from './storage.js';

// Capabilities are independent of billing and authentication. A managed Node
// installation uses the same content and media contracts as a private server.
export const profiles = {
  desktop: { content:'obsidian', media:['filesystem'], publishing:['zip','wrangler'] },
  selfHosted: { content:'mongodb', media:['local','r2','s3'], publishing:['server','zip','pages','workers'] },
  cloud: { content:'mongodb', media:['r2','s3'], publishing:['server','zip','pages','workers'] },
} as const;
export interface PublicationSource {
  snapshot(vault:Vault):Site;
  media(backend:string):ObjectStore | undefined;
}
export type Destination = 'pages'|'workers';
export interface Target {
  projectId:string;
  origin:string;
  current:string|null;
  branch:string;
}
export interface Publisher {
  kind:Destination;
  vaultId:string;
  maxFileBytes:number;
  initial:string|null;
  inspect():Promise<Target>;
  // Stage bytes without changing traffic. The returned function is the only
  // operation allowed to make the staged site public.
  upload(files:StaticFile[]):Promise<(branch:string,operation:string)=>Promise<string>>;
  status(id:string):Promise<'success'|'failed'|'pending'>;
  locate(operation:string):Promise<string|undefined>;
  remove?(id:string):Promise<void>;
}
