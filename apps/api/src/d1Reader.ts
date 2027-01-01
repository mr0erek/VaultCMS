import { feedXml, readerPage, sitemapXml } from './publicPages.js';
import type { Site } from './vaults.js';

// This is a public, read-only Worker entry point. Its distribution includes
// neither the editor nor any MongoDB, D1 API or provider credentials.
interface Env {
  SITE_ORIGIN:string;
  SITE_SLUG:string;
  ASSETS:{fetch(request:Request):Promise<Response>};
  LIVE:{prepare(sql:string):{bind(...values:string[]):{first():Promise<{
    public_id:string;body:string;operation:string;published_at:number;
  }|null>}}};
}
const query=`SELECT public_id, body, operation, published_at FROM vaultcms_site
  WHERE id=1 AND origin=? AND slug=? AND body IS NOT NULL`;
const asset=/^\/reader\/(?:(?:assets|vendor)\/)?[\w-][\w.-]*\.(?:js|css|woff2|webp|svg|txt|md)$/;
const headers={'Cache-Control':'no-store','Referrer-Policy':'no-referrer','X-Content-Type-Options':'nosniff',
  'X-Frame-Options':'DENY','Content-Security-Policy':"frame-ancestors 'none'"};

export default {
  async fetch(request:Request,env:Env):Promise<Response> {
    const url=new URL(request.url);
    const head=request.method==='HEAD';
    const respond=(body:string,status=200,extra:Record<string,string>={})=>
      new Response(head?null:body,{status,headers:{...headers,...extra}});
    const missing=()=>respond('Not found',404,{'X-Robots-Tag':'noindex'});
    const path=url.pathname;
    if(url.protocol!=='https:' || url.origin!==env.SITE_ORIGIN || url.search || !env.SITE_SLUG ||
      !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(env.SITE_SLUG) || env.SITE_SLUG.length<3 || env.SITE_SLUG.length>48)
      return missing();
    if(!head && request.method!=='GET') return respond('Method not allowed',405,{Allow:'GET, HEAD'});
    try {
      // Never forward incoming cookies, authorization or arbitrary URLs to bindings.
      const load=(name:string)=>env.ASSETS.fetch(new Request(url.origin+name));
      if(asset.test(path) && path!=='/reader/standalone.js') {
        const file=await load(path);
        if(file.status!==200) return missing();
        return new Response(head?null:file.body,{headers:{...headers,
          'Content-Type':file.headers.get('content-type')??'application/octet-stream'}});
      }
      const base='/s/'+env.SITE_SLUG;
      const note=path.startsWith(base+'/n/') && /^[a-f0-9-]{36}$/.test(path.slice(base.length+3))
        ?path.slice(base.length+3):undefined;
      const api=/^\/api\/v1\/sites\/([0-9a-f]{24})$/.exec(path);
      if(!api && !note && !['/',base,base+'/rss.xml',base+'/sitemap.xml'].includes(path)) return missing();
      const row=await env.LIVE.prepare(query).bind(url.origin,env.SITE_SLUG).first();
      if(!row || !/^[a-f0-9]{24}$/.test(row.public_id)) return missing();
      const hash=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(row.body));
      const checksum=Array.from(new Uint8Array(hash),b=>b.toString(16).padStart(2,'0')).join('');
      if(!/^[a-f0-9-]{36}:/.test(row.operation) || row.operation.slice(37)!==checksum) return missing();
      const site=JSON.parse(row.body) as Site;
      if(!Array.isArray(site.notes) || !Array.isArray(site.media) || site.media.length) return missing();
      const address=url.origin+base;
      if(api) return api[1]===row.public_id?respond(row.body,200,{
        'Content-Type':'application/json; charset=utf-8','X-Robots-Tag':'noindex'}):missing();
      if(path==='/') return respond('',302,{Location:address});
      if(path===base+'/rss.xml') return site.design?.rss
        ?respond(feedXml(site,address,new Date(row.published_at)),200,{
          'Content-Type':'application/rss+xml; charset=utf-8','X-Robots-Tag':'noindex'}):missing();
      if(path===base+'/sitemap.xml') return site.design?.discovery==='sitemap'
        ?respond(sitemapXml(site,address),200,{'Content-Type':'application/xml; charset=utf-8'}):missing();
      const page=note?site.notes.find(item=>item.id===note):undefined;
      if(note && !page) return missing();
      const template=await load('/reader/index.html');
      if(template.status!==200) throw Error();
      return respond(readerPage(await template.text(),site,row.public_id,address,page),200,{
        'Content-Type':'text/html; charset=utf-8',
        ...((page?.unlisted || site.design?.discovery==='noindex') && {'X-Robots-Tag':'noindex'}),
      });
    } catch {
      return respond('Reader unavailable',503,{'X-Robots-Tag':'noindex'});
    }
  },
};
