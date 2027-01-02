import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { changeInbox } from '../api/dist/feedInbox.js';
import { publicChoices } from '../api/dist/authorReader.js';
import { parseFeed } from '../api/dist/feedSource.js';

const owner=()=>randomBytes(12).toString('hex');
export async function exerciseInbox(catalog) {
  const first=owner(),other=owner();
  const {id}=await catalog.create(first,'Research');
  const {id:second}=await catalog.create(other,'Research');
  assert.equal(await catalog.open(other,id),null);
  const {inbox}=await catalog.open(first,id);
  const separate=(await catalog.open(other,second)).inbox;
  const empty={version:0,feeds:[]};
  assert.deepEqual(await inbox.read(),empty);
  const url='https://journal.example.org/rss';
  const add={action:'add',url,folder:'Private reading',version:0};
  let title='Paper',loads=0;
  const load=async target=>{
    loads++;
    return {url:target.href,...parseFeed(`<rss><channel><title>Research</title>
      <item><title>${title}</title><link>/paper</link><guid>stable</guid></item>
      <item><title>Hidden</title><link>/article?key=private</link></item></channel></rss>`,target)};
  };
  const run=(body,loader=load)=>changeInbox(inbox,body,loader);
  assert.equal((await run({...add,workspace:second})).status,400);
  assert.equal((await run({...add,url:'https://localhost/rss'})).status,422);
  assert.equal(loads,0);
  // Force a competing insert while the first download is in progress.
  assert.equal((await run(add,async target=>{
    assert.equal((await run(add)).status,200);
    return load(target);
  })).status,409);
  const [feed]=(await inbox.read()).feeds;
  assert.equal((await run({...add,version:1})).status,400);
  const mark={action:'mark',id:feed.id,article:feed.entries[0].id,field:'starred',value:true,version:1};
  const refresh={action:'refresh',id:feed.id,version:1};
  title='Revised';
  assert.equal((await run(refresh,async target=>{
    assert.equal((await run(mark)).status,200);
    return load(target);
  })).status,409);
  const calls=loads;
  assert.equal((await run(refresh)).status,409);
  assert.equal(loads,calls);
  assert.equal((await run({...mark,version:2,field:'read'})).status,200);
  const frozen=publicChoices(await inbox.read());
  assert.equal(frozen[0].entries[0].title,'Paper');
  assert.equal((await run({...refresh,version:3})).status,200);
  assert.equal((await run({...add,url:url+'?key=personal',version:4})).status,200);
  const saved=await (await catalog.open(first,id)).inbox.read();
  assert.equal(saved.feeds.length,2);
  const article=saved.feeds[0].entries[0];
  assert.ok(article.read && article.starred);
  assert.equal(article.received,feed.entries[0].received);
  assert.deepEqual(publicChoices(saved),[{url,title:'Research',
    entries:[{title:'Revised',url:'https://journal.example.org/paper',summary:'',date:''}]}]);
  assert.equal(frozen[0].entries[0].title,'Paper');
  assert.deepEqual(await separate.read(),empty);
  assert.equal((await run({action:'move',id:feed.id,folder:'Saved',version:5})).status,200);
  for(const [i,item] of saved.feeds.entries()) {
    assert.equal((await run({action:'remove',id:item.id,version:6+i})).status,200);
  }
  assert.deepEqual(await inbox.read(),{version:8,feeds:[]});
  assert.equal((await run(add)).status,409);
}
