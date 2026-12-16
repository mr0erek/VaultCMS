import { z } from 'zod';

const settings = z.object({
  NODE_ENV: z.string().optional(),
  MONGODB_URI: z.string().regex(/^mongodb(?:\+srv)?:\/\//, 'Use a MongoDB connection URI'),
  MONGODB_DATABASE: z.string().regex(/^[a-zA-Z0-9_-]{1,63}$/).default('vaultcms'),
  SESSION_SECRET: z.string().min(32),
  APP_ORIGIN: z.url({ protocol: /^https?$/ }).optional(),
  PORT: z.coerce.number().int().min(1).max(65535).default(3001),
  HOST: z.string().min(1).optional(),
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
  const production = env.NODE_ENV === 'production';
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
  const origin = new URL(env.APP_ORIGIN ?? 'http://localhost:5173');
  if (origin.username || origin.password || origin.pathname !== '/' || origin.search || origin.hash) {
    throw new Error('APP_ORIGIN must be an origin, such as https://dashboard.example.com.');
  }
  if (production && (!env.APP_ORIGIN || origin.protocol !== 'https:')) {
    throw new Error('Set APP_ORIGIN to the dashboard HTTPS origin in production.');
  }

  return {
    mongoUri: env.MONGODB_URI,
    database: env.MONGODB_DATABASE,
    sessionSecret: env.SESSION_SECRET,
    origin: origin.origin,
    port: env.PORT,
    host: env.HOST ?? (production ? '0.0.0.0' : '127.0.0.1'),
    proxyHops: env.TRUST_PROXY_HOPS,
    production,
    r2: storage.data,
  };
}
