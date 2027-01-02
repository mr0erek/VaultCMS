import { z } from 'zod';
import type { InboxStore } from './feedInbox.js';
import type { Database } from './sqlNotes.js';

const link=z.string().max(2048).refine(value=>{
  try {
    const url=new URL(value);
    return ['https:','http:'].includes(url.protocol) && !url.username && !url.password;
  } catch { return false; }
});
const subscription=z.strictObject({
  id:z.uuid(),folder:z.string().max(60),title:z.string().max(2048),refreshed:z.iso.datetime(),
  url:link.refine(url=>url.startsWith('https:')),
  entries:z.array(z.strictObject({
    id:z.string().regex(/^[a-f0-9]{64}$/),title:z.string().max(2048),url:link,
    summary:z.string().max(1500),date:z.string().max(32),received:z.iso.datetime(),
    read:z.boolean(),starred:z.boolean(),
  })).max(130),
});
const invalid=()=>Error('Private inbox unavailable.');

// One bounded subscription per row. A workspace can have 20 subscriptions,
// each with 30 recent entries plus at most 100 stars across the workspace.
export function sqlInbox(db:Database,owner:string,id:string):InboxStore {
  const owned=`EXISTS(SELECT 1 FROM private_workspaces WHERE owner=? AND id=? AND inbox_generation=?)`;
  return {
    async read() {
      const {success,results}=await db.prepare(`SELECT w.inbox_version AS version,w.feed_count AS total,f.position,f.body
        FROM private_workspaces w LEFT JOIN private_feeds f ON f.workspace=w.id AND f.generation=w.inbox_generation
        WHERE w.owner=? AND w.id=? ORDER BY f.position`).bind(owner,id).all();
      if(!success || !results.length) throw invalid();
      const {version,total}=results[0];
      if(typeof version!=='number' || !Number.isSafeInteger(version) || version<0) throw invalid();
      if(total===0 && results[0].body===null) return {version,feeds:[]};
      if(results.length!==total) throw invalid();
      try {
        const feeds=results.map(({position,body},index)=>{
          if(position!==index || typeof body!=='string') throw invalid();
          return subscription.parse(JSON.parse(body));
        });
        return {version,feeds};
      } catch { throw invalid(); }
    },
    async save(previous,feeds) {
      const generation=crypto.randomUUID();
      const statements=[
        db.prepare(`UPDATE private_workspaces SET inbox_version=inbox_version+1,inbox_generation=?,feed_count=?
          WHERE owner=? AND id=? AND inbox_version=? RETURNING inbox_generation`)
          .bind(generation,feeds.length,owner,id,previous),
        db.prepare(`DELETE FROM private_feeds WHERE workspace=? AND ${owned}`).bind(id,owner,id,generation),
        ...feeds.map((feed,index)=>{
          const body=JSON.stringify(subscription.parse(feed));
          if(new TextEncoder().encode(body).length>1500000) throw invalid();
          return db.prepare(`INSERT INTO private_feeds(workspace,generation,position,body)
            SELECT ?,?,?,? WHERE ${owned}`).bind(id,generation,index,body,owner,id,generation);
        }),
      ];
      const result=await db.batch(statements);
      if(result.length!==statements.length || result.some(r=>!r.success)) throw invalid();
      return result[0].results[0]?.inbox_generation===generation;
    },
  };
}
