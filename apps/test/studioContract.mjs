import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { newVault } from '../api/dist/catalog.js';
import { publicChoices } from '../api/dist/authorReader.js';
import { changeInbox } from '../api/dist/feedInbox.js';
import { parseFeed } from '../api/dist/feedSource.js';
import { planAttachment } from '../api/dist/mediaDraft.js';
import { changeNote } from '../api/dist/noteDraft.js';
import { studio } from '../api/dist/studioDraft.js';
import { limits,mediaWorkspace } from './mediaContract.mjs';

export async function exerciseStudio(catalog,sites,media,editor,notes) {
  const {workspace,key,seed,owner}=await mediaWorkspace(catalog);
  const {vaultId}=key;
  const review=studio(sites);
  const act=(revision,action,fields={})=>review.change(workspace,vaultId,{revision,action,...fields},200);
  const check=async(status,...args)=>{
    const result=await act(...args);
    assert.equal(result.status,status,result.body.error);
    return result.body;
  };
  const slug='journal-'+randomBytes(4).toString('hex'),id=seed.notes[0].id;
  const url='https://journal.example.org/feed.xml';
  const load=async base=>({url:base.href,...parseFeed(`<rss><channel><title>Journal</title>
    <item><title>Reviewed</title><link>/one</link></item></channel></rss>`,base)});
  const {inbox}=workspace;
  const added=await changeInbox(inbox,{version:0,action:'add',url,folder:'Secret folder'},load);
  const sources=publicChoices(await inbox.read());
  const initial={...seed.settings,included:[id],slug,authorReader:{title:'Reading',sources},design:{rss:true}};
  await check(409,1,'preview',{settings:{...initial,authorReader:{title:'Reading',sources:[{...sources[0],title:'Injected'}]}}});
  await check(400,1,'publish');
  await check(400,1,'preview',{settings:initial,live:{}});
  await check(200,1,'saveStudio',{settings:initial});
  assert.equal((await review.preview(key,'2')).status,200);
  await check(400,2,'publish');
  await check(200,2,'preview',{settings:initial});
  assert.equal(await sites.addressTaken(slug),false);
  assert.equal(await sites.live(key),null);
  const {file}=planAttachment(await media.readMedia(key),{name:'diagram.png',revision:3},50,'store-private',limits);
  const uploads=media.uploads(owner),lease=await uploads.acquire();
  assert.ok(await media.attach(key,3,file,lease));
  await uploads.release(lease.token);
  assert.equal((await review.preview(key,'3')).status,409);
  await check(400,4,'publish');
  const settings={...initial,mediaIds:[file.id],design:{rss:true,coverId:file.id}};
  const {preview}=await check(200,4,'preview',{settings});
  assert.doesNotMatch(JSON.stringify(preview),/store-private|Secret folder|backend|starred|received/);
  assert.equal(preview.rssPath,`/s/${slug}/rss.xml`);
  assert.equal(preview.media.length,1);
  assert.equal((await changeInbox(inbox,{action:'remove',version:1,id:added.body.feed.id},load)).status,200);
  assert.equal(await notes.favorite(key,id,true),true);
  await check(200,5,'publish');
  assert.deepEqual(await sites.live(key),preview);
  assert.equal(await sites.addressTaken(slug),true);
  const first=(await sites.readStudio(key)).listedSince[id];
  const [item]=await workspace.listVaults(true);
  assert.deepEqual(item.publishedIds,[id]);
  assert.equal(item.publicSlug,slug);
  assert.ok(item.publishedAt instanceof Date);
  assert.deepEqual((await editor.openVault(key)).livePaths,['Article.md','Media/diagram.png']);
  assert.equal(await media.detach(key,await media.readMedia(key),file),false);
  const other={...key,workspaceId:randomBytes(12).toString('hex')};
  assert.equal(await sites.live(other),null);
  assert.equal(await sites.readStudio(other),null);
  await check(409,6,'preview',{settings:{...settings,slug:'changed'}});
  await check(200,6,'preview',{settings});
  assert.equal((await changeNote(notes,key,{action:'edit',revision:7,id,
    note:{path:'Article.md',text:'---\nprivate: concealed\n---\nNew article'}})).status,200);
  await check(409,7,'publish');
  await check(400,8,'publish');
  assert.deepEqual(await sites.live(key),preview);
  const updated=await check(200,8,'preview',{settings:initial});
  assert.equal(updated.preview.notes[0].text,'New article');
  await check(200,9,'publish');
  assert.deepEqual(await sites.live(key),updated.preview);
  assert.deepEqual((await sites.readStudio(key)).listedSince[id],first);
  const [archive]=await sites.history(key);
  assert.equal(archive.revision,9);
  assert.equal(archive.media,1);
  assert.deepEqual(await sites.history(other),[]);
  assert.equal(await sites.archived(other,9),null);
  await check(400,10,'publish',{deployment:9});
  assert.deepEqual((await check(200,10,'reviewDeployment',{deployment:9})).preview,preview);
  await check(409,11,'publish');
  assert.deepEqual((await review.preview(key,'11')).body,preview);
  await check(200,11,'publish',{deployment:9});
  assert.deepEqual(await sites.live(key),preview);
  assert.equal((await editor.openVault(key)).notes[0].text.includes('New article'),true);
  await check(200,12,'unpublish');
  assert.equal(await sites.live(key),null);
  assert.equal(await sites.addressTaken(slug),true);
  assert.ok(await media.detach(key,await media.readMedia(key),file));
  await check(409,14,'reviewDeployment',{deployment:9});
  for(let revision=14;revision<26;revision+=2) {
    await check(200,revision,'preview',{settings:initial});
    await check(200,revision+1,'publish');
  }
  assert.deepEqual((await sites.history(key)).map(d=>d.revision),[25,23,21,19,17]);
  assert.equal(await sites.archived(key,9),null);
  const contender=newVault({name:'Other',notes:[{path:'Other.md',text:'Different'}]});
  const second=await workspace.createVault(contender);
  const attempt=await review.change(workspace,second,{revision:1,action:'preview',
    settings:{...contender.settings,included:[contender.notes[0].id],slug}},200);
  assert.equal(attempt.status,409);

  // Both previews may use the same unclaimed address. Only the first
  // successful publication may reserve it, including across workspaces.
  const otherVault=await mediaWorkspace(catalog);
  const candidates=[{workspace,key:{...key,vaultId:second},seed:contender},otherVault];
  const address=slug+'-race';
  for(const {workspace,key,seed} of candidates) {
    const settings={...seed.settings,included:[seed.notes[0].id],slug:address};
    const result=await review.change(workspace,key.vaultId,{revision:1,action:'preview',settings},200);
    assert.equal(result.status,200,result.body.error);
  }
  const attempts=await Promise.all(candidates.map(({workspace,key})=>review.change(workspace,key.vaultId,
    {revision:2,action:'publish'},200)));
  assert.deepEqual(attempts.map(a=>a.status).sort(),[200,409]);
  for(const [index,{key,seed}] of candidates.entries()) {
    const won=attempts[index].status===200;
    assert.equal((await sites.readStudio(key)).revision,won?3:2);
    assert.equal((await sites.live(key))?.notes[0].id,won?seed.notes[0].id:undefined);
    assert.deepEqual(await sites.history(key),[]);
  }
}

export async function largeSite(catalog,store) {
  const owner=randomBytes(12).toString('hex');
  const {id}=await catalog.create(owner,'Large site');
  const workspace=await catalog.open(owner,id);
  const seed=newVault({name:'Large',notes:[...Array.from({length:3},(_,i)=>({
    path:`Part ${i}.md`,text:'a'.repeat(200000)+'🧭'})),{path:'Private.md',text:'unreviewed'}]});
  const vaultId=await workspace.createVault(seed);
  const key={workspaceId:id,vaultId};
  const review=studio(store);
  const settings={...seed.settings,included:seed.notes.slice(0,3).map(n=>n.id)};
  const change=(revision,action,extra={})=>review.change(workspace,vaultId,{revision,action,...extra},200);
  assert.equal((await change(1,'preview',{settings})).status,200);
  assert.equal((await change(2,'publish')).status,200);
  const site=await store.live(key);
  assert.equal(site.notes.length,3);
  assert.ok(site.notes.every(n=>n.text.endsWith('🧭') && n.text.length===200002));
  return {key,change,settings,site};
}
