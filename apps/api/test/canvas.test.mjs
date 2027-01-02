import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { fixture, hasDatabase } from './fixture.mjs';
import { tsImport } from 'tsx/esm/api';
import { edgeLanes,edgePath } from '../../web/reader/edge-path.js';
import { publicResources } from '../dist/publication.js';

test('Canvas routing preserves visual settings across exports and strips private extensions',async()=>{
  const {diagram}=await tsImport('../../web/src/design/export.ts',import.meta.url);
  const a={type:'text',id:'a',text:'Start',x:0,y:0,width:200,height:120};
  const b={...a,id:'b',x:420,y:90,text:'End'};
  const edge={id:'line',fromNode:'a',toNode:'b',vaultRoute:'elbow',fromEnd:'arrow',toEnd:'arrow',
    color:'#225588',vaultMeta:{fromOffset:.3,toOffset:.45,plugin:'secret'}};
  const edges=[edge,{...edge,id:'reverse',fromNode:'b',toNode:'a'}];
  const lanes=edgeLanes(edges);
  assert.notEqual(lanes.get('line'),lanes.get('reverse'));
  const path=edgePath(a,b,edge,lanes.get('line'));
  assert.equal(path.from,'right');
  assert.equal(path.to,'left');
  assert.match(path.d,/ Q /);
  const loop=edgePath(a,a,{fromSide:'right',toSide:'right'});
  assert.match(loop.d,/ Q /);
  for(const fromSide of ['right','left','top','bottom'])for(const toSide of ['right','left','top','bottom']){
    for(const end of [a,b]) {
      const g=edgePath(a,end,{fromSide,toSide});
      assert.doesNotMatch(g.d,/NaN|Infinity/);
      assert.ok(Number.isFinite(g.x)&&Number.isFinite(g.y));
    }
  }
  const raw={nodes:[a,b],edges};
  const svg=await diagram(raw).svg.text();
  assert.ok(svg.includes(`d="${path.d}"`));
  assert.match(svg,/marker-start="url\(#arrow-0\)"/);
  assert.match(svg,/fill="#225588"/);
  const [published]=publicResources([{path:'Study.canvas',text:JSON.stringify(raw)}],['Study.canvas'],new Set());
  assert.doesNotMatch(published.text,/secret|plugin/);
  assert.deepEqual(edgePath(a,b,JSON.parse(published.text).edges[0],lanes.get('line')),path);
});

test('design templates, practice solutions and reviewed AI changes preserve Canvas content', async () => {
  const load=path=>tsImport(`../../web/src/design/${path}.ts`,import.meta.url);
  const { append, checked, layout, reference, graph, proposal, analysis }=await load('model');
  const { TEMPLATES }=await load('upstream/templates');
  const { BRIEFS }=await load('upstream/briefs');
  const { evaluateChecks }=await load('upstream/brief-checks');
  const { toDesign }=await load('upstream/ai-format');
  const card={id:'note',x:0,y:0,width:200,height:90,type:'text',text:'**Keep**',plugin:{foo:'private'},lessonTitle:'Intro'};
  const board={nodes:[card],edges:[],extra:'keep'};
  assert.equal(TEMPLATES.length,9);
  for (const template of TEMPLATES) {
    const next=checked(layout(append(board,template),'LR'));
    assert.equal(next.nodes.length,template.nodes.length+1);
    assert.equal(next.edges.length,template.edges.length);
    assert.equal(next.extra,'keep');
    assert.deepEqual(next.nodes[0].plugin,card.plugin);
    const {nodes,edges}=graph(next);
    const architecture=toDesign(nodes,edges);
    assert.doesNotMatch(JSON.stringify(architecture),/private|Keep/);
    const reviewed=proposal(next,JSON.stringify(architecture),'AI edits');
    assert.deepEqual(reviewed.next.nodes[0],next.nodes[0]);
    assert.equal(reviewed.next.edges.length,next.edges.length);
  }
  for (const brief of BRIEFS) {
    const {nodes,edges}=graph(checked(append(board,reference(brief.reference))));
    assert.ok(evaluateChecks(brief.checks,nodes,edges).every(c=>c.pass),brief.title);
  }
  const input=JSON.stringify({format:'sdc/design@1',nodes:[{id:'user',type:'client',label:'User'},
    {id:'api',type:'service',label:'API',capacity:'100 req/s',instances:2}],
    edges:[{from:'user',to:'api',protocol:'rest',latency:'42 ms',throughput:'300 req/s'}]});
  const {next,diff}=proposal(board,input,'AI edits');
  assert.equal(diff.addedNodes.length,2);
  assert.equal(board.nodes.length,1);
  assert.deepEqual(next.nodes[0],card);
  const report=analysis(graph(next));
  assert.match(report.metrics.get('api'),/150%.*42 ms/);
  assert.ok(report.issues.some(issue=>issue.message.includes('over capacity')));
  assert.throws(()=>proposal(board,'services: {}','Compose'));
  assert.throws(()=>proposal(board,'{bad','AI edits'));
});

test('Obsidian access is scoped to one board, expires, and is revoked on device sign-out', {skip:!hasDatabase},async t=>{
  const {origin,collections,login}=await fixture(t);
  const headers=await login();
  const call=(route,body)=>fetch(origin+'/api/v1'+route,{method:body?'POST':'GET',headers,body:JSON.stringify(body)});
  const base=`/workspaces/${(await (await call('/workspaces')).json()).workspaces[0].id}/vaults`;
  const file={path:'View.canvas',text:'{"nodes":[]}'};
  const {id}=await (await call(base,{name:'Test',notes:[{path:'Hidden.md',text:'Secret'}],
    resources:[file,{path:'Other.canvas',text:'Private board'}]})).json();
  const route=base+'/'+id+'/canvas';
  const issue=async revision=>(await (await call(route+'/obsidian',{revision,path:file.path,enable:true})).json()).token;
  const plugin=(token,method='GET',body)=>fetch(origin+'/api/v1/obsidian/canvas',{method,
    headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify(body)});
  const first=await issue(1);
  assert.ok(first);
  assert.equal((await call('/obsidian/canvas')).status,404);
  const {expires,...data}=await (await plugin(first)).json();
  assert.deepEqual(data,{...file,revision:2});
  assert.ok(Date.parse(expires)>Date.now());
  const text='{"nodes":[],"custom":true}';
  assert.equal((await plugin(first,'PUT',{revision:2,text,path:'Other.canvas'})).status,400);
  for(const invalid of ['invalid','{}','{"nodes":[],"edges":[{"id":"x","fromNode":"a","toNode":"b"}]}']) {
    assert.equal((await plugin(first,'PUT',{revision:2,text:invalid})).status,400);
  }
  assert.equal((await plugin(first,'PUT',{revision:2,text})).status,200);
  assert.equal((await plugin(first,'PUT',{revision:2,text})).status,409);
  const owner=await (await call(route)).json();
  assert.equal(owner.files[0].text,text);
  assert.equal(owner.files[1].text,'Private board');
  assert.doesNotMatch(JSON.stringify(owner),/digest|deviceId/);
  const second=await issue(3);
  assert.equal((await plugin(first)).status,404);
  await collections.vaults.updateOne({},{$set:{'canvasDevices.0.expires':new Date(0)}});
  assert.equal((await plugin(second)).status,404);
  const third=await issue(4);
  assert.equal((await plugin(third,'DELETE')).status,200);
  assert.equal((await plugin(third)).status,404);
  const fourth=await issue(6);
  const change=async body=>fetch(origin+'/api/v1'+route,{method:'PUT',headers,body:JSON.stringify(body)});
  const review={digest:'fixture',expires:new Date(Date.now()+10000)};
  const live={title:'Already published',resources:[file]};
  await collections.vaults.updateOne({},{$set:{live,previewed:true,draftPreviewRevision:7,gitReview:review,packageReview:review}});
  const deleted=await (await change({action:'delete',revision:7,path:file.path})).json();
  assert.deepEqual(deleted.devices,[]);
  assert.equal((await plugin(fourth)).status,404);
  const restored=await (await change({action:'restore',revision:8,id:deleted.trash[0].id})).json();
  assert.deepEqual(restored.devices,[]);
  assert.equal(restored.files.at(-1).text,text);
  assert.equal((await plugin(fourth)).status,404);
  const saved=await collections.vaults.findOne({});
  assert.deepEqual(saved.canvasDevices,[]);
  assert.deepEqual(saved.live,live);
  assert.equal(saved.previewed,false);
  for(const name of ['gitReview','packageReview','draftPreviewRevision']) assert.ok(!(name in saved));
  const fifth=await issue(9);
  assert.equal((await plugin(fifth)).status,200);
  assert.equal((await call('/auth/logout',{})).status,204);
  assert.equal((await plugin(fifth)).status,404);
});

test('retired collaboration endpoints and actions cannot grant access', { skip: !hasDatabase }, async t => {
  const {origin,login}=await fixture(t);
  const headers=await login();
  const call = async (cookie, path, status, body, method = body ? 'PUT' : 'GET') => {
    const res = await fetch(`${origin}/api/v1${path}`, { method, headers: { ...headers, Cookie: cookie, Origin: origin,
      ...(body && { 'Content-Type': 'application/json' }) }, body: JSON.stringify(body) });
    assert.equal(res.status, status, `${method} ${path}: ${res.status}`);
    if (status === 204) return;
    return res.json();
  };
  const owner=headers.Cookie;
  const workspace = (await call(owner, '/workspaces', 200)).workspaces[0];
  const vaults = `/workspaces/${workspace.id}/vaults`;
  const file = { path: 'Design.canvas', text: '{"nodes":[]}' };
  const other = { path: 'Other.canvas', text: 'private source' };
  const created = await call(owner, vaults, 201, { name: 'Boards', notes: [{ path: 'Secret.md', text: 'private note' }],
    resources: [file, other] }, 'POST');
  const draft = `${vaults}/${created.id}`, route = `${draft}/canvas`;
  const shared = '/shared-canvases';
  await call('', route, 401);
  await call(owner, shared, 404);
  await call(owner, shared+'/code', 404, {}, 'POST');
  await call(owner, shared+'/'+randomUUID(), 404);
  await call(owner, route, 400, {action:'share',path:file.path,code:randomUUID(),label:'Test',revision:1});
  await call(owner, route, 400, {action:'revoke',id:randomUUID(),revision:1});
  const deleted=await call(owner, route, 200, {action:'delete',path:file.path,revision:1});
  const restored=await call(owner, route, 200, {action:'restore',id:deleted.trash[0].id,revision:2});
  assert.deepEqual(restored.files,[other,file]);
  assert.equal('editors' in restored,false);
  const linked={...file,text:'{"nodes":[{"id":"card","type":"file","file":"Card.md"}]}'};
  const convert={action:'create',revision:3,note:{path:'Card.md',text:'Private card'},resources:[other,linked]};
  await call(owner,draft,400,{...convert,canvasDevices:[]},'PATCH');
  await call(owner,draft,400,{...convert,note:{path:'Secret.md',text:'Duplicate'}},'PATCH');
  assert.deepEqual((await call(owner,route,200)).files,restored.files);
  const saved=await call(owner,draft,200,convert,'PATCH');
  await call(owner,draft,409,convert,'PATCH');
  const current=await call(owner,draft,200);
  assert.equal(current.revision,4);
  assert.deepEqual(current.notes.at(-1),{...convert.note,id:saved.noteId});
  assert.deepEqual(current.resources,convert.resources);
  assert.deepEqual(current.settings.included,[]);
});
