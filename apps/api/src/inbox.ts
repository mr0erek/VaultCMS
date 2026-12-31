import { randomUUID } from 'node:crypto';
import { json, Router, type RequestHandler } from 'express';
import type { ObjectId } from 'mongodb';
import { z } from 'zod';
import { isDuplicateKey, type openCollections } from './db.js';
import { feedUrl, loadFeed } from './feedSource.js';

type Source = Awaited<ReturnType<typeof loadFeed>>;
type Article = Source['entries'][number] & { read:boolean; starred:boolean; received:string };
type Subscription = Omit<Source,'entries'> & { id:string; folder:string; refreshed:string; entries:Article[] };
export type Inbox = { _id:ObjectId; version:number; feeds:Subscription[] };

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
  return {id:previous?.id ?? randomUUID(),url:previous?.url ?? source.url,title:source.title,folder,refreshed,entries};
}

export function inboxRouter({rssInboxes}:Awaited<ReturnType<typeof openCollections>>, limit:RequestHandler, load=loadFeed) {
  const router=Router();
  router.get('/',async (_req,res)=>{
    const inbox=await rssInboxes.findOne({_id:res.locals.workspaceId});
    res.json({version:inbox?.version ?? 0,feeds:inbox?.feeds ?? []});
  });
  router.patch('/',json({limit:'4kb'}),(req,res,next)=>{
    if(['add','refresh'].includes(req.body?.action)) return limit(req,res,next);
    next();
  },async (req,res)=>{
    const parsed=change.safeParse(req.body);
    if(!parsed.success) return res.status(400).json({error:'Check feed details.'});
    const input=parsed.data;
    const _id=res.locals.workspaceId;
    const current=await rssInboxes.findOne({_id});
    const conflict=()=>res.status(409).json({error:'Your inbox changed. Refresh and try again.'});
    if((current?.version ?? 0)!==input.version) return conflict();
    const feeds=current?.feeds ?? [];
    let feed=input.action==='add'?undefined:feeds.find(item=>item.id===input.id);
    if(input.action!=='add' && !feed) return res.status(404).json({error:'Subscription not found.'});
    if(input.action==='add' || input.action==='refresh') {
      if(!feed && feeds.length>=20) return res.status(400).json({error:'A workspace can follow up to 20 feeds.'});
      let source:Source;
      try {
        const target=feedUrl(input.action==='add'?input.url:feed!.url);
        source=await load(target);
      } catch {
        return res.status(422).json({error:'Cannot read this feed. Check the public HTTPS site or RSS/Atom URL.'});
      }
      if(!feed && feeds.some(item=>item.url===source.url)) return res.status(400).json({error:'Already following this feed.'});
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
      if(!item) return res.status(404).json({error:'Article not found.'});
      item[input.field]=input.value;
      if(feeds.reduce((n,f)=>n+f.entries.filter(a=>a.starred).length,0)>100)
        return res.status(400).json({error:'Unstar an article first. You can keep 100 stars.'});
    }
    const version=input.version+1;
    try {
      if (!current) await rssInboxes.insertOne({_id,version,feeds});
      else if (!(await rssInboxes.updateOne({_id,version:input.version},{$set:{version,feeds}})).matchedCount) return conflict();
    } catch(error) {
      if(isDuplicateKey(error)) return conflict();
      throw error;
    }
    res.json({version,feed});
  });
  return router;
}
