// Obsidian desktop integration. The local preview serves the reviewed directory only.
function studioHost(plugin) {
  const {vault,metadataCache}=plugin.app;
  return {
    vaultName:vault.getName(),icon:setIcon,
    cover:vault.adapter.getResourcePath?.(plugin.manifest.dir+'/engine/dist/assets/alpine-dusk.webp'),
    scan:()=>vault.getFiles().filter(f=>Studio.allowed(f.path)).map(f=>{
      const fm=metadataCache.getFileCache(f)?.frontmatter;
      const type=/^(md|markdown)$/i.test(f.extension)?'note':f.extension.toLowerCase()==='canvas'?'canvas':'file';
      const tags=Array.isArray(fm?.tags)?fm.tags:String(fm?.tags||'').split(/[,\s]+/);
      return {path:f.path.normalize('NFC'),type,title:typeof fm?.title==='string'?fm.title:Studio.pretty(f.path),
        id:f.path,tags:tags.concat((metadataCache.getFileCache(f)?.tags||[]).map(t=>t.tag)).filter(Boolean).map(v=>String(v).replace(/^#/,'')),
        locked:type==='note'&&disabledItem(fm)};
    }),
    async bookmarks(){
      const file=vault.configDir+'/bookmarks.json';
      if(!await vault.adapter.exists(file))return [];
      return bookmarkGroups(JSON.parse(await vault.adapter.read(file)).items);
    },
    async profiles(value){
      if(value)await plugin.saveData({profiles:value});
      return items((await plugin.loadData())?.profiles);
    },
    async review(data){
      if(!vault.adapter.getBasePath)throw Error('Full preview and export need Obsidian desktop. You can save settings here and open the vault on your desktop.');
      if(!plugin.manifest.dir)throw Error('Install the full plugin folder including its engine.');
      const path=require('node:path');
      const root=vault.adapter.getBasePath();
      const engine=path.join(root,plugin.manifest.dir,'engine');
      const approvedPaths=new Set(vault.getFiles().filter(file=>Studio.allowed(file.path)).map(file=>file.path.normalize('NFC')));
      const preview=await preparePreview(engine,root,data,approvedPaths);
      if(!plugin.editor||plugin.editor.closed){await preview.dispose();throw Error('Editor closed.');}
      await plugin.preview?.dispose();
      plugin.preview=preview;
      return preview;
    }
  };
}
function bookmarkGroups(entries){
  const groups=[];
  function walk(children,prefix) {
    const flat=[];
    for(const entry of items(children)) {
      if(entry.type==='group'){
        const title=prefix+entry.title;
        const links=walk(entry.items,title+' / ');
        groups.push({title,items:links});
        flat.push(...links);
      } else if(['file','folder','url'].includes(entry.type)&&!entry.subpath){
        const target=entry.type==='url'?Studio.safeUrl(entry.url):entry.path;
        if(target)flat.push({kind:entry.type,target:target.normalize('NFC'),label:entry.title||''});
      }
    }
    return flat;
  }
  walk(entries,'');
  return groups;
}
async function trackRename(plugin,from,to) {
  const {vault}=plugin.app;
  const session=plugin.draft;
  if(from===SITE_FILE||to===SITE_FILE||!Studio.allowed(from))return;
  if(!Studio.allowed(to)){new Notice('A file moved into an excluded folder. Review your website settings.');return;}
  const update=data=>data?.studio&&Studio.renamed(data,from,to);
  if(session){
    // After a save the editor and the last saved snapshot may be different objects.
    const active=plugin.editor?.form?.data||session.data;
    if(update(active)){
      session.data=active;
      session.dirty=true;
      if(plugin.editor?.form){
        const form=plugin.editor.form;
        form.scan();form.changed();form.open(form.active);
        form.message('Site references updated for the rename. Save settings when ready.');
      }
    }
  }
  const file=vault.getFileByPath(SITE_FILE);
  if(file){
    const source=await vault.read(file);
    const data=bundleSettings(source,parseYaml).data;
    if(update(data)){
      if(session&&session.source!==source)throw Error('The settings were edited elsewhere.');
      const updated=writeSettings(source,data,parseYaml,stringifyYaml);
      await vault.process(file,text=>{
        if(text!==source)throw Error('The settings changed during the rename.');
        return updated;
      });
      if(session)session.source=updated;
    }
  }
  const saved=await plugin.loadData();
  const changes=items(saved?.profiles).map(p=>update(p.data));
  if(changes.some(Boolean))await plugin.saveData(saved);
}

async function listRegular(directory) {
  const path=require('node:path'),fs=require('node:fs/promises');
  const names=[];
  async function walk(prefix) {
    const entries=await fs.readdir(path.join(directory,prefix),{withFileTypes:true});
    for(const item of entries){
      const file=prefix+item.name;
      if(item.isDirectory())await walk(file+'/');
      else if(item.isFile())names.push(file);
      else throw Error('Cannot include a non-regular file in the release.');
    }
  }
  await walk('');
  return names.sort();
}

async function preparePreview(engine,root,data,approvedPaths) {
  const fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path');
  const temp=await fs.mkdtemp(path.join(os.tmpdir(),'vault-site-'));
  let server;
  const dispose=async()=>{
    if(server){server.close();server.closeAllConnections?.();server=null;}
    await fs.rm(temp,{recursive:true,force:true}).catch(()=>{});
  };
  try {
    const compiler=path.join(engine,'scripts/site-builder.mjs');
    if(!await fs.stat(compiler).catch(()=>null))throw Error('The renderer is missing. Install the complete Vault Site Studio ZIP, including the engine folder.');
    // Only load our installed engine. Never run scripts from the notes directory.
    const native=require('node:module').createRequire(compiler);
    let buildSite,fingerprint;
    try {
      ({buildSite}=native(compiler));
      ({fingerprint}=native('./review-candidate.mjs'));
    } catch(e) {
      throw Error('The desktop runtime could not load the bundled renderer. Update the Obsidian installer to a version with Node 22.13 or later. '+e.message);
    }
    const source=path.join(engine,'dist');
    const out=path.join(temp,'dist');
    await fs.mkdir(out);
    for(const file of engineFiles) {
      const target=path.join(out,file);
      await fs.mkdir(path.dirname(target),{recursive:true});
      await fs.copyFile(path.join(source,file),target);
    }
    const report=await buildSite({positionals:[root],approvedPaths,values:{review:true,studio:true}},temp,data);
    const site=path.join(temp,'.vault-review','site');
    const files=await listRegular(site),allow=new Set(files);
    const prefix='/'+require('node:crypto').randomBytes(24).toString('hex')+'/';
    const types={js:'text/javascript',mjs:'text/javascript',html:'text/html',css:'text/css',json:'application/json',woff2:'font/woff2',
      xml:'application/xml',svg:'image/svg+xml',webp:'image/webp',png:'image/png',jpg:'image/jpeg',jpeg:'image/jpeg',gif:'image/gif',avif:'image/avif',
      pdf:'application/pdf',mp4:'video/mp4',webm:'video/webm',mov:'video/quicktime',mp3:'audio/mpeg',wav:'audio/wav',ogg:'audio/ogg',
      ogv:'video/ogg',flac:'audio/flac',m4a:'audio/mp4',aac:'audio/aac'};
    server=require('node:http').createServer(async(req,res)=>{
      const fail=code=>{res.writeHead(code);res.end();};
      try{
        if(!['GET','HEAD'].includes(req.method)||!server||req.headers.host!=='127.0.0.1:'+server.address().port||!req.url.startsWith(prefix))return fail(404);
        const name=decodeURIComponent(req.url.slice(prefix.length).split('?')[0])||'index.html';
        if(!allow.has(name))return fail(404);
        const file=path.join(site,name);
        const info=await fs.lstat(file);
        if(!info.isFile())return fail(404);
        const size=info.size;
        let start=0,end=size-1;
        const range=/^bytes=(\d*)-(\d*)$/.exec(req.headers.range||'');
        if(range){
          if(range[1]){start=Number(range[1]);end=range[2]?Math.min(Number(range[2]),end):end;}
          else start=Math.max(0,size-Number(range[2]));
          if(!Number.isSafeInteger(start)||start>end)return fail(416);
          res.setHeader('Content-Range','bytes '+start+'-'+end+'/'+size);
        }
        res.writeHead(range?206:200,{'Cache-Control':'no-store','Referrer-Policy':'no-referrer','Accept-Ranges':'bytes','Content-Length':end-start+1,
          'Content-Type':Object.hasOwn(types,name.split('.').pop())?types[name.split('.').pop()]:'application/octet-stream','X-Content-Type-Options':'nosniff'});
        if(req.method==='HEAD'||size===0){res.end();return;}
        const stream=require('node:fs').createReadStream(file,{start,end});
        stream.on('error',()=>res.destroy());res.on('close',()=>stream.destroy());stream.pipe(res);
      }catch{if(!res.headersSent)fail(404);else res.destroy();}
    });
    await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve);});
    const verify=async()=>{
      if(report.blocking.length||report.issues.length)throw Error('Fix the review items before publishing.');
      if(await fingerprint(site)!==report.fingerprint)throw Error('The preview changed. Build it again.');
    };
    return {url:'http://127.0.0.1:'+server.address().port+prefix,report,dispose,
      async exportSite(destination=path.join(os.homedir(),'Downloads')){
        await verify();
        await fs.mkdir(destination,{recursive:true});
        const folder=await fs.mkdtemp(path.join(destination,'Vault-Site-'));
        try{
          await fs.cp(site,path.join(folder,'dist'),{recursive:true,errorOnExist:true,force:false});
          if(await fingerprint(path.join(folder,'dist'))!==report.fingerprint)throw Error('Export verification failed.');
          await fs.copyFile(path.join(engine,'wrangler.toml'),path.join(folder,'wrangler.toml'));
          return folder;
        }catch(e){await fs.rm(folder,{recursive:true,force:true});throw e;}
      },
      async publish(options,progress,request){
        await verify();
        const read=async file=>{
          const name=path.join(site,file);
          if((await fs.stat(name)).size>25*1024*1024)throw Error('Use a local export for files larger than 25 MiB.');
          return fs.readFile(name);
        };
        return pushRelease(options,files,read,progress,request);
      }
    };
  }catch(e){await dispose();throw e;}
}

// Dedicated dist/ directory on an initialized GitHub branch. No Git hooks or shell commands.
async function pushRelease({repository,branch,token},files,read,progress,request=requestUrl) {
  if(!/^[a-zA-Z0-9][\w.-]*\/[a-zA-Z0-9][\w.-]*$/.test(repository)||!/^[a-zA-Z0-9][\w./-]*$/.test(branch)||branch.includes('..')||branch.includes('//')||branch.endsWith('/'))throw Error('Enter a valid owner/repository and branch.');
  if(!token?.trim())throw Error('Enter a repository token for this publish only.');
  const crypto=require('node:crypto');
  const endpoint='https://api.github.com/repos/'+repository;
  const api=async(route,body,method=body?'POST':'GET')=>{
    const result=await request({url:endpoint+'/git/'+route,method,throw:false,
      headers:{Accept:'application/vnd.github+json',Authorization:'Bearer '+token.trim(),'Content-Type':'application/json'},
      ...(body?{body:JSON.stringify(body)}:{})});
    if(result.status<200||result.status>=300)throw Error('GitHub returned '+result.status+'. Check branch, permissions or competing changes. Rebuild before retrying.');
    return result.json;
  };
  const head=(await api('ref/heads/'+branch)).object.sha;
  const base=(await api('commits/'+head)).tree.sha;
  const top=await api('trees/'+base);
  if(top.truncated)throw Error('The destination tree could not be fully inspected.');
  const old=top.tree.find(x=>x.path==='dist');
  const marker='vault-site-release.json';
  const previous=new Map();
  if(old) {
    if(old.type!=='tree')throw Error('The destination dist path is not a directory.');
    const snapshot=await api('trees/'+old.sha+'?recursive=1');
    if(snapshot.truncated||snapshot.tree.some(x=>x.type!=='tree'&&(x.type!=='blob'||x.mode!=='100644')))throw Error('Cannot safely replace this destination.');
    for(const row of snapshot.tree)if(row.type==='blob')previous.set(row.path,row.sha);
    if(!previous.has(marker))throw Error('The existing dist folder is unmanaged. Use an initialized branch without a dist folder for the first release.');
    const record=await api('blobs/'+previous.get(marker));
    const saved=JSON.parse(Buffer.from(record.content,'base64').toString('utf8'));
    if(saved.format!=='vault-site-studio-1'||!Array.isArray(saved.files)||saved.files.length!==previous.size-1||
       new Set(saved.files.map(([p])=>p)).size!==saved.files.length||
       saved.files.some(([p,sha])=>previous.get(p)!==sha))throw Error('Someone changed the published files outside Studio. Review the destination before updating.');
  }
  const tree=[];
  const upload=async(name,bytes)=>{
    const hash=crypto.createHash('sha1').update('blob '+bytes.length+'\0').update(bytes).digest('hex');
    if(hash!==previous.get(name)){
      const blob=await api('blobs',{content:bytes.toString('base64'),encoding:'base64'});
      if(blob.sha!==hash)throw Error('GitHub returned an unexpected file digest.');
    }
    tree.push({path:name,mode:'100644',type:'blob',sha:hash});
  };
  let i=0;
  for(const file of files){
    progress('Checking file '+(++i)+' of '+files.length+' · '+file);
    const bytes=await read(file);
    if(bytes.length>25*1024*1024)throw Error('A file exceeds the Studio GitHub upload limit of 25 MiB. Use the local export for large media.');
    await upload(file,bytes);
  }
  await upload(marker,Buffer.from(JSON.stringify({format:'vault-site-studio-1',files:tree.map(x=>[x.path,x.sha])})));
  const dir=await api('trees',{tree});
  if(dir.sha===old?.sha)return 'https://github.com/'+repository+'/commit/'+head;
  const root=await api('trees',{base_tree:base,tree:[{path:'dist',mode:'040000',type:'tree',sha:dir.sha}]});
  const commit=await api('commits',{message:'Publish reviewed Vault Site Studio release',tree:root.sha,parents:[head]});
  await api('refs/heads/'+branch,{sha:commit.sha,force:false},'PATCH');
  return 'https://github.com/'+repository+'/commit/'+commit.sha;
}
