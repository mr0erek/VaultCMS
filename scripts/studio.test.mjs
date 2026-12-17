import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {createHash} from 'node:crypto';
import {mkdtemp, writeFile, readFile, mkdir, readdir, rm, symlink} from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import Studio from './studio.cjs';
import {buildSite} from './site-builder.mjs';
import {assembleStudio} from './assemble-studio.mjs';
import {siteMenu,listed} from '../dist/site-layout.js';
import {dump,load} from '../dist/vendor/js-yaml.js';
import {yaml} from '../dist/markdown.js';

const root=await mkdtemp(path.join(os.tmpdir(),'studio-test-'));
const pluginFolder=path.join(root,'vault-site-settings');
const base=path.join(pluginFolder,'engine'),vault=path.join(root,'personal');
await assembleStudio(pluginFolder);
const plugin=await readFile(path.join(pluginFolder,'main.js'),'utf8');
const native=createRequire(import.meta.url);
let serverCallback;
const shim=name=>name==='obsidian'?{Plugin:class{},Modal:class{},PluginSettingTab:class{},FuzzySuggestModal:class{},parseYaml:load,stringifyYaml:dump}:
  name==='node:http'?{createServer(cb){serverCallback=cb;return {listen(port,host,done){assert.equal(host,'127.0.0.1');done();},close(){},once(){},address:()=>({port:7654})};}}:native(name);
const pluginModule={exports:{}};
const api=Function('require','module',plugin+'\nreturn {saveSite,writeSettings,bookmarkGroups,newSite,preparePreview,trackRename,pushRelease};')(shim,pluginModule);
async function put(file,value) {
  await mkdir(path.dirname(path.join(vault,file)),{recursive:true});
  await writeFile(path.join(vault,file),value);
}
const data=api.newSite('Learning');
const s=data.studio;
s.mode='hybrid';
s.visibility=[{path:'Subjects',state:'published'},{path:'Subjects/Restricted',state:'private'},
  {path:'Subjects/For review.md',state:'unlisted'},{path:'Media/Algorithms.pdf',state:'published'}];
s.nav=[{kind:'page',target:'portfolio'},{kind:'group',label:'Read'}, {kind:'folder',target:'Subjects',label:'Syllabus'},
  {kind:'page',target:'bookmarks'},{kind:'page',target:'notes'},{kind:'tag',target:'study'},{kind:'tree'}];
s.home='note';s.start='Subjects/Algorithms.md';
s.aliases=[{path:'Subjects/Prelims',label:'Exam notes'}];
data.appearance.theme='synthwave';
await put('Subjects/Algorithms.md','---\ntags: [study]\n---\n# Algorithms\n\n![[Media/Algorithms.pdf]]');
await put('Subjects/Prelims/Algorithms.md','## Example');
await put('Subjects/For review.md','# Unlisted memo');
await put('Subjects/Draft.md','---\ndraft: true\n---\nDO_NOT_SHIP');
await put('Subjects/Restricted/Keys.md','DO_NOT_SHIP');
await put('Subjects/Restricted/plan.canvas','not a canvas');
await put('Subjects/Restricted/photo.png','DO_NOT_SHIP');
await put('Subjects/Overview.canvas',JSON.stringify({nodes:[{id:'f',type:'file',file:'Subjects/Algorithms.md',x:0,y:0,width:330,height:210}],edges:[]}));
await put('Private/Keys.md','DO_NOT_SHIP');
await put('Media/Research.pdf','DO_NOT_SHIP');
await put('Media/Algorithms.pdf','%PDF-1.4\nfixture');
await put('.obsidian/auth.json','DO_NOT_SHIP');
await put('_other/private.pdf','DO_NOT_SHIP');
if(process.platform!=='win32')await symlink(path.join(vault,'Private/Keys.md'),path.join(vault,'Subjects/link.md'));
const build=async settings=>buildSite({values:{review:true,studio:true},positionals:[vault]},base,settings);
const output=(name)=>readFile(path.join(base,'.vault-review/site',name),'utf8');
const parse=async name=>JSON.parse(await output(name));
test('the demo plugin manifest, command and stylesheet belong to Studio',async()=>{
  const manifest=JSON.parse(await readFile(path.join(pluginFolder,'manifest.json'),'utf8'));
  const styles=await readFile(path.join(pluginFolder,'styles.css'),'utf8');
  const editor=new pluginModule.exports();
  const commands=[];
  editor.app={vault:{on(){}}};
  editor.addCommand=command=>commands.push(command);
  editor.addRibbonIcon=editor.addSettingTab=editor.registerEvent=()=>{};
  editor.onload();
  assert.equal(manifest.id,'vault-site-settings');
  assert.equal(manifest.name,'Vault Site Studio');
  assert.equal(commands.find(command=>command.id==='open-editor')?.name,'Open '+manifest.name);
  assert.match(styles,/\.vss-welcome\s*\{/);
  assert.match(styles,/\.vss-screen\s*\{/);
});
test('fail closed, enforce path boundaries, nearest rule, immutable source',async()=>{
  assert.equal(Studio.policy(Studio.defaults())('A.pdf'),'private');
  assert.equal(Studio.policy(s)('Subjects2/Other.md'),'private');
  assert.equal(Studio.policy(s)('Subjects/.hidden'),'private');
  assert.equal(Studio.policy(s)('Subjects/Restricted/a.md'),'private');
  assert.throws(()=>Studio.policy({visibility:[{path:'../X',state:'published'}]}));
  await assert.rejects(build(api.newSite('Test')),/No public content/);
  const invalid=structuredClone(data);delete invalid.studio;
  await assert.rejects(build(invalid),/visibility/);
  const report=await build(data);
  assert.deepEqual(report.blocking,[]);assert.deepEqual(report.issues,[]);
  assert.equal(report.files.length,5);
  assert.equal(report.health.notes,3);
  assert.equal(report.health.attachments,1);
  assert.ok(report.health.bytes>0);
  assert.deepEqual(report.health.orphans.sort(),['Subjects/Algorithms.md','Subjects/Prelims/Algorithms.md']);
  assert.deepEqual(report.health.unreferenced,[]);
  assert.doesNotMatch(JSON.stringify(report.health),/Restricted|Keys\.md|Draft\.md/);
  const dashboard=await readFile(path.join(base,'.vault-review/index.html'),'utf8');
  assert.match(dashboard,/Publishing health/);
  assert.match(dashboard,/Orphan notes/);
  assert.match(dashboard,/Unlisted files/);
  const full=await parse('vault-content.json'),visible=listed(full),cfg=await parse('site-config.json');
  assert.equal(full.notes.length,3);assert.equal(visible.notes.length,2);assert.equal(visible.assets.length,1);
  assert.equal(new Set(visible.notes.map(n=>n.id)).size,2);
  assert.equal(full.boards.length,1);
  assert.equal((await readdir(path.join(base,'.vault-review/site/published'))).length,1);
  assert.doesNotMatch(JSON.stringify([full,cfg]),/DO_NOT_SHIP|Restricted|Research.pdf|auth.json|_other/);
  assert.doesNotMatch(JSON.stringify([full,cfg]),/"orphans"|"unreferenced"|"duplicates"/);
  assert.doesNotMatch(JSON.stringify(cfg.layout),/For review|Unlisted memo|visibility/);
  assert.equal(cfg.layout.redirect,'#notes/'+visible.notes.find(n=>n.path===s.start).id);
  assert.deepEqual(cfg.layout.nav[1].items.slice(0,3).map(n=>n.label),['Syllabus','Bookmarks','Notes']);
  assert.match(JSON.stringify(cfg.layout),/Exam notes/);
  assert.equal(cfg.appearance.theme,'synthwave');
  assert.equal(await readFile(path.join(vault,'Private/Keys.md'),'utf8'),'DO_NOT_SHIP');
});
test('rescan adds new files and retains aliases, layouts and themes',async()=>{
  await put('Subjects/Prelims/Networking.md','# Networking');
  const before=JSON.stringify(data);
  await build(data);
  const config=await parse('site-config.json');
  assert.match(JSON.stringify(config.layout),/Networking/);
  assert.match(JSON.stringify(config.layout),/Exam notes/);
  assert.equal(JSON.stringify(data),before);
  const replacement=structuredClone(data);replacement.studio.home='canvas';replacement.studio.start='Subjects/Overview.canvas';
  await build(replacement);assert.match((await parse('site-config.json')).layout.redirect,/^#canvas\//);
  replacement.studio.start='Missing.canvas';
  assert.match((await build(replacement)).issues[0].message,/unavailable/);
});
test('rename rule mapping, bookmark import, markdown preservation and concurrent save rejection',async()=>{
  const moved=structuredClone(data);
  assert.ok(Studio.renamed(moved,'Subjects','University'));
  assert.equal(moved.studio.start,'University/Algorithms.md');
  assert.equal(moved.studio.nav[2].target,'University');
  assert.equal(Studio.policy(moved.studio)('University/Restricted/Keys.md'),'private');
  const groups=api.bookmarkGroups([{type:'group',title:'Guides',items:[{type:'file',path:'D.md'},{type:'search',query:'private'},{type:'url',url:'javascript:alert(1)'}]}]);
  assert.deepEqual(groups,[{title:'Guides',items:[{kind:'file',target:'D.md',label:''}]}]);
  const source='---\n'+dump(data)+'---\nKEEP THIS\n';
  assert.match(api.writeSettings(source,moved,load,dump),/KEEP THIS\n$/);
  const plugin={app:{vault:{getFileByPath:()=>({}),read:async()=>source+'other'}}};
  await assert.rejects(api.saveSite(plugin,{source},moved),/changed outside/);
  const sample=await readFile(new URL('../vault/_Site.md',import.meta.url),'utf8');
  const original=load(sample.split(/^---\r?\n/m)[1]);
  assert.ok(api.writeSettings(sample,original,load,dump).includes('# Website settings'));
  assert.equal(yaml(dump(data),true).studio.mode,'hybrid');
});
test('manual order, selected content, encoded routes and safe labels',()=>{
  const s=Studio.defaults();s.mode='manual';s.home='custom';
  s.sections=[{kind:'markdown',text:'**Hi**'},{kind:'tag',target:'cs'},{kind:'button',target:'https://example.org'}];
  s.nav=[{kind:'url',target:'javascript:alert(1)'},{kind:'file',target:'Test/Σ #.pdf',label:'<img onerror=go()>'},{kind:'page',target:'portfolio'},{kind:'page',target:'notes',hidden:true}];
  const result=Studio.resolve(s,[{type:'file',path:'Test/Σ #.pdf'}]);
  const html=siteMenu(result.nav,'#portfolio',0);
  assert.doesNotMatch(html,/<img|javascript:|#notes/);assert.match(html,/%CE%A3%20%23/);
  assert.deepEqual(result.sections.map(b=>b.kind),['markdown','button']);
  const auto=Studio.resolve(Studio.defaults(),[{type:'note',path:'Home.md',id:'h'}]);
  assert.equal(auto.redirect,'#notes/h');
});
test('desktop engine exports only verified website files and rejects broken links',async()=>{
  const preview=await api.preparePreview(base,vault,data);
  try{
    assert.ok(preview.url.startsWith('http://127.0.0.1:7654/'));
    const response=()=>({writeHead(code){this.code=code;},setHeader(){},end(){}});
    const res=response();
    await serverCallback({method:'HEAD',headers:{host:'127.0.0.1:7654'},url:'/vault-content.json'},res);
    assert.equal(res.code,404);
    await serverCallback({method:'HEAD',headers:{host:'127.0.0.1:7654'},url:new URL(preview.url).pathname+'vault-content.json'},res);
    assert.equal(res.code,200);
    const target=await preview.exportSite(path.join(root,'exports'));
    assert.deepEqual((await readdir(target)).sort(),['dist','wrangler.toml']);
    assert.match(await readFile(path.join(target,'dist/index.html'),'utf8'),/<title>Learning<\/title>/);
    assert.ok(!(await readdir(path.join(target,'dist'))).includes('report.json'));
  }finally{await preview.dispose();}
  await put('Subjects/Error.md','![[Media/Research.pdf]]');
  const broken=await api.preparePreview(base,vault,data);
  try{
    assert.ok(broken.report.issues.length);await assert.rejects(broken.exportSite(root),/Fix the review/);
  }finally{await broken.dispose();await rm(path.join(vault,'Subjects/Error.md'));}
});
test('explicit GitHub release uses only a reviewed tree, no forced updates, refuses existing unmanaged dist',async()=>{
  const opts={token:'fixture',branch:'main',repository:'demo/site'};
  let exists=false;
  const requests=[];
  const request=async({url,body,method})=>{
    const route=url.split('/git/')[1],data=body&&JSON.parse(body);requests.push([route,method,data]);
    if(route==='ref/heads/main')return {status:200,json:{object:{sha:'a'}}};
    if(route==='commits/a')return {status:200,json:{tree:{sha:'root'}}};
    if(route==='trees/root')return {status:200,json:{tree:exists?[{path:'dist',sha:'existing',type:'tree'}]:[]}};
    if(route.startsWith('trees/existing'))return {status:200,json:{tree:[]}};
    if(route==='blobs'){const b=Buffer.from(data.content,'base64');return {status:201,json:{sha:createHash('sha1').update('blob '+b.length+'\0').update(b).digest('hex')}};}
    return {status:201,json:{sha:'fixture-sha'}};
  };
  const run=()=>api.pushRelease(opts,['index.html'],async()=>Buffer.from('abc'),()=>{},request);
  assert.match(await run(),/commit\/fixture-sha/);
  assert.deepEqual(requests.at(-1),['refs/heads/main','PATCH',{sha:'fixture-sha',force:false}]);
  assert.ok(requests.find(([_,__,data])=>data?.tree?.[0]?.path==='dist'));
  exists=true;await assert.rejects(run(),/unmanaged/);
});
test('a PDF-only vault gets a file list and no empty graph / canvas links',()=>{
  const result=Studio.resolve(Studio.defaults(),[{type:'file',path:'Course.pdf'},{type:'file',path:'Other.pdf',unlisted:true}]);
  assert.equal(result.sections.find(b=>b.kind==='folders').items[0].href,'#files/Course.pdf');
  assert.doesNotMatch(JSON.stringify(result),/Other.pdf|#graph|#canvas/);
});
test('new site identity, scoped links and CSS survive preview without leaking settings',async()=>{
  const custom=structuredClone(data);
  Object.assign(custom.studio,{home:'custom',sections:[{kind:'search'},{kind:'pdf',target:'Media/Algorithms.pdf'}],
    canonical:'https://example.org/vault',shareImage:true,css:'.site-menu {font-size: 15px;}'});
  custom.studio.nav=[{kind:'page',target:'files',position:'header'},
    {kind:'url',label:'Contact',target:'https://example.org/contact',position:'footer'}];
  await build(custom);
  const layout=(await parse('site-config.json')).layout;
  assert.equal(layout.header[0].href,'#files');
  assert.equal(layout.footerLinks[0].label,'Contact');
  assert.match(await output('index.html'),/og:image/);
  assert.match(await output('published/sitemap.xml'),/https:\/\/example.org\/vault\//);
  assert.match(await output('appearance-default.css'),/font-size: 15px/);
  assert.doesNotMatch(JSON.stringify(layout),/css|visibility|private/);
});
test('a rename while the editor is open updates disk, live form and saved profiles',async()=>{
  let saved='---\n'+dump(data)+'---\nBody\n';
  let record={profiles:[{name:'A',data:structuredClone(data)}]};
  const session={source:saved,data:structuredClone(data)};
  const form={data:structuredClone(data),scan(){},changed(){},open(){},message(){}};
  form.data.profile.name='Unsaved name';
  const app={vault:{getFileByPath:()=>({}),read:async()=>saved,process:async(_,edit)=>{saved=edit(saved);}}};
  const plugin={draft:session,editor:{form},app,loadData:async()=>record,saveData:async x=>{record=x;}};
  await api.trackRename(plugin,'Subjects','Semester 1');
  assert.match(saved,/Semester 1\/Algorithms/);
  assert.doesNotMatch(saved,/Unsaved name/);
  assert.equal(form.data.studio.start,'Semester 1/Algorithms.md');
  assert.equal(session.data.profile.name,'Unsaved name');
  assert.equal(record.profiles[0].data.studio.start,form.data.studio.start);
});
test.after(async()=>rm(root,{recursive:true,force:true}));

