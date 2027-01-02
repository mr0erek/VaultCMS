import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { discover, feedUrl, parseFeed, publicAddress } from '../dist/feedSource.js';
import { fixture, hasDatabase } from './fixture.mjs';
import {authorReader,publicChoices} from '../dist/authorReader.js';
import { mongoCatalog } from '../dist/mongoCatalog.js';
import { sqlCatalog } from '../dist/sqlCatalog.js';
import { draftSchema } from '../dist/sqlNotes.js';
import { sqlite } from './sqlite.mjs';
import { exerciseInbox } from '../../test/inboxContract.mjs';
import { changeInbox } from '../dist/feedInbox.js';

test('author reader strips inbox fields and omits personalized URLs',()=>{
  const feed={title:'Updates',url:'https://example.org/feed',folder:'private',id:'internal',entries:[
    {title:'Story',url:'https://example.org/one',date:'',summary:'x'.repeat(500),id:'unique',read:true,starred:true},
    {title:'Hidden',url:'https://example.org/feed?secret=123',date:'',summary:''},
  ]};
  const sources=publicChoices({feeds:[feed,...['https://user:pass@example.org/rss','https://example.org/key/abc',
    'https://example.org/feeds/0123456789abcdef0123456789abcdef','https://example.org/private-feed','https://example.org/rss?key=value']
    .map(url=>({...feed,url}))]});
  assert.deepEqual(sources,[{title:'Updates',url:feed.url,entries:[{title:'Story',url:'https://example.org/one',summary:'x'.repeat(280),date:''}]}]);
  assert.ok(authorReader.safeParse({title:'Journal',sources}).success);
  assert.ok(!authorReader.safeParse({title:'Journal',sources:[feed]}).success);
});

const db={skip:!hasDatabase};
const base=new URL('https://news.example.org/rss.xml');
const xml=`<rss version="2.0"><channel><title>News &amp; updates</title>
  <item><title>Issue 1</title><link>/first</link><guid>one</guid>
  <description><![CDATA[<p>Enjoy &amp; learn</p><script>ignored</script><img src="/tracker"/>]]></description></item>
  <item><title>Unsafe</title><link>javascript:void(0)</link></item></channel></rss>`;

test('RSS and Atom parsing, advertised links and public HTTPS restrictions',()=>{
  assert.equal(discover('<link rel="alternate" type="application/rss+xml" href="/rss.xml">',base).href,base.href);
  for(const url of ['http://example.org','https://localhost/','https://127.0.0.1','https://[::1]/',
    'https://example.org:123/','https://user@example.org','file:///tmp']) assert.throws(()=>feedUrl(url));
  for(const ip of ['127.0.0.1','0.0.0.0','10.0.0.1','169.254.169.254','100.64.0.1','168.63.129.16',
    '192.168.1.1','::ffff:127.0.0.1','fe80::1','fc00::1','::1','2001:db8::5']) assert.equal(publicAddress(ip),false,ip);
  assert.equal(publicAddress('1.1.1.1'),true);
  assert.equal(publicAddress('2606:4700:4700::1111'),true);
  const rss=parseFeed(xml,base);
  assert.equal(rss.entries.length,1);
  assert.equal(rss.title,'News & updates');
  assert.equal(rss.entries[0].summary,'Enjoy & learn');
  assert.equal(rss.entries[0].url,'https://news.example.org/first');
  const atom=parseFeed(`<feed xmlns="http://www.w3.org/2005/Atom"><title>Travel</title>
    <entry><title>Red dunes</title><link href="/dunes"/><link rel="self" href="/xml"/>
    <updated>2026-01-01T00:00:00Z</updated><summary>Read more</summary></entry></feed>`,base);
  assert.equal(atom.entries[0].url,'https://news.example.org/dunes');
  assert.equal(atom.entries[0].date,'2026-01-01T00:00:00.000Z');
  for(const bad of ['<!DOCTYPE rss>'+xml,'<html/>',xml.slice(0,-2),'a'.repeat(1048577),'<rss>'+'<x>'.repeat(50)])
    assert.throws(()=>parseFeed(bad,base));
});

test('RSS MongoDB inbox isolates workspaces and protects article changes during refresh',db,async t=>{
  const {collections}=await fixture(t,{empty:true});
  await exerciseInbox(mongoCatalog(collections));
});

test('RSS SQLite inbox protects concurrent changes and rolls back failed feed writes',async t=>{
  const store=sqlite(t);
  await store.batch(draftSchema.map(sql=>store.prepare(sql)));
  const catalog=sqlCatalog(store);
  await exerciseInbox(catalog);
  const owner='a'.repeat(24),{id}=await catalog.create(owner,'News');
  const {inbox}=await catalog.open(owner,id);
  const load=async url=>({url:url.href,...parseFeed(xml,url)});
  const add={action:'add',version:0,url:base.href,folder:''};
  assert.equal((await changeInbox(inbox,add,load)).status,200);
  const before=await inbox.read();
  store.connection.exec(`CREATE TRIGGER stop_feed BEFORE INSERT ON private_feeds
    BEGIN SELECT RAISE(ABORT,'test rollback'); END;`);
  await assert.rejects(changeInbox(inbox,{...add,version:1,url:base.href+'2'},load),/test rollback/);
  assert.deepEqual(await inbox.read(),before);
  store.connection.exec('DELETE FROM private_feeds');
  await assert.rejects(inbox.read(),/Private inbox unavailable/);
});

async function account(t,options) {
  const {origin,publicOrigin,collections,login}=await fixture(t,options);
  const headers=await login();
  const call=(path,body,method=body?'PATCH':'GET')=>fetch(origin+'/api/v1'+path,{method,headers,body:JSON.stringify(body)});
  const workspace=`/workspaces/${(await collections.workspaces.findOne({}))._id}`;
  return {call,workspace,publicOrigin,origin};
}

test('RSS inbox preserves article flags on refresh and isolates subscriptions',db,async t=>{
  let source=xml;
  const {origin,call,workspace,publicOrigin}=await account(t,{feedLoader:async url=>({url:url.href,...parseFeed(source,url)})});
  const path=workspace+'/rss';
  const add={action:'add',version:0,url:base.href,folder:'Reading'};
  assert.equal((await fetch(origin+'/api/v1'+path)).status,401);
  assert.equal((await call(path,{...add,url:'https://localhost/'})).status,422);
  const {feed}=await (await call(path,add)).json();
  assert.equal(feed.folder,'Reading');
  const id=feed.id;
  assert.equal((await call(path,add)).status,409);
  assert.equal((await call(path,{...add,version:1})).status,400);
  const mark={action:'mark',article:feed.entries[0].id,id,value:true};
  assert.equal((await call(path,{...mark,field:'starred',version:1})).status,200);
  assert.equal((await call(path,{...mark,field:'read',version:2})).status,200);
  source=xml.replace('Issue 1','Updated');
  const refresh=await (await call(path,{version:3,action:'refresh',id})).json();
  const [article]=refresh.feed.entries;
  assert.ok(article.read && article.starred);
  assert.equal(article.title,'Updated');
  assert.equal((await call(path,{version:4,action:'move',id,folder:'News'})).status,200);
  assert.equal((await (await call(path)).json()).feeds[0].folder,'News');
  source=xml.replace('<item>',Array.from({length:40},(_,i)=>
    `<item><title>Story ${i}</title><link>/story-${i}</link></item>`).join('')+'<item>');
  for(const version of [5,6]) {
    const {feed}=await (await call(path,{version,action:'refresh',id})).json();
    assert.equal(feed.entries.length,31);
    assert.ok(feed.entries.some(entry=>entry.starred && entry.id===article.id));
    assert.ok(feed.entries.some(entry=>entry.title==='Story 0'));
    assert.ok(!feed.entries.some(entry=>entry.title==='Story 39'));
  }
  const foreign=path.replace(/workspaces\/[a-f0-9]+/,'workspaces/'+'a'.repeat(24));
  assert.equal((await call(foreign)).status,404);
  assert.equal((await call(foreign,{version:7,action:'remove',id})).status,404);
});

test('RSS publication needs a clean path and approval and follows listed live notes only',db,async t=>{
  const {publicOrigin:origin,call,workspace}=await account(t);
  const notes=[{path:'First.md',text:'---\ntitle: A & B\nsecret: hidden\nsummary: Red & blue\n---\nHello'},
    {path:'Quiet.md',text:'unlisted'}, {path:'Private.md',text:'private'}];
  const {id}=await (await call(workspace+'/vaults',{name:'Test',notes},'POST')).json();
  const path=workspace+'/vaults/'+id;
  const vault=await (await call(path)).json();
  const included=vault.notes.slice(0,2).map(n=>n.id);
  const settings={...vault.settings,design:{metadata:true,rss:true},included,unlisted:[included[1]]};
  const url=new URL('/s/my-site/rss.xml',origin);
  const patch=(revision,action,settings)=>call(path,{revision,action,settings});
  assert.equal((await patch(1,'preview',settings)).status,400);
  settings.slug='my-site';
  assert.equal((await patch(1,'preview',settings)).status,200);
  assert.equal((await fetch(url)).status,404);
  assert.equal((await patch(2,'publish')).status,200);
  const result=await fetch(url);
  assert.match(result.headers.get('content-type'),/^application\/rss\+xml/);
  const live=await result.text();
  assert.doesNotMatch(live,/hidden|unlisted|private|Quiet/i);
  const {entries}=parseFeed(live,url);
  assert.equal(entries.length,1);
  assert.equal(entries[0].title,'A & B');
  assert.equal(entries[0].summary,'Red & blue');
  assert.equal(entries[0].url,`${origin}/s/my-site/n/${included[0]}`);
  assert.ok(entries[0].date);
  assert.equal((await patch(3,'preview',{...settings,unlisted:[]})).status,200);
  assert.equal(await (await fetch(url)).text(),live);
  assert.equal((await patch(4,'publish')).status,200);
  const updated=parseFeed(await (await fetch(url)).text(),url).entries;
  assert.equal(updated.length,2);
  assert.equal(updated.find(n=>n.url===entries[0].url).date,entries[0].date);
  assert.equal((await patch(5,'preview',{...settings,design:{rss:false}})).status,200);
  assert.equal((await patch(6,'publish')).status,200);
  assert.equal((await fetch(url)).status,404);
  assert.equal((await patch(7,'preview',settings)).status,200);
  assert.equal((await patch(8,'publish')).status,200);
  assert.equal((await patch(9,'unpublish')).status,200);
  assert.equal((await fetch(url)).status,404);
});
