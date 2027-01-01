// Shared by Express and the public Worker. Keep runtime imports out of this
// module: the Worker receives only the published projection and reader files.
import type { Site } from './vaults.js';

const xml = (text:string) => text.replace(/[^\x09\x0a\x0d\x20-\ud7ff\ue000-\ufffd\u{10000}-\u{10ffff}]/gu,'')
  .replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;');

const escape=(s:string)=>xml(s).replaceAll('"','&quot;');

export function sitemapXml(site:Site,base:string) {
  const urls=[base,...site.notes.filter(n=>!n.unlisted).map(n=>`${base}/n/${n.id}`)];
  return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls.map(url=>`  <url><loc>${escape(url)}</loc></url>`).join('\n')}
</urlset>`;
}

export function readerPage(html:string,site:Site,siteId:string,base:string,page?:Site['notes'][number]) {
  const address=escape(base+(page?`/n/${page.id}`:''));
  const title=escape(page?`${page.path.split('/').pop()!.replace(/\.(md|markdown)$/i,'')} · ${site.title}`:site.title);
  const description=escape(site.design?.description || site.title);
  return html.replaceAll('="./','="/reader/')
    .replace('<html lang="en">',()=>`<html lang="${escape(site.design?.language || 'en')}">`)
    .replace('<title>VaultCMS</title>',()=>`<title>${title}</title>
  <meta name="vault-site" content="${escape(siteId)}">
  <link rel="canonical" href="${address}">
  ${site.design?.rss?`<link rel="alternate" type="application/rss+xml" title="${escape(site.title)}" href="${escape(base)}/rss.xml">`:''}
  <meta property="og:url" content="${address}">
  <meta property="og:title" content="${title}">
  <meta property="og:description" content="${description}">`)
    .replace('<meta name="description" content="">',()=>`<meta name="description" content="${description}">`);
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
