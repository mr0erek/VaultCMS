import { randomBytes } from 'node:crypto';
import { z } from 'zod';
import { empty,fail,input,json,missing,RequestFailure } from './editorHttp.js';
import { audit,idleMs,securityInfo,signIn } from './ownerAccess.js';
import { matchesSlug } from './proof.js';
import { retryAfter } from './requestLimit.js';
import { sqlCatalog } from './sqlCatalog.js';
import type { Database } from './sqlNotes.js';
import { AccessChanged,sessionDatabase,sqlOwner } from './sqlOwner.js';
import { storage,workspaceRequest } from './sqlWorkspace.js';
import { appearance } from './validation.js';

// Disposable private bindings only. No public route, installer, remote
// publishing credentials or access to the public reader database.
type Options={
  db:Database; origin:string; publicOrigin:string; mfaKey:string; sessionSecret:string;
  loginHtml:string; asset:(path:string)=>Promise<Response>;
};
const name='__Host-vaultcms.sid';
const cookie=(handle:string)=>`${name}=${handle}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=${handle?idleMs/1000:0}`;
const expired=()=>fail(401,'Session expired.');
const hidden=()=>new Response('Not Found',{status:404});
function sessionCookie(request:Request) {
  const values=request.headers.get('Cookie')?.split(';').map(s=>s.trim()).filter(s=>s.startsWith(name+'='));
  return values?.length===1?values[0].slice(name.length+1):'';
}

export function sqlEditor({db,origin,publicOrigin,mfaKey,sessionSecret,loginHtml,asset}:Options) {
  if(origin===publicOrigin || ![origin,publicOrigin].every(value=>value.startsWith('https://') && new URL(value).origin===value)
    || !/^[a-f0-9]{64}$/.test(mfaKey) || sessionSecret.length<32 || sessionSecret===mfaKey)
    throw Error('Invalid private editor configuration.');
  const store=sqlOwner(db);
  // The caller supplies a trusted client bucket, never a forwarded header
  // from the request. The local Worker uses one fixed loopback bucket.
  return async function handle(request:Request,client:string) {
    const url=new URL(request.url),{pathname:path}=url;
    const {method,headers}=request;
    const write=method!=='GET';
    const previous=sessionCookie(request);
    let setCookie:string|undefined;
    async function limited(scope:string,max:number,owner?:string) {
      const wait=await retryAfter(store,sessionSecret,scope,max,owner?'account':'ip',owner??client);
      if(wait) {
        const response=fail(429,'Too many requests. Please try again later.');
        response.headers.set('Retry-After',String(wait));
        throw new RequestFailure(response);
      }
    }
    async function dispatch() {
      if(url.origin!==origin || (headers.has('Host') && headers.get('Host')!==url.host)) return hidden();
      if(!['GET','POST','PUT','PATCH','DELETE'].includes(method)) return hidden();
      if((write || headers.has('Origin')) && headers.get('Origin')!==origin)
        return fail(403,'Request origin is not allowed.');
      const login=path==='/api/v1/auth/login' && method==='POST';
      if(login || (!write && /^\/[\w-]{43}$/.test(path))) {
        let body:unknown=null;
        if(login) {
          try { body=await input(request,16); }
          catch(error) {
            if(!(error instanceof RequestFailure)) throw error;
            await limited('invalid-address',30);
            return hidden();
          }
        }
        const slug=login?(body as {slug?:unknown}|null)?.slug:path.slice(1);
        const address=await store.address();
        if(!address || !matchesSlug(slug,address.loginDigest)) {
          await limited('invalid-address',30);
          return hidden();
        }
        if(!login) {
          const nonce=randomBytes(24).toString('base64');
          return new Response(loginHtml.replaceAll('NONCE',nonce),{headers:{
            'Content-Type':'text/html; charset=utf-8',
            'Content-Security-Policy':`default-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'; connect-src 'self'; script-src 'nonce-${nonce}'; style-src 'nonce-${nonce}'`,
          }});
        }
        await limited('auth',20);
        await limited('auth',12,address.id);
        const session=await signIn(store,mfaKey,body,headers.get('User-Agent')??'');
        if(!session) return fail(401,'Check your password and authentication code. Use a fresh code for each request.');
        try {
          const old=await store.resume(previous);
          if(old) await store.revoke(old.actor,old.actor.deviceId,new Date());
          const token=await store.bindSession(session);
          if(!token) throw new AccessChanged();
          await sqlCatalog(sessionDatabase(db,session,token,true)).ensurePersonal(session.userId);
          await audit(store,session.userId,'Signed in');
          setCookie=cookie(token);
          return empty();
        } catch(error) {
          await store.revoke(session,session.deviceId,new Date());
          throw error;
        }
      }
      const session=await store.resume(previous);
      if(!path.startsWith('/api/v1/')) {
        if(!session || write || !(path==='/' || /^\/(?:assets|reader)\/(?:[\w-]+\/)*[\w-][\w.-]*$/.test(path))) return hidden();
        const file=await asset(path==='/'?'/index.html':path);
        if(file.status!==200) return hidden();
        return new Response(file.body,{headers:{
          'Content-Type':file.headers.get('Content-Type')??'application/octet-stream',
          'Content-Security-Policy':`default-src 'self'; base-uri 'none'; frame-ancestors ${path==='/reader/index.html'?"'self'":"'none'"}; object-src 'none'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; worker-src 'self' blob:`,
        }});
      }
      if(!session) return expired();
      const {actor,profile}=session;
      if(write && headers.get('X-CSRF-Token')!==actor.csrf) return fail(403,'Invalid request token.');
      // Roll the browser's idle timeout; the device's absolute expiry still
      // comes from the original MFA claim and cannot be extended by a cookie.
      setCookie=cookie(previous);
      if(path==='/api/v1/auth/me' && !write) return json({user:profile,csrf:actor.csrf,publicOrigin,storage});
      if(path==='/api/v1/auth/security' && !write) {
        const info=await securityInfo(store,actor);
        return info?json(info):expired();
      }
      if(method==='POST' && (path==='/api/v1/auth/logout' || path==='/api/v1/auth/logout-all')) {
        if(path.endsWith('-all')) await store.revokeAll(actor,new Date());
        else await store.revoke(actor,actor.deviceId,new Date());
        setCookie=cookie('');
        return empty();
      }
      if(write) {
        if(method==='POST') await limited('creation',250,actor.userId);
        else await limited('changes',1800,actor.userId);
      }
      if(method==='PATCH' && path==='/api/v1/auth/appearance') {
        const choice=appearance.safeParse(await input(request,16));
        if(!choice.success) return fail(400,'Choose system, light or dark appearance.');
        return await store.appearance(actor,choice.data.theme,new Date())?empty():expired();
      }
      if(method==='DELETE' && path.startsWith('/api/v1/auth/security/devices/')) {
        const target=path.slice('/api/v1/auth/security/devices/'.length);
        if(!z.uuid().safeParse(target).success || target===actor.deviceId) return fail(400,'Choose another device.');
        if(!await store.revoke(actor,target,new Date())) return fail(404,'Device not found.');
        await audit(store,actor.userId,'Device signed out');
        return empty();
      }
      if(!/^\/api\/v1\/workspaces(?:\/|$)/.test(path)) return missing();
      try {
        return await workspaceRequest(request,url,actor.userId,
          workspace=>sessionDatabase(db,actor,previous,write,workspace));
      } catch(error) {
        if(error instanceof AccessChanged && await store.resume(previous)) return missing();
        throw error;
      }
    }
    let response:Response;
    try { response=await dispatch(); }
    catch(error) {
      setCookie=undefined;
      // Never expose statement text, driver errors, private URLs or request bodies.
      response=error instanceof RequestFailure?error.response:error instanceof AccessChanged?expired():fail(500,'Private editor unavailable.');
    }
    const h=response.headers;
    h.set('Cache-Control','private, no-store');
    h.set('Referrer-Policy','no-referrer');
    h.set('X-Robots-Tag','noindex');
    h.set('X-Content-Type-Options','nosniff');
    h.set('Cross-Origin-Resource-Policy','same-origin');
    h.set('X-Frame-Options',path==='/reader/index.html'?'SAMEORIGIN':'DENY');
    if(setCookie) h.set('Set-Cookie',setCookie);
    return response;
  };
}
