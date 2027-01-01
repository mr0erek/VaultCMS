import { readFile } from 'node:fs/promises';
import { extname } from 'node:path';
import { blake3 } from '@noble/hashes/blake3.js';
import { z } from 'zod';
import type { readConfig } from './config.js';
import type { Publisher } from './providers.js';
import { PublishingError, type StaticFile } from './staticSite.js';

type Settings = ReturnType<typeof readConfig>;
const api='https://api.cloudflare.com/client/v4';
const remoteId=z.string().regex(/^[a-zA-Z0-9_-]{1,100}$/);
const failedStages=new Set(['failure','canceled','cancelled','skipped']);
const projectInfo=z.object({
  id:remoteId, name:z.string(), subdomain:z.string().regex(/^[a-z0-9-]+\.pages\.dev$/),
  production_branch:z.string().min(1), source:z.unknown().optional(),
  canonical_deployment:z.object({id:remoteId}).nullish(),
});
const deployment=z.object({
  id:remoteId, environment:z.literal('production'),
  latest_stage:z.object({name:z.string(),status:z.string()}),
});
const mime:Record<string,string>={
  html:'text/html; charset=utf-8',js:'text/javascript',css:'text/css',json:'application/json',xml:'application/rss+xml',
  svg:'image/svg+xml',woff2:'font/woff2',md:'text/plain',txt:'text/plain',pdf:'application/pdf',
  png:'image/png',jpg:'image/jpeg',jpeg:'image/jpeg',gif:'image/gif',webp:'image/webp',
  mp3:'audio/mpeg',wav:'audio/wav',m4a:'audio/mp4',mp4:'video/mp4',webm:'video/webm',
};

const headers='/*\n  X-Content-Type-Options: nosniff\n  Referrer-Policy: no-referrer\n  Cache-Control: no-store\n';
const unavailable=()=>new PublishingError('Cloudflare could not verify the request. Check the destination and token.',502);
const json=(body:unknown)=>({method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
function client(secret:string,send:typeof fetch) {
  return async function call(path:string,options:RequestInit={},token=secret,allowMissing=false) {
    const response=await send(api+path,{...options,redirect:'error',signal:AbortSignal.timeout(45000),
      headers:{...options.headers,Authorization:`Bearer ${token}`}});
    if(response.status===404 && allowMissing) return null;
    if(response.status===204 && options.method==='DELETE') return null;
    if(!response.ok) throw unavailable();
    const envelope=z.object({success:z.literal(true),result:z.unknown()}).safeParse(await response.json());
    if(!envelope.success) throw unavailable();
    return envelope.data.result;
  };
}

export function cloudflarePages(settings:NonNullable<Settings['pages']>, send:typeof fetch=fetch):Publisher {
  const project=`/accounts/${settings.account}/pages/projects/${settings.project}`;
  const call=client(settings.token,send);
  async function recent() {
    return z.array(z.object({id:remoteId,latest_stage:z.object({status:z.string()}).optional(),deployment_trigger:z.object({
      metadata:z.object({commit_message:z.string().nullish()}).nullish(),
    }).nullish()})).parse(await call(project+'/deployments?env=production'));
  }
  async function locate(operation:string) {
    return (await recent()).find(d=>d.deployment_trigger?.metadata?.commit_message==='VaultCMS '+operation)?.id;
  }
  async function inspect() {
    const info=projectInfo.parse(await call(project));
    if(info.name!==settings.project || info.source)
      throw new PublishingError('Select a dedicated Direct Upload project without a Git integration.');
    return {projectId:info.id,origin:`https://${info.subdomain}`,branch:info.production_branch,
      current:info.canonical_deployment?.id ?? null};
  }
  async function upload(files:StaticFile[]) {
    const {jwt}=z.object({jwt:z.string().min(1)}).parse(await call(project+'/upload-token'));
    const assets=(action:string,body:unknown)=>call('/pages/assets/'+action,{
      method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body),
    },jwt);
    const manifest:Record<string,string>={};
    // Pages Direct Upload uses Wrangler's BLAKE3(base64 + extension) keys.
    // Bound the encoded batch in memory even when many files are selected.
    let batch:{key:string;value:string;metadata:{contentType:string};base64:true}[]=[];
    let bytes=0;
    const known=new Set<string>();
    async function flush() {
      const missing=new Set(z.array(z.string()).parse(await assets('check-missing',{hashes:batch.map(f=>f.key)})));
      const pending=batch.filter(f=>missing.has(f.key));
      if(pending.length) await assets('upload',pending);
      batch=[];bytes=0;
    }
    for(const {name,data,size} of files) {
      if(bytes && bytes+size>8*1024*1024) await flush();
      const value=(typeof data==='string'?await readFile(data):data).toString('base64');
      const ext=extname(name).slice(1);
      const key=Buffer.from(blake3(Buffer.from(value+ext))).toString('hex').slice(0,32);
      manifest['/'+name]=key;
      if(known.has(key)) continue;
      known.add(key);
      bytes+=size;
      batch.push({key,value,metadata:{contentType:mime[ext]??'application/octet-stream'},base64:true});
    }
    if(batch.length) await flush();
    await assets('upsert-hashes',{hashes:[...known]});
    const form=new FormData();
    form.set('manifest',JSON.stringify(manifest));
    form.set('_headers',new Blob([headers]),'_headers');
    return async (branch:string,operation:string)=>{
      form.set('branch',branch);
      form.set('commit_message','VaultCMS '+operation);
      const result=await call(project+'/deployments',{method:'POST',body:form});
      return z.object({id:remoteId}).parse(result).id;
    };
  }
  async function status(id:string) {
    const d=deployment.parse(await call(`${project}/deployments/${remoteId.parse(id)}`));
    if(d.id!==id) throw unavailable();
    if(failedStages.has(d.latest_stage.status)) return 'failed';
    return d.latest_stage.name==='deploy' && d.latest_stage.status==='success'?'success':'pending';
  }
  async function remove(id:string) {
    const path=`${project}/deployments/${remoteId.parse(id)}`;
    await call(path+'?force=true',{method:'DELETE'},settings.token,true);
    const res=await send(api+path,{redirect:'error',signal:AbortSignal.timeout(15000),
      headers:{Authorization:`Bearer ${settings.token}`}});
    if(res.status!==404) throw unavailable();
  }
  async function checkEmpty() {
    if((await recent()).some(d=>!failedStages.has(d.latest_stage?.status??'')))
      throw new PublishingError('Choose an empty Direct Upload project without other deployments.');
  }
  return {kind:'pages',initial:null,vaultId:settings.vaultId,maxFileBytes:25*1024*1024,inspect,checkEmpty,upload,status,remove,locate};
}

export function cloudflareWorkers(settings:NonNullable<Settings['workers']>,send:typeof fetch=fetch):Publisher {
  const root=`/accounts/${settings.account}/workers`;
  const script=`${root}/scripts/${settings.script}`;
  const call=client(settings.token,send);
  async function recent() {
    const {deployments}=z.object({deployments:z.array(z.object({
      id:remoteId,annotations:z.object({'workers/message':z.string().optional()}).nullish(),
    })).min(1)}).parse(await call(script+'/deployments'));
    return deployments;
  }
  async function inspect() {
    const {subdomain}=z.object({subdomain:z.string().regex(/^[a-z0-9-]{1,63}$/)}).parse(await call(root+'/subdomain'));
    const route=z.object({enabled:z.boolean(),previews_enabled:z.boolean()}).parse(await call(script+'/subdomain'));
    if(!route.enabled || route.previews_enabled)
      throw new PublishingError('Enable workers.dev and disable preview URLs on the dedicated Worker.');
    return {projectId:script,branch:'',origin:`https://${settings.script}.${subdomain}.workers.dev`,current:(await recent())[0].id};
  }
  async function upload(files:StaticFile[]) {
    const byHash=new Map<string,StaticFile>();
    const manifest:Record<string,{hash:string;size:number}>={};
    for(const file of files) {
      // Include MIME extension in the cache key, even for identical bytes.
      const hash=Buffer.from(blake3(Buffer.from(file.checksum+extname(file.name)))).toString('hex').slice(0,32);
      manifest['/'+file.name]={hash,size:file.size};
      byHash.set(hash,file);
    }
    const session=z.object({jwt:z.string().min(1),buckets:z.array(z.array(z.string()))})
      .parse(await call(script+'/assets-upload-session',json({manifest})));
    let jwt:string|undefined=session.jwt;
    for(const bucket of session.buckets) {
      const body=new FormData();
      for(const hash of bucket) {
        const file=byHash.get(hash);
        if(!file) throw unavailable();
        const bytes=typeof file.data==='string'?await readFile(file.data):file.data;
        body.set(hash,new Blob([bytes.toString('base64')],{type:mime[extname(file.name).slice(1)]}),hash);
      }
      jwt=z.object({jwt:z.string().min(1).optional()}).parse(await call(root+'/assets/upload?base64=true',
        {method:'POST',body},session.jwt)).jwt;
    }
    if(!jwt) throw unavailable();
    const body=new FormData();
    body.set('metadata',JSON.stringify({assets:{jwt,config:{_headers:headers,not_found_handling:'404-page'}}}));
    const version=z.object({id:remoteId}).parse(await call(script+'/versions',{method:'POST',body}));
    return async (_branch:string,operation:string)=>{
      const result=await call(script+'/deployments',json({strategy:'percentage',versions:[{version_id:version.id,percentage:100}],
        annotations:{'workers/message':'VaultCMS '+operation}}));
      return z.object({id:remoteId}).parse(result).id;
    };
  }
  return {kind:'workers',initial:settings.initial,vaultId:settings.vaultId,maxFileBytes:25*1024**2,inspect,upload,
    async status(id){return (await recent())[0].id===id?'success':'pending';},
    async locate(operation){return (await recent()).find(d=>d.annotations?.['workers/message']==='VaultCMS '+operation)?.id;}};
}
