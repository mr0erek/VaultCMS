import express, { Router, type ErrorRequestHandler } from 'express';
import session, { type Store } from 'express-session';
import { rateLimit } from 'express-rate-limit';
import helmet from 'helmet';
import type { ObjectId, WithId } from 'mongodb';
import { fileURLToPath } from 'node:url';
import { establishSession, hashPassword, objectId, validPassword } from './auth.js';
import { isDuplicateKey, type openCollections, type Release } from './db.js';
import { credentials, releaseInput, workspaceInput } from './validation.js';
import { publicSite, vaultRouter } from './vaults.js';
import { publishedMedia } from './media.js';
import type { Storage } from './storage.js';

export const API_PATH = '/api/v1';
export const SESSION_LIFETIME = 7 * 24 * 60 * 60;
const cookieName = 'vaultcms.sid';
const writeMethods = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);
const historyLimit = 50;

interface AppOptions {
  storage?: Storage;
  collections: Awaited<ReturnType<typeof openCollections>>;
  sessionStore: Store;
  sessionSecret: string;
  origin: string;
  production: boolean;
  proxyHops: number;
}

function serializeRelease(release: WithId<Release>) {
  return {
    id: release._id.toHexString(),
    label: release.label,
    fingerprint: release.fingerprint,
    counts: release.counts,
    createdAt: release.createdAt.toISOString(),
  };
}

export function createApp({ collections, sessionStore, sessionSecret, origin, production, proxyHops, storage = {} }: AppOptions) {
  const { users, workspaces, releases, vaults } = collections;
  async function ensureWorkspace(ownerId: ObjectId) {
    if (await workspaces.findOne({ ownerId }, { projection: { _id: 1 } })) return;
    await workspaces.updateOne({ ownerId, nameKey: 'personal' },
      { $setOnInsert: { name: 'Personal' } }, { upsert: true });
  }
  const app = express();
  app.disable('x-powered-by');
  if (proxyHops) app.set('trust proxy', proxyHops);
  app.use(helmet(production ? {} : { strictTransportSecurity: false }));

  const api = Router();
  const cookie = { path: API_PATH, httpOnly: true, sameSite: 'lax' as const, secure: production };
  const authLimit = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 20,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    message: { error: 'Too many sign-in or registration attempts. Try again later.' },
  });

  api.use((request, response, next) => {
    response.set('Cache-Control', 'no-store');
    if (writeMethods.has(request.method) && request.get('origin') !== origin) {
      response.status(403).json({ error: 'Request origin is not allowed.' });
      return;
    }
    next();
  });
  api.get('/health', (_request, response) => response.json({ status: 'ok' }));
  api.get('/sites/:siteId', publicSite(vaults));
  api.get('/sites/:siteId/media/:fileId', publishedMedia(vaults, storage));
  api.use(session({
    name: cookieName,
    secret: sessionSecret,
    store: sessionStore,
    resave: false,
    saveUninitialized: false,
    cookie: { ...cookie, maxAge: SESSION_LIFETIME * 1000 },
  }));

  const smallBody = express.json({ limit: '16kb' });
  api.use('/auth', smallBody);
  api.post('/auth/register', authLimit, async (request, response) => {
    const input = credentials.safeParse(request.body);
    if (!input.success) {
      response.status(400).json({ error: 'Enter a valid email and a password of 12–128 characters.' });
      return;
    }

    const { email, password } = input.data;
    const passwordHash = await hashPassword(password);
    try {
      const { insertedId } = await users.insertOne({ email, passwordHash });
      await ensureWorkspace(insertedId);
      await establishSession(request, insertedId);
      response.status(201).json({ user: { email } });
    } catch (error) {
      if (!isDuplicateKey(error)) throw error;
      response.status(409).json({ error: 'An account with this email already exists.' });
    }
  });

  api.post('/auth/login', authLimit, async (request, response) => {
    const input = credentials.safeParse(request.body);
    if (!input.success) {
      response.status(400).json({ error: 'Enter a valid email and a password of 12–128 characters.' });
      return;
    }

    const user = await users.findOne({ email: input.data.email });
    const valid = await validPassword(input.data.password, user?.passwordHash);
    if (!user || !valid) {
      response.status(401).json({ error: 'Email or password is incorrect.' });
      return;
    }

    await ensureWorkspace(user._id);
    await establishSession(request, user._id);
    response.json({ user: { email: user.email } });
  });

  api.post('/auth/logout', (request, response, next) => {
    request.session.destroy((error) => {
      if (error) return next(error);
      response.clearCookie(cookieName, cookie);
      response.sendStatus(204);
    });
  });

  api.get('/auth/me', async (request, response) => {
    const id = objectId(request.session.userId);
    const user = id ? await users.findOne({ _id: id }, { projection: { email: 1 } }) : null;
    response.json({ user: user ? { email: user.email } : null });
  });

  const workspaceRoutes = Router();
  workspaceRoutes.use((request, response, next) => {
    const ownerId = objectId(request.session.userId);
    if (!ownerId) {
      response.status(401).json({ error: 'Sign in to access your workspaces.' });
      return;
    }
    response.locals.ownerId = ownerId;
    next();
  });

  workspaceRoutes.get('/', async (_request, response) => {
    const items = await workspaces.find({ ownerId: response.locals.ownerId }).sort({ nameKey: 1 }).toArray();
    response.json({ workspaces: items.map(({ _id, name }) => ({ id: _id.toHexString(), name })) });
  });

  workspaceRoutes.post('/', smallBody, async (request, response) => {
    const input = workspaceInput.safeParse(request.body);
    if (!input.success) {
      response.status(400).json({ error: 'Enter a workspace name of 1–80 characters.' });
      return;
    }

    const { name } = input.data;
    try {
      const { insertedId } = await workspaces.insertOne({
        ownerId: response.locals.ownerId,
        name,
        nameKey: name.toLowerCase(),
      });
      response.status(201).json({ workspace: { id: insertedId.toHexString(), name } });
    } catch (error) {
      if (!isDuplicateKey(error)) throw error;
      response.status(409).json({ error: 'You already have a workspace with this name.' });
    }
  });

  workspaceRoutes.use('/:workspaceId', async (request, response, next) => {
    const id = objectId(request.params.workspaceId);
    const workspace = id && await workspaces.findOne({ _id: id, ownerId: response.locals.ownerId });
    if (!workspace) {
      response.status(404).json({ error: 'Workspace not found.' });
      return;
    }
    response.locals.workspaceId = workspace._id;
    next();
  });

  workspaceRoutes.use('/:workspaceId/vaults', vaultRouter(vaults, storage));
  const releaseRoutes = Router();
  releaseRoutes.use(smallBody);
  releaseRoutes.get('/', async (_request, response) => {
    const items = await releases.find({ workspaceId: response.locals.workspaceId })
      .sort({ createdAt: -1, _id: -1 }).limit(historyLimit).toArray();
    response.json({ releases: items.map(serializeRelease), limit: historyLimit });
  });

  releaseRoutes.post('/', async (request, response) => {
    const input = releaseInput.safeParse(request.body);
    if (!input.success) {
      response.status(400).json({ error: 'Enter a label of 1–80 characters and select a VaultCMS release manifest.' });
      return;
    }

    const { label, manifest } = input.data;
    const identity = { workspaceId: response.locals.workspaceId, fingerprint: manifest.fingerprint };
    let release;
    try {
      release = await releases.findOneAndUpdate(identity, {
        $setOnInsert: { label, counts: manifest.counts, version: manifest.version, createdAt: new Date() },
      }, { upsert: true, returnDocument: 'after' });
    } catch (error) {
      if (!isDuplicateKey(error)) throw error;
      release = await releases.findOne(identity);
    }
    if (!release) throw new Error('Release could not be loaded after import.');
    response.json({ release: serializeRelease(release) });
  });

  workspaceRoutes.use('/:workspaceId/releases', releaseRoutes);
  api.use('/workspaces', workspaceRoutes);
  api.use((_request, response) => response.status(404).json({ error: 'API route not found.' }));
  app.use(API_PATH, api);

  if (production) {
    const web = fileURLToPath(new URL('../../web/dist/', import.meta.url));
    app.use(express.static(web, { dotfiles: 'deny' }));
  }

  const handleError: ErrorRequestHandler = (error, _request, response, next) => {
    if (response.headersSent) return next(error);
    if (error.type === 'entity.parse.failed' || error.type === 'entity.too.large') {
      response.status(error.status).json({ error: error.status === 413 ? 'The request exceeds the size limit.' : 'Invalid JSON payload.' });
      return;
    }
    console.error(error);
    response.status(500).json({ error: 'The server could not complete the request.' });
  };
  app.use(handleError);
  return app;
}
