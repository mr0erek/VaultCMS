import { createHash } from 'node:crypto';
import { lookup } from 'node:dns/promises';
import { get } from 'node:https';
import { isIP } from 'node:net';
import { Parser } from 'htmlparser2';
import ipaddr from 'ipaddr.js';
import { SaxesParser } from 'saxes';

const maxBytes = 1024 * 1024;
export function feedUrl(value:string, base?:URL) {
  const url = new URL(value,base);
  if (url.protocol !== 'https:' || url.username || url.password || url.port ||
      url.href.length > 2048 || isIP(url.hostname.replace(/^\[|\]$/g,'')) ||
      !url.hostname.includes('.') || /(?:^|\.)(?:localhost|local|internal|home|onion)\.?$/i.test(url.hostname))
    throw Error('Use a public HTTPS feed.');
  url.hash = '';
  return url;
}

export function publicAddress(value:string) {
  const address = ipaddr.parse(value);
  return address.range() === 'unicast' && value!=='168.63.129.16' &&
    (address.kind() === 'ipv4' || (address.toByteArray()[0] & 0xe0)===0x20);
}

type Page = {redirect:string} | {body:string;html:boolean};
async function download(url:URL, signal:AbortSignal):Promise<Page> {
  signal.throwIfAborted();
  const addresses = await Promise.race([lookup(url.hostname,{all:true}),new Promise<never>((_,reject)=>
    signal.addEventListener('abort',()=>reject(signal.reason),{once:true}))]);
  signal.throwIfAborted();
  if (!addresses.length || !addresses.every(a=>publicAddress(a.address))) throw Error('Blocked address');
  const target = addresses.find(a=>a.family===4) ?? addresses[0];
  // Pin the socket to the checked address. Preserve the original TLS name and
  // authority, without forwarding cookies, authorization or proxy credentials.
  return new Promise((resolve,reject)=>{
    const request = get({
      hostname:target.address, servername:url.hostname, path:url.pathname+url.search, agent:false,
      signal, maxHeaderSize:16384, rejectUnauthorized:true,
      headers:{Host:url.host,Accept:'application/rss+xml, application/atom+xml, application/xml, text/xml, text/html;q=0.5',
        'Accept-Encoding':'identity','User-Agent':'VaultCMS Feed Reader'},
    },response=>{
      const status=response.statusCode;
      response.on('error',reject);
      if (status && [301,302,303,307,308].includes(status) && response.headers.location) {
        resolve({redirect:response.headers.location});
        response.destroy();
        return;
      }
      const encoding=response.headers['content-encoding'];
      if (status!==200 || (encoding && encoding!=='identity') || Number(response.headers['content-length'])>maxBytes) {
        response.destroy(Error('Unsupported feed response'));
        return;
      }
      const chunks:Buffer[]=[];
      let bytes=0;
      response.on('data',(chunk:Buffer)=>{
        bytes+=chunk.length;
        if(bytes>maxBytes) response.destroy(Error('Feed is too large'));
        else chunks.push(chunk);
      });
      response.on('end',()=>{
        if(!response.complete || bytes>maxBytes) return reject(Error('Incomplete response'));
        const body=Buffer.concat(chunks).toString('utf8');
        resolve({body,html:/^text\/html\b/i.test(response.headers['content-type'] ?? '') && !/^\s*(?:<\?xml[^>]*>\s*)?<(rss|feed)\b/i.test(body)});
      });
    });
    request.on('error',reject);
  });
}

export function discover(body:string, base:URL) {
  let link:string|undefined;
  new Parser({onopentag(name,attrs) {
    if (!link && name==='link' && attrs.href && /\balternate\b/i.test(attrs.rel) &&
        /^application\/(?:rss|atom)\+xml(?:;|$)/i.test(attrs.type)) link=attrs.href;
  }}).end(body.slice(0,131072));
  if (!link) throw Error('No advertised feed');
  return feedUrl(link,base);
}

function plain(text:string,limit:number) {
  let value='',skip=0;
  new Parser({
    onopentag(name) { if (['script','style','template'].includes(name)) skip++; },
    onclosetag(name) {
      if (['script','style','template'].includes(name)) skip--;
      if (['p','br','div','li'].includes(name)) value+=' ';
    },
    ontext(chunk) { if (!skip) value+=chunk; },
  }).end(text);
  return value.replace(/[\s\x00-\x1f\u202a-\u202e\u2066-\u2069]+/g,' ').trim().slice(0,limit);
}

type Entry = {id:string;title:string;url:string;summary:string;date:string};
export function parseFeed(body:string, base:URL) {
  if (Buffer.byteLength(body)>maxBytes) throw Error('Oversized feed');
  const parser=new SaxesParser();
  const entries=new Map<string,Entry>();
  const path:string[]=[];
  let title='',channel=false,field='',value='',count=0;
  let entry:Record<string,string>|undefined;
  const atom=()=>path[0]==='feed';
  const level=()=>atom()?2:3;
  parser.on('doctype',()=>{throw Error('Document types are disabled');});
  parser.on('opentag',tag=>{
    if (++count>20000 || path.length>=40) throw Error('Complex feed');
    const name=tag.name.toLowerCase();
    path.push(name);
    if (path.length===1 && !['rss','feed'].includes(name)) throw Error('Invalid feed');
    if (path.length===1 && atom() || path.length===2 && name==='channel') channel=true;
    if (path.length===level() && (atom() ? name==='entry' : path[1]==='channel' && name==='item')) {
      entry={};
    } else if (entry && path.length===level()+1 &&
        ['title','link','guid','id','pubdate','dc:date','published','updated','description','summary','content','content:encoded'].includes(name)) {
      field=name;
      value='';
      if(name==='link' && tag.attributes.href && (!tag.attributes.rel || tag.attributes.rel==='alternate'))
        entry.link=String(tag.attributes.href);
    } else if (!entry && path.length===level() && name==='title') {
      field='title';
      value='';
    }
  });
  const text=(chunk:string)=>{if(field && value.length<12000) value+=chunk.slice(0,12000);};
  parser.on('text',text);
  parser.on('cdata',text);
  parser.on('closetag',()=>{
    if (field && path.length===level()+(entry?1:0)) {
      if (entry) entry[field] ||= value.trim();
      else title ||= plain(value,150);
      field='';
    } else if (entry && path.length===level()) {
      const item=entry;
      entry=undefined;
      const source=item.link || item.guid;
      if (source && entries.size<100) {
        let url:URL|undefined;
        try { url=new URL(source,base); } catch { /* Skip malformed links. */ }
        if (url && ['http:','https:'].includes(url.protocol) && !url.username && !url.password && url.href.length<=2048) {
          const date=Date.parse(item.published || item.pubdate || item['dc:date'] || item.updated);
          const id=createHash('sha256').update(item.id || item.guid || url.href).digest('hex');
          entries.set(id,{id,url:url.href,title:plain(item.title || '',220) || url.hostname,
            date:Number.isFinite(date)?new Date(date).toISOString():'',
            summary:plain(item.summary || item.description || item['content:encoded'] || item.content || '',1500)});
        }
      }
    }
    path.pop();
  });
  parser.write(body).close();
  if (!channel || !title && !entries.size) throw Error('Missing feed');
  return {title:title || base.hostname,entries:[...entries.values()]};
}

export async function loadFeed(url:URL) {
  const signal=AbortSignal.timeout(8500);
  let discovered=false;
  for (let hop=0;hop<4;hop++) {
    const page=await download(url,signal);
    if ('redirect' in page) url=feedUrl(page.redirect,url);
    else if (page.html && !discovered) {
      url=discover(page.body,url);
      discovered=true;
    } else return {url:url.href,...parseFeed(page.body,url)};
  }
  throw Error('Too many redirects');
}
