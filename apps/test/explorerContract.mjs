import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { newVault } from '../api/dist/catalog.js';
import { changeTree,explorerMutation } from '../api/dist/explorerDraft.js';
import { changeNote } from '../api/dist/noteDraft.js';

const identifier=()=>randomBytes(12).toString('hex');
export async function exerciseExplorer(catalog,notes,editor) {
  const owner=identifier();
  const workspace=await catalog.open(owner,(await catalog.create(owner,'Explorer')).id);
  const board={path:'Board.canvas',text:JSON.stringify({nodes:[{type:'file',file:'Drafts/Intro.md'}],custom:'preserved'})};
  const base={path:'Index.base',text:'filters: file.folder == "Drafts"\nviews: []'};
  const seed=newVault({name:'Research',notes:[
    {path:'Drafts/Intro.md',text:'First draft'},
    {path:'Read.md',text:'[[Drafts/Intro|Start]]\n[Start](Drafts/Intro.md)\n`[[Drafts/Intro]]`'},
  ],resources:[board,base]});
  const id=seed.notes[0].id;
  seed.settings.included=[id];
  seed.settings.resourcePaths=[board.path];
  const key={workspaceId:workspace.id,vaultId:await workspace.createVault(seed)};
  const open=()=>editor.openVault(key);
  const tree=()=>editor.readTree(key);
  const run=input=>changeTree(editor,key,explorerMutation.parse(input));
  const organize=(revision,operation,paths,options={})=>run({revision,action:'organize',
    command:{operation,paths,destination:'',...options}});
  const incoming={action:'import',revision:1,notes:[{path:'drafts/intro.md',text:'Reviewed edit'},
    {path:'New.md',text:'Private addition'}],resources:[{path:'New.base',text:'views: []'}],
    replace:['Drafts/Intro.md'],shared:[]};
  const wrong={...key,workspaceId:identifier()};
  assert.equal(await editor.readTree(wrong),null);
  assert.equal((await changeTree(editor,wrong,incoming)).status,404);
  const initial=await open();
  for(const extra of [{replace:[]},{notes:[{path:'_Private.md',text:''}]},
    {notes:[{path:'Index.base/Child.md',text:''}]},{notes:[{path:'New.md',text:''},{path:'NEW.md',text:''}]}])
    assert.equal((await run({...incoming,...extra})).status,400);
  assert.deepEqual(await open(),initial);
  assert.equal(await notes.favorite(key,id,true),true);
  const imported=await run(incoming);
  assert.equal(imported.status,200);
  assert.equal((await run(incoming)).status,409);
  assert.equal((await run({...incoming,revision:2})).status,400);
  assert.deepEqual(imported.body.notes[0],{...seed.notes[0],text:'Reviewed edit'});
  assert.deepEqual(imported.body.notes[1],seed.notes[1]);
  assert.deepEqual(imported.body.resources,[board,base,...incoming.resources]);
  assert.deepEqual(imported.body.settings.included,[id]);
  assert.deepEqual(imported.body.settings.resourcePaths,[board.path]);
  assert.equal((await tree()).history[0].text,'First draft');

  const move=await organize(2,'move',['Drafts'],{name:'Guides'});
  assert.equal(move.status,200);
  assert.equal(move.body.notes[0].id,id);
  assert.equal(move.body.notes[1].text,'[[Guides/Intro|Start]]\n[Start](Guides/Intro.md)\n`[[Drafts/Intro]]`');
  assert.deepEqual(JSON.parse(move.body.resources[0].text),{nodes:[{type:'file',file:'Guides/Intro.md'}],custom:'preserved'});
  assert.match(move.body.resources[1].text,/file.folder == "Guides"/);
  assert.equal((await tree()).fileHistory.length,2);
  assert.equal((await organize(3,'folder',[],{name:'Empty'})).status,200);
  const copied=await organize(4,'copy',['Guides/Intro.md','Board.canvas'],{destination:'Empty'});
  assert.equal(copied.status,200);
  const copy=copied.body.notes.find(n=>n.path==='Empty/Intro.md');
  assert.notEqual(copy.id,id);
  assert.deepEqual(copied.body.settings.included,[id]);
  assert.deepEqual(copied.body.settings.resourcePaths,[board.path]);
  assert.deepEqual((await open()).order,copied.body.order);
  const removed=await organize(5,'trash',['Empty']);
  assert.equal(removed.body.trash[0].id,copy.id);
  assert.equal(removed.body.trash[0].text,undefined);
  const reordered=await organize(6,'move',['Read.md'],{before:'Guides'});
  assert.equal(reordered.status,200);
  const view=await open();
  assert.equal(view.order.indexOf('Read.md')+1,view.order.indexOf('Guides'));
  assert.deepEqual(view.favoriteIds,[id]);
  assert.deepEqual(view.trash,removed.body.trash);
  assert.deepEqual(view.resources,removed.body.resources);
  assert.deepEqual(view.folders,reordered.body.folders);
  assert.deepEqual(view.order,reordered.body.order);
  assert.equal((await tree()).fileTrash[0].path,'Empty/Board.canvas');

  // Force a Markdown save between the Explorer read and conditional write.
  const competing={...editor,async saveTree(...args) {
    const edit=await changeNote(notes,key,{action:'edit',revision:7,id,note:{path:'Guides/Intro.md',text:'Winner'}});
    assert.equal(edit.status,200);
    return editor.saveTree(...args);
  }};
  const lost=await changeTree(competing,key,{action:'organize',revision:7,
    command:{operation:'trash',paths:['Guides'],destination:''}});
  assert.equal(lost.status,409);
  const after=await open();
  assert.equal(after.revision,8);
  assert.equal(after.notes[0].text,'Winner');
  for(const field of ['resources','favoriteIds','trash','settings','order','folders'])
    assert.deepEqual(after[field],view[field]);
  assert.equal((await workspace.listVaults(true))[0].revision,8);
}
