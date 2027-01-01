import express, { Router, type ErrorRequestHandler, type Request, type RequestHandler } from 'express';
import session, { type Store } from 'express-session';
import helmet from 'helmet';
import type { ObjectId, WithId } from 'mongodb';
import { fileURLToPath } from 'node:url';
import { readFile } from 'node:fs/promises';
import { objectId } from './auth.js';
import { accountSecurity, sharedLimit } from './security.js';
import { activeOwner, matchesSlug } from './owner.js';
import { randomBytes } from 'node:crypto';
import { isDuplicateKey, type openCollections, type Release } from './db.js';
import { appearance, releaseInput, workspaceInput } from './validation.js';
import { publicSite, siteSlug, vaultRouter, snapshot } from './vaults.js';
import { publishing } from './publishing.js';
import type { Publisher } from './providers.js';
import type { ContentRepository } from './content.js';
import { privateIngress, type IngressKeys } from './ingress.js';
import { mediaUsage, publishedMedia } from './media.js';
import { publicFeed } from './publicFeed.js';
import { inboxRouter } from './inbox.js';
import type { loadFeed } from './feedSource.js';
import type { UploadOptions } from './uploads.js';
import { obsidianCanvas } from './canvas.js';
import type { Storage } from './storage.js';

export const API_PATH = '/api/v1';
export const SESSION_LIFETIME = 24 * 60 * 60;
const absoluteLifetimeMs = 7 * SESSION_LIFETIME * 1000;
const cookieName = '__Host-vaultcms.sid';
const writeMethods = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);
const historyLimit = 50;

interface AppOptions extends UploadOptions {
  ingress?:IngressKeys;
  repository?:ContentRepository;
  publishers?:Publisher[];
  storage?: Storage;
  collections: Awaited<ReturnType<typeof openCollections>>;
  sessionStore: Store;
  sessionSecret: string;
  origin: string;
  publicOrigin: string;
  production: boolean;
  mfaKey: string;
  feedLoader?: typeof loadFeed;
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

export function createApp({
  collections, sessionStore, sessionSecret, origin, production, proxyHops, storage = {}, mfaKey,
  publicOrigin, feedLoader, driver, fileLimit, vaultLimit, countLimit, accountMediaBytes, scan, publishers=[],repository,ingress,
}: AppOptions) {
  const uploads={driver,fileLimit,vaultLimit,countLimit,accountMediaBytes,scan};
  const { users, workspaces, releases, vaults } = collections;
  async function ensureWorkspace(ownerId: ObjectId) {
    if (await workspaces.findOne({ ownerId }, { projection: { _id: 1 } })) return;
    await workspaces.updateOne({ ownerId, nameKey: 'personal' },
      { $setOnInsert: { name: 'Personal' } }, { upsert: true });
  }
  const app = express();
  app.disable('x-powered-by');
  if (proxyHops) app.set('trust proxy', proxyHops);
  if(ingress) app.use(privateIngress(ingress,origin,publicOrigin));
  // Only the reader has click-to-load video embeds and GitHub cards.
  const security = { strictTransportSecurity: production };
  const workspaceHeaders = helmet({ ...security, contentSecurityPolicy: {
    directives: { imgSrc: ["'self'", 'data:', 'blob:'] },
  } });
  const readerHeaders = helmet({ ...security, contentSecurityPolicy: { directives: {
    connectSrc: ["'self'", 'https://api.github.com'],
    frameSrc: ["'self'", 'https://www.youtube-nocookie.com', 'https://player.bilibili.com'],
  } } });
  app.use((request, response, next) => {
    const headers = /^\/(reader|s)\//.test(request.path) ? readerHeaders : workspaceHeaders;
    headers(request, response, next);
  });

  const api = Router();
  const cookie = { path: '/', httpOnly: true, sameSite: 'strict' as const, secure: true };
  const web = fileURLToPath(new URL('../../web/dist/', import.meta.url));
  const readerHtml=web+'reader/index.html';
  const cleanPaths=['/s/:slug','/s/:slug/n/:note'];
  const sitemapPath='/s/:slug/sitemap.xml';
  const feedPath='/s/:slug/rss.xml';
  const feed=publicFeed(vaults,publicOrigin);
  const escape=(s:string)=>s.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');
  const sitemap:RequestHandler=async (req,res)=>{
    res.set('Cache-Control','no-store');
    const slug=siteSlug.safeParse(req.params.slug);
    if(!slug.success) return res.sendStatus(404);
    const row=await vaults.findOne({workspaceId:{$in:res.locals.publicWorkspaces},publicSlug:slug.data,'live.design.discovery':'sitemap'},
      {projection:{'live.notes.id':1,'live.notes.unlisted':1}});
    if(!row?.live) return res.sendStatus(404);
    const base=`${publicOrigin}/s/${slug.data}`;
    const urls=[base,...row.live.notes.filter(n=>!n.unlisted).map(n=>`${base}/n/${n.id}`)];
    res.type('application/xml').send(`<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls.map(url=>`  <url><loc>${escape(url)}</loc></url>`).join('\n')}
</urlset>`);
  };
  const cleanSite:RequestHandler=async (req,res)=>{
    res.set('Cache-Control','no-store');
    const value=siteSlug.safeParse(req.params.slug);
    const note=req.params.note;
    if (note && (typeof note!=='string' || !/^[a-f0-9-]{36}$/.test(note))) return res.sendStatus(404);
    const row=value.success && await vaults.findOne({workspaceId:{$in:res.locals.publicWorkspaces},publicSlug:value.data,'live.title':{$exists:true}},
      {projection:{'live.title':1,'live.design.description':1,'live.design.discovery':1,'live.design.language':1,'live.design.rss':1,
        ...(note && {'live.notes.id':1,'live.notes.path':1,'live.notes.unlisted':1})}});
    if (!row || !row.live || !value.success) return res.status(404).type('text').send('This site is not published.');
    const page=note ? row.live.notes.find(n=>n.id===note) : undefined;
    if (note && !page) return res.sendStatus(404);
    if (page?.unlisted || row.live.design?.discovery==='noindex') res.set('X-Robots-Tag','noindex');
    const html=await readFile(readerHtml,'utf8');
    const address=`${publicOrigin}/s/${value.data}${page?'/n/'+page.id:''}`;
    const title=escape(page?`${page.path.split('/').pop()!.replace(/\.(md|markdown)$/i,'')} · ${row.live.title}`:row.live.title);
    const description=escape(row.live.design?.description || row.live.title);
    res.type('html').send(html.replaceAll('="./','="/reader/')
      .replace('<html lang="en">',()=>`<html lang="${escape(row.live!.design?.language || 'en')}">`)
      .replace('<title>VaultCMS</title>',()=>`<title>${title}</title>
  <meta name="vault-site" content="${row._id.toHexString()}">
  <link rel="canonical" href="${address}">
  ${row.live!.design?.rss?`<link rel="alternate" type="application/rss+xml" title="${escape(row.live!.title)}" href="${publicOrigin}/s/${value.data}/rss.xml">`:''}
  <meta property="og:url" content="${address}">
  <meta property="og:title" content="${title}">
  <meta property="og:description" content="${description}">`)
      .replace('<meta name="description" content="">',()=>`<meta name="description" content="${description}">`));
  };
  const anonymous = Router();
  anonymous.use('/sites',(_req,res,next)=>{res.set('X-Robots-Tag','noindex');next();});
  anonymous.get('/sites/:siteId', publicSite(vaults));
  anonymous.get('/sites/:siteId/media/:fileId', publishedMedia(vaults, storage));
  const appHost = new URL(origin).host;
  const publicHost = new URL(publicOrigin).host;
  if (new URL(origin).hostname === new URL(publicOrigin).hostname) throw Error('Separate hostnames required.');
  const published = Router();
  published.use(async (req,res,next) => {
    if ('preview' in req.query) return res.sendStatus(404);
    const owner = await users.findOne(activeOwner, { projection: { _id: 1 } });
    if (!owner) return res.sendStatus(404);
    res.locals.publicWorkspaces = await workspaces.distinct('_id', {ownerId:owner._id});
    next();
  });
  published.get(sitemapPath,sitemap);
  published.get(feedPath,feed);
  published.get(cleanPaths,cleanSite);
  published.use(API_PATH, anonymous);
  published.use('/reader', express.static(web+'reader', { dotfiles: 'deny', redirect:false, cacheControl:false }));
  published.use((_req, res) => res.sendStatus(404));
  // Terminate this host before any cookie parsing, workspace APIs or app assets.
  app.use((req, res, next) => {
    const host = req.get('host')?.toLowerCase();
    if (host === publicHost) {
      res.set('Cache-Control', 'no-store');
      if (req.method !== 'GET' && req.method !== 'HEAD') return res.sendStatus(405);
      return published(req, res, next);
    }
    if (host !== appHost) return res.sendStatus(421);
    res.set({ 'Cache-Control':'no-store', 'Referrer-Policy':'no-referrer', 'X-Robots-Tag':'noindex' });
    next();
  });

  app.use(API_PATH+'/obsidian/canvas', sharedLimit(collections,sessionSecret,'obsidian',300,'ip'), obsidianCanvas(collections));
  const missing: RequestHandler = (_req,res) => res.status(404).type('text').send('Not Found');
  const invalid = sharedLimit(collections,sessionSecret,'invalid-address',30,'ip',(req,res,next)=>{
    // Slow repeated bad addresses without limiting a correct one behind the same NAT.
    const timer=setTimeout(()=>missing(req,res,next),500);
    res.once('close',()=>clearTimeout(timer));
  });
  const checkSlug: RequestHandler = async (req,res,next) => {
    const slug = req.method === 'POST' ? req.body?.slug : req.originalUrl.slice(1);
    const owner = typeof slug === 'string' && /^[\w-]{43}$/.test(slug) &&
      await users.findOne(activeOwner, {projection:{loginDigest:1}});
    if (!owner || !matchesSlug(slug,owner.loginDigest)) return invalid(req,res,()=>missing(req,res,next));
    res.locals.ownerId = owner._id;
    next();
  };
  app.get(/^\/[^/]+$/,checkSlug, async (_req,res) => {
    const nonce = randomBytes(24).toString('base64');
    res.set('Content-Security-Policy', "default-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'; connect-src 'self'; script-src 'nonce-"+nonce+"'; style-src 'nonce-"+nonce+"'");
    res.type('html').send((await readFile(new URL('../login.html',import.meta.url),'utf8')).replaceAll('NONCE',nonce));
  });
  const browserSession = session({
    name: cookieName,
    secret: sessionSecret,
    store: sessionStore,
    resave: false,
    rolling: true,
    saveUninitialized: false,
    cookie: { ...cookie, maxAge: SESSION_LIFETIME * 1000 },
  });
  const smallBody = express.json({limit:'16kb',inflate:false});
  const securityRoutes = accountSecurity({ collections, sessionSecret, mfaKey, ensureWorkspace });
  const originCheck: RequestHandler = (req,res,next) => {
    if (writeMethods.has(req.method) && req.get('origin') !== origin)
      return res.status(403).json({error:'Request origin is not allowed.'});
    next();
  };
  app.post(API_PATH+'/auth/login', (req,res,next) => smallBody(req,res,err=>{
    if(err) return invalid(req,res,()=>missing(req,res,next));
    next();
  }), checkSlug, originCheck, browserSession, ...securityRoutes.login);
  app.use(API_PATH,originCheck);
  app.use(browserSession);
  const logout: RequestHandler = async (request, response, next) => {
    const _id = objectId(request.session.userId);
    const id = request.session.deviceId;
    if (_id && id) await users.updateOne({ _id }, { $pull: { devices: { id } } });
    request.session.destroy((error) => {
      if (error) return next(error);
      response.clearCookie(cookieName, cookie);
      response.sendStatus(204);
    });
  };

  // Compare the account generation on every private request. Revocation works
  // across replicas even before MongoDB expires the old session documents.
  async function currentUser(request: Request) {
    const { userId, issuedAt, version, deviceId } = request.session;
    const _id = objectId(userId);
    if (!_id || !deviceId || !issuedAt || Date.now() - issuedAt >= absoluteLifetimeMs) return null;
    const user = await users.findOne({ ...activeOwner, _id, 'devices.id': deviceId },
      { projection: { email: 1, theme: 1, disabled: 1, sessionVersion: 1, 'devices.$': 1 } });
    if (!user || user.disabled || (user.sessionVersion ?? 0) !== version) return null;
    const device = user.devices?.[0];
    if (!device || device.version !== version) return null;
    if (Date.now() - +device.lastSeen >= 60000) {
      await users.updateOne({ _id, 'devices.id': deviceId }, { $currentDate: { 'devices.$.lastSeen': true } });
    }
    return user;
  }

  const csrf: RequestHandler = (req,res,next) => {
    if (writeMethods.has(req.method) && (!req.session.csrf || req.get('x-csrf-token') !== req.session.csrf))
      return res.status(403).json({error:'Invalid request token.'});
    next();
  };
  api.post('/auth/logout', async (req,res,next) => {
    if (!await currentUser(req)) {
      res.clearCookie(cookieName,cookie);
      return req.session.destroy(err=>err ? next(err) : res.sendStatus(204));
    }
    next();
  }, csrf, logout);
  api.use(['/auth/register','/auth/forgot','/auth/complete','/auth/security/verify','/auth/security/mfa','/shared-canvases','/health','/ready','/sites'],
    (_req,res)=>res.status(404).json({error:'API route not found.'}));
  api.use(async (req,res,next) => {
    const user = await currentUser(req);
    if (!user) return res.status(401).json({error:'Session expired.'});
    res.locals.ownerId = user._id;
    res.locals.user = {email:user.email, theme:user.theme};
    next();
  },csrf);
  api.get('/auth/me', (req,res)=>res.json({user:res.locals.user, csrf:req.session.csrf, publicOrigin, storage:mediaUsage(uploads,storage)}));
  api.use('/auth', smallBody, securityRoutes.router);
  api.post('/auth/logout-all', async (_request, response, next) => {
    await users.updateOne({ _id: response.locals.ownerId }, { $inc: { sessionVersion: 1 }, $set: { devices: [] } });
    next();
  }, logout);

  api.patch('/auth/appearance', async (request, response) => {
    const input = appearance.safeParse(request.body);
    if (!input.success) return response.status(400).json({ error: 'Choose system, light or dark appearance.' });
    await users.updateOne({ _id: response.locals.ownerId }, { $set: input.data });
    response.sendStatus(204);
  });

  const workspaceRoutes = Router();
  const expensive = sharedLimit(collections, sessionSecret, 'creation', 250, 'account');
  const changes = sharedLimit(collections, sessionSecret, 'changes', 1800, 'account');
  workspaceRoutes.use((req, res, next) => ['PUT','PATCH','DELETE'].includes(req.method) ? changes(req, res, next) : next());
  workspaceRoutes.use((req, res, next) => req.method === 'POST' ? expensive(req, res, next) : next());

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

  workspaceRoutes.use('/:workspaceId/vaults/:vaultId/publishing',smallBody,
    publishing(collections,{snapshot,media:storage},publishers,[origin,publicOrigin],
      sharedLimit(collections,sessionSecret,'publishing',60,'account')));
  workspaceRoutes.post('/:workspaceId/vaults/:vaultId/github',
    sharedLimit(collections,sessionSecret,'github',30,'account'),smallBody);
  workspaceRoutes.use('/:workspaceId/vaults', vaultRouter(collections, storage, uploads, repository));
  workspaceRoutes.use('/:workspaceId/rss', inboxRouter(collections,sharedLimit(collections,sessionSecret,'rss',60,'account'),feedLoader));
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

  app.use(async (req,res,next) => {
    if (!await currentUser(req)) return missing(req,res,next);
    next();
  });
  app.get('/', (_req,res)=>res.sendFile(web+'index.html',{cacheControl:false}));
  const assets = {dotfiles:'deny' as const, index:false as const, redirect:false, cacheControl:false};
  app.use('/assets',express.static(web+'assets',assets));
  app.use('/reader',express.static(web+'reader',assets));
  app.use(missing);

  const handleError: ErrorRequestHandler = (error, _request, response, _next) => {
    if (response.headersSent) return response.destroy();
    if (error instanceof URIError) return response.sendStatus(404);
    if (error.code===10334 || error.code===17419 || error.code===17420 || error.code===17421 ||
      (error.code===2 && /larger than|too large|exceeds.*size/i.test(error.message))) {
      return response.status(413).json({error:'This vault exceeds the MongoDB document limit. Reduce content or split the vault.'});
    }
    if (error.type === 'entity.parse.failed' || error.type === 'entity.too.large') {
      response.status(error.status).json({ error: error.status === 413 ? 'The request exceeds the size limit.' : 'Invalid JSON payload.' });
      return;
    }
    // Database and parser errors may include private input or connection details.
    console.error('API request failed', { method: _request.method, route: _request.route?.path ?? 'unknown' });
    response.status(500).json({ error: 'The server could not complete the request.' });
  };
  app.use(handleError);
  return app;
}
