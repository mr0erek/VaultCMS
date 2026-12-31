import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { chromium } from 'playwright';
import { unzipSync,strFromU8 } from 'fflate';
import { randomUUID } from 'node:crypto';

async function cloudBoard(t,page) {
  const {fixture}=await import('../api/test/fixture.mjs');
  const {origin,collections}=await fixture(t);
  const headers={Origin:origin,'Content-Type':'application/json'};
  async function owner(path,body,method='POST') {
    const res=await fetch(origin+'/api/v1'+path,{method,headers,body:JSON.stringify(body)});
    assert.ok(res.ok,`${method} ${path} returned ${res.status}`);
    if(!headers.Cookie)headers.Cookie=res.headers.get('set-cookie').split(';')[0];
    return res.json();
  }
  await owner('/auth/register',{email:`${randomUUID()}@example.com`,password:randomUUID()});
  const base=`/workspaces/${(await collections.workspaces.findOne({}))._id}/vaults`;
  const file={path:'Cloud.canvas',text:'{"nodes":[],"edges":[]}'};
  const {id}=await owner(base,{name:'Cloud',notes:[{path:'Private.md',text:'local only'}],resources:[file]});
  const path=base+'/'+id+'/canvas';
  const {token}=await owner(path+'/obsidian',{revision:1,path:file.path,enable:true});
  await page.exposeFunction('cloudRequest',async ({url,headers,body,method})=>{
    assert.equal(url,origin+'/api/v1/obsidian/canvas');
    const res=await fetch(url,{method,headers,body,redirect:'error'});
    return {status:res.status,json:await res.json()};
  });
  return {origin,token,async reset(){
    const saved=await owner(path,undefined,'GET');
    assert.equal(saved.revision,3);
    assert.equal(JSON.parse(saved.files[0].text).nodes[0].custom.value,7);
    await owner(path,{action:'save',revision:saved.revision,files:[file]},'PUT');
    const vault=await collections.vaults.findOne({});
    assert.equal(vault.live??null,null);
    assert.equal(vault.previewed,false);
  }};
}

// Exercise the packaged view with disposable files. No installed Obsidian
// profile, cloud credentials or real user notes are involved.
test('desktop package opens and saves a board, preserves extension data and detects competing writes',async t=>{
  const files=unzipSync(await readFile(new URL('dist/vaultcms-canvas.zip',import.meta.url)));
  assert.deepEqual(Object.keys(files).sort(),['licenses.txt','main.js','manifest.json'].map(f=>'vaultcms-canvas/'+f));
  assert.equal(JSON.parse(strFromU8(files['vaultcms-canvas/manifest.json'])).id,'vaultcms-canvas');
  const main=strFromU8(files['vaultcms-canvas/main.js']);
  const browser=await chromium.launch({executablePath:process.env.TEST_BROWSER_PATH||undefined});
  t.after(()=>browser.close());
  const page=await browser.newPage();
  const cloud=process.env.TEST_MONGODB_URI?await cloudBoard(t,page):undefined;
  const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  await page.route('https://example.org/**',r=>r.fulfill({contentType:'text/html',body:'<div id="pane" style="height:700px"></div>'}));
  await page.goto('https://example.org/');
  await page.evaluate(()=>{
    const proto=HTMLElement.prototype;
    proto.createEl=function(tag,opts={}){
      const el=document.createElement(tag);
      if(opts.text)el.textContent=opts.text;
      if(opts.placeholder)el.placeholder=opts.placeholder;
      if(opts.type)el.type=opts.type;
      this.append(el);return el;
    };
    proto.createDiv=function(){return this.createEl('div');};
    proto.setText=function(text){this.textContent=text;};
    proto.empty=function(){this.replaceChildren();};
    window.module={exports:{}};
    window.notices=[];
    window.require=()=>({
      Plugin:class {
        registerView(_,create){window.view=create();}
        registerEvent(){} addCommand(){}
      },
      ItemView:class {
        constructor(){this.contentEl=document.querySelector('#pane');this.app=window.app;}
        async setState(){}
      },
      Modal:class {
        constructor(){this.contentEl=document.body.createDiv();}
        open(){this.onOpen();}
        close(){this.onClose();this.contentEl.remove();}
      },
      Notice:class {constructor(message){window.notices.push(message);}},
      requestUrl:async req=>{
        window.exchange=req;
        if(window.cloudRequest)return window.cloudRequest(req);
        return {status:200,json:{path:'Cloud.canvas',revision:2,text:'{"nodes":[],"edges":[]}'}};
      },
    });
    window.board={nodes:[{id:'first',type:'text',text:'First',x:0,y:0,width:220,height:120,custom:{value:7}}],
      edges:[{id:'loop',fromNode:'first',toNode:'first',vaultMeta:{toOffset:.4,custom:'keep'},extra:'test'}],fixture:true};
    window.source=JSON.stringify(window.board,null,2);
    window.copies=[];
    const file={path:'Test.canvas',extension:'canvas',basename:'Test',name:'Test.canvas'};
    window.app={workspace:{on(){},getLeaf:()=>({openFile:f=>{window.native=f.path;}})},vault:{
      getAbstractFileByPath:()=>file,read:async()=>window.source,getFiles:()=>[file],
      create:async(path,text)=>window.copies.push({path,text}),
      process:async(_,fn)=>{window.source=fn(window.source);},
    }};
  });
  await page.addScriptTag({content:main});
  await page.evaluate(async()=>{
    const plugin=new window.module.exports();
    plugin.app=window.app;plugin.onload();
    await window.view.setState({path:'Test.canvas'},{});
  });
  const frame=page.frameLocator('iframe');
  await frame.locator('.board-card').first().waitFor();
  await frame.locator('.react-flow__edge-path').first().waitFor({state:'attached'});
  await frame.locator('.board-card').first().click();
  await frame.getByLabel('Duplicate',{exact:true}).click();
  await page.getByText('Unsaved draft').waitFor();
  await frame.locator('body').press('Control+z');
  await page.getByText('Saved locally').waitFor();
  assert.equal(await page.evaluate(()=>window.view.source===window.source),true);
  await frame.locator('body').press('Control+y');
  await page.getByText('Unsaved draft').waitFor();
  await frame.locator('body').press('Control+s');
  await page.getByText('Saved locally').waitFor();
  const state=await page.evaluate(()=>({data:JSON.parse(window.source),copies:window.copies}));
  assert.equal(state.data.nodes.length,2);
  assert.equal(state.data.nodes[0].custom.value,7);
  assert.equal(state.data.fixture,true);
  assert.equal(state.data.edges[0].vaultMeta.custom,'keep');
  assert.equal(state.data.edges[0].extra,'test');
  assert.equal(JSON.parse(state.copies[0].text).nodes.length,1);
  await page.getByText('Native Canvas',{exact:true}).click();
  assert.equal(await page.evaluate(()=>window.native),'Test.canvas');
  assert.equal(await page.evaluate(()=>window.exchange),undefined);
  async function compare(){
    await page.getByText('Cloud exchange').click();
    await page.getByPlaceholder('https://your-server.example').fill(cloud?.origin??'https://example.org');
    await page.getByPlaceholder('Temporary access code').fill(cloud?.token??'x'.repeat(43));
    await page.getByText('Compare with cloud').click();
  }
  await compare();
  await page.getByText('Push and replace cloud board').click();
  await page.waitForFunction(()=>window.notices.some(text=>text.includes('Saved privately')));
  assert.equal(await page.evaluate(()=>window.exchange.method),'PUT');
  const pushed=await page.evaluate(()=>JSON.parse(window.exchange.body));
  assert.equal(pushed.revision,2);
  assert.deepEqual(JSON.parse(pushed.text),state.data);
  await cloud?.reset();
  await compare();
  await page.getByText('Pull into local draft').click();
  await page.getByText('Unsaved draft').waitFor();
  await page.evaluate(()=>{window.source='Concurrent change';});
  await page.getByText('Save locally').click();
  await page.waitForFunction(()=>window.notices.some(text=>text.includes('local file changed')));
  assert.equal(await page.evaluate(()=>window.source),'Concurrent change');
  assert.match(await page.evaluate(()=>window.notices.at(-1)),/local file changed/);
  await page.evaluate(()=>window.view.onClose());
  const recovery=await page.evaluate(()=>window.copies.at(-1));
  assert.match(recovery.path,/^_VaultCMS Backups\//);
  assert.deepEqual(JSON.parse(recovery.text),{nodes:[],edges:[]});
  assert.deepEqual(errors,[]);
});
