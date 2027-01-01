import { z } from 'zod';
import { isAbsolute } from 'node:path';
import { profiles } from './providers.js';
import { requireManagedDatabase } from './ingress.js';
import { connectionName, readConnections, type Backend } from './connections.js';
import { readD1 } from './d1Settings.js';

const settings = z.object({
  NODE_ENV: z.enum(['production', 'development', 'test']).optional(),
  REGISTRATION: z.never().optional(),
  MONGODB_URI: z.string().regex(/^mongodb(?:\+srv)?:\/\//, 'Use a MongoDB connection URI'),
  MONGODB_DATABASE: z.string().regex(/^[a-zA-Z0-9_-]{1,63}$/).default('vaultcms'),
  SESSION_SECRET: z.string().min(32),
  APP_ORIGIN: z.url({ protocol: /^https$/ }),
  PUBLIC_ORIGIN: z.url({ protocol: /^https$/ }),
  INTERNAL_PORT: z.coerce.number().int().min(1).max(65535).default(3002),
  PORT: z.coerce.number().int().min(1).max(65535).default(3001),
  HOST: z.string().min(1).optional(),
  MFA_KEY: z.string().regex(/^[0-9a-f]{64}$/i),
  CLAMAV_DISABLED: z.enum(['true','false']).default('false'),
  CLAMD_HOST: z.string().min(1).default('127.0.0.1'),
  CLAMD_PORT: z.coerce.number().int().min(1).max(65535).default(3310),
  MEDIA_FILE_MIB: z.coerce.number().int().positive().max(256).default(25),
  VAULT_MEDIA_MIB: z.coerce.number().int().positive().max(10240).default(250),
  VAULT_MEDIA_FILES: z.coerce.number().int().positive().max(1000).default(200),
  INSTALL_PROFILE: z.enum(['self-hosted','cloud']).default('self-hosted'),
  MANAGED_HOST: z.enum(['render','railway']).optional(),
  ADMIN_INGRESS_KEY:z.string().regex(/^[a-f0-9]{64}$/).optional(),
  PUBLIC_INGRESS_KEY:z.string().regex(/^[a-f0-9]{64}$/).optional(),
  STORAGE_DRIVER: z.union([z.enum(['local','s3','r2','disabled']),connectionName]).optional(),
  STORAGE_CONNECTIONS_FILE:z.string().refine(isAbsolute).optional(),
  LOCAL_STORAGE_PATH: z.string().refine(isAbsolute).optional(),
  S3_ENDPOINT: z.url({protocol:/^https?$/}).optional(),
  S3_FORCE_PATH_STYLE: z.enum(['true','false']).default('false'),
  S3_REGION: z.string().min(1).optional(),
  S3_BUCKET: z.string().min(1).optional(),
  S3_ACCESS_KEY_ID: z.string().min(1).optional(),
  S3_SECRET_ACCESS_KEY: z.string().min(1).optional(),
  ACCOUNT_MEDIA_MIB: z.coerce.number().int().positive().max(1048576).default(1024),
  TRUST_PROXY_HOPS: z.coerce.number().int().min(0).default(0),
  R2_ACCOUNT_ID: z.string().optional(),
  R2_BUCKET: z.string().optional(),
  R2_ACCESS_KEY_ID: z.string().optional(),
  R2_SECRET_ACCESS_KEY: z.string().optional(),
  CF_PAGES_ACCOUNT_ID: z.string().regex(/^[a-f0-9]{32}$/i).optional(),
  CF_PAGES_API_TOKEN: z.string().regex(/^\S{20,512}$/).optional(),
  CF_PAGES_PROJECT: z.string().max(58).regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/).optional(),
  CF_PAGES_VAULT_ID: z.string().regex(/^[0-9a-f]{24}$/).optional(),
  CF_WORKERS_ACCOUNT_ID: z.string().regex(/^[a-f0-9]{32}$/i).optional(),
  CF_WORKERS_API_TOKEN: z.string().regex(/^\S{20,512}$/).optional(),
  CF_WORKERS_SCRIPT: z.string().max(63).regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/).optional(),
  CF_WORKERS_VAULT_ID: z.string().regex(/^[0-9a-f]{24}$/).optional(),
  CF_WORKERS_INITIAL_DEPLOYMENT: z.string().regex(/^[a-f0-9-]{32,36}$/i).optional(),
  GH_SYNC_APP_ID:z.string().regex(/^[1-9]\d{0,14}$/).optional(),
  GH_SYNC_INSTALLATION_ID:z.string().regex(/^[1-9]\d{0,14}$/).optional(),
  GH_SYNC_REPOSITORY_ID:z.string().regex(/^[1-9]\d{0,14}$/).optional(),
  GH_SYNC_REPOSITORY:z.string().regex(/^[a-z\d][a-z\d-]{0,38}\/[a-z\d_-][a-z\d_.-]{0,99}$/i).optional(),
  GH_SYNC_VAULT_ID:z.string().regex(/^[0-9a-f]{24}$/).optional(),
  GH_SYNC_PRIVATE_KEY_FILE:z.string().refine(isAbsolute).optional(),
});

export function readConfig(environment: NodeJS.ProcessEnv) {
  const input = Object.fromEntries(Object.entries(environment).filter(([name,value])=>
    !(value==='' && /^(S3_|R2_|CF_PAGES_|CF_WORKERS_|GH_SYNC_)/.test(name))));
  const parsed = settings.safeParse(input);
  if (!parsed.success) {
    const fields = parsed.error.issues.map((issue) => issue.path.join('.'));
    throw new Error(`Missing or invalid API configuration: ${fields.join(', ')}`);
  }

  const cloud=parsed.data.INSTALL_PROFILE==='cloud';
  const connections=readConnections(parsed.data.STORAGE_CONNECTIONS_FILE,cloud);
  const selection=parsed.data.STORAGE_DRIVER ?? (cloud?'disabled':'local');
  const named=connections.find(store=>store.connection.name===selection);
  if(selection.startsWith('store-') && !named?.connection.allowUploads)
    throw Error('Select a configured storage connection with uploads enabled.');
  const driver=(named?.backend??selection) as Backend|'disabled';
  const env={...parsed.data,STORAGE_DRIVER:driver};
  if(!profiles[env.INSTALL_PROFILE].media.some(value=>value===(named?.connection.kind??driver)))
    throw Error('Cloud installations require R2, S3 or disabled uploads.');
  if(cloud && driver!=='disabled' && env.CLAMAV_DISABLED==='true')
    throw Error('Cloud uploads require scanning. Use STORAGE_DRIVER=disabled for text-only operation.');
  const pagesFields=[env.CF_PAGES_ACCOUNT_ID,env.CF_PAGES_PROJECT,env.CF_PAGES_API_TOKEN,env.CF_PAGES_VAULT_ID];
  if(pagesFields.some(Boolean) && !pagesFields.every(Boolean))
    throw Error('Set all four CF_PAGES_ settings together or leave them empty.');
  const workerFields=[env.CF_WORKERS_ACCOUNT_ID,env.CF_WORKERS_SCRIPT,env.CF_WORKERS_API_TOKEN,
    env.CF_WORKERS_VAULT_ID,env.CF_WORKERS_INITIAL_DEPLOYMENT];
  if(workerFields.some(Boolean) && !workerFields.every(Boolean))
    throw Error('Set all five CF_WORKERS_ settings together or leave them empty.');
  const gitFields=[env.GH_SYNC_APP_ID,env.GH_SYNC_INSTALLATION_ID,env.GH_SYNC_REPOSITORY_ID,
    env.GH_SYNC_REPOSITORY,env.GH_SYNC_VAULT_ID,env.GH_SYNC_PRIVATE_KEY_FILE];
  if(gitFields.some(Boolean) && !gitFields.every(Boolean))
    throw Error('Set all six GH_SYNC_ settings together or leave them empty.');
  if (env.MFA_KEY.toLowerCase() === env.SESSION_SECRET.toLowerCase()) throw Error('Use independent keys for MFA_KEY and SESSION_SECRET.');
  const production = env.NODE_ENV !== 'development';
  const managed=env.MANAGED_HOST;
  if((environment.RENDER_SERVICE_TYPE && managed!=='render') ||
     (environment.RAILWAY_SERVICE_ID && managed!=='railway') ||
     (!managed && (env.ADMIN_INGRESS_KEY || env.PUBLIC_INGRESS_KEY)))
    throw Error('Configure MANAGED_HOST and private ingress for this provider.');
  if(managed) {
    if(!cloud || env.NODE_ENV!=='production' || env.TRUST_PROXY_HOPS!==1 ||
       environment.RENDER_EXTERNAL_HOSTNAME || environment.RENDER_EXTERNAL_URL ||
       (environment.RENDER_SERVICE_TYPE && environment.RENDER_SERVICE_TYPE!=='pserv') ||
       environment.RAILWAY_PUBLIC_DOMAIN || environment.RAILWAY_STATIC_URL ||
       environment.RAILWAY_TCP_PROXY_DOMAIN || environment.RAILWAY_TCP_PROXY_PORT)
      throw Error('Use a private Cloud service with one trusted proxy and no public provider domain.');
    if(!env.ADMIN_INGRESS_KEY || !env.PUBLIC_INGRESS_KEY ||
       new Set([env.ADMIN_INGRESS_KEY,env.PUBLIC_INGRESS_KEY,env.SESSION_SECRET.toLowerCase(),env.MFA_KEY.toLowerCase()]).size!==4)
      throw Error('Supply independent admin and public ingress keys.');
    if(environment.NODE_TLS_REJECT_UNAUTHORIZED==='0') throw Error('Managed hosting requires TLS verification.');
    requireManagedDatabase(env.MONGODB_URI);
    if(env.S3_ENDPOINT && new URL(env.S3_ENDPOINT).protocol!=='https:')
      throw Error('Managed hosting requires HTTPS for object storage.');
  }
  if (env.PORT === env.INTERNAL_PORT) throw Error('Choose distinct PORT and INTERNAL_PORT.');
  if (production && (environment.DEV_CERT || environment.DEV_KEY)) throw Error('Development TLS flags require development mode.');
  const r2 = {
    account: env.R2_ACCOUNT_ID, bucket: env.R2_BUCKET,
    accessKeyId: env.R2_ACCESS_KEY_ID, secretAccessKey: env.R2_SECRET_ACCESS_KEY,
  };
  const storage = z.object({
    account: z.string().regex(/^[0-9a-f]{32}$/i),
    bucket: z.string().regex(/^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/),
    accessKeyId: z.string().min(1), secretAccessKey: z.string().min(1),
  }).safeParse(r2);
  if ((env.STORAGE_DRIVER==='r2'||Object.values(r2).some(Boolean)) && !storage.success) {
    throw new Error('Check R2_ACCOUNT_ID, R2_BUCKET, R2_ACCESS_KEY_ID and R2_SECRET_ACCESS_KEY. Configure all four together.');
  }
  const origin = new URL(env.APP_ORIGIN);
  if (origin.username || origin.password || origin.pathname !== '/' || origin.search || origin.hash) {
    throw new Error('APP_ORIGIN must be an origin, such as https://dashboard.example.com.');
  }
  const published = new URL(env.PUBLIC_ORIGIN);
  const d1=readD1(environment);
  if(d1 && ([origin,published].some(url=>url.hostname.replace(/\.$/,'')===new URL(d1.origin).hostname) ||
    new URL(d1.origin).hostname.split('.')[0]===env.CF_WORKERS_SCRIPT ||
    [env.MFA_KEY,env.SESSION_SECRET,env.ADMIN_INGRESS_KEY,env.PUBLIC_INGRESS_KEY,env.CF_WORKERS_API_TOKEN,
      env.CF_PAGES_API_TOKEN,env.R2_SECRET_ACCESS_KEY,env.S3_SECRET_ACCESS_KEY].includes(d1.token)))
    throw Error('Use a dedicated D1 Worker, separate hostname and independent token.');
  if (published.hostname.replace(/\.$/,'') === origin.hostname.replace(/\.$/,'') || published.username || published.password ||
    published.pathname !== '/' || published.search || published.hash) {
    throw Error('PUBLIC_ORIGIN requires a separate HTTPS hostname without a path or credentials.');
  }
  const s3Fields=[env.S3_REGION,env.S3_BUCKET,env.S3_ACCESS_KEY_ID,env.S3_SECRET_ACCESS_KEY];
  if ((env.STORAGE_DRIVER==='s3'||env.S3_ENDPOINT||s3Fields.some(Boolean)) && !s3Fields.every(Boolean))
    throw Error('Set S3_REGION, S3_BUCKET, S3_ACCESS_KEY_ID and S3_SECRET_ACCESS_KEY together.');
  if(env.S3_ENDPOINT){
    const url=new URL(env.S3_ENDPOINT);
    if(url.username||url.password||url.search||url.hash||url.pathname!=='/') throw Error('Use a bare S3 endpoint.');
  }
  if (env.MEDIA_FILE_MIB>env.VAULT_MEDIA_MIB || env.VAULT_MEDIA_MIB>env.ACCOUNT_MEDIA_MIB)
    throw Error('Require MEDIA_FILE_MIB <= VAULT_MEDIA_MIB <= ACCOUNT_MEDIA_MIB.');
  if (!production && (env.TRUST_PROXY_HOPS || (env.HOST && env.HOST !== '127.0.0.1') ||
    [origin,published].some(url=>!url.hostname.endsWith('.localhost') || Number(url.port || 443)!==env.PORT)))
    throw Error('Development requires two *.localhost origins on PORT, loopback only.');

  return {
    profile:env.INSTALL_PROFILE,d1,
    ingress:managed?{admin:env.ADMIN_INGRESS_KEY!,reader:env.PUBLIC_INGRESS_KEY!}:undefined,
    github:env.GH_SYNC_REPOSITORY?{app:env.GH_SYNC_APP_ID!,installation:env.GH_SYNC_INSTALLATION_ID!,
      repositoryId:Number(env.GH_SYNC_REPOSITORY_ID),repository:env.GH_SYNC_REPOSITORY,
      vaultId:env.GH_SYNC_VAULT_ID!,keyFile:env.GH_SYNC_PRIVATE_KEY_FILE!}:undefined,
    mongoUri: env.MONGODB_URI,
    pages:env.CF_PAGES_PROJECT?{project:env.CF_PAGES_PROJECT,account:env.CF_PAGES_ACCOUNT_ID!,
      token:env.CF_PAGES_API_TOKEN!,vaultId:env.CF_PAGES_VAULT_ID!}:undefined,
    workers:env.CF_WORKERS_SCRIPT?{script:env.CF_WORKERS_SCRIPT,account:env.CF_WORKERS_ACCOUNT_ID!,
      token:env.CF_WORKERS_API_TOKEN!,vaultId:env.CF_WORKERS_VAULT_ID!,initial:env.CF_WORKERS_INITIAL_DEPLOYMENT!}:undefined,
    database: env.MONGODB_DATABASE,
    sessionSecret: env.SESSION_SECRET,
    mfaKey: env.MFA_KEY,
    scanner: env.CLAMAV_DISABLED==='true'?undefined:{host:env.CLAMD_HOST,port:env.CLAMD_PORT},
    driver: env.STORAGE_DRIVER,
    connections,
    localRoot: cloud?undefined:env.LOCAL_STORAGE_PATH,
    s3: env.S3_BUCKET ? {bucket:env.S3_BUCKET,region:env.S3_REGION!,endpoint:env.S3_ENDPOINT,
      forcePathStyle:env.S3_FORCE_PATH_STYLE==='true',
      credentials:{accessKeyId:env.S3_ACCESS_KEY_ID!,secretAccessKey:env.S3_SECRET_ACCESS_KEY!}} : undefined,
    fileLimit: env.MEDIA_FILE_MIB*1024**2,
    vaultLimit: env.VAULT_MEDIA_MIB*1024**2,
    countLimit: env.VAULT_MEDIA_FILES,
    accountMediaBytes: env.ACCOUNT_MEDIA_MIB * 1024 * 1024,
    origin: origin.origin,
    publicOrigin: published.origin,
    internalPort: env.INTERNAL_PORT,
    port: env.PORT,
    host: env.HOST ?? (production ? '0.0.0.0' : '127.0.0.1'),
    proxyHops: env.TRUST_PROXY_HOPS,
    production,
    r2: storage.data,
  };
}
