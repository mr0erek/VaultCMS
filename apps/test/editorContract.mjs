import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { generateSync } from 'otplib';
import { seedSqlOwner } from './accessContract.mjs';
import { sqlCatalog } from '../api/dist/sqlCatalog.js';
import { draftSchema,sqlNotes } from '../api/dist/sqlNotes.js';
import { sessionDatabase,sqlOwner,AccessChanged } from '../api/dist/sqlOwner.js';

export const origin='https://editor.example.org',publicOrigin='https://reader.example.net';
export const secret=()=>randomBytes(32).toString('hex');
export async function prepareEditor(db,fixture) {
  const account=await seedSqlOwner(db,fixture);
  await db.batch(draftSchema.map(sql=>db.prepare(sql)));
  return account;
}

// Run the same requests through Node Fetch + SQLite and workerd + local D1.
// Never include response bodies, login addresses or cookies in diagnostics.
export async function exerciseEditor(db,account,send,attachments) {
  const {credentials,codes}=account;
  let cookie='',csrf='';
  const call=async(status,method,path,body,headers={},host=origin)=>{
    const response=await send(host+path,{method,headers:{
      ...(cookie && {Cookie:cookie}),...(csrf && {'X-CSRF-Token':csrf}),
      ...(method!=='GET' && {Origin:origin,'Content-Type':'application/json'}),...headers,
    },body:body===undefined?undefined:JSON.stringify(body)});
    assert.equal(response.status,status,`${method} ${status} expected, got ${response.status}`);
    assert.match(response.headers.get('cache-control'),/no-store/);
    assert.equal(response.headers.get('referrer-policy'),'no-referrer');
    assert.ok(!response.headers.has('access-control-allow-origin'));
    return response;
  };
  const api=(status,method,path,...rest)=>call(status,method,'/api/v1'+path,...rest);
  const get=async path=>(await api(200,'GET',path)).json();
  const signIn=async code=>{
    const response=await api(204,'POST','/auth/login',{...credentials,code});
    const value=response.headers.get('set-cookie');
    assert.ok(/^__Host-vaultcms\.sid=[\w-]{43}; Path=\/; HttpOnly; Secure; SameSite=Strict; Max-Age=86400$/.test(value));
    cookie=value.split(';')[0];
    const me=await get('/auth/me');
    assert.equal(me.storage.backend,attachments?'r2':'disabled');
    assert.equal(me.publicOrigin,publicOrigin);
    assert.ok(me.user.email===credentials.email && /^[\w-]{43}$/.test(me.csrf));
    csrf=me.csrf;
  };
  await call(404,'GET','/');
  await call(404,'GET','/setup');
  await call(404,'GET','/assets/editor.js');
  await call(404,'GET','/'+credentials.slug,undefined,{},publicOrigin);
  await api(401,'GET','/workspaces');
  const login=await call(200,'GET','/'+credentials.slug);
  assert.match(login.headers.get('content-security-policy'),/script-src 'nonce-/);
  assert.ok(!(await login.text()).includes('NONCE'));
  const valid={...credentials,code:codes[0]};
  await api(403,'POST','/auth/login',valid,{Origin:publicOrigin});
  await api(404,'POST','/auth/login',{...valid,slug:'x'.repeat(43)});
  await api(401,'POST','/auth/login',credentials);
  if(account.enrollmentCode) await api(401,'POST','/auth/login',{...credentials,code:account.enrollmentCode});
  await signIn(account.enrollmentCode?codes[2]:generateSync({secret:account.secret}));
  const first=cookie,firstToken=csrf;
  await call(200,'GET','/');
  await api(401,'GET','/auth/me',undefined,{Cookie:`${cookie}; ${cookie}`});
  await api(403,'POST','/workspaces',{name:'Blocked'},{'X-CSRF-Token':''});
  await api(403,'POST','/workspaces',{name:'Blocked'},{Origin:publicOrigin});
  await api(415,'POST','/workspaces',{name:'Blocked'},{'Content-Type':'text/plain'});
  await api(413,'POST','/workspaces',{name:'x'.repeat(17000)});
  const {workspaces}=await get('/workspaces');
  assert.equal(workspaces.length,1);
  const workspaceId=workspaces[0].id,root=`/workspaces/${workspaceId}`,vaults=root+'/vaults';
  const manifest={version:1,fingerprint:secret(),counts:{notes:1,canvases:0,bases:0,attachments:0}};
  const record=async label=>(await (await api(200,'POST',root+'/releases',{label,manifest})).json()).release;
  const released=await record('Original');
  assert.deepEqual(await record('Duplicate'),released);
  assert.deepEqual(await get(root+'/releases'),{releases:[released],limit:50});
  assert.deepEqual(await get(root+'/rss'),{version:0,feeds:[]});
  const foreign=await sqlCatalog(db).create('f'.repeat(24),'Foreign');
  const other='/workspaces/'+foreign.id+'/vaults';
  await api(404,'GET',other);
  const note={path:'First.md',text:'Original'},seed={name:'Archive',notes:[note,{path:'Hidden.md',text:'Unselected'}]};
  await api(404,'POST',other,seed);
  if(attachments) await attachments({send,cookie,csrf,api,get,vaults,other});
  const {id:vaultId}=await (await api(201,'POST',vaults,seed)).json();
  const vault=vaults+'/'+vaultId,key={workspaceId,vaultId};
  const initial=await get(vault),id=initial.notes[0].id;
  assert.deepEqual(initial.settings.included,[]);
  const edit={action:'edit',revision:1,id,note:{...note,text:'Edited'}};
  await api(403,'PATCH',vault,edit,{'X-CSRF-Token':'invalid'});
  await api(404,'PATCH',other+'/'+vaultId,edit);
  await api(400,'PATCH',vault,{...edit,owner:account.id});
  await api(200,'PATCH',vault,edit);
  await api(409,'PATCH',vault,edit);
  assert.equal((await get(vault+'/history/'+id)).entries[0].text,note.text);
  const files=[{path:'Map.canvas',text:'{"nodes":[],"edges":[]}'},{path:'List.base',text:'views: []'}];
  await api(200,'PUT',vault+'/canvas',{action:'save',revision:2,files});
  assert.deepEqual((await get(vault+'/canvas')).files,files);
  await api(204,'GET',vault+'/canvas?since=3');
  await api(200,'PATCH',vault,{action:'organize',revision:3,command:{operation:'folder',paths:[],destination:'',name:'Folder'}});
  await api(200,'POST',vault+'/presets',{version:0,action:'save',revision:4,name:'Layout'});
  assert.equal((await get(vault+'/presets')).version,1);
  const settings={...initial.settings,included:[id],slug:'reviewed'};
  const preview=async revision=>api(200,'PATCH',vault,{action:'preview',revision,settings});
  await preview(4);
  await api(204,'PATCH',vault+'/favorite',{id,favorite:true});
  await api(200,'PUT',vault+'/library',{version:0,entries:[]});
  assert.deepEqual((await get(vault+'/preview/5')).notes.map(n=>n.text),['Edited']);
  await api(200,'PATCH',vault,{...edit,revision:5,note:{...note,text:'Revised'}});
  await api(409,'GET',vault+'/preview/5');
  await api(400,'PATCH',vault,{action:'publish',revision:6});
  const store=sqlNotes(db);
  assert.equal(await store.live(key),null);
  await preview(6);
  await api(200,'PATCH',vault,{action:'publish',revision:7});
  await api(200,'PATCH',vault,{...edit,revision:8});
  assert.deepEqual((await store.live(key)).notes.map(n=>n.text),['Revised']);
  await api(200,'PATCH',vault,{action:'unpublish',revision:9});
  assert.equal(await store.live(key),null);
  assert.equal((await get(vault+'/deployments')).items.length,1);
  await api(404,'GET','/sites/'+vaultId);
  const handle=first.split('=')[1],{actor}=await sqlOwner(db).resume(handle);
  const guarded=sessionDatabase(db,actor,handle,true,workspaceId);
  const readOnly=sessionDatabase(db,actor,handle,false,workspaceId);
  assert.throws(()=>readOnly.prepare('DELETE FROM private_note_heads'),AccessChanged);
  await assert.rejects(guarded.batch([db.prepare('DELETE FROM private_note_heads')]),AccessChanged);
  await assert.rejects(sqlNotes(sessionDatabase(db,actor,secret(),true,workspaceId)).read(key),AccessChanged);
  const pending=sqlNotes(guarded);
  const before=await pending.read(key);
  // A still-valid login cannot write through an old workspace grant.
  const owner=value=>db.prepare('UPDATE private_workspaces SET owner=? WHERE id=?').bind(value,workspaceId).all();
  await owner('e'.repeat(24));
  await assert.rejects(pending.favorite(key,id,false),AccessChanged);
  await assert.rejects(pending.read(key),AccessChanged);
  await owner(account.id);
  assert.deepEqual((await get(vault)).favoriteIds,[id]);
  // Sign in on a second device and revoke the first after its read but
  // before the corresponding multi-statement draft commit.
  cookie=csrf='';
  await signIn(codes[0]);
  await api(401,'POST','/auth/login',valid);
  await api(403,'PATCH',vault,{...edit,revision:10},{'X-CSRF-Token':firstToken});
  await api(204,'DELETE','/auth/security/devices/'+actor.deviceId);
  await assert.rejects(pending.save(key,before,{notes:[],updatedAt:new Date(),editedAt:{}}),AccessChanged);
  await assert.rejects(pending.read(key),AccessChanged);
  await api(401,'PATCH',vault,{...edit,revision:10},{Cookie:first,'X-CSRF-Token':firstToken});
  assert.equal((await get(vault)).revision,10);
  assert.equal((await get(vault)).notes.length,2);
  await api(204,'POST','/auth/logout-all');
  await api(401,'GET',vault);
  await call(404,'GET','/');
}
