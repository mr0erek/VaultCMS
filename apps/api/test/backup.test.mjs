import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { createServer as http } from 'node:http';
import { createServer as tcp } from 'node:net';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { buffer } from 'node:stream/consumers';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { Decrypter, generateIdentity, identityToRecipient } from 'age-encryption';
import { ObjectId } from 'mongodb';
import { createBackup,readBackup } from '../dist/backupArchive.js';
import { readConfig } from '../dist/config.js';
import { requireInstallation } from '../dist/owner.js';
import { restoreBackup } from '../dist/restoreBackup.js';
import { localStore } from '../dist/storage.js';
import { fixture,hasDatabase } from './fixture.mjs';
import { sqlite } from './sqlite.mjs';
import { exerciseMigration } from '../../test/migrationContract.mjs';
import { rehearseContent } from '../dist/sqlRehearsal.js';

test('SQL rehearsal preserves private content and leaves every publication offline',async t=>{
  await exerciseMigration(sqlite(t));
});

test('SQL rehearsal refuses existing databases and never verifies an interrupted import',async t=>{
  const db=sqlite(t);
  db.connection.exec('CREATE TABLE vaultcms_site(id INTEGER PRIMARY KEY); INSERT INTO vaultcms_site VALUES(1)');
  let opened=false;
  await assert.rejects(rehearseContent(db,async()=>{opened=true;}));
  assert.equal(opened,false);
  assert.equal(db.connection.prepare('SELECT id FROM vaultcms_site').get().id,1);
  assert.equal(db.connection.prepare("SELECT count(*) AS n FROM sqlite_schema WHERE name LIKE 'private_%'").get().n,0);
  const interrupted=sqlite(t);
  await assert.rejects(rehearseContent(interrupted,async receiver=>{
    await receiver.document('workspaces',{_id:new ObjectId(),name:'Private',nameKey:'private'});
    throw Error('Interrupted');
  }),/Interrupted/);
  assert.equal(interrupted.connection.prepare('SELECT state FROM private_rehearsal').get().state,'loading');
  await assert.rejects(rehearseContent(interrupted,async()=>{opened=true;}));
  assert.equal(opened,false);
});

const database={skip:!hasDatabase};
const sha=data=>createHash('sha256').update(data).digest('hex');
const secret=()=>randomBytes(32).toString('hex');
const env=f=>({NODE_ENV:'production',MONGODB_URI:process.env.TEST_MONGODB_URI,MONGODB_DATABASE:f.db.databaseName,
  APP_ORIGIN:'https://editor.example.org',PUBLIC_ORIGIN:'https://reader.example.org',SESSION_SECRET:secret(),
  MFA_KEY:f.mfaKey,STORAGE_DRIVER:'local',LOCAL_STORAGE_PATH:f.mediaRoot,CLAMAV_DISABLED:'true'});
async function setup(t) {
  const dir=await mkdtemp(join(tmpdir(),'vaultcms-archive-test-'));
  t.after(()=>rm(dir,{recursive:true,force:true,maxRetries:3}));
  const key=join(dir,'identity.key'),pub=join(dir,'recipient.pub'),path=join(dir,'copy.age');
  const source=await fixture(t);
  const workspaceId=new ObjectId(),id=new ObjectId(),note={id:randomUUID(),path:'Private.md',text:secret()};
  const bytes=randomBytes(1024**2+143);
  const file={id:randomUUID(),name:'picture.png',mime:'image/png',size:bytes.length};
  const media=join('vaultcms',String(id),file.id);
  await mkdir(join(source.mediaRoot,'vaultcms',String(id)),{recursive:true});
  await writeFile(join(source.mediaRoot,media),bytes);
  const token=secret(),other=secret(),now=new Date();
  const live={title:'Reviewed',notes:[{...note,text:'Public copy'}],media:[file],theme:'dusk'};
  const {workspaces,vaults,releases,studioPresets,rssInboxes,deployments,publications}=source.collections;
  await workspaces.insertOne({_id:workspaceId,name:'Workspace',nameKey:'workspace',ownerId:source.ownerId});
  const quarantined=new ObjectId();
  await workspaces.insertOne({_id:quarantined,name:other,nameKey:other,ownerId:new ObjectId()});
  await vaults.insertOne({workspaceId:quarantined,nameKey:'other',notes:[{text:other}]});
  const vault={_id:id,workspaceId,name:'Research',nameKey:'research',revision:7,updatedAt:now,notes:[note],
    history:[{...note,text:'older',savedAt:now,revision:3}],trash:[{...note,id:randomUUID(),path:'Removed.md'}],
    resources:[{path:'Map.canvas',text:'{}'},{path:'Index.base',text:'views: []'}],fileTrash:[],fileHistory:[],
    media:[{...file,backend:'local'}],settings:{title:'Private',theme:'dusk',included:[note.id],mediaIds:[]},
    live,publishedAt:now,publicSlug:'reviewed',previewed:true,draftPreviewRevision:7,previewDeployment:1,
    canvasDevices:[{digest:token}],canvasEditors:[{code:token}],gitReview:{digest:token},packageReview:{digest:token}};
  await vaults.insertOne(vault);
  await releases.insertOne({workspaceId,version:1,label:'First',createdAt:now,fingerprint:secret(),counts:{notes:1}});
  await studioPresets.insertOne({_id:id,workspaceId,version:1,entries:[{name:'Preset',settings:vault.settings}]});
  await rssInboxes.insertOne({_id:workspaceId,version:1,feeds:[{title:'Research feed'}]});
  await deployments.insertOne({workspaceId,vaultId:id,revision:3,publishedAt:now,archivedAt:now,site:{...live,title:'Older'}});
  await publications.insertOne({workspaceId,vaultId:id,active:false,projectId:token});
  return {source,dir,key,pub,path,workspaceId,id,media,file,bytes,note,token,other,vault};
}

test('SQL rehearsal CLI checks an encrypted MongoDB archive offline and emits only counts',database,async t=>{
  const {source,dir,key,path,workspaceId,id,media,file,bytes,note,token,other,vault}=await setup(t);
  const {vaults,releases,studioPresets,rssInboxes}=source.collections;
  const now=new Date(),feedSecret=secret();
  await vaults.updateOne({_id:id},{$set:{
    'trash.0.savedAt':now,'trash.0.revision':4,favoriteIds:[note.id],library:{version:6,entries:[]},
    editedAt:{[note.id]:now},listedSince:{[note.id]:now},folders:['Folder'],order:[note.path],
    history:Array.from({length:4},(_,i)=>({...note,text:'x'.repeat(160000)+'🧭',savedAt:now,revision:i+1})),
  }});
  await releases.updateOne({workspaceId},{$set:{counts:{notes:1,canvases:1,bases:1,attachments:1}}});
  await studioPresets.updateOne({_id:id},{$set:{version:5,entries:[{id:randomUUID(),name:'Private layout',
    savedAt:now,settings:vault.settings}]}});
  await rssInboxes.updateOne({_id:workspaceId},{$set:{version:8,feeds:[{
    title:'Research',id:randomUUID(),url:`https://example.org/feed?key=${feedSecret}`,folder:'My subscriptions',
    refreshed:now.toISOString(),entries:[{id:secret(),url:'https://example.org/article',title:'Example',
      summary:'Private summary',date:'',received:now.toISOString(),starred:true,read:false}],
  }]}});
  const identity=await generateIdentity();
  await writeFile(key,identity,{flag:'wx',mode:0o600});
  const report=await createBackup(source.db,source.ownerId,{local:localStore(source.mediaRoot)},path,
    await identityToRecipient(identity));
  const before=await vaults.findOne({_id:id});
  const run=async(hash,archive=path,...extra)=>{
    const child=spawn(process.execPath,[fileURLToPath(new URL('../dist/backup.js',import.meta.url)),
      'rehearse-sql',archive,key,hash,...extra],{
      env:{SystemRoot:process.env.SystemRoot,TEMP:dir,TMP:dir,TMPDIR:dir,MONGODB_URI:'disabled'}});
    const [out,err,[status]]=await Promise.all([buffer(child.stdout),buffer(child.stderr),once(child,'close')]);
    const output=out.toString()+err.toString();
    for(const value of [dir,source.mfaKey,source.db.databaseName,String(id),String(workspaceId),note.text,token,other,
      file.name,file.id,feedSecret,identity,'Private layout','My subscriptions',hash])
      assert.ok(!output.includes(value),'Sensitive SQL rehearsal output');
    return {status,out:out.toString(),err:err.toString()};
  };
  const wrong=await run(secret());
  assert.equal(wrong.status,1);
  assert.match(wrong.err,/trusted SHA-256/);
  assert.equal((await run(report.sha256,path,'--confirm',secret())).status,1);
  const result=await run(report.sha256);
  assert.equal(result.status,0,result.err);
  const {sha256,...counts}=report;
  assert.deepEqual(JSON.parse(result.out),{...counts,schema:1,candidates:2,duplicates:0,sqlVerified:true});
  assert.deepEqual(await vaults.findOne({_id:id}),before);
  assert.deepEqual(await readFile(join(source.mediaRoot,media)),bytes);
  assert.equal(sha(await readFile(path)),sha256);
  assert.deepEqual((await readdir(dir)).sort(),['copy.age','identity.key']);
  // A valid encrypted archive can still contain incompatible private
  // records. Report the affected collection without printing its values.
  await vaults.updateOne({_id:id},{$set:{'notes.0.path':note.text}});
  const invalid=join(dir,'incompatible.age');
  const another=await createBackup(source.db,source.ownerId,{local:localStore(source.mediaRoot)},invalid,
    await identityToRecipient(identity));
  const {out,err,status}=await run(another.sha256,invalid);
  assert.equal(status,1);
  assert.equal(out.length,0);
  assert.match(err,/failed during vaults/);
});

test('portable backup CLI isolates authentication, verifies content and requires a new publication review',database,async t=>{
  const {source,dir,key,pub,path,workspaceId,id,media,file,bytes,note,token,other,vault}=await setup(t);
  const target=await fixture(t);
  const run=async(f,args,answer='RESTORE')=>{
    const child=spawn(process.execPath,[fileURLToPath(new URL('../dist/backup.js',import.meta.url)),...args],{
      env:{SystemRoot:process.env.SystemRoot,TEMP:dir,TMP:dir,...(f?env(f):{})}});
    let output='';
    child.stdout.on('data',chunk=>{
      output+=chunk;
      if(output.endsWith('Type RESTORE: ')) child.stdin.end(answer+'\n');
    });
    child.stderr.on('data',chunk=>{output+=chunk;});
    const [status]=await once(child,'close');
    for(const value of [dir,source.mfaKey,target.mfaKey,source.db.databaseName,target.db.databaseName,String(id),
      note.text,token,other,file.name,file.id,'AGE-SECRET-KEY','age1pq1'])
      assert.ok(!output.includes(value),'Sensitive backup output');
    return {status,output};
  };
  assert.equal((await run(null,['keygen',key,pub])).status,0);
  assert.equal((await run(null,['keygen',key,pub])).status,1);
  const created=await run(source,['create',path,pub]);
  assert.equal(created.status,0,created.output);
  const report=JSON.parse(created.output);
  assert.equal(report.bytes,bytes.length);
  assert.equal(report.liveSites,1);
  assert.equal(report.workspaces,1);
  assert.equal((await run(source,['create',path,pub])).status,1);
  const archive=await readFile(path);
  assert.equal(report.sha256,sha(archive));
  assert.ok(!archive.includes(note.text));
  const decrypt=new Decrypter();
  decrypt.addIdentity((await readFile(key,'utf8')).trim());
  const plain=Buffer.from(await decrypt.decrypt(archive));
  assert.ok(plain.includes(note.text) && plain.includes(bytes));
  const user=await source.collections.users.findOne({});
  for(const value of [user.passwordHash,user.loginDigest,user.mfa.encrypted,source.ownerId.id,token,other,'canvasDevices',
    'gitReview','packageReview','backend',source.db.databaseName]) assert.ok(!plain.includes(value),'Unexpected private state');
  const args=[path,key,report.sha256];
  const verify=await run(null,['verify',...args]);
  assert.equal(verify.status,0,verify.output);
  assert.equal(JSON.parse(verify.output).verified,true);
  const dry=await run(target,['restore',...args]);
  assert.equal(dry.status,0,dry.output);
  const plan=JSON.parse(dry.output);
  const apply=['restore',...args,'--confirm',plan.confirmation];
  assert.equal((await run(target,apply,'NO')).status,1);
  assert.equal(await target.collections.workspaces.countDocuments(),0);
  assert.deepEqual(await readdir(target.mediaRoot),[]);
  const restored=await run(target,apply);
  assert.equal(restored.status,0,restored.output);
  assert.match(restored.output,/"restored": true/);
  assert.equal((await run(target,apply)).status,1);
  const db=target.collections;
  assert.ok((await db.workspaces.findOne({})).ownerId.equals(target.ownerId));
  assert.equal(await db.publications.countDocuments(),0);
  assert.equal(await db.deployments.countDocuments(),2);
  for(const name of ['rssInboxes','studioPresets','releases'])
    assert.deepEqual(await db[name].findOne({}),await source.collections[name].findOne({}));
  const saved=await db.vaults.findOne({});
  for(const name of ['notes','history','trash','resources','settings','media']) assert.deepEqual(saved[name],vault[name]);
  for(const name of ['previewed','draftPreviewRevision','previewDeployment','canvasDevices','canvasEditors','gitReview','packageReview','live','publishedAt'])
    assert.ok(!saved[name]);
  assert.deepEqual(await readFile(join(target.mediaRoot,media)),bytes);
  assert.deepEqual(await source.collections.vaults.findOne({_id:id}),vault);
  const headers=await target.login();
  const patch=body=>fetch(`${target.origin}/api/v1/workspaces/${workspaceId}/vaults/${id}`,{method:'PATCH',headers,body:JSON.stringify(body)});
  const publicFile=()=>fetch(`${target.publicOrigin}/api/v1/sites/${id}/media/${file.id}`,{headers:{Range:'bytes=5-18'}});
  assert.equal((await publicFile()).status,404);
  assert.equal((await patch({revision:8,action:'publish'})).status,400);
  assert.equal((await patch({revision:8,action:'reviewDeployment',deployment:7})).status,200);
  assert.equal((await publicFile()).status,404);
  assert.equal((await patch({revision:9,action:'publish',deployment:7})).status,200);
  const result=await publicFile();
  assert.equal(result.status,206);
  assert.deepEqual(Buffer.from(await result.arrayBuffer()),bytes.subarray(5,19));
  assert.deepEqual((await db.vaults.findOne({})).live,vault.live);
});

test('archive verification rejects damaged data, a wrong identity and an untrusted replacement before target writes',database,async t=>{
  const {source,path}=await setup(t);
  const identity=await generateIdentity(),recipient=await identityToRecipient(identity);
  const storage={local:localStore(source.mediaRoot)};
  const report=await createBackup(source.db,source.ownerId,storage,path,recipient);
  const data=await readFile(path);
  await assert.rejects(readBackup(path,await generateIdentity()));
  const target=await fixture(t);
  const config=readConfig(env(target));
  const restore=hash=>restoreBackup(target.db,config,path,identity,hash,secret());
  await assert.rejects(restore(secret()),/trusted SHA/);
  await assert.rejects(restore(report.sha256),/plan changed/);
  for(const corrupt of [data.subarray(0,-1),Buffer.concat([data,Buffer.of(0)]),Buffer.from(data)]) {
    if(corrupt.length===data.length) corrupt[corrupt.length-42]^=1;
    await writeFile(path,corrupt);
    await assert.rejects(readBackup(path,identity));
    await assert.rejects(restore(sha(corrupt)));
  }
  assert.equal(await target.collections.vaults.countDocuments(),0);
  assert.ok(target.ownerId.equals(await requireInstallation(target.db,target.mfaKey)));
});

test('backup checks source jobs and object sizes; restore checks quotas, refuses overwrite and locks partial targets',database,async t=>{
  const {source,path,media,id,bytes}=await setup(t);
  const identity=await generateIdentity(),recipient=await identityToRecipient(identity);
  const backend=`store-${secret()}`;
  await source.collections.vaults.updateOne({_id:id},{$set:{'media.0.backend':backend}});
  const storage={[backend]:localStore(source.mediaRoot)};
  const backup=()=>createBackup(source.db,source.ownerId,storage,path,recipient);
  await source.collections.uploads.insertOne({_id:source.ownerId,expires:new Date(Date.now()+60000)});
  await assert.rejects(backup(),/finish pending/);
  await source.collections.uploads.deleteMany({});
  await writeFile(join(source.mediaRoot,media),bytes.subarray(1));
  await assert.rejects(backup(),/Incomplete attachment/);
  await writeFile(join(source.mediaRoot,media),bytes);
  const {sha256}=await backup();
  const target=await fixture(t);
  const config=readConfig(env(target));
  const restore=(options={},proof)=>restoreBackup(target.db,{...config,...options},path,identity,sha256,proof);
  await assert.rejects(restore({driver:'disabled'}),/writable/);
  await assert.rejects(restore({accountMediaBytes:1}),/limits/);
  const {confirmation}=await restore();
  await assert.rejects(restore({fileLimit:config.fileLimit+1},confirmation),/plan changed/);
  await mkdir(join(target.mediaRoot,'vaultcms',String(id)),{recursive:true});
  const existing=randomBytes(128);
  await writeFile(join(target.mediaRoot,media),existing);
  await assert.rejects(restore({},confirmation),{code:'EEXIST'});
  assert.deepEqual(await readFile(join(target.mediaRoot,media)),existing);
  await assert.rejects(requireInstallation(target.db,target.mfaKey),/Owner unavailable/);
  assert.equal(await target.collections.vaults.countDocuments(),0);
  assert.deepEqual(await readFile(join(source.mediaRoot,media)),bytes);
});

test('named S3 restore scans before conditional creation and verifies the complete object before activation',database,async t=>{
  const {source,dir,path,bytes,id,file}=await setup(t);
  const identity=await generateIdentity();
  const {sha256}=await createBackup(source.db,source.ownerId,{local:localStore(source.mediaRoot)},path,
    await identityToRecipient(identity));
  const events=[];
  let clean=false,corrupt=false,stored;
  const scanner=tcp(socket=>{
    let pending=Buffer.alloc(0),command=true;
    const payload=[];
    socket.on('data',chunk=>{
      pending=Buffer.concat([pending,chunk]);
      if(command) {
        if(pending.length<10) return;
        assert.equal(pending.subarray(0,10).toString(),'zINSTREAM\0');
        pending=pending.subarray(10);
        command=false;
      }
      while(pending.length>=4) {
        const length=pending.readUInt32BE();
        if(!length) {
          assert.deepEqual(Buffer.concat(payload),bytes);
          events.push('scan');
          return socket.end(clean?'stream: OK\0':'stream: test FOUND\0');
        }
        if(pending.length<4+length) return;
        payload.push(pending.subarray(4,4+length));
        pending=pending.subarray(4+length);
      }
    });
  });
  const bucket=http(async(req,res)=>{
    assert.match(req.headers.authorization,/^AWS4-HMAC-SHA256 /);
    assert.equal(req.url.split('?')[0],`/private-test/store-test/vaultcms/${id}/${file.id}`);
    events.push(req.method);
    if(req.method==='PUT') {
      assert.equal(req.headers['if-none-match'],'*');
      stored=await buffer(req);
      return res.end();
    }
    assert.equal(req.headers.range,undefined);
    res.end(corrupt?Buffer.alloc(stored.length):stored);
  });
  for(const server of [scanner,bucket]) {
    server.listen(0,'127.0.0.1');
    await once(server,'listening');
    t.after(()=>{server.close();server.closeAllConnections?.();});
  }
  const connection=join(dir,'storage-connections.json');
  const settings=quotaMiB=>writeFile(connection,JSON.stringify([{name:'store-test',kind:'s3',region:'us-east-1',bucket:'private-test',
    accessKeyId:secret(),secretAccessKey:secret(),endpoint:`http://127.0.0.1:${bucket.address().port}`,
    forcePathStyle:true,allowUploads:true,quotaMiB}]));
  const config=f=>readConfig({...env(f),STORAGE_CONNECTIONS_FILE:connection,STORAGE_DRIVER:'store-test',
    CLAMAV_DISABLED:'false',CLAMD_PORT:String(scanner.address().port)});
  const restore=(f,proof)=>restoreBackup(f.db,config(f),path,identity,sha256,proof);
  const blocked=await fixture(t);
  await settings(1);
  await assert.rejects(restore(blocked),/limits/);
  await settings(2);
  await assert.rejects(restore(blocked,(await restore(blocked)).confirmation),/rejected by the scanner/);
  assert.deepEqual(events,['scan']);
  clean=true;
  corrupt=true;
  const damaged=await fixture(t);
  await assert.rejects(restore(damaged,(await restore(damaged)).confirmation),/readback failed/);
  await assert.rejects(requireInstallation(damaged.db,damaged.mfaKey));
  assert.equal(await damaged.collections.vaults.countDocuments(),0);
  corrupt=false;
  stored=undefined;
  const target=await fixture(t);
  await restore(target,(await restore(target)).confirmation);
  assert.deepEqual(events,['scan','scan','PUT','GET','scan','PUT','GET']);
  assert.deepEqual(stored,bytes);
  assert.equal((await target.collections.vaults.findOne({})).media[0].backend,config(target).driver);
  assert.ok(target.ownerId.equals(await requireInstallation(target.db,target.mfaKey)));
});

test('text-only backup restores with uploads disabled and no source storage',database,async t=>{
  const {source,path,id}=await setup(t);
  await source.collections.vaults.updateOne({_id:id},{$set:{media:[],live:null,publishedAt:null}});
  const identity=await generateIdentity();
  const {sha256}=await createBackup(source.db,source.ownerId,{},path,await identityToRecipient(identity));
  const target=await fixture(t);
  const config=readConfig({...env(target),INSTALL_PROFILE:'cloud',STORAGE_DRIVER:'disabled',LOCAL_STORAGE_PATH:undefined});
  const restore=proof=>restoreBackup(target.db,config,path,identity,sha256,proof);
  const plan=await restore();
  assert.equal(plan.files,0);
  assert.equal((await restore(plan.confirmation)).restored,true);
  assert.equal(await target.collections.vaults.countDocuments(),1);
});
