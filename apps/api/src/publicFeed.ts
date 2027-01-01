import type { RequestHandler } from 'express';
import type { Collection } from 'mongodb';
import { siteSlug, type Site, type Vault } from './vaults.js';

const xml = (text:string) => text.replace(/[^\x09\x0a\x0d\x20-\ud7ff\ue000-\ufffd\u{10000}-\u{10ffff}]/gu,'')
  .replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;');

export function publicFeed(vaults:Collection<Vault>, origin:string):RequestHandler {
  return async (req,res)=>{
    res.set({'Cache-Control':'no-store','X-Robots-Tag':'noindex'});
    const slug=siteSlug.safeParse(req.params.slug);
    if(!slug.success) return res.sendStatus(404);
    const row=await vaults.findOne({workspaceId:{$in:res.locals.publicWorkspaces},publicSlug:slug.data,'live.design.rss':true},{
      projection:{'live.title':1,'live.design.description':1,'live.notes':1,publishedAt:1,listedSince:1},
    });
    if(!row?.live || !row.publishedAt) return res.sendStatus(404);
    res.type('application/rss+xml').send(feedXml(row.live,`${origin}/s/${slug.data}`,row.publishedAt,row.listedSince));
  };
}

export function feedXml(site:Site,base:string,publishedAt?:Date,listedSince?:Record<string,Date>) {
    const items=site.notes.filter(n=>!n.unlisted)
      .map(note=>({note,date:listedSince?.[note.id] ?? publishedAt}))
      .sort((a,b)=>(b.date?.getTime()??0)-(a.date?.getTime()??0))
      .map(({note,date})=>{
        const href=publishedAt?`${base}/n/${note.id}`:`${base}/#notes/${note.id}`;
        const title=note.properties?.title || note.text.match(/^#\s+([^\n]+)/m)?.[1]?.trim().slice(0,150)
          || note.path.split('/').pop()!.replace(/\.(md|markdown)$/i,'');
        const excerpt=note.text.slice(0,1500).replace(/^#[^\n]*\n?/,'').replace(/\s+/g,' ').trim();
        const summary=note.properties?.summary || (excerpt.length>300 ? excerpt.slice(0,299)+'…' : excerpt) || title;
        // RSS consumers interpret descriptions as HTML after XML decoding.
        return `  <item><title>${xml(title)}</title><link>${xml(href)}</link>
    <guid isPermaLink="true">${xml(href)}</guid>${date?`<pubDate>${date.toUTCString()}</pubDate>`:''}
    <description>${xml(xml(summary))}</description></item>`;
      });
    return `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom"><channel>
  <title>${xml(site.title)}</title><link>${xml(base)}</link>
  <description>${xml(xml(site.design?.description || site.title))}</description>
  <atom:link href="${xml(base)}/rss.xml" rel="self" type="application/rss+xml"/>
  ${publishedAt?`<lastBuildDate>${publishedAt.toUTCString()}</lastBuildDate>`:''}
${items.join('\n')}
</channel></rss>`;
}
