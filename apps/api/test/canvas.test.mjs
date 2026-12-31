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
  const {origin,collections}=await fixture(t);
  const headers={Origin:origin,'Content-Type':'application/json'};
  const call=(route,body)=>fetch(origin+'/api/v1'+route,{method:body?'POST':'GET',headers,body:JSON.stringify(body)});
  const signup=await call('/auth/register',{email:`${randomUUID()}@example.com`,password:randomUUID()});
  headers.Cookie=signup.headers.get('set-cookie').split(';')[0];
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
  assert.equal((await call('/auth/logout',{})).status,204);
  assert.equal((await plugin(fourth)).status,404);
});

test('Canvas grants isolate files and revoke atomically; recovery never restores sharing', { skip: !hasDatabase }, async t => {
  const { origin, collections } = await fixture(t);
  const call = async (cookie, path, status, body, method = body ? 'PUT' : 'GET') => {
    const res = await fetch(`${origin}/api/v1${path}`, { method, headers: { Cookie: cookie, Origin: origin,
      ...(body && { 'Content-Type': 'application/json' }) }, body: JSON.stringify(body) });
    assert.equal(res.status, status, `${method} ${path}: ${res.status}`);
    if (status === 204) return;
    if (path === '/auth/register') return res.headers.get('set-cookie').split(';')[0];
    return res.json();
  };
  const register = () => call('', '/auth/register', 201, { email: `${randomUUID()}@example.com`, password: randomUUID() }, 'POST');
  const owner = await register(), guest = await register(), stranger = await register();
  const workspace = (await call(owner, '/workspaces', 200)).workspaces[0];
  const vaults = `/workspaces/${workspace.id}/vaults`;
  const file = { path: 'Design.canvas', text: '{"nodes":[]}' };
  const other = { path: 'Other.canvas', text: 'private source' };
  const created = await call(owner, vaults, 201, { name: 'Boards', notes: [{ path: 'Secret.md', text: 'private note' }],
    resources: [file, other] }, 'POST');
  const draft = `${vaults}/${created.id}`, route = `${draft}/canvas`;
  const shared = '/shared-canvases';
  await call('', route, 401);
  await call(guest, route, 404);
  const { code } = await call(guest, `${shared}/code`, 200, {}, 'POST');
  assert.deepEqual(await call(guest, shared, 200), { code, items: [] });
  const grant = { action: 'share', code, label: 'Owner-only label', path: file.path, revision: 1 };
  const state = await call(owner, route, 200, grant);
  const id = state.editors[0].id, access = `${shared}/${id}`;
  assert.deepEqual(await call(guest, shared, 200), { code, items: [{ id, path: file.path }] });
  await call('', access, 401);
  await call(stranger, access, 404);
  await call(guest, draft, 404);
  await call(guest, `${route}/history?path=${file.path}`, 404);
  await call(guest, `${access}?since=2`, 204);
  assert.deepEqual(await call(guest, access, 200), { revision: 2, files: [file] });
  await call(guest, access, 400, grant);
  await call(guest, access, 404, { action: 'save', revision: 2, files: [other] });
  await call(guest, access, 404, { action: 'save', revision: 2, files: [] });
  await collections.vaults.updateOne({ name: 'Boards' }, { $set: { previewed: true } });
  const changed = { ...file, text: '{"nodes":[],"edges":[]}' };
  const save = { action: 'save', revision: 2, files: [changed] };
  assert.deepEqual(await call(guest, access, 200, save), { revision: 3, files: [changed] });
  assert.equal((await collections.vaults.findOne({ name: 'Boards' })).previewed, false);
  await call(owner, route, 409, { ...save, files: [file, other] });
  const history = await call(owner, `${route}/history?path=${file.path}`, 200);
  assert.equal(history.entries[0].text, file.text);
  assert.deepEqual((await call(owner, draft, 200)).resources, [changed, other]);
  await call(owner, route, 200, { action: 'revoke', id, revision: 3 });
  await call(guest, access, 404);
  await call(guest, access, 404, { ...save, revision: 4 });
  const next = await call(owner, route, 200, { ...grant, revision: 4 });
  const second = `${shared}/${next.editors[0].id}`;
  await call(guest, second, 200);
  await call(owner, draft, 200, { action: 'resources', revision: 5, resources: [other] }, 'PATCH');
  await call(guest, second, 404);
  const trash = (await call(owner, route, 200)).trash[0];
  const restored = await call(owner, route, 200, { action: 'restore', revision: 6, id: trash.id });
  assert.deepEqual(restored.files, [other, changed]);
  assert.deepEqual(restored.editors, []);
  await call(guest, second, 404);
  const deleted = await call(owner, route, 200, { action: 'save', revision: 7, files: [other] });
  await call(owner, route, 200, { action: 'purge', revision: 8, id: deleted.trash[0].id });
  assert.deepEqual(await call(owner, `${route}/history?path=${file.path}`, 200), { entries: [] });
});
