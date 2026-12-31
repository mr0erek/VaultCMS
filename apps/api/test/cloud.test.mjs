import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { createServer, request as httpRequest } from 'node:http';
import { buffer } from 'node:stream/consumers';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { S3Client } from '@aws-sdk/client-s3';
import { API_PATH } from '../dist/app.js';
import { hashPassword } from '../dist/auth.js';
import { readConfig } from '../dist/config.js';
import { publicProperties, publicResources, publicSteps } from '../dist/publication.js';
import { organize } from '../dist/organize.js';
import { snapshot } from '../dist/vaults.js';
import { parse as parseYaml } from 'yaml';
import { bucketStore, configureStorage } from '../dist/storage.js';
import { retryRemovals, trackObject } from '../dist/uploads.js';
import { fixture, hasDatabase } from './fixture.mjs';
import { inkNote } from '../../test/ink.mjs';
import { zipSync } from 'fflate';
import { samsungArchive } from '../dist/samsungArchive.js';

const exec = promisify(execFile);
const databaseTest = { skip: hasDatabase ? false : 'Set TEST_MONGODB_URI to run integration tests' };

test('home recency and directory order are independent and use only listed paths',()=>{
  const notes=['First.md','Hidden.md','New.md','Private.md'].map(path=>({path,id:randomUUID(),text:''}));
  const vault={notes,settings:{title:'Test',theme:'dusk',included:notes.slice(0,3).map(n=>n.id),unlisted:[notes[1].id]},
    listedSince:{[notes[0].id]:new Date(0)},order:notes.map(n=>n.path)};
  const site=snapshot(vault);
  assert.deepEqual(site.order,['First.md','New.md']);
  assert.deepEqual(site.recentNotes,[notes[2].id,notes[0].id]);
  const media=[{name:'sample.png',path:'Artwork/sample.png',mime:'image/png',id:randomUUID(),size:85}];
  const path='Demo.canvas';
  const build=background=>publicResources([{path,text:JSON.stringify({nodes:[
    {type:'group',id:'group',background,x:0,y:0,width:300,height:300}
  ],edges:[]})}],[path],new Set(['Artwork/sample.png']),false,media);
  assert.equal(JSON.parse(build('sample.png')[0].text).nodes[0].background,'Artwork/sample.png');
  assert.throws(()=>build('Wrong/sample.png'),/Wrong\/sample.png/);
});

test('folder changes update supported Base filters and reject unsafe moves and linked rewrites',()=>{
  const board={path:'Roadmap.canvas',text:JSON.stringify({nodes:[{type:'file',file:'Walks/A.md'}],edges:[]})};
  const base={path:'Index.base',text:`# keep this comment
filters:
  and:
    - file.folder == "Walks"
views:
  - type: list
    name: Walks
    filters: file.path == "Walks/A.md"`};
  const vault={notes:[{id:randomUUID(),path:'Walks/A.md',text:'[[B]]'}],resources:[board,base],
    settings:{included:[],resourcePaths:['Index.base'],design:{aliases:[{path:'Walks',label:'Travel',hidden:false}]}},
    revision:1,canvasDevices:[{path:board.path,expires:new Date(Date.now()+3600000)}]};
  const move={operation:'move',paths:['Walks'],name:'Journeys',destination:''};
  assert.match(organize(vault,move,new Date()),/Disconnect Obsidian/);
  for(const command of [{destination:'New',before:'missing'},{name:'../Private'},{destination:'walks/child'},{name:'Index.base'}])
    assert.equal(typeof organize(vault,{...move,...command},new Date()),'string');
  const {update}=organize({...vault,canvasDevices:[]},move,new Date());
  assert.equal(update.settings.design.aliases[0].path,'Journeys');
  assert.equal(JSON.parse(update.resources[0].text).nodes[0].file,'Journeys/A.md');
  const source=update.resources[1].text,doc=parseYaml(source);
  assert.match(source,/keep this comment/);
  assert.equal(doc.filters.and[0],'file.folder == "Journeys"');
  assert.equal(doc.views[0].filters,'file.path == "Journeys/A.md"');
  assert.equal(doc.views[0].name,'Walks');
  assert.equal(update.fileHistory.length,2);
});

test('Explorer moves preserve links, publication boundaries and Canvas history',databaseTest,async t=>{
  const {origin,collections}=await fixture(t);
  const headers={Origin:origin,'Content-Type':'application/json'};
  const call=(path,method='GET',body)=>fetch(origin+API_PATH+path,{method,headers,body:JSON.stringify(body)});
  const signup=await call('/auth/register','POST',{email:`${randomUUID()}@example.com`,password:randomUUID()});
  headers.Cookie=signup.headers.get('set-cookie').split(';')[0];
  const base=`/workspaces/${(await collections.workspaces.findOne({}))._id}/vaults`;
  const card={id:'img',type:'file',file:'shot.png',x:0,y:0,width:230,height:160};
  const text=JSON.stringify({nodes:[card],edges:[],plugin:'private-extension'});
  const {id}=await (await call(base,'POST',{name:'Organize',notes:[
    {path:'Read.md',text:'[[Git/Intro|Read]]\n![Example](Media/shot.png)\n`[[Git/Intro]]`'},
    {path:'Git/Intro.md',text:'[Back](../Read.md)'},{path:'Secrets/Only.md',text:'private'},
    {path:'Hidden/ByLink.md',text:'unlisted'}],resources:[{path:'Git/GIT.canvas',text}]})).json();
  const path=`${base}/${id}`,site=`/sites/${id}`;
  const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64');
  const upload=await fetch(`${origin}${API_PATH}${path}/media?name=shot.png&revision=1`,{
    method:'POST',headers:{...headers,'Content-Type':'application/octet-stream'},body:png});
  assert.equal(upload.status,201);
  const vault=await (await call(path)).json();
  let revision=vault.revision;
  const patch=async(body,status=200)=>{
    const res=await call(path,'PATCH',{revision,...body});
    const data=await res.json();
    assert.equal(res.status,status,data.error);
    if(res.ok)revision=data.revision;
    return data;
  };
  const organize=(operation,paths,destination='',extra={},status)=>patch({
    action:'organize',command:{operation,paths,destination,...extra}},status);
  const settings={...vault.settings,included:[0,1,3].map(i=>vault.notes[i].id),unlisted:[vault.notes[3].id],
    resourcePaths:['Git/GIT.canvas'],mediaIds:[],design:{featuredCanvas:'Git/GIT.canvas'}};
  assert.match((await patch({action:'preview',settings},400)).error,/GIT.canvas.*shot.png/);
  settings.mediaIds.push(vault.media[0].id);
  const {preview}=await patch({action:'preview',settings});
  assert.equal(JSON.parse(preview.resources[0].text).nodes[0].file,'Media/shot.png');
  assert.doesNotMatch(JSON.stringify(preview),/private-extension/);
  await patch({action:'publish'});
  const ownerView=await (await call(path)).json();
  assert.ok(ownerView.livePaths.includes('Git/GIT.canvas'));
  assert.deepEqual(ownerView.changedPaths,[]);
  await organize('move',['Git'],'Git',{},400);
  await organize('folder',[],'',{name:'Read.md'},400);
  await organize('move',['Git'],'',{name:'Docs'});
  await organize('move',['Read.md'],'',{before:'Docs'});
  const result=await organize('move',['Media/shot.png'],'Docs',{name:'diagram.png'});
  assert.equal(result.notes[1].id,vault.notes[1].id);
  assert.equal(result.notes[0].text,'[[Docs/Intro|Read]]\n![Example](Docs/diagram.png)\n`[[Git/Intro]]`');
  assert.equal(result.media[0].id,vault.media[0].id);
  assert.equal(result.settings.design.featuredCanvas,'Docs/GIT.canvas');
  assert.equal(JSON.parse(result.resources[0].text).nodes[0].file,'Docs/diagram.png');
  assert.equal(JSON.parse(result.resources[0].text).plugin,'private-extension');
  assert.equal((await collections.vaults.findOne({})).fileHistory[0].path,'Docs/GIT.canvas');
  assert.deepEqual(await (await call(site)).json(),preview);
  assert.match((await call(`${site}/media/${vault.media[0].id}`)).headers.get('content-disposition'),/shot.png/);
  await patch({action:'publish'},400);
  const reviewed=await patch({action:'preview',settings:result.settings});
  assert.deepEqual(reviewed.preview.order,['Read.md','Docs','Docs/GIT.canvas','Docs/Intro.md','Docs/diagram.png']);
  await organize('folder',[],'',{name:'Empty'});
  const copied=await organize('copy',['Read.md','Docs/GIT.canvas'],'Empty');
  assert.equal(copied.notes.length,5);
  assert.equal(copied.resources.length,2);
  assert.deepEqual(copied.settings.resourcePaths,['Docs/GIT.canvas']);
  const removed=await organize('trash',['Empty']);
  assert.equal(removed.trash[0].path,'Empty/Read.md');
  assert.equal(removed.resources.length,1);
  await patch({action:'organize',revision:2,command:{operation:'trash',paths:['Docs'],destination:''}},409);
});

test('existing vault import is atomic, private, revision checked and preserves history and device links',databaseTest,async t=>{
  const {origin,collections}=await fixture(t);
  const headers={Origin:origin,'Content-Type':'application/json'};
  const call=(path,method='GET',body)=>fetch(origin+API_PATH+path,{method,headers,body:JSON.stringify(body)});
  const signup=await call('/auth/register','POST',{email:`${randomUUID()}@example.com`,password:randomUUID()});
  headers.Cookie=signup.headers.get('set-cookie').split(';')[0];
  const base=`/workspaces/${(await collections.workspaces.findOne({}))._id}/vaults`;
  const {id}=await (await call(base,'POST',{name:'Garden',notes:[{path:'Map.md',text:'Before'},{path:'Keep.md',text:'Keep'}],
    resources:[{path:'Map.canvas',text:'{"nodes":[]}'},{path:'Keep.base',text:'views: []'}]})).json();
  const path=`${base}/${id}`;
  const vault=await (await call(path)).json(),note=vault.notes[0];
  const patch=body=>call(path,'PATCH',body);
  const settings={...vault.settings,included:[note.id]};
  assert.equal((await patch({action:'preview',revision:1,settings})).status,200);
  assert.equal((await patch({action:'publish',revision:2})).status,200);
  assert.equal((await patch({action:'preview',revision:3,settings})).status,200);
  await collections.vaults.updateOne({},{ $set:{canvasDevices:[{path:'Map.canvas',expires:new Date(Date.now()+3600000)}],favoriteIds:[note.id]} });
  const incoming={action:'import',revision:4,notes:[{path:'map.md',text:'After'},{path:'New.md',text:'New'}],
    resources:[{path:'Map.canvas',text:'{"nodes":[],"custom":1}'}],replace:['Map.md','Map.canvas'],shared:['Map.canvas']};
  for(const override of [{replace:[]},{shared:[]},{notes:[{path:'session-private.md',text:'private'}]},
    {notes:[{path:'Keep.base/note.md',text:'conflict'}]},{notes:[{path:'_Site.md',text:'private'}]}])
    assert.equal((await patch({...incoming,...override})).status,400);
  assert.equal((await call(`${path}/preview/4`)).status,200);
  assert.equal((await patch(incoming)).status,200);
  assert.equal((await patch(incoming)).status,409);
  assert.equal((await call(`${path}/preview/4`)).status,409);
  assert.equal((await patch({action:'publish',revision:5})).status,400);
  const next=await (await call(path)).json();
  assert.deepEqual(next.notes[0],{...note,text:'After'});
  assert.deepEqual(next.notes[1],vault.notes[1]);
  assert.deepEqual(next.resources[1],vault.resources[1]);
  assert.deepEqual(next.settings.included,[note.id]);
  assert.deepEqual(next.favoriteIds,[note.id]);
  assert.deepEqual(next.sharedPaths,['Map.canvas']);
  const stored=await collections.vaults.findOne({});
  assert.equal(stored.history[0].text,'Before');
  assert.equal(stored.fileHistory[0].text,'{"nodes":[]}');
  assert.deepEqual(stored.live.notes,[note]);
});

test('reader metadata and resources only include supported public fields', () => {
  const approved = new Set(['Map.canvas', 'Trail.md', 'Table.base']);
  const properties = publicProperties({
    secret: 'private', writeup_canvas: 'Private.canvas', prerequisites: ['[[Trail]]', 'Secret.md'],
    relationships: [{ note: 'Trail.md', type: 'evidence', why: 'Map', key: 'private' }, { note: 'Secret.md', type: 'related' }],
  }, approved);
  assert.doesNotMatch(JSON.stringify(properties), /private|secret/i);
  assert.equal(properties.relationships[0].type, 'evidence');
  assert.equal(properties.prerequisites[0].note, 'Trail.md');
  const table = text => publicResources([{ path: 'Table.base', text }], ['Table.base'], approved);
  const [view] = table('filters: { and: [title] }\nviews: [{type: table, secret: private}]');
  assert.deepEqual(JSON.parse(view.text), { filters: { and: ['title'] }, views: [{ type: 'table' }] });
  assert.throws(() => table('views: [null]'));
  assert.throws(() => table('formulas: { formula: 2 }\nviews: [{type: list}]'));
  const canvas = fields => publicResources([{ path: 'Map.canvas', text: JSON.stringify({
    nodes: [{ id: 'item', width: 10, height: 10, x: 0, y: 0, ...fields }],
  }) }], ['Map.canvas'], approved);
  assert.throws(() => canvas({ type: 'link', url: 'https://name:password@example.com' }));
  assert.throws(() => canvas({ type: 'file', file: 'Secret.md' }));
  assert.throws(() => canvas({ type: 'group', background: 'Private.png' }));
  assert.doesNotMatch(canvas({ type:'text', text:'Visible', architecture:{owner:'private'}, locked:true })[0].text,/private|locked/);
  assert.doesNotMatch(canvas({ type: 'file', file: 'Trail.md', plugin: 'private' })[0].text, /private/);
  const lesson = { path: 'Map.canvas', text: JSON.stringify({
    nodes: ['a','b','c'].map(id => ({ id, type: 'text', text: id, width: 10, height: 10, x: 0, y: 0,
      lessonTitle: 'Optional lesson', lessonQuestion: 'Q', lessonAnswer: 'A', privateKey: 'hidden' })),
    edges: [{ id: 'e', fromNode: 'a', toNode: 'b', lessonBranch: 'Choice' }],
  }) };
  assert.doesNotMatch(publicResources([lesson], [lesson.path], approved)[0].text, /lesson|Choice|hidden/);
  assert.match(publicResources([lesson], [lesson.path], approved, true)[0].text, /Choice/);
  assert.doesNotMatch(publicResources([lesson], [lesson.path], approved, true)[0].text, /hidden/);
  const both=publicResources([lesson,{...lesson,path:'Quiet.canvas'}],[lesson.path,'Quiet.canvas'],approved,new Set([lesson.path]));
  assert.match(both[0].text,/Optional lesson/);
  assert.doesNotMatch(both[1].text,/lesson|Choice|hidden/);
  const sources=new Map([['Table.base',false],['pdf',true]]);
  const order=[{node:'c',evidence:{source:'pdf',label:'Reference',page:2}},
    {node:'a',evidence:{source:'Table.base',label:'Results'}},{node:'b',evidence:{source:'secret',label:'Hidden'}}];
  assert.deepEqual(publicSteps(order,both[0],sources),[order[0],order[1],{node:'b'}]);
  assert.throws(()=>publicSteps(order.slice(1),both[0],sources));
  assert.throws(()=>publicSteps([...order].reverse(),both[0],sources));
  assert.throws(()=>publicSteps(order,both[0],new Map([['pdf',false]])));
  const invalid = JSON.parse(lesson.text);
  invalid.edges.push({ id: 'nested', fromNode: 'b', toNode: 'c', lessonBranch: 'Nested' });
  assert.throws(() => publicResources([{ ...lesson, text: JSON.stringify(invalid) }], [lesson.path], approved, true));
});

test('Samsung originals reject malformed archives and cannot be explicitly published', databaseTest, async t => {
  const files = {'note.note':new Uint8Array(80),'a.page':new Uint8Array(120)};
  for (const extra of ['../bad','A.page','nested/note.note','__proto__/entry']) {
    await assert.rejects(samsungArchive(new Blob([zipSync({...files,[extra]:new Uint8Array(90)})])));
  }
  const { origin, collections }=await fixture(t);
  const headers = { Origin:origin, 'Content-Type':'application/json' };
  const call=(path,method,body)=>fetch(origin+API_PATH+path,{method,headers,body:JSON.stringify(body)});
  const res=await call('/auth/register','POST',{email:`${randomUUID()}@example.com`,password:randomUUID()});
  headers.Cookie=res.headers.get('set-cookie').split(';')[0];
  const workspace=await collections.workspaces.findOne({});
  const base=`/workspaces/${workspace._id}/vaults`;
  const {id}=await (await call(base,'POST',{name:'Ink',notes:[{path:'Start.md',text:'Hello'}]})).json();
  const path=`${base}/${id}`;
  const bytes=inkNote();
  const uploaded=await fetch(`${origin}${API_PATH}${path}/media?name=ink.sdocx&revision=1`,{
    method:'POST',headers:{...headers,'Content-Type':'application/octet-stream'},body:bytes,
  });
  assert.equal(uploaded.status,201);
  const {file}=await uploaded.json();
  const original=await call(`${path}/media/${file.id}`,'GET');
  assert.match(original.headers.get('content-disposition'),/^attachment/);
  assert.deepEqual(Buffer.from(await original.arrayBuffer()),bytes);
  const vault=await (await call(path,'GET')).json();
  const settings={theme:'dusk',title:'Ink',included:[vault.notes[0].id],mediaIds:[file.id]};
  assert.equal((await call(path,'PATCH',{action:'preview',revision:2,settings})).status,400);
  assert.equal((await fetch(`${origin}${API_PATH}/sites/${id}/media/${file.id}`)).status,404);
});

test('upload staging enforces scanner decisions, shared quotas and cleanup without deleting referenced files', databaseTest, async t => {
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64');
  let verdict = false;
  let staged;
  const { origin, collections, mediaRoot } = await fixture(t, { accountMediaBytes: png.length, scan: async source => {
    staged = source;
    assert.deepEqual(await readFile(source), png);
    if (verdict === undefined) throw Error('Offline');
    return verdict;
  } });
  const url = origin + API_PATH;
  const headers = { Origin: origin, 'Content-Type': 'application/json' };
  const post = (endpoint, body) => fetch(url + endpoint, { method: 'POST', headers, body: JSON.stringify(body) });
  const auth = await post('/auth/register', { email: 'scanning@example.com', password: randomUUID() });
  headers.Cookie = auth.headers.get('set-cookie').split(';')[0];
  const workspace = await collections.workspaces.findOne({});
  const base = `/workspaces/${workspace._id}/vaults`;
  const create = async name => (await (await post(base, { name, notes: [] })).json()).id;
  const first = await create('First');
  const second = await create('Second');
  const upload = id => fetch(`${url}${base}/${id}/media?name=example.png&revision=1`, {
    method: 'POST', headers: { ...headers, 'Content-Type': 'application/octet-stream' }, body: png,
  });
  assert.equal((await upload(first)).status, 422);
  await assert.rejects(readFile(staged), { code: 'ENOENT' });
  verdict = undefined;
  assert.equal((await upload(first)).status, 503);
  verdict = true;
  await collections.uploads.insertOne({ _id: workspace.ownerId, lease: 'another-writer', expires: new Date(Date.now() + 60000) });
  assert.equal((await upload(first)).status, 429);
  await collections.uploads.deleteMany({});
  const result = await upload(first);
  assert.equal(result.status, 201);
  const { file } = await result.json();
  assert.equal((await upload(second)).status, 413);
  assert.equal(await collections.uploads.countDocuments(), 0);
  const vault = await collections.vaults.findOne({ name: 'First' });
  await trackObject(collections, vault._id, file.id, 'local');
  await trackObject(collections, vault._id, 'abandoned', 'local');
  await collections.removals.updateMany({}, { $set: { retryAt: new Date(0) } });
  const removed = [];
  await retryRemovals(collections, { local: { remove: async key => removed.push(key) } });
  assert.deepEqual(removed, [`vaultcms/${first}/abandoned`]);
  assert.deepEqual(await readFile(path.join(mediaRoot, 'vaultcms', first, file.id)), png);
  assert.equal(await collections.removals.countDocuments(), 0);
});

test('production registration is opt-in and invalid configuration is rejected', () => {
  const env = { MONGODB_URI: 'mongodb://localhost', SESSION_SECRET: randomUUID() };
  assert.equal(readConfig(env).registrationOpen, true);
  const production = { ...env, NODE_ENV: 'production', APP_ORIGIN: 'https://app.example.com' };
  assert.equal(readConfig(production).registrationOpen, false);
  assert.throws(() => readConfig({ ...production, REGISTRATION: 'open' }), /SMTP/);
  assert.equal(readConfig({ ...production, REGISTRATION: 'open', SMTP_HOST: 'example.com', SMTP_FROM: 'server@example.com',
    SMTP_USER: 'test', SMTP_PASSWORD: randomUUID() }).registrationOpen, true);
  assert.equal(readConfig({ ...env, REGISTRATION: 'closed' }).registrationOpen, false);
  assert.throws(() => readConfig({ ...env, REGISTRATION: 'unknown' }), /REGISTRATION/);
  assert.throws(() => readConfig({ ...env, NODE_ENV: 'prod' }), /NODE_ENV/);
  assert.throws(() => readConfig({ ...production, APP_ORIGIN: 'http://app.example.com' }), /HTTPS/);
  assert.throws(() => readConfig({ ...production, PUBLIC_ORIGIN: 'https://app.example.com:444' }), /PUBLIC_ORIGIN/);
  assert.throws(() => readConfig({ ...production, PUBLIC_ORIGIN: 'https://sites.example.net/other' }), /PUBLIC_ORIGIN/);
  assert.equal(readConfig({ ...production, PUBLIC_ORIGIN: 'https://sites.example.net/' }).publicOrigin, 'https://sites.example.net');
});

test('Studio presets are private, revision checked and independent of live content and publication approval',databaseTest,async t=>{
  const {origin}=await fixture(t);
  const call=(cookie,path,body,method=body?'POST':'GET')=>fetch(origin+API_PATH+path,{
    method,headers:{Origin:origin,'Content-Type':'application/json',...(cookie && {Cookie:cookie})},body:JSON.stringify(body),
  });
  const signup=async()=>{
    const response=await call('','/auth/register',{email:`${randomUUID()}@example.org`,password:randomUUID()});
    return response.headers.get('set-cookie').split(';')[0];
  };
  const owner=await signup(),visitor=await signup();
  const workspace=(await (await call(owner,'/workspaces')).json()).workspaces[0];
  const base=`/workspaces/${workspace.id}/vaults`;
  const {id}=await (await call(owner,base,{name:'Library',notes:[
    {path:'Guides/Start.md',text:'---\ntags: [private-tag]\n---\n# First\n\n#river'},
    {path:'Other/Unlisted.md',text:'Secret body #unlisted'},{path:'Private/Hidden.md',text:'Excluded content #never'},
  ],resources:['Guided.canvas','Restricted.canvas'].map(path=>({path,text:JSON.stringify({
    nodes:[{id:'first',type:'text',text:'Start',x:0,y:0,width:160,height:120,lessonTitle:'Lesson'}],edges:[],
  })}))})).json();
  const path=`${base}/${id}`,url=path+'/presets';
  const vault=await (await call(owner,path)).json();
  const [first,second]=vault.notes;
  const blocks=[
    {kind:'folder',target:'Guides'},{kind:'tag',target:'river'},{kind:'folder',target:'Other'},
    {kind:'tag',target:'unlisted'},{kind:'tag',target:'private-tag'},{kind:'folder',target:'Private'},
    {kind:'pdf',target:randomUUID()},{kind:'button',target:'https://hidden.example.org'},
  ].map((b,i)=>({...b,key:`block${i+1}`,label:`Label ${i+1}`}));
  const shortcuts=[
    {kind:'folder',target:'Guides'},{kind:'tag',target:'river'},{kind:'folder',target:'Other'},
    {kind:'tag',target:'unlisted'},{kind:'resource',target:'Private.canvas'},{kind:'media',target:randomUUID()},
  ].map((item,i)=>({...item,label:`Shortcut ${i+1}`,position:'header',group:'Unused group'}));
  const boards=vault.resources.map(({path},index)=>({path,title:'',summary:'',guide:index?'cards':'inherit',
    steps:[{node:'first',evidence:{source:index?first.id:second.id,label:'Omit evidence'}}]}));
  const settings={...vault.settings,slug:'library',included:[first.id,second.id],unlisted:[second.id],resourcePaths:boards.map(b=>b.path),
    visibilityRules:[{path:'Private',state:'private'}],design:{metadata:false,discovery:'noindex',lessons:true,walkthrough:true,boards,
      sections:['hero',...blocks.slice(0,7).map(b=>b.key)],homeBlocks:blocks,menuMode:'hybrid',shortcuts}};
  const review=config=>call(owner,path,{revision:1,action:'preview',settings:config},'PATCH');
  for(const target of ['javascript:alert(1)','https://name:pass@example.org']) {
    const bad={...settings,design:{homeBlocks:[{...blocks[7],target}]}};
    assert.equal((await review(bad)).status,400);
  }
  const preview=(await (await review(settings)).json()).preview;
  assert.deepEqual(preview.design.homeBlocks,blocks.slice(0,2));
  assert.deepEqual(preview.design.shortcuts,shortcuts.slice(0,2).map(({group,...item})=>item));
  assert.deepEqual(preview.design.boards[0].steps,[{node:'first'}]);
  assert.equal(preview.design.boards[1].steps,undefined);
  assert.doesNotMatch(JSON.stringify(preview),/Omit evidence/);
  assert.doesNotMatch(JSON.stringify(preview),/private-tag|hidden\.example|Label [3-8]|Excluded content/);
  const save={action:'save',revision:2,version:0,name:'My private layout'};
  for(const [cookie,status] of [['',401],[visitor,404]]) {
    assert.equal((await call(cookie,url)).status,status);
    assert.equal((await call(cookie,url,save)).status,status);
  }
  assert.deepEqual(await (await call(owner,url)).json(),{version:0,entries:[]});
  assert.equal((await call(owner,url,{...save,revision:1})).status,409);
  assert.equal((await call(owner,url,{...save,settings:{title:'Arbitrary settings'}})).status,400);
  assert.equal((await call(owner,url,{...save,settings:{text:'x'.repeat(2048)}})).status,413);
  const writes=await Promise.all([call(owner,url,save),call(owner,url,save)]);
  assert.deepEqual(writes.map(r=>r.status).sort(),[200,409]);
  const result=await (await call(owner,url)).json();
  const [preset]=result.entries;
  assert.equal(result.version,1);
  assert.equal(preset.settings.slug,undefined);
  assert.equal(preset.settings.design.boards,undefined);
  assert.deepEqual(preset.settings.visibilityRules,settings.visibilityRules);
  assert.deepEqual(preset.settings.design.homeBlocks,blocks);
  assert.doesNotMatch(JSON.stringify(result),/Secret body|Excluded content|discovery|lessons|metadata/);
  assert.equal((await call(owner,url,{...save,version:1,name:' MY PRIVATE LAYOUT '})).status,400);
  assert.equal((await call(owner,path,{revision:2,action:'publish'},'PATCH')).status,200);
  const live=await (await call('',`/sites/${id}`)).json();
  assert.deepEqual(live,preview);
  assert.doesNotMatch(JSON.stringify(live),/My private layout|visibilityRules/);
  const change=(action,version,extra={})=>call(owner,url,{action,version,id:preset.id,...extra});
  assert.equal((await change('update',1,{revision:2})).status,409);
  assert.equal((await change('update',1,{revision:3})).status,200);
  assert.equal((await change('rename',2,{name:'Renamed'})).status,200);
  assert.equal((await change('delete',2)).status,409);
  assert.deepEqual(await (await change('delete',3)).json(),{entries:[],version:4});
  assert.equal((await (await call(owner,path)).json()).revision,3);
  assert.deepEqual(await (await call('',`/sites/${id}`)).json(),live);
});

test('Studio autosaves stay private, expire approval and reserve a clean path only on publication',databaseTest,async t=>{
  const {origin,collections}=await fixture(t);
  const headers={Origin:origin,'Content-Type':'application/json'};
  const call=(path,method='GET',body)=>fetch(origin+API_PATH+path,{method,headers,body:JSON.stringify(body)});
  const signup=await call('/auth/register','POST',{email:`${randomUUID()}@example.com`,password:randomUUID()});
  headers.Cookie=signup.headers.get('set-cookie').split(';')[0];
  const base=`/workspaces/${(await collections.workspaces.findOne({}))._id}/vaults`;
  const create=async name=>{
    const {id}=await (await call(base,'POST',{name,notes:[{path:'Page.md',text:'Shared'},{path:'Other.md',text:'Private'}]})).json();
    return (await call(`${base}/${id}`)).json();
  };
  const vault=await create('First');
  const path=`${base}/${vault.id}`;
  const patch=(revision,action,settings)=>call(path,'PATCH',{revision,action,settings});
  const address=origin+'/s/first-site';
  const draft={...vault.settings,slug:'first-site',title:'A <guide> & "more" $&'};
  assert.equal((await patch(1,'saveStudio',draft)).status,200);
  assert.deepEqual((await (await call(path)).json()).settings,draft);
  assert.equal((await call(`${path}/preview/2`)).status,409);
  const settings={...draft,included:[vault.notes[0].id],visibilityRules:[{path:'/',state:'published'},{path:'Private Folder',state:'private'}]};
  const shortcut={note:vault.notes[1].id,label:'Private link',position:'sidebar'};
  const project={id:'project-draft',title:'Private project',enabled:false,type:'',status:'',tags:[],sections:[],summary:'',links:[]};
  for (const invalid of [
    {slug:'trails/other'}, {unlisted:[vault.notes[1].id]},
    {visibilityRules:[{path:'../private',state:'published'}]},
    {visibilityRules:[{path:'Guide',state:'published'},{path:'Guide',state:'private'}]},
    {unlistedResources:['Private.base']},{unlistedMedia:[randomUUID()]},
    {design:{projects:[{...project,enabled:true,note:vault.notes[1].id}]}},
    {design:{projects:[{...project,enabled:true,board:'Private.canvas'}]}},
    {design:{projects:[{...project,links:[{label:'Test',url:'javascript:alert(1)'}]}]}},
    {design:{customBlocks:[{key:'markdown2',label:'',text:''},{key:'markdown2',label:'',text:''}]}},
    {design:{menuMode:'hybrid',shortcuts:[shortcut]}},
    {design:{links:[{label:'Unsafe',position:'footer',url:'https://name:pass@example.org'}]}},
    {design:{faviconId:randomUUID()}},
  ]) assert.equal((await patch(2,'preview',{...settings,...invalid})).status,400);
  assert.equal((await patch(2,'preview',settings)).status,200);
  assert.equal((await patch(3,'saveStudio',settings)).status,200);
  assert.equal((await patch(3,'saveStudio',draft)).status,409);
  assert.equal((await call(`${path}/preview/3`)).status,409);
  assert.equal((await call(`${path}/preview/4`)).status,200);
  assert.equal((await fetch(origin+API_PATH+path+'/preview/4')).status,401);
  assert.equal((await patch(4,'publish')).status,400);
  assert.equal((await fetch(address)).status,404);
  const reviewed=await patch(4,'preview',{...settings,design:{menuMode:'automatic',shortcuts:[shortcut],
    aliases:[{path:'Other.md',label:'Private label',hidden:false},{path:'Page.md',label:'Private hidden',hidden:true}],
    projects:[project,{...project,id:'project-main',title:'Main project',enabled:true,sections:[['','Private text']]}],
    boards:[{path:'Private.canvas',title:'Private title',summary:'Private description',guide:'inherit'}],
    customBlocks:[{key:'markdown2',label:'Unused',text:'Private paragraph'}],
    customBlock:{label:'Unused',text:'Private Markdown'}}});
  assert.equal(reviewed.status,200);
  const preview=(await reviewed.json()).preview;
  assert.doesNotMatch(JSON.stringify(preview),/Private|Other\.md|visibilityRules/);
  assert.equal(preview.design.projects[0].title,'Main project');
  assert.equal(preview.notes.length,1);
  const other=await create('Second');
  const claim=()=>call(`${base}/${other.id}`,'PATCH',{revision:1,action:'preview',settings:{...settings,included:[other.notes[0].id]}});
  assert.equal((await patch(5,'publish')).status,200);
  assert.equal((await claim()).status,409);
  const html=await (await fetch(address)).text();
  assert.ok(html.includes('<title>A &lt;guide&gt; &amp; &quot;more&quot; $&amp;</title>'));
  assert.doesNotMatch(html,/Other\.md|<guide>/);
  assert.equal((await fetch(`${address}/n/${vault.notes[0].id}`)).status,200);
  assert.equal((await fetch(`${address}/n/${vault.notes[1].id}`)).status,404);
  assert.equal((await patch(6,'saveStudio',{...draft,title:'Private edit'})).status,200);
  assert.equal(await (await fetch(address)).text(),html);
  assert.equal((await (await fetch(`${origin}${API_PATH}/sites/${vault.id}`)).json()).title,draft.title);
  assert.equal((await patch(7,'unpublish')).status,200);
  assert.equal((await fetch(address)).status,404);
  assert.equal((await claim()).status,409);
});

test('dedicated public hostname only serves published snapshots and reader assets', databaseTest, async t => {
  const publicOrigin = 'https://sites.example.net';
  const { origin, collections } = await fixture(t, { publicOrigin, production: true });
  const live = { title: 'Public', theme: 'paper', notes: [], media: [] };
  const { insertedId } = await collections.vaults.insertOne({ live, publicSlug:'guides', notes: [{ text: 'private' }] });
  const host = new URL(publicOrigin).host;
  const call = (path, name = host, method = 'GET') => new Promise((resolve, reject) => {
    httpRequest(origin + path, { method, headers: { Host: name } }, async response => {
      resolve({ status: response.statusCode, headers: response.headers, text: (await buffer(response)).toString() });
    }).on('error', reject).end();
  });
  const site = `${API_PATH}/sites/${insertedId}`;
  const result = await call(site);
  assert.equal(result.status, 200);
  assert.deepEqual(JSON.parse(result.text), live);
  assert.equal(result.headers['set-cookie'], undefined);
  assert.equal(result.headers['cache-control'], 'no-store');
  for (const path of ['/', '/index.html', `${API_PATH}/auth/me`, `${API_PATH}/workspaces`, `${API_PATH}/ready`]) {
    assert.equal((await call(path)).status, 404);
  }
  assert.equal((await call(`${API_PATH}/auth/login`, host, 'POST')).status, 405);
  assert.equal((await call(site, 'unknown.example.com')).status, 421);
  assert.equal((await fetch(origin + site)).status, 404);
  const path = `/reader/index.html?site=${insertedId}`;
  const redirect = await fetch(origin + path, { redirect: 'manual' });
  assert.equal(redirect.headers.get('location'), publicOrigin + path);
  assert.equal((await fetch(origin+'/s/guides',{redirect:'manual'})).headers.get('location'),publicOrigin+'/s/guides');
  const clean=await call('/s/guides');
  assert.equal(clean.headers['set-cookie'],undefined);
  assert.ok(clean.text.includes(`<link rel="canonical" href="${publicOrigin}/s/guides">`));
  const map='/s/guides/sitemap.xml',feed='/s/guides/rss.xml';
  assert.equal((await call(feed)).status,404);
  assert.equal((await fetch(origin+feed,{redirect:'manual'})).headers.get('location'),publicOrigin+feed);
  assert.equal((await call(map)).status,404);
  assert.equal((await fetch(origin+map,{redirect:'manual'})).headers.get('location'),publicOrigin+map);
  const id=randomUUID(),hidden=randomUUID();
  await collections.vaults.updateOne({_id:insertedId},{$set:{
    'live.design':{discovery:'sitemap',language:'hi',rss:true},publishedAt:new Date(),
    'live.notes':[{id,path:'Start.md',text:'# Start'},{id:hidden,path:'Hidden.md',unlisted:true}],
  }});
  const rss=await call(feed);
  assert.equal(rss.headers['set-cookie'],undefined);
  assert.equal(rss.status,200);
  assert.ok(rss.text.includes(`${publicOrigin}/s/guides/n/${id}`));
  assert.doesNotMatch(rss.text,/private|Hidden/);
  assert.ok((await call('/s/guides')).text.includes(`href="${publicOrigin}${feed}"`));
  const sitemap=await call(map);
  assert.equal(sitemap.status,200);
  assert.equal(sitemap.headers['set-cookie'],undefined);
  assert.match(sitemap.headers['content-type'],/^application\/xml/);
  assert.deepEqual([...sitemap.text.matchAll(/<loc>(.*?)<\/loc>/g)].map(m=>m[1]),
    [`${publicOrigin}/s/guides`,`${publicOrigin}/s/guides/n/${id}`]);
  assert.doesNotMatch(sitemap.text,/private|Hidden|\.md/);
  assert.match((await call('/s/guides')).text,/<html lang="hi">/);
  assert.equal((await call(`/s/guides/n/${hidden}`)).headers['x-robots-tag'],'noindex');
  await collections.vaults.updateOne({_id:insertedId},{$set:{'live.design.discovery':'noindex'}});
  assert.equal((await call(map)).status,404);
  assert.equal((await call('/s/guides')).headers['x-robots-tag'],'noindex');
  assert.equal((await call(`/s/guides/n/${id}`)).headers['x-robots-tag'],'noindex');
  assert.equal((await fetch(origin + API_PATH + '/ready')).status, 200);
  await collections.vaults.updateOne({ _id: insertedId }, { $set: { live: null } });
  assert.equal((await call(site)).status, 404);
  assert.equal((await call('/s/guides')).status,404);
  assert.equal((await call(map)).status,404);
});

test('closed registration preserves existing logins with secure cookies', databaseTest, async (t) => {
  const { origin, collections } = await fixture(t, { production: true, proxyHops: 1 });
  const email = 'existing@example.com';
  const password = randomUUID();
  await collections.users.insertOne({ email, passwordHash: await hashPassword(password) });
  const auth = (route) => fetch(`${origin}${API_PATH}/auth/${route}`, {
    method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json', 'X-Forwarded-Proto': 'https' },
    body: JSON.stringify({ email, password }),
  });
  const settings = await fetch(`${origin}${API_PATH}/auth/me`);
  assert.deepEqual(await settings.json(), { user: null, registrationOpen: false });
  assert.equal((await auth('register')).status, 403);
  const login = await auth('login');
  assert.equal(login.status, 200);
  assert.deepEqual(await login.json(), { user: { email } });
  const cookie = login.headers.get('set-cookie');
  for (const attribute of ['Secure', 'HttpOnly', 'SameSite=Lax', 'Path=/api/v1']) assert.ok(cookie.includes(attribute));
});

test('revoked, disabled and expired sessions lose access to private workspaces', databaseTest, async (t) => {
  const { origin, collections, db } = await fixture(t);
  const email = 'member@example.com';
  const credentials = { email, password: randomUUID() };
  async function send(route, cookie, body, source = origin) {
    const response = await fetch(`${origin}${API_PATH}${route}`, {
      method: body ? 'POST' : 'GET',
      headers: { Origin: source, 'Content-Type': 'application/json', ...(cookie && { Cookie: cookie }) },
      body: body && JSON.stringify(body),
    });
    const data = response.status === 204 ? null : await response.json();
    return { status: response.status, ok: response.ok, headers: response.headers, data };
  }
  async function signIn(route = '/auth/login') {
    const response = await send(route, null, credentials);
    assert.ok(response.ok);
    return response.headers.get('set-cookie').split(';')[0];
  }
  const first = await signIn('/auth/register');
  const second = await signIn();
  assert.equal((await send('/auth/logout-all', first, {}, 'https://other.example')).status, 403);
  assert.equal((await send('/workspaces', second)).status, 200);
  assert.equal((await send('/auth/logout-all', first, {})).status, 204);
  for (const cookie of [first, second]) {
    assert.equal((await send('/workspaces', cookie)).status, 401);
    assert.equal((await send('/auth/me', cookie)).data.user, null);
  }
  const fresh = await signIn();
  assert.equal((await send('/workspaces', fresh)).status, 200);
  const sessions = db.collection('sessions');
  const entry = (await sessions.find().toArray()).find((item) => JSON.parse(item.session).version === 1);
  const expired = { ...JSON.parse(entry.session), issuedAt: Date.now() - 8 * 86400000 };
  await sessions.updateOne({ _id: entry._id }, { $set: { session: JSON.stringify(expired) } });
  assert.equal((await send('/workspaces', fresh)).status, 401);
  const active = await signIn();
  await collections.users.updateOne({ email }, { $set: { disabled: true }, $inc: { sessionVersion: 1 } });
  assert.equal((await send('/workspaces', active)).status, 401);
  assert.equal((await send('/auth/login', null, credentials)).status, 401);
  await collections.users.updateOne({ email }, { $unset: { disabled: '' } });
  assert.equal((await send('/workspaces', active)).status, 401);
});

test('production storage requires complete R2 credentials and never falls back to disk', () => {
  const env = { MONGODB_URI: 'mongodb://localhost', SESSION_SECRET: randomUUID(),
    NODE_ENV: 'production', APP_ORIGIN: 'https://app.example.com' };
  assert.deepEqual(configureStorage(readConfig(env)), {});
  assert.throws(() => readConfig({ ...env, R2_BUCKET: 'test-bucket' }), /R2_ACCOUNT_ID/);
  const storage = configureStorage(readConfig({ ...env, R2_ACCOUNT_ID: 'a'.repeat(32),
    R2_BUCKET: 'test-bucket', R2_ACCESS_KEY_ID: 'example', R2_SECRET_ACCESS_KEY: 'example' }));
  assert.ok(storage.r2);
  assert.equal(storage.local, undefined);
});

test('R2 adapter sends signed object requests and streams a byte range', async (t) => {
  const requests = [];
  const server = createServer(async (request, response) => {
    requests.push({ method: request.method, path: request.url.split('?')[0], headers: request.headers, body: await buffer(request) });
    if (request.method === 'GET') response.writeHead(206, { 'Content-Range': 'bytes 1-3/5' }).end('bcd');
    else response.writeHead(request.method === 'DELETE' ? 204 : 200).end();
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const client = new S3Client({
    region: 'auto', endpoint: `http://127.0.0.1:${server.address().port}`,
    credentials: { accessKeyId: 'fixture', secretAccessKey: 'fixture' },
    forcePathStyle: true, requestChecksumCalculation: 'WHEN_REQUIRED',
  });
  t.after(() => { client.destroy(); server.close(); });
  const store = bucketStore(client, 'private');
  const key = 'vaultcms/vault/file';
  const dir = await mkdtemp(path.join(tmpdir(), 'vaultcms-r2-test-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const source = path.join(dir, 'upload');
  await writeFile(source, 'abcde');
  await store.put(key, source, 'audio/mpeg', 5);
  assert.equal((await buffer(await store.read(key, 1, 3))).toString(), 'bcd');
  await store.remove(key);
  assert.deepEqual(requests.map(({ method }) => method), ['PUT', 'GET', 'DELETE']);
  for (const request of requests) {
    assert.equal(request.path, `/private/${key}`);
    assert.match(request.headers.authorization, /AWS4-HMAC-SHA256 Credential=fixture\/\d+\/auto\/s3\//);
  }
  assert.equal(requests[0].body.toString(), 'abcde');
  assert.equal(requests[0].headers['content-type'], 'audio/mpeg');
  assert.equal(requests[1].headers.range, 'bytes=1-3');
});

test('release export contains only a fingerprint and aggregate counts', async () => {
  const directory = await mkdtemp(path.join(tmpdir(), 'vaultcms-release-test-'));
  try {
    const site = path.join(directory, 'dist');
    await mkdir(site);
    const index = { version: 1, notes: [{ body: 'fixture content' }], boards: [], bases: [], assets: [] };
    await writeFile(path.join(site, 'vault-content.json'), JSON.stringify(index));
    const script = fileURLToPath(new URL('../../export-release.mjs', import.meta.url));
    const output = path.join(directory, 'vault-release.json');
    await exec(process.execPath, [script, site, output]);
    const manifest = JSON.parse(await readFile(output, 'utf8'));
    assert.deepEqual(Object.keys(manifest).sort(), ['counts', 'fingerprint', 'version']);
    assert.deepEqual(manifest.counts, { notes: 1, canvases: 0, attachments: 0, bases: 0 });
    assert.match(manifest.fingerprint, /^[a-f0-9]{64}$/);
    await assert.rejects(exec(process.execPath, [script, site, path.join(site, 'vault-release.json')]), /outside the site directory/);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('accounts isolate workspaces and recording the same release is idempotent', databaseTest, async (t) => {
  const { db, collections, mediaRoot, origin } = await fixture(t);

  async function call(route, { body, cookie, method = body === undefined ? 'GET' : 'POST', source = origin } = {}) {
    const headers = { Origin: source };
    if (cookie) headers.Cookie = cookie;
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    const response = await fetch(`${origin}${API_PATH}${route}`, {
      headers, method, body: body === undefined ? undefined : JSON.stringify(body),
    });
    return {
      status: response.status,
      cookie: response.headers.get('set-cookie'),
      data: response.status === 204 ? null : await response.json(),
    };
  }

  const credentials = { email: 'Owner@example.com', password: 'integration-test password' };
  const registered = await call('/auth/register', { body: credentials });
  assert.equal(registered.status, 201);
  assert.deepEqual(registered.data, { user: { email: 'owner@example.com' } });
  assert.match(registered.cookie, /HttpOnly/i);
  assert.match(registered.cookie, /SameSite=Lax/i);
  const owner = registered.cookie.split(';')[0];
  assert.equal(await db.collection('sessions').countDocuments(), 1);
  const account = await collections.users.findOne({ email: 'owner@example.com' });
  assert.notEqual(account.passwordHash, credentials.password);

  const second = await call('/auth/register', { body: { ...credentials, email: 'other@example.com' } });
  assert.equal(second.status, 201);
  const outsider = second.cookie.split(';')[0];
  const appearance = (body, cookie) => call('/auth/appearance', { method: 'PATCH', cookie, body });
  assert.equal((await appearance({ theme: 'dark' })).status, 401);
  assert.equal((await appearance({ theme: 'invalid' }, owner)).status, 400);
  assert.equal((await appearance({ theme: 'dark', disabled: true }, owner)).status, 400);
  assert.equal((await appearance({ theme: 'dark' }, owner)).status, 204);
  assert.equal((await call('/auth/me', { cookie: owner })).data.user.theme, 'dark');
  assert.equal((await call('/auth/me', { cookie: outsider })).data.user.theme, undefined);
  assert.equal((await call('/auth/login', { body: { ...credentials, password: 'incorrect password' } })).status, 401);
  assert.equal((await call('/workspaces')).status, 401);
  assert.equal((await call('/workspaces', {
    cookie: owner, body: { name: 'Docs' }, source: 'https://different.example',
  })).status, 403);
  const created = await call('/workspaces', { cookie: owner, body: { name: 'Docs' } });
  assert.equal(created.status, 201);
  const { workspace } = created.data;
  const otherWorkspaces = (await call('/workspaces', { cookie: outsider })).data.workspaces;
  assert.deepEqual(otherWorkspaces.map(({ name }) => name), ['Personal']);
  const personal = (await call('/workspaces', { cookie: owner })).data.workspaces.find(({ name }) => name === 'Personal');
  assert.notEqual(personal.id, otherWorkspaces[0].id);

  const endpoint = `/workspaces/${workspace.id}/releases`;
  const manifest = {
    version: 1, fingerprint: 'a'.repeat(64), counts: { notes: 2, canvases: 1, attachments: 0, bases: 0 },
  };
  assert.equal((await call(endpoint, { cookie: outsider })).status, 404);
  assert.equal((await call(endpoint, { cookie: outsider, body: { label: 'Other', manifest } })).status, 404);
  assert.equal((await call(endpoint, {
    cookie: owner, body: { label: 'Extra data', manifest: { ...manifest, notes: ['fixture content'] } },
  })).status, 400);

  const copies = await Promise.all(['First release', 'Same build'].map((label) =>
    call(endpoint, { cookie: owner, body: { label, manifest } })));
  assert.equal(copies[0].status, 200);
  assert.equal(copies[1].status, 200);
  assert.deepEqual(copies[0].data, copies[1].data);
  const list = await call(endpoint, { cookie: owner });
  assert.deepEqual(list.data.releases, [copies[0].data.release]);
  assert.deepEqual(list.data.releases[0].counts, manifest.counts);

  const vaults = `/workspaces/${workspace.id}/vaults`;
  const note = { path: 'Guides/Start.md', text: '---\nsecret: hidden\n---\n# Hello' };
  const imported = await call(vaults, { cookie: owner, body: { name: 'Notebook', notes: [
    note, { path: 'Secret.md', text: 'Confidential' }, { path: 'Draft.md', text: '---\ndraft: true\n---\nDraft' },
  ] } });
  assert.equal(imported.status, 201);
  const draft = `${vaults}/${imported.data.id}`;
  const site = `/sites/${imported.data.id}`;
  assert.equal((await call(draft)).status, 401);
  assert.equal((await call(draft, { cookie: outsider })).status, 404);
  assert.equal((await call(`/workspaces/${otherWorkspaces[0].id}/vaults/${imported.data.id}`, { cookie: outsider })).status, 404);
  const summary = (await call(vaults, { cookie: owner })).data.vaults[0];
  assert.equal(summary.count, 3);
  assert.equal(summary.notes, undefined);
  const { notes, settings } = (await call(draft, { cookie: owner })).data;
  const saveLibrary = cookie => call(`${draft}/library`, { method: 'PUT', cookie,
    body: { version: 0, entries: [{ kind: 'search', name: 'private', query: 'is:orphan' }] } });
  assert.equal((await saveLibrary(outsider)).status, 404);
  assert.equal((await saveLibrary(owner)).status, 200);
  assert.equal((await saveLibrary(owner)).status, 409);
  assert.equal((await call(draft, { cookie: owner })).data.library.version, 1);
  const overview = `${vaults}?overview=1`;
  assert.equal((await call(overview)).status, 401);
  assert.equal((await call(overview, { cookie: outsider })).status, 404);
  const star = (id, favorite, cookie = owner) => call(`${draft}/favorite`, { method: 'PATCH', cookie, body: { id, favorite } });
  assert.equal((await star(notes[0].id, true, outsider)).status, 404);
  assert.equal((await star(randomUUID(), true)).status, 404);
  assert.equal((await star(notes[0].id, 'yes')).status, 400);
  assert.equal((await star(notes[0].id, true)).status, 204);
  assert.equal((await star(notes[0].id, true)).status, 204);
  const dashboard = async () => (await call(overview, { cookie: owner })).data.vaults[0];
  const item = await dashboard();
  assert.deepEqual(item.notes, notes.map(({ id, path }) => ({ id, path })));
  assert.deepEqual(item.favoriteIds, [notes[0].id]);
  assert.equal(item.editedAt[notes[0].id], item.updatedAt);
  assert.equal(item.revision, 1);
  assert.deepEqual(item.publishedIds, []);
  assert.equal(item.history, undefined);
  assert.equal(item.live, undefined);
  assert.equal(item.settings, undefined);
  assert.deepEqual(settings.included, []);
  const update = (body, cookie = owner) => call(draft, { method: 'PATCH', cookie, body });
  const preview = { action: 'preview', revision: 1, settings: { ...settings, included: [notes[0].id] } };
  assert.equal((await update(preview, outsider)).status, 404);
  assert.equal((await update({ action: 'publish', revision: 1 })).status, 400);
  assert.equal((await update({ ...preview, settings: { ...settings, included: [notes[2].id] } })).status, 400);
  for (const design of [{ coverId: randomUUID() }, { homeNote: notes[1].id }, { accent: 'red' }, { script: 'unsupported' }]) {
    assert.equal((await update({ ...preview, settings: { ...preview.settings, design } })).status, 400);
  }
  assert.equal((await update({ action: 'create', revision: 1, note: { ...note, path: '../outside.md' } })).status, 400);
  const reviewed = await update(preview);
  assert.equal(reviewed.status, 200);
  assert.deepEqual(reviewed.data.preview.notes, [{ ...notes[0], text: '# Hello' }]);
  const privatePreview = `${draft}/preview/2`;
  assert.equal((await call(privatePreview)).status, 401);
  assert.equal((await call(privatePreview, { cookie: outsider })).status, 404);
  assert.equal((await call(`${draft}/preview/1`, { cookie: owner })).status, 409);
  assert.deepEqual((await call(privatePreview, { cookie: owner })).data, reviewed.data.preview);
  assert.equal((await call(site)).status, 404);
  assert.equal((await update({ action: 'publish', revision: 2 })).status, 200);
  assert.equal((await call(privatePreview, { cookie: owner })).status, 409);
  assert.deepEqual((await dashboard()).publishedIds, [notes[0].id]);
  assert.deepEqual(Object.keys((await call(site)).data).sort(), ['media', 'notes', 'theme', 'title']);
  assert.deepEqual((await call(site)).data, reviewed.data.preview);
  const edits = await Promise.all(['First', 'Second'].map((text) =>
    update({ action: 'edit', revision: 3, id: notes[0].id, note: { ...note, text } })));
  assert.deepEqual(edits.map(({ status }) => status).sort(), [200, 409]);
  assert.equal((await update({ action: 'publish', revision: 4 })).status, 400);
  assert.deepEqual((await call(site)).data, reviewed.data.preview);
  assert.equal((await update({ action: 'unpublish', revision: 4 })).status, 200);
  assert.equal((await call(site)).status, 404);
  const deployments = `${draft}/deployments`;
  assert.equal((await call(deployments)).status, 401);
  assert.equal((await call(deployments, { cookie: outsider })).status, 404);
  const records = (await call(deployments, { cookie: owner })).data.items;
  assert.equal(records.length, 1);
  assert.equal(records[0].revision, 4);
  assert.equal(records[0].site, undefined);
  const move = await update({ action: 'edit', revision: 5, id: notes[0].id, note: { ...note, path: '_private/Start.md' } });
  assert.equal(move.status, 200);
  assert.deepEqual((await call(draft, { cookie: owner })).data.settings.included, []);
  assert.equal((await update({ ...preview, revision: 6 })).status, 400);

  const historyPath = `${draft}/history/${notes[0].id}`;
  assert.equal((await call(historyPath)).status, 401);
  assert.equal((await call(historyPath, { cookie: outsider })).status, 404);
  const versions = (await call(historyPath, { cookie: owner })).data.entries;
  assert.deepEqual(versions.map(({ revision }) => revision), [5, 3]);
  assert.equal(versions[1].text, note.text);
  const deleted = await update({ action: 'delete', revision: 6, id: notes[0].id });
  assert.equal(deleted.status, 200);
  assert.equal(deleted.data.trash[0].path, '_private/Start.md');
  assert.equal(deleted.data.trash[0].text, undefined);
  assert.equal((await dashboard()).trashCount, 1);
  assert.equal((await dashboard()).editedAt[notes[0].id], undefined);
  assert.equal((await star(notes[0].id, true)).status, 404);
  const afterDelete = (await call(draft, { cookie: owner })).data;
  assert.equal(afterDelete.notes.length, 2);
  assert.equal(afterDelete.history, undefined);
  assert.deepEqual(afterDelete.trash, deleted.data.trash);
  assert.equal((await call(historyPath, { cookie: owner })).status, 404);
  const restore = { action: 'restore', id: notes[0].id, path: 'Restored.md', revision: 7 };
  assert.equal((await update(restore, outsider)).status, 404);
  assert.equal((await update({ ...restore, path: 'Secret.md' })).status, 400);
  assert.equal((await update({ ...restore, revision: 6 })).status, 409);
  const restored = await update(restore);
  assert.equal(restored.status, 200);
  assert.equal(restored.data.restored.text, note.text);
  assert.equal(restored.data.restored.path, 'Restored.md');
  assert.deepEqual(restored.data.trash, []);
  assert.deepEqual((await call(draft, { cookie: owner })).data.settings.included, []);
  assert.equal((await update({ action: 'delete', revision: 8, id: notes[0].id })).status, 200);
  assert.equal((await update({ action: 'purge', revision: 9, id: notes[0].id })).status, 200);
  assert.equal((await update({ ...restore, revision: 10 })).status, 404);
  const stored = await collections.vaults.findOne({ name: 'Notebook' });
  assert.deepEqual(stored.history, []);
  assert.deepEqual(stored.trash, []);
  assert.deepEqual(stored.favoriteIds, []);

  await t.test('attachments are private until published, revision checked and removed on request', async () => {
    const api = origin + API_PATH;
    const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64');
    const upload = (name, revision, body = png, cookie = owner) =>
      fetch(`${api}${draft}/media?${new URLSearchParams({ name, revision })}`, {
        method: 'POST', headers: { Origin: origin, Cookie: cookie, 'Content-Type': 'application/octet-stream' }, body,
      });
    assert.equal((await upload('image.png', 10, png, outsider)).status, 404);
    assert.equal((await upload('../image.png', 10)).status, 400);
    assert.equal((await upload('image.png', 10, Buffer.from('invalid'))).status, 415);
    assert.equal((await upload('image.pdf', 10)).status, 415);
    assert.equal((await upload('image.png', 9)).status, 409);
    const uploaded = await upload('My image.png', 10);
    assert.equal(uploaded.status, 201);
    const { file, revision } = await uploaded.json();
    assert.equal(revision, 11);
    assert.deepEqual(file, { id: file.id, name: 'My image.png', mime: 'image/png', size: png.length });
    assert.equal((await upload('my IMAGE.png', 11)).status, 409);
    const hidden = (await (await upload('private.png', 11)).json()).file;
    assert.equal((await call(vaults, { cookie: owner })).data.vaults[0].mediaBytes, png.length * 2);
    const privatePath = `${draft}/media/${file.id}`;
    const publicPath = `${site}/media/${file.id}`;
    assert.equal((await call(privatePath)).status, 401);
    assert.equal((await call(privatePath, { cookie: outsider })).status, 404);
    const range = await fetch(`${api}${privatePath}`, { headers: { Cookie: owner, Range: 'bytes=1-5' } });
    assert.equal(range.status, 206);
    assert.equal(range.headers.get('content-range'), `bytes 1-5/${png.length}`);
    assert.deepEqual(Buffer.from(await range.arrayBuffer()), png.subarray(1, 6));
    assert.equal((await fetch(`${api}${privatePath}`, { headers: { Cookie: owner, Range: 'bytes=9999-' } })).status, 416);
    const selection = { ...settings, included: [notes[1].id], mediaIds: [file.id] };
    const project={id:'project-map',enabled:true,title:'Map',summary:'',type:'',status:'',sections:[],links:[],tags:[],imageId:file.id};
    selection.design={projects:[project],menuMode:'hybrid',shortcuts:[{kind:'media',target:file.id,label:'Map',position:'sidebar'}]};
    assert.equal((await update({action:'preview',revision:12,settings:{...selection,unlistedMedia:[file.id]}})).status,400);
    for(const key of ['coverId','logoId','faviconId']) {
      assert.equal((await update({action:'preview',revision:12,settings:{...selection,unlistedMedia:[file.id],design:{[key]:file.id}}})).status,400);
    }
    assert.equal((await update({ action: 'preview', revision: 12, settings: { ...selection, mediaIds: [randomUUID()] } })).status, 400);
    const review = await update({ action: 'preview', revision: 12, settings: selection });
    assert.deepEqual(review.data.preview.media, [file]);
    assert.equal(review.data.preview.design.projects[0].imageId,file.id);
    assert.equal((await call(publicPath)).status, 404);
    assert.equal((await update({ action: 'publish', revision: 13 })).status, 200);
    assert.deepEqual((await call(site)).data.media, [file]);
    assert.equal((await call(`${site}/media/${hidden.id}`)).status, 404);
    const download = await fetch(`${api}${publicPath}?download=1`);
    assert.equal(download.headers.get('content-type'), 'image/png');
    assert.equal(download.headers.get('cache-control'), 'no-store');
    assert.match(download.headers.get('content-disposition'), /^attachment; .*My%20image.png/);
    assert.deepEqual(Buffer.from(await download.arrayBuffer()), png);
    const remove = (revision) => call(`${privatePath}?revision=${revision}`, { cookie: owner, method: 'DELETE' });
    assert.equal((await remove(14)).status, 409);
    assert.equal((await update({ action: 'unpublish', revision: 14 })).status, 200);
    assert.equal((await call(publicPath)).status, 404);
    assert.equal((await remove(14)).status, 409);
    assert.equal((await remove(15)).status, 200);
    assert.equal((await call(privatePath, { cookie: owner })).status, 404);
    const afterRemoval=(await call(draft, { cookie: owner })).data.settings;
    assert.deepEqual(afterRemoval.mediaIds, []);
    assert.equal(afterRemoval.design.projects[0].imageId,undefined);
    assert.deepEqual(afterRemoval.design.shortcuts,[]);
    await assert.rejects(readFile(path.join(mediaRoot, 'vaultcms', imported.data.id, file.id)), { code: 'ENOENT' });
    assert.equal((await update({ action: 'reviewDeployment', deployment: 14, revision: 16 })).status, 409);
    const reviewOld = await update({ action: 'reviewDeployment', deployment: 4, revision: 16 });
    assert.deepEqual(reviewOld.data.preview, reviewed.data.preview);
    assert.equal((await update({ action: 'publish', revision: 17 })).status, 409);
    assert.equal((await call(site)).status, 404);
    assert.equal((await update({ action: 'publish', revision: 17, deployment: 4 })).status, 200);
    assert.deepEqual((await call(site)).data, reviewed.data.preview);
  });

  assert.equal((await call('/auth/logout', { cookie: owner, method: 'POST' })).status, 204);
  assert.equal((await call('/workspaces', { cookie: owner })).status, 401);
  const login = await call('/auth/login', { body: credentials });
  assert.equal(login.status, 200);
  assert.notEqual(login.cookie.split(';')[0], owner);
  assert.deepEqual((await call('/workspaces', { cookie: login.cookie.split(';')[0] })).data.workspaces, [workspace, personal]);
});
