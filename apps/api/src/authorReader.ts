import { z } from 'zod';
import type { Inbox } from './feedInbox.js';
import { feedUrl } from './feedSource.js';

// External subscriptions may be private even when they use HTTPS. Exclude
// query strings, credentials and token-like path segments from public URLs.
function eligible(value:string) {
  try {
    const url=feedUrl(value);
    if(url.href!==value || url.search || url.hash || value.length>800) return false;
    const path=decodeURIComponent(url.pathname);
    return !/(?:^|\/)(?:private|secret|tokens?|auth|signed|key)(?:[./_-]|$)|[a-z\d_-]{32,}|[?@#=%]/i.test(path);
  } catch {return false;}
}
const link=z.string().max(800).refine(eligible);
const entry=z.strictObject({title:z.string().max(220),url:link,summary:z.string().max(280),date:z.string().max(32)});
const source=z.strictObject({title:z.string().max(180),url:link,entries:z.array(entry).max(5)});
export const authorReader=z.strictObject({
  title:z.string().max(80),sources:z.array(source).max(20)
    .refine(items=>new Set(items.map(s=>s.url)).size===items.length),
}).refine(value=>Buffer.byteLength(JSON.stringify(value))<=256*1024);

export function publicChoices(inbox:Inbox|null) {
  return (inbox?.feeds??[]).filter(f=>eligible(f.url)).map(f=>({
    title:f.title.slice(0,180),url:f.url,
    entries:f.entries.filter(a=>eligible(a.url)).slice(0,5).map(a=>({
      title:a.title,url:a.url,summary:a.summary.slice(0,280),date:a.date,
    })),
  }));
}
