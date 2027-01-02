import { z } from 'zod';
import type { loadFeed } from './feedSource.js';
import { feedUrl } from './feedUrl.js';

type Source = Awaited<ReturnType<typeof loadFeed>>;
type Article = Source['entries'][number] & { read:boolean; starred:boolean; received:string };
export type Subscription = Omit<Source,'entries'> & { id:string; folder:string; refreshed:string; entries:Article[] };
export type Inbox = { version:number; feeds:Subscription[] };
// Only an authorized workspace can open its inbox. No request body selects
// the workspace, owner, article text, feed identifiers or refresh date.
export interface InboxStore {
  read():Promise<Inbox>;
  save(previous:number,feeds:Subscription[]):Promise<boolean>;
}

const version=z.number().int().nonnegative();
const folder=z.string().trim().max(60).regex(/^[^\x00-\x1f]*$/);
const change=z.discriminatedUnion('action',[
  z.strictObject({version,action:z.literal('add'),url:z.string().trim().min(1).max(2048),folder}),
  z.strictObject({version,action:z.literal('refresh'),id:z.uuid()}),
  z.strictObject({version,action:z.literal('remove'),id:z.uuid()}),
  z.strictObject({version,action:z.literal('move'),id:z.uuid(),folder}),
  z.strictObject({version,action:z.literal('mark'),id:z.uuid(),article:z.string().regex(/^[0-9a-f]{64}$/),
    field:z.enum(['read','starred']),value:z.boolean()}),
]);

function merge(source:Source, folder:string, previous?:Subscription):Subscription {
  const refreshed=new Date().toISOString();
  const items=new Map(previous?.entries.map(item=>[item.id,item]));
  // For undated feeds, trust the publisher's ordering. Otherwise an article
  // outside the cache would look newly received on every subsequent refresh.
  const incoming=source.entries.slice().sort((a,b)=>
    Date.parse(b.date || refreshed)-Date.parse(a.date || refreshed));
  for(const [index,entry] of incoming.entries()) {
    const old=items.get(entry.id);
    if(index>=30 && !old?.starred) continue;
    items.set(entry.id,{...entry,read:old?.read ?? false,starred:old?.starred ?? false,received:old?.received ?? refreshed});
  }
  const entries=[...items.values()].sort((a,b)=>Date.parse(b.date || b.received)-Date.parse(a.date || a.received))
    .filter((item,index)=>index<30 || item.starred);
  return {id:previous?.id ?? crypto.randomUUID(),url:previous?.url ?? source.url,title:source.title,folder,refreshed,entries};
}

const failure=(status:number,error:string)=>({status,body:{error}});
const conflict=()=>failure(409,'Your inbox changed. Refresh and try again.');
export async function changeInbox(store:InboxStore,body:unknown,load:typeof loadFeed) {
  const parsed=change.safeParse(body);
  if(!parsed.success) return failure(400,'Check feed details.');
  const input=parsed.data;
  const {version,feeds}=await store.read();
  if(version!==input.version) return conflict();
  let feed=input.action==='add'?undefined:feeds.find(item=>item.id===input.id);
  if(input.action!=='add' && !feed) return failure(404,'Subscription not found.');
  if(input.action==='add' || input.action==='refresh') {
    if(!feed && feeds.length>=20) return failure(400,'A workspace can follow up to 20 feeds.');
    let source:Source;
    try {
      const target=feedUrl(input.action==='add'?input.url:feed!.url);
      source=await load(target);
    } catch {
      return failure(422,'Cannot read this feed. Check the public HTTPS site or RSS/Atom URL.');
    }
    if(!feed && feeds.some(item=>item.url===source.url)) return failure(400,'Already following this feed.');
    const next=merge(source,input.action==='add'?input.folder:feed!.folder,feed);
    if(feed) feeds[feeds.indexOf(feed)]=next;
    else feeds.push(next);
    feed=next;
  } else if(input.action==='remove') {
    feeds.splice(feeds.indexOf(feed!),1);
    feed=undefined;
  } else if(input.action==='move') feed!.folder=input.folder;
  else {
    const item=feed!.entries.find(entry=>entry.id===input.article);
    if(!item) return failure(404,'Article not found.');
    item[input.field]=input.value;
    if(feeds.reduce((n,f)=>n+f.entries.filter(a=>a.starred).length,0)>100)
      return failure(400,'Unstar an article first. You can keep 100 stars.');
  }
  if(!await store.save(version,feeds)) return conflict();
  return {status:200,body:{version:version+1,feed}};
}
