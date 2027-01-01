import { randomBytes, timingSafeEqual } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { isIP } from 'node:net';
import express, { type ErrorRequestHandler } from 'express';
import helmet from 'helmet';
import { ObjectId, type Db } from 'mongodb';
import { generateSecret } from 'otplib';
import { z } from 'zod';
import { readConfig } from './config.js';
import { privateIngress } from './ingress.js';
import { createAdmin, digest, enroll, matchesSlug, newSlug } from './owner.js';
import { credentials } from './validation.js';

const cookieName='__Host-vaultcms.setup';
const cookie={secure:true,httpOnly:true,sameSite:'strict' as const,path:'/'};
const token=z.string().regex(/^[a-f0-9]{64}$/);
const claim=z.strictObject({token});
const complete=credentials.extend({code:z.string().regex(/^\d{6}$/)});
const collection='ownerSetupAttempts';

export function setupConfig(env:NodeJS.ProcessEnv) {
  const config=readConfig(env);
  const key=token.parse(env.OWNER_SETUP_TOKEN);
  const expires=Date.parse(z.iso.datetime().parse(env.OWNER_SETUP_EXPIRES));
  if(env.NODE_ENV!=='production' || config.proxyHops!==1 || !Number.isFinite(expires) || expires<=Date.now() || expires>Date.now()+30*60000 ||
    [config.sessionSecret,config.mfaKey,config.ingress?.admin,config.ingress?.reader].some(value=>value?.toLowerCase()===key))
    throw Error('Invalid setup configuration.');
  return {config,expires,proof:digest(key)};
}

async function requireFresh(db:Db) {
  // Do not initialize indexes, run cleanup, migrate or adopt orphaned data.
  for await(const {name} of db.listCollections({},{nameOnly:true})) {
    if(name!==collection && await db.collection(name).findOne({},{projection:{_id:1}}))
      throw Error('Installation is not empty.');
  }
}

// Only the separate maintenance entry point imports this app. Never add a
// setup fallback to normal startup, even when an owner cannot be loaded.
export async function ownerSetup(db:Db,{config,expires,proof}:ReturnType<typeof setupConfig>) {
  await requireFresh(db);
  const html=await readFile(new URL('../setup.html',import.meta.url),'utf8');
  const attempts=db.collection<{_id:string;expires:Date;claims:number;spent?:boolean}>(collection);
  const state=await attempts.findOneAndUpdate({_id:proof},
    {$setOnInsert:{expires:new Date(expires),claims:0}},{upsert:true,returnDocument:'after'});
  if(!state || state.spent || +state.expires!==expires || expires<=Date.now() || state.claims>=20)
    throw Error('Setup authorization unavailable.');

  let pending:{session:string;csrf:string;secret:string;until:number;remaining:number}|undefined;
  let closed=false;
  const app=express();
  app.disable('x-powered-by');
  app.set('trust proxy',1);
  app.enable('strict routing');
  app.enable('case sensitive routing');
  app.use(helmet());
  if(config.ingress) app.use(privateIngress(config.ingress,config.origin,config.publicOrigin));
  const host=new URL(config.origin).host;
  app.use((req,res,next)=>{
    res.set({'Cache-Control':'no-store','Referrer-Policy':'no-referrer','X-Robots-Tag':'noindex, nofollow'});
    if(closed || Date.now()>=expires || req.headersDistinct.host?.length!==1 || req.get('host')?.toLowerCase()!==host ||
      !req.secure || req.get('x-forwarded-proto')!=='https' || !isIP(req.get('x-forwarded-for')??'') ||
      req.get('x-forwarded-host')!==undefined || req.get('forwarded')!==undefined ||
      req.originalUrl!==req.path || !['GET','POST'].includes(req.method))
      return res.status(404).end();
    if(req.method==='POST' && (req.get('origin')!==config.origin || !req.is('application/json')))
      return res.status(403).end();
    next();
  });
  app.get('/setup',(_req,res)=>{
    if(pending) return res.status(404).end();
    const nonce=randomBytes(24).toString('base64');
    res.set('Content-Security-Policy',`default-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'; connect-src 'self'; script-src 'nonce-${nonce}'; style-src 'nonce-${nonce}'`);
    res.type('html').send(html.replaceAll('NONCE',nonce));
  });
  const body=express.json({limit:'4kb',inflate:false});
  app.post('/setup/claim',body,async(req,res)=>{
    if(pending) return res.status(404).end();
    const input=claim.safeParse(req.body);
    const valid=input.success && timingSafeEqual(Buffer.from(proof),Buffer.from(digest(input.data.token)));
    // The global budget and one-time claim survive restarts and competing processes.
    const result=await attempts.updateOne({_id:proof,spent:{$ne:true},claims:{$lt:20},$expr:{$gt:['$expires','$$NOW']}},
      {$inc:{claims:1},...(valid && {$set:{spent:true}})});
    if(!result.matchedCount) return res.status(429).end();
    if(!valid) return res.status(403).end();
    await requireFresh(db);
    const session=newSlug(),csrf=newSlug();
    const until=Math.min(expires,Date.now()+10*60000);
    if(until<=Date.now()) return res.status(403).end();
    pending={session:digest(session),csrf:digest(csrf),secret:generateSecret(),until,remaining:5};
    setTimeout(()=>{pending=undefined;closed=true;},until-Date.now()).unref();
    res.cookie(cookieName,session,{...cookie,maxAge:until-Date.now()});
    res.json({secret:pending.secret,csrf,until,profile:config.profile,uploads:config.driver!=='disabled'});
  });
  app.post('/setup/finish',body,async(req,res)=>{
    const current=pending;
    const cookies=req.get('cookie')?.split(';').map(value=>value.trim()).filter(value=>value.startsWith(cookieName+'='))??[];
    if(!current || Date.now()>=current.until || cookies.length!==1 ||
      !matchesSlug(cookies[0].slice(cookieName.length+1),current.session) ||
      !matchesSlug(req.get('x-csrf-token'),current.csrf)) return res.status(403).end();
    const parsed=complete.safeParse(req.body);
    if(!parsed.success) return res.status(400).end();
    const {email,password,code}=parsed.data;
    const id=new ObjectId();
    let factor;
    try {factor=enroll(config.mfaKey,id,current.secret,code);}
    catch {
      if(--current.remaining>0) return res.status(422).json({remaining:current.remaining});
      pending=undefined;
      closed=true;
      return res.clearCookie(cookieName,cookie).status(429).end();
    }
    // Close before yielding, including on ambiguous writes. Recovery must
    // never display a second set of codes for an already-created owner.
    closed=true;
    pending=undefined;
    await requireFresh(db);
    if(Date.now()>=current.until) return res.status(403).end();
    const slug=await createAdmin(db,id,email,password,factor.mfa);
    res.clearCookie(cookieName,cookie).status(201).json({address:`${config.origin}/${slug}`,codes:factor.codes});
  });
  app.use((_req,res)=>res.status(404).end());
  const failed:ErrorRequestHandler=(err,_req,res,_next)=>{
    const malformed=['entity.parse.failed','entity.too.large','encoding.unsupported','charset.unsupported'].includes(err?.type);
    res.status(malformed?400:503).end();
  };
  app.use(failed);
  return app;
}
