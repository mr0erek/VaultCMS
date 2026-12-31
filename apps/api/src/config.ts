import { z } from 'zod';
import { isAbsolute } from 'node:path';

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
  SMTP_HOST: z.string().trim().min(1).optional(),
  SMTP_PORT: z.coerce.number().int().min(1).max(65535).optional(),
  SMTP_USER: z.string().min(1).optional(),
  SMTP_PASSWORD: z.string().min(1).optional(),
  SMTP_FROM: z.email().optional(),
  CLAMSCAN_PATH: z.string().refine(isAbsolute).optional(),
  ACCOUNT_MEDIA_MIB: z.coerce.number().int().positive().max(1048576).default(1024),
  TRUST_PROXY_HOPS: z.coerce.number().int().min(0).default(0),
  R2_ACCOUNT_ID: z.string().optional(),
  R2_BUCKET: z.string().optional(),
  R2_ACCESS_KEY_ID: z.string().optional(),
  R2_SECRET_ACCESS_KEY: z.string().optional(),
});

export function readConfig(environment: NodeJS.ProcessEnv) {
  const parsed = settings.safeParse(environment);
  if (!parsed.success) {
    const fields = parsed.error.issues.map((issue) => issue.path.join('.'));
    throw new Error(`Missing or invalid API configuration: ${fields.join(', ')}`);
  }

  const env = parsed.data;
  if (env.MFA_KEY === env.SESSION_SECRET) throw Error('Use independent keys for MFA_KEY and SESSION_SECRET.');
  const production = env.NODE_ENV !== 'development';
  if (env.PORT === env.INTERNAL_PORT) throw Error('Choose distinct PORT and INTERNAL_PORT.');
  if (production && (environment.DEV_CERT || environment.DEV_KEY)) throw Error('Development TLS flags require development mode.');
  const mailFields = [env.SMTP_HOST, env.SMTP_FROM, env.SMTP_USER, env.SMTP_PASSWORD];
  if ((env.SMTP_PORT || mailFields.some(Boolean)) && !mailFields.every(Boolean)) {
    throw Error('SMTP_HOST, SMTP_FROM, SMTP_USER and SMTP_PASSWORD must be configured together.');
  }
  const r2 = {
    account: env.R2_ACCOUNT_ID, bucket: env.R2_BUCKET,
    accessKeyId: env.R2_ACCESS_KEY_ID, secretAccessKey: env.R2_SECRET_ACCESS_KEY,
  };
  const storage = z.object({
    account: z.string().regex(/^[0-9a-f]{32}$/i),
    bucket: z.string().regex(/^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/),
    accessKeyId: z.string().min(1), secretAccessKey: z.string().min(1),
  }).safeParse(r2);
  if (Object.values(r2).some(Boolean) && !storage.success) {
    throw new Error('Check R2_ACCOUNT_ID, R2_BUCKET, R2_ACCESS_KEY_ID and R2_SECRET_ACCESS_KEY. Configure all four together.');
  }
  const origin = new URL(env.APP_ORIGIN);
  if (origin.username || origin.password || origin.pathname !== '/' || origin.search || origin.hash) {
    throw new Error('APP_ORIGIN must be an origin, such as https://dashboard.example.com.');
  }
  const published = new URL(env.PUBLIC_ORIGIN);
  if (published.hostname.replace(/\.$/,'') === origin.hostname.replace(/\.$/,'') || published.username || published.password ||
    published.pathname !== '/' || published.search || published.hash) {
    throw Error('PUBLIC_ORIGIN requires a separate HTTPS hostname without a path or credentials.');
  }
  if (!production && (env.TRUST_PROXY_HOPS || (env.HOST && env.HOST !== '127.0.0.1') ||
    [origin,published].some(url=>!url.hostname.endsWith('.localhost') || Number(url.port || 443)!==env.PORT)))
    throw Error('Development requires two *.localhost origins on PORT, loopback only.');

  return {
    mongoUri: env.MONGODB_URI,
    database: env.MONGODB_DATABASE,
    sessionSecret: env.SESSION_SECRET,
    mfaKey: env.MFA_KEY,
    scanner: env.CLAMSCAN_PATH,
    accountMediaBytes: env.ACCOUNT_MEDIA_MIB * 1024 * 1024,
    smtp: env.SMTP_HOST ? { host: env.SMTP_HOST, port: env.SMTP_PORT ?? 465, from: env.SMTP_FROM!,
      user: env.SMTP_USER!, password: env.SMTP_PASSWORD! } : undefined,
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
