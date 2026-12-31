const {Plugin,ItemView,Modal,Notice,requestUrl}=require('obsidian');
const type='vaultcms-canvas-view';
const backups='_VaultCMS Backups';
const viewports=new WeakMap();
const report=e=>new Notice(e instanceof Error?e.message:'Could not complete the operation.');
function valid(text) {
  if(new TextEncoder().encode(text).length>256*1024)throw Error('Choose a board under 256 KiB.');
  let data;
  try{data=JSON.parse(text);}catch{throw Error('Invalid Canvas JSON.');}
  if(!Array.isArray(data?.nodes)||data.nodes.length>500||!Array.isArray(data.edges??[])||(data.edges?.length??0)>1000)
    throw Error('Unsupported Canvas structure or size.');
  return text;
}
async function backup(vault,file,text) {
  if(!vault.getAbstractFileByPath(backups))await vault.createFolder(backups);
  await vault.create(`${backups}/${file.basename}-${Date.now()}-${crypto.randomUUID().slice(0,8)}.canvas`,text);
}
function addButton(parent,text,fn) {
  const el=parent.createEl('button',{text});
  el.onclick=async()=>{el.disabled=true;try{await fn();}catch(e){report(e);}finally{el.disabled=false;}};
  return el;
}
class Exchange extends Modal {
  constructor(view){super(view.app);this.view=view;}
  onOpen(){
    const box=this.contentEl,view=this.view;
    box.createEl('h3',{text:'Review Canvas exchange'});
    box.createEl('p',{text:'In VaultCMS, open the destination board → Obsidian → Generate Obsidian code. This sends only the current board source, including private plugin fields. Verify the server first.'});
    box.style.cssText='display:grid;gap:10px;overflow-wrap:anywhere';
    const server=box.createEl('label',{text:'Server origin'}).createEl('input',{placeholder:'https://your-server.example'});
    const secret=box.createEl('label',{text:'Access code'}).createEl('input',{type:'password',placeholder:'Temporary access code'});
    server.style.width=secret.style.width='100%';
    secret.autocomplete='off';
    const review=box.createDiv();
    review.style.cssText='display:grid;gap:8px;min-width:0';
    let generation=0;
    server.oninput=secret.oninput=()=>{generation++;review.empty();};
    addButton(box,'Compare with cloud',async()=>{
      const attempt=++generation;
      review.empty();
      const url=new URL(server.value.trim()),token=secret.value.trim();
      if(url.username||url.password||url.search||url.hash||url.pathname!=='/'||
        !(url.protocol==='https:'||url.protocol==='http:'&&['localhost','127.0.0.1'].includes(url.hostname))||
        !/^[\w-]{43}$/.test(token))throw Error('Enter a trusted HTTPS server origin and a valid code.');
      async function call(method,body) {
        const response=await requestUrl({url:url.origin+'/api/v1/obsidian/canvas',method,throw:false,
          headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:body&&JSON.stringify(body)});
        if(response.status===409)throw Error('Cloud board changed. Compare again before pushing.');
        if(response.status!==200)throw Error('Check the server, board size, and code expiry.');
        return response.json;
      }
      const remote=await call('GET');
      if(generation!==attempt||!review.isConnected)return;
      const source=view.source,local=view.file,original=view.original;
      if(!Number.isSafeInteger(remote.revision)||typeof remote.text!=='string'||typeof remote.path!=='string')throw Error('Invalid server response.');
      valid(remote.text);
      review.createEl('small',{text:'Connected to '+url.origin});
      for(const [title,text] of [[`Local: ${local.path}`,source],[`Cloud: ${remote.path} · revision ${remote.revision}`,remote.text]]) {
        review.createEl('h4',{text:title});
        const data=JSON.parse(text);
        review.createEl('small',{text:`${data.nodes.length} cards · ${data.edges?.length??0} connections`});
        const field=review.createEl('textarea');field.readOnly=true;field.rows=6;field.value=text;
        field.setAttribute('aria-label',title);field.style.width='100%';
      }
      async function unchanged(){
        const disk=await view.app.vault.read(local);
        if(view.file!==local||view.source!==source||view.original!==original||disk!==original||
          attempt!==generation||!review.isConnected||!view.frame.isConnected)throw Error('Local board changed. Reopen and compare again.');
      }
      if(source===remote.text)review.createEl('p',{text:'Sources match.'});
      else {
        addButton(review,'Pull into local draft',async()=>{
          await unchanged();
          if(view.source!==view.original)throw Error('Save the local draft first.');
          view.render(remote.text);this.close();new Notice('Pulled into draft. Save locally to replace the file with a backup.');
        });
        addButton(review,'Push and replace cloud board',async()=>{
          await unchanged();
          await call('PUT',{revision:remote.revision,text:valid(source)});
          this.close();new Notice('Saved privately in VaultCMS. Review history in Files → File history.');
        });
      }
      addButton(review,'Disconnect',async()=>{await call('DELETE');this.close();new Notice('Access revoked.');});
    });
  }
  onClose(){this.contentEl.empty();}
}
class CanvasView extends ItemView {
  getViewType(){return type;}
  getDisplayText(){return this.file?.basename??'VaultCMS Canvas';}
  getIcon(){return 'workflow';}
  getState(){return {path:this.file?.path};}
  async setState(state,result){
    await super.setState(state,result);
    const file=this.app.vault.getAbstractFileByPath(state.path);
    if(!file||file.extension!=='canvas')return;
    if(file===this.file&&this.source!==this.original)return;
    if(file.stat?.size>256*1024)throw Error('Choose a board under 256 KiB.');
    const text=valid(await this.app.vault.read(file));
    if(this.source!=null&&this.source!==this.original)await backup(this.app.vault,this.file,this.source);
    this.render(text,file);
    this.file=file;
    this.original=text;this.status();
  }
  async save(){
    while(this.saving)await this.saving;
    if(this.original===this.source)return;
    this.saving=this.writeLocal();
    try{await this.saving;}finally{this.saving=undefined;}
  }
  async writeLocal(){
    const {file,original,source}=this;
    valid(source);
    const vault=this.app.vault;
    await backup(vault,file,original);
    await vault.process(file,text=>{
      if(text!==original)throw Error('The local file changed. Export your draft and reopen to compare.');
      return source;
    });
    if(this.file===file){this.original=source;this.status();}
  }
  status(){this.indicator.setText(this.source===this.original?'Saved locally':'Unsaved draft');}
  render(text,file=this.file){
    const box=this.contentEl,doc=box.ownerDocument;
    const frame=doc.createElement('iframe');
    frame.title='VaultCMS Canvas editor';
    frame.style.cssText='width:100%;min-height:0;flex:1;border:none';
    box.style.cssText='display:flex;flex-direction:column;padding:0;overflow:hidden';
    box.append(frame);
    const root=frame.contentDocument;
    root.addEventListener('keydown',e=>{
      if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='s'){
        e.preventDefault();if(!e.repeat)void this.save().catch(report);
      }
    });
    root.documentElement.dataset.theme=doc.body.classList.contains('theme-light')?'light':'dark';
    const style=root.createElement('style');style.textContent=boardStyle;root.head.append(style);
    root.body.appendChild(root.createElement('div')).id='app';
    // Only the static packaged bundle is executable. Board strings enter
    // through React props, never as script, HTML or an external page URL.
    const script=root.createElement('script');script.textContent=boardScript;root.body.append(script);
    const paths=this.app.vault.getFiles().filter(f=>f.extension!=='canvas'&&!f.path.startsWith(backups+'/')).map(f=>f.path);
    let unmount;
    if(!viewports.has(file))viewports.set(file,'vaultcms-canvas:'+crypto.randomUUID());
    try{unmount=frame.contentWindow.VaultCanvas.mount(valid(text),paths,value=>{this.source=value;this.status();},viewports.get(file));}
    catch(e){frame.remove();throw e;}
    this.unmount?.();this.unmount=unmount;
    this.frame?.remove();this.frame=frame;this.source=text;
    this.bar?.remove();
    const bar=this.bar=box.createDiv();box.prepend(bar);
    bar.style.cssText='display:flex;align-items:center;gap:8px;flex-wrap:wrap;padding:8px';
    addButton(bar,'Save locally',()=>this.save());
    addButton(bar,'Export .canvas',()=>{
      const a=doc.createElement('a');a.download=this.file.name;
      a.href=URL.createObjectURL(new Blob([this.source],{type:'application/json'}));a.click();
      setTimeout(()=>URL.revokeObjectURL(a.href),30000);
    });
    addButton(bar,'Cloud exchange',()=>new Exchange(this).open());
    addButton(bar,'Native Canvas',async()=>{
      await this.save();
      await this.app.workspace.getLeaf('tab').openFile(this.file);
    });
    this.indicator=bar.createEl('small');this.status();
  }
  async onClose(){
    this.unmount?.();
    if(this.source!=null&&this.source!==this.original) {
      await backup(this.app.vault,this.file,this.source);
      new Notice('Unsaved Canvas draft recovered in '+backups);
    }
  }
}
module.exports=class VaultCanvasPlugin extends Plugin {
  async open(file){
    try {
      if(file.stat.size>256*1024)throw Error('Choose a board under 256 KiB.');
      const leaf=this.app.workspace.getLeaf('tab');
      await leaf.setViewState({type,active:true,state:{path:file.path}});
    } catch(e){report(e);}
  }
  onload(){
    this.registerView(type,leaf=>new CanvasView(leaf));
    this.registerEvent(this.app.workspace.on('file-menu',(menu,file)=>{
      if(file.extension==='canvas')menu.addItem(item=>item.setTitle('Open in VaultCMS Canvas').setIcon('workflow').onClick(()=>this.open(file)));
    }));
    this.addCommand({id:'open-board',name:'Open active board',checkCallback:checking=>{
      const file=this.app.workspace.getActiveFile();
      if(file?.extension!=='canvas')return false;
      if(!checking)void this.open(file);return true;
    }});
    this.addCommand({id:'import-board',name:'Import a .canvas file',callback:()=>{
      const input=document.createElement('input');input.type='file';input.accept='.canvas';
      input.onchange=async()=>{
        const file=input.files?.[0];if(!file)return;
        try{
          if(file.size>256*1024||!/^([^._/\\][^/\\]*)\.canvas$/i.test(file.name))throw Error('Choose a standard .canvas file under 256 KiB.');
          const text=valid(new TextDecoder('utf-8',{fatal:true}).decode(await file.arrayBuffer()));
          if(this.app.vault.getAbstractFileByPath(file.name))throw Error('A file with that name exists. Rename your copy before importing.');
          await this.open(await this.app.vault.create(file.name,text));
        }catch(e){report(e);}
      };input.click();
    }});
  }
};
