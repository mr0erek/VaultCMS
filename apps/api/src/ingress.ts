import { timingSafeEqual } from 'node:crypto';
import { isIP } from 'node:net';
import type { RequestHandler } from 'express';
import { MongoClient } from 'mongodb';

export type IngressKeys={admin:string;reader:string};

// Use the same parser as the driver. Constructing the client does not open a
// connection. Never surface a driver error containing the connection string.
export function requireManagedDatabase(uri:string) {
  try {
    const options=new MongoClient(uri).options;
    if(options.tls && options.rejectUnauthorized!==false && !options.checkServerIdentity &&
      !options.tlsInsecure && !options.tlsAllowInvalidCertificates && !options.tlsAllowInvalidHostnames) return;
  } catch { /* generic configuration error below */ }
  throw Error('Managed hosting requires MongoDB with verified TLS.');
}

// Authenticate a single trusted reverse proxy before login, cookie parsing,
// static files or API routing. Each TLS virtual host has its own key.
export function privateIngress(keys:IngressKeys,origin:string,publicOrigin:string):RequestHandler {
  const admin=new URL(origin).host,reader=new URL(publicOrigin).host;
  return (req,res,next)=>{
    const host=req.get('host')?.toLowerCase();
    const expected=host===admin?keys.admin:host===reader?keys.reader:undefined;
    const supplied=req.get('x-vaultcms-ingress');
    delete req.headers['x-vaultcms-ingress'];
    if(!expected || !supplied || !/^[a-f0-9]{64}$/.test(supplied) ||
       !timingSafeEqual(Buffer.from(supplied),Buffer.from(expected)) ||
       req.get('x-forwarded-proto')!=='https' || !isIP(req.get('x-forwarded-for')??'') ||
       req.get('x-forwarded-host')!==undefined || req.get('forwarded')!==undefined ||
       req.headersDistinct.host?.length!==1) {
      res.set('Cache-Control','no-store').status(404).end();
      return;
    }
    next();
  };
}
