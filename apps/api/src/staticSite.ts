import { createHash } from 'node:crypto';
import { createWriteStream, openAsBlob } from 'node:fs';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Writable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { BlobReader, Uint8ArrayReader, ZipWriter } from '@zip.js/zip.js';
import type { Response } from 'express';
import type { WithId } from 'mongodb';
import { z } from 'zod';
import { keyFor } from './media.js';
import { feedXml } from './publicPages.js';
import type { Storage } from './storage.js';
import type { Site, Vault } from './vaults.js';

const reader = new URL('../../web/dist/reader/', import.meta.url);
const sources = z.array(z.string().regex(/^(?:(?:assets|vendor)\/)?[\w-][\w.-]*\.(?:js|css|woff2|webp|svg|txt|md|html)$/));
const escape = (s:string) => s.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');
const mib = 1024 ** 2;
export const packageLimit = 256 * mib;
export const downloads=z.enum(['zip','vercel','netlify','render']);
type Download=z.infer<typeof downloads>;
export class PublishingError extends Error {
  constructor(message:string, readonly status=409) { super(message); }
}

export interface StaticFile {
  name:string;
  size:number;
  checksum:string;
  data:Buffer | string; // A private staging path for large media, never serialized.
}
export interface StaticSite {
  files:StaticFile[];
  fingerprint:string;
  bytes:number;
}

export function textFile(name:string, content:string):StaticFile {
  const data=Buffer.from(content);
  return {name,data,size:data.length,checksum:createHash('sha256').update(data).digest('hex')};
}

async function readerFiles(site:Site,origin?:string) {
  const names=sources.parse(JSON.parse(await readFile(new URL('static-files.json',reader),'utf8')));
  for (const required of ['index.html','standalone.js','cloud.js','app.js','boot.js']) {
    if (!names.includes(required)) throw new PublishingError('Rebuild the web reader before exporting.',503);
  }
  const files:StaticFile[]=[
    textFile('LICENSE.txt',await readFile(new URL('../../../LICENSE',import.meta.url),'utf8')),
    textFile('NOTICE.md',await readFile(new URL('../../../NOTICE.md',import.meta.url),'utf8')),
  ];
  for(const source of names) {
    if(source==='endpoint.js') continue;
    const name=source==='standalone.js'?'endpoint.js':source;
    const data=await readFile(new URL(source,reader));
    if(name==='index.html') {
      const title=escape(site.title);
      const description=escape(site.design?.description || site.title);
      const robots=site.design?.discovery==='noindex'?'<meta name="robots" content="noindex">':'';
      files.push(textFile(name,data.toString()
        .replace('<title>VaultCMS</title>',()=>`<title>${title}</title>${robots}`)
        .replace('<meta name="description" content="">',()=>`<meta name="description" content="${description}">`)));
    } else if(name==='app.js' || name==='cloud.js') {
      files.push(textFile(name,data.toString().replaceAll("'/reader/","'./")));
    } else files.push({name,data,size:data.length,checksum:createHash('sha256').update(data).digest('hex')});
  }
  // A portable ZIP has no canonical origin for absolute RSS links.
  const {rssPath:_,...content}=site;
  const feed=site.design?.rss && origin;
  if(feed) files.push(textFile('rss.xml',feedXml(site,feed)));
  files.push(textFile('site.json',JSON.stringify({...content,...(feed && {rssPath:'./rss.xml'})})));
  files.push(textFile('404.html','<!doctype html><title>Not found</title><p>Page not found.</p>'));
  return files;
}

function finishBundle(files:StaticFile[]):StaticSite {
  // Match the desktop review fingerprint: sorted paths and content hashes.
  files.sort((a,b)=>a.name<b.name?-1:a.name>b.name?1:0);
  const digest=createHash('sha256');
  for(const file of files) digest.update(JSON.stringify([file.name,file.checksum])+'\n');
  return {files,bytes:files.reduce((n,file)=>n+file.size,0),fingerprint:digest.digest('hex')};
}

// Only fixed hosting settings can become build instructions or response headers.
export function hostingConfig(format:Download) {
  if(format==='zip') return;
  const headers=[
    {key:'Cache-Control',value:'no-store'},
    {key:'Referrer-Policy',value:'no-referrer'},
    {key:'X-Content-Type-Options',value:'nosniff'},
    {key:'X-Frame-Options',value:'SAMEORIGIN'},
  ];
  if(format==='netlify') return textFile('_headers',
    '/*\n'+headers.map(({key,value})=>`  ${key}: ${value}\n`).join(''));
  if(format==='vercel') return textFile('vercel.json',JSON.stringify({
    framework:null,outputDirectory:'public',headers:[{source:'/(.*)',headers}],
  },null,2)+'\n');
  // JSON is valid YAML. Restrict the static publish path to the reader.
  return textFile('render.yaml',JSON.stringify({
    previews:{generation:'off'},services:[{
      name:'vaultcms-reader',type:'web',runtime:'static',autoDeployTrigger:'off',
      buildCommand:'true',staticPublishPath:'./public',
      headers:headers.map(({key,value})=>({path:'/*',name:key,value})),
    }],
  },null,2)+'\n');
}

export async function textSite(site:Site):Promise<StaticSite> {
  if(site.media.length) throw new PublishingError('Text sites cannot include attachments.');
  const bundle=finishBundle(await readerFiles(site));
  if(bundle.bytes>packageLimit) throw new PublishingError('Static site size limit exceeded.',413);
  return bundle;
}

// The D1 reader code and assets are installed separately. Only a single
// reviewed public JSON document crosses the database API boundary.
export function d1Bundle(site:Site|undefined,slug:string) {
  if(site?.media.length) throw new PublishingError('D1 supports text only. Remove the selected attachments or choose another destination.');
  const data=site?{...site,rssPath:site.design?.rss?`/s/${slug}/rss.xml`:undefined}:null;
  const file=textFile('site.json',JSON.stringify(data));
  if(file.size>1024**2) throw new PublishingError('Select fewer documents. D1 snapshots are limited to 1 MiB.',413);
  return finishBundle([file]);
}

// Stage only the public projection shared with the Studio preview. Key and
// filename generation never use a user-supplied path or an arbitrary URL.
export async function withStaticSite<T>(vault:WithId<Vault>, site:Site, storage:Storage, fileLimit:number,
  run:(bundle:StaticSite)=>Promise<T>,origin?:string,format:Download='zip'):Promise<T> {
  const files=await readerFiles(site,origin);
  const config=hostingConfig(format);
  const bytes=files.reduce((n,file)=>n+file.size,config?.size??0)+site.media.reduce((n,file)=>n+file.size,0);
  if(bytes>packageLimit) throw new PublishingError('Select fewer files. Static sites are limited to 256 MiB including the reader.',413);
  if(site.media.some(file=>file.size>fileLimit)) throw new PublishingError('A selected file exceeds the destination limit.',413);
  const folder=await mkdtemp(join(tmpdir(),'vaultcms-site-'));
  try {
    const signal=AbortSignal.timeout(300000);
    for(const file of site.media) {
      const stored=vault.media?.find(item=>item.id===file.id);
      const store=stored && storage[stored.backend];
      const ext=file.name.split('.').at(-1)?.toLowerCase();
      if(!store || !z.uuid().safeParse(file.id).success || !ext || !/^(png|jpe?g|gif|webp|pdf|mp3|wav|m4a|mp4|webm)$/.test(ext))
        throw new PublishingError('A selected attachment is unavailable.');
      const path=join(folder,file.id);
      const hash=createHash('sha256');
      let size=0;
      const stream=await store.read(keyFor(vault,file.id),0,file.size-1);
      await pipeline(stream,async function* (source) {
        for await(const chunk of source) {
          size+=chunk.length;
          if(size>file.size) throw new PublishingError('An attachment changed. Check storage.');
          hash.update(chunk);
          yield chunk;
        }
      },createWriteStream(path,{flags:'wx',mode:0o600}),{signal});
      if(size!==file.size) throw new PublishingError('Could not read a complete attachment.');
      files.push({name:`media/${file.id}.${ext}`,size,checksum:hash.digest('hex'),data:path});
    }
    if(format==='vercel'||format==='render') for(const file of files) file.name='public/'+file.name;
    if(config) files.push(config);
    return await run(finishBundle(files));
  } finally {
    await rm(folder,{recursive:true,force:true,maxRetries:3});
  }
}

export async function downloadSite(bundle:StaticSite,res:Response) {
  res.attachment(`vaultcms-${bundle.fingerprint.slice(0,12)}.zip`).type('application/zip');
  const zip=new ZipWriter(Writable.toWeb(res),{useWebWorkers:false,extendedTimestamp:false,lastModDate:new Date(2000,0,1)});
  for(const {name,data} of bundle.files) {
    if(res.destroyed) throw Error('Disconnected');
    if(typeof data==='string') await zip.add(name,new BlobReader(await openAsBlob(data)),{level:0});
    else await zip.add(name,new Uint8ArrayReader(data),{level:6});
  }
  await zip.close();
}
