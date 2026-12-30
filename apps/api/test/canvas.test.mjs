import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { fixture, hasDatabase } from './fixture.mjs';
import { tsImport } from 'tsx/esm/api';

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
