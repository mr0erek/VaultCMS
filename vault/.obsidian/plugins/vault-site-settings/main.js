// Vault Site Studio | MIT. Source modules in studio/ and scripts/studio.cjs.
'use strict';

// Shared by the compiler and the Obsidian editor. Only the resolved layout is public.
'use strict';
const Studio = (() => {
  const modes = ['automatic','hybrid','manual'];
  const homes = ['automatic','note','canvas','documentation','blog','portfolio','custom'];
  const status = ['private','published','unlisted'];
  const pages = {
    portfolio:['Home','home'], notes:['Notes','file'], files:['Files','folderOpen'],
    canvas:['Canvas','board'], graph:['Graph view','network'], tags:['Tags','hash'],
    bookmarks:['Bookmarks','bookmark'], projects:['Projects','projects'], about:['About','info'],
    writeups:['Examples','layers']
  };
  const symbols = ['home','folder','folderOpen','file','book','board','network','hash','link','info','compass','bookmark','layers','grid','projects','play','recent','search','branch'];
  const blocks = {hero:'Introduction', folders:'Folders', notes:'Recent notes', graph:'Knowledge graph',
    canvas:'Featured canvas', note:'Featured note', folder:'Folder collection', tag:'Tag collection',
    pdf:'PDF viewer', projects:'Projects', examples:'Examples', diff:'Code comparison',
    search:'Search', links:'Social links', markdown:'Markdown', button:'Button', paths:'Learning paths'};
  const list = a => Array.isArray(a)?a:[];
  const str = (s,n=120) => typeof s==='string'?s.trim().slice(0,n):'';
  const base = path => path.split('/').pop();
  const pretty = path => base(path).replace(/\.(md|markdown|canvas|pdf)$/i,'').replace(/_/g,' ');
  const normalize = p => typeof p==='string'?p.normalize('NFC'):'';
  const allowed = path => !!path && !/[\\\0-\x1f]/.test(path) && path.split('/').every(p=>p&&!/^[_.]/.test(p)&&p!=='__MACOSX');
  const under = (path,root) => root==='/'||path===root||path.startsWith(root+'/');
  function policy(settings) {
    if (!settings || !Array.isArray(settings.visibility)) throw Error('Site visibility is missing. Choose content in Vault Site Studio.');
    const rules=new Map();
    for (const rule of settings.visibility) {
      const path=normalize(rule?.path);
      if ((!allowed(path)&&path!=='/')||!status.includes(rule?.state)||rules.has(path)) throw Error('Invalid or duplicate visibility rule. Review your content selection.');
      rules.set(path,rule.state);
    }
    return path=>{
      let part=normalize(path);
      if (part!=='/'&&!allowed(part)) return 'private';
      while (part!=='/') {
        if (rules.has(part)) return rules.get(part);
        part=part.includes('/')?part.slice(0,part.lastIndexOf('/')):'/';
      }
      return rules.get('/')||'private';
    };
  }
  function defaults(legacy) {
    const starter=legacy?.profile;
    const page=key=>({kind:'page',target:key});
    return {
      version:1,visibility:starter?[{path:'/', state:'published'}]:[],
      mode:starter?'hybrid':'automatic',
      nav:starter?[page('portfolio'),...list(starter.pages).map(page),page('files'),page('bookmarks'),{kind:'tree'}]:[],
      home:starter?'custom':'automatic',
      sections:starter?[{kind:'hero'},...list(starter.home).map(kind=>({kind}))]:[],
      tags:true
    };
  }
  function renamed(data,from,to) {
    from=normalize(from); to=normalize(to);
    if (!allowed(from)||!allowed(to)) return false;
    let changed=false;
    const update=(obj,key)=>{
      if(typeof obj?.[key]==='string'&&under(normalize(obj[key]),from)) {
        obj[key]=to+normalize(obj[key]).slice(from.length); changed=true;
      }
    };
    const config=data.studio;
    for (const rule of list(config?.visibility)) update(rule,'path');
    for (const entry of [...list(config?.nav),...list(config?.sections),...list(config?.aliases)]) {
      if(['file','folder','canvas','note','pdf'].includes(entry.kind)) update(entry,'target');
      update(entry,'path');
    }
    for (const key of ['start','featured']) update(config,key);
    for (const [path,board] of Object.entries(data.canvases||{})) {
      if (under(path,from)) {
        const next=to+path.slice(from.length);
        if(Object.hasOwn(data.canvases,next)) throw Error('Canvas settings already exist for the new path.');
        data.canvases[next]=board; delete data.canvases[path]; changed=true;
      }
      for (const step of list(board.walkthrough)) for(const e of list(step.evidence)) update(e,'file');
    }
    if (Array.isArray(data.publishAttachments)) for(const key of data.publishAttachments.keys()) update(data.publishAttachments,key);
    return changed;
  }
  function safeUrl(value) {
    try {
      const url=new URL(str(value,1500));
      if (['https:','http:','mailto:'].includes(url.protocol)&&!url.username&&!url.password) return url.href;
    } catch {}
    return '';
  }
  function resolve(config,records,profile={},projects=[],warn=()=>{}) {
    policy(config);
    if(config.version!==1||!modes.includes(config.mode)||!homes.includes(config.home)) throw Error('Unsupported Studio version or layout. Reopen the settings and save again.');
    const files=new Map(),folders=new Map([['',[]]]),tags=new Set(),counts={};
    const aliases=new Map(list(config.aliases).map(a=>[normalize(a.path),a]));
    const linkFor=(key,id)=>'#'+key+(id?'/'+encodeURIComponent(id):'');
    for(const item of records) {
      if(item.unlisted) continue;
      const path=normalize(item.path);
      if(!allowed(path))continue;
      counts[item.type]=(counts[item.type]||0)+1;
      const route=item.type==='note'?'notes':item.type==='canvas'?'canvas':'files';
      files.set(path,{title:item.title||pretty(path),icon:item.type==='canvas'?'board':'file',
        href:linkFor(route,route==='files'?path:item.id||path),type:item.type,id:item.id});
      for(const tag of list(item.tags)) tags.add(tag);
      let parent='';
      for(const part of path.split('/').slice(0,-1)) {
        const folder=parent?parent+'/'+part:part;
        if(!folders.has(folder)) {folders.set(folder,[]);folders.get(parent).push(folder);}
        parent=folder;
      }
      folders.get(parent).push(path);
    }
    const compare=(a,b)=>Number(folders.has(b))-Number(folders.has(a))||base(a).localeCompare(base(b),'en',{numeric:true});
    for(const children of folders.values()) children.sort(compare);
    const display=(spec,title,icon,href)=>({label:str(spec?.label)||str(title,240),icon:symbols.includes(spec?.icon)?spec.icon:icon,href});
    function entry(path,spec,depth=0) {
      const alias=aliases.get(path);
      if(alias?.hidden&&!spec)return null;
      const custom=spec||alias;
      const file=files.get(path);
      if(file)return display(custom,file.title,file.icon,file.href);
      if(!folders.has(path))return null;
      const result=display(custom,pretty(path),'folder',linkFor('files',path));
      if(depth<24&&custom?.expand!==false)result.children=folders.get(path).map(p=>entry(p,null,depth+1)).filter(Boolean);
      return result;
    }
    const available={portfolio:true,notes:counts.note,canvas:counts.canvas,files:files.size,graph:counts.note,
      bookmarks:counts.note,tags:tags.size,projects:projects.length,about:profile.bio||profile.links?.length,
      writeups:counts.note};
    const automatic=['portfolio','notes','canvas','graph','files','bookmarks'].filter(k=>available[k]&&(k!=='graph'||config.showGraph!==false)).map(target=>({kind:'page',target}));
    if(files.size)automatic.push({kind:'tree'});
    const source=config.mode==='automatic'?automatic:list(config.nav).slice();
    if(config.mode==='hybrid'&&!source.some(e=>e.kind==='tree'))source.push({kind:'tree'});
    if (config.mode==='hybrid'&&source.length===1) source.unshift(...automatic.filter(e=>e.kind==='page'));
    const pins=new Set(source.filter(e=>['folder','file'].includes(e.kind)&&!e.hidden&&(!e.position||e.position==='sidebar')).map(e=>normalize(e.target)));
    const nav=[],header=[],footerLinks=[];
    let group;
    for(const spec of source) {
      const key=spec.target, p=normalize(key);
      if(spec.kind==='group') {group=null;if(!spec.hidden){group={label:str(spec.label)||'Section',items:[]};nav.push(group);}else group=false;continue;}
      if(group===false||spec.hidden)continue;
      const add=value=>{
        if(!value)return;
        const position=spec.position;
        if(value.href&&(position==='header'||position==='footer')){
          const {label,href,icon}=value;
          (position==='header'?header:footerLinks).push({label,href,icon});
        } else (group?group.items:nav).push(value);
      };
      switch(spec.kind) {
        case 'page':
          if(Object.hasOwn(pages,key)&&available[key])add(display(spec,...pages[key],'#'+key));
          break;
        case 'divider': add({divider:true});break;
        case 'tree': {
          const children=folders.get('').filter(path=>!pins.has(path)).map(path=>entry(path)).filter(Boolean);
          if(children.length)add({label:str(spec.label)||'Browse',items:children});break;
        }
        case 'folder':case 'file':
          if(spec.kind==='folder'?folders.has(p)&&p:files.has(p))add(entry(p,spec));
          else warn('Navigation target is missing or not listed: '+key);
          break;
        case 'tag':
          if(tags.has(key))add(display(spec,'#'+key,'hash',linkFor('tags',key)));
          else warn('Tag is missing: '+key);
          break;
        case 'url': {
          const url=safeUrl(key);
          if (url)add(display(spec,url,'link',url));else warn('A navigation URL is invalid.');
          break;
        }
      }
    }
    const homeFiles=[...files].filter(([p,f])=>f.type==='note'&&/^(home|index|start here)\.(md|markdown)$/i.test(p));
    const priority=path=>['home','index','start here'].indexOf(path.toLowerCase().replace(/\.(md|markdown)$/,''));
    homeFiles.sort(([a],[b])=>priority(a)-priority(b));
    const start=config.home==='automatic'?homeFiles[0]?.[1]:['note','canvas'].includes(config.home)?files.get(normalize(config.start)):null;
    const redirect=start&&(config.home==='automatic'||config.home===start.type)?start.href:'';
    if(!redirect&&['note','canvas'].includes(config.home))warn('Your selected homepage is unavailable. The automatic overview will be used.');
    const presets={
      automatic:['hero','notes','graph','canvas','folders'],
      blog:['hero','search','notes','folders'],documentation:['hero','search','folders','notes','paths'],
      portfolio:['hero','projects','canvas','notes','links']
    };
    const parts=config.home==='custom'?list(config.sections):(presets[config.home]||presets.automatic).map(kind=>({kind}));
    const sections=[];
    const feature=files.get(normalize(config.featured));
    if(config.featured&&feature?.type!=='canvas')warn('The featured canvas is missing. Choose a replacement.');
    for(const spec of parts) {
      const {kind}=spec;
      if(spec.hidden||!Object.hasOwn(blocks,kind))continue;
      const block={kind,label:str(spec.label)};
      const path=normalize(spec.target), file=files.get(path);
      if(kind==='graph'&&config.showGraph===false&&config.home==='automatic')continue;
      if(['notes','examples','graph'].includes(kind)&&!counts.note)continue;
      if(kind==='diff'&&!records.some(f=>!f.unlisted&&f.id==='code-changes'))continue;
      if(kind==='projects'&&!projects.length||kind==='links'&&!profile.links?.length)continue;
      if(kind==='canvas'||kind==='note'||kind==='pdf') {
        if(path&&(!file||(kind==='pdf'?!/\.pdf$/i.test(path):file.type!==kind))) {warn('Unavailable '+kind+' block: '+path);continue;}
        if(!file&&(kind!=='canvas'||!counts.canvas)){
          if(kind!=='canvas')warn('Choose a published '+kind+' for the homepage.');
          continue;
        }
        if(kind==='pdf')block.path=path;
        else block.id=file?.id||(feature?.type==='canvas'?feature.id:'');
      }
      if(kind==='folders'||kind==='folder'){
        if(kind==='folder'&&!path){warn('Choose a folder for the homepage.');continue;}
        const root=kind==='folders'?'':path;
        if(!folders.has(root)){warn('Folder unavailable: '+root);continue;}
        block.items=folders.get(root).filter(p=>kind!=='folders'||folders.has(p)).map(p=>entry(p,null,24)).filter(Boolean);
        if(kind==='folders'&&config.home!=='custom'&&!counts.note){
          const rootFiles=folders.get('').filter(p=>files.has(p)&&files.get(p).type==='file')
            .map(p=>entry(p,null,24)).filter(Boolean);
          if(rootFiles.length){
            block.items.push(...rootFiles);
            block.label=block.label||'Browse files';
          }
        }
        if(!block.items.length)continue;
        if(root)block.href=linkFor('files',root);
      }
      if(kind==='tag'){if(!tags.has(spec.target))continue;block.tag=spec.target;}
      if(kind==='markdown')block.text=str(spec.text,12000);
      if(kind==='button'){block.href=safeUrl(spec.target);if(!block.href){warn('Invalid button URL.');continue;}}
      sections.push(block);
    }
    return {version:1,header,footerLinks,nav:nav.filter(n=>!n.items||n.items.length),redirect,sections,
      tags:config.tags!==false,featured:feature?.type==='canvas'?feature.id:'',
      language:/^[A-Za-z]{2,3}(?:-[A-Za-z0-9]{2,8})*$/.test(config.language)?config.language:'en',
      footer:str(config.footer,200),showMeta:config.showMeta!==false,showGraph:config.showGraph!==false,
      autoGuide:config.autoGuide===true,diagrams:config.diagrams!==false};
  }
  return {resolve,policy,defaults,renamed,allowed,under,pretty,pages,blocks,homes,modes,status,symbols,safeUrl};
})();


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

const engineFiles=[
  "ansi-code.js",
  "app.js",
  "appearance.js",
  "architecture.js",
  "assets/alpine-dusk.webp",
  "assets/atkinson-hyperlegible-LICENSE.txt",
  "assets/atkinson-hyperlegible-latin-400-normal.woff2",
  "assets/atkinson-hyperlegible-latin-700-normal.woff2",
  "assets/fold.svg",
  "assets/ibm-plex-mono-LICENSE.txt",
  "assets/ibm-plex-mono-latin-400-normal.woff2",
  "assets/ibm-plex-mono-latin-700-normal.woff2",
  "assets/inter-LICENSE.txt",
  "assets/inter.woff2",
  "assets/jetbrains-mono-LICENSE.txt",
  "assets/jetbrains-mono.woff2",
  "assets/source-code-pro-LICENSE.txt",
  "assets/source-code-pro-latin-400-normal.woff2",
  "assets/source-code-pro-latin-700-normal.woff2",
  "assets/source-serif-4-LICENSE.txt",
  "assets/source-serif-4-latin-wght-normal.woff2",
  "canvas-data.js",
  "canvas-guide.js",
  "canvas-image.js",
  "canvas.js",
  "code-frame.js",
  "code-markers.js",
  "files-workspace.js",
  "graph-learning.js",
  "graph.js",
  "icons.js",
  "index.html",
  "interface.css",
  "legacy-namespace.js",
  "library.css",
  "library.js",
  "markdown-directives.js",
  "markdown.js",
  "note-navigation.js",
  "obsidian-diagrams.js",
  "obsidian-media.js",
  "obsidian-paths.js",
  "obsidian-queries.js",
  "obsidian-vaults.js",
  "obsidian.css",
  "overview.js",
  "publication.js",
  "reader-settings.js",
  "site-layout.js",
  "site-profile.js",
  "site.css",
  "studio.css",
  "syntax.css",
  "text.js",
  "vault-archive.js",
  "vault-backup.js",
  "vault-recovery.js",
  "vault-search.js",
  "vendor/d3-dispatch-LICENSE.txt",
  "vendor/d3-force-LICENSE.txt",
  "vendor/d3-force.js",
  "vendor/d3-quadtree-LICENSE.txt",
  "vendor/d3-timer-LICENSE.txt",
  "vendor/fflate-LICENSE.txt",
  "vendor/fflate.js",
  "vendor/highlight-LICENSE.txt",
  "vendor/highlight.js",
  "vendor/js-yaml-LICENSE.txt",
  "vendor/js-yaml.js",
  "vendor/katex-LICENSE.txt",
  "vendor/katex.js",
  "vendor/marked-LICENSE.md",
  "vendor/marked.js",
  "vendor/mermaid-LICENSE.txt",
  "vendor/mermaid.min.js",
  "vendor/purify-LICENSE.txt",
  "vendor/purify.js",
  "visitor.css",
  "writeups.js"
];
const colorLabels={"bg":"Page background","rail":"Sidebar","surface":"Panels","text":"Main text","soft":"Reading text","muted":"Secondary text","accent":"Accent and links","accentText":"Text on accent","line":"Borders","canvas":"Canvas background","node":"Canvas cards","edge":"Connections","secondary":"Graph highlight","keyword":"Code keywords","string":"Code strings","comment":"Code comments","number":"Code numbers","scrollbarThumb":"Scrollbar thumb","scrollbarTrack":"Scrollbar track","positive":"Success","caution":"Warning","negative":"Error","notice":"Note and quote","cardRed":"Canvas red","cardOrange":"Canvas orange","cardAmber":"Canvas amber","cardGreen":"Canvas green","cardCyan":"Canvas cyan","cardViolet":"Canvas violet"};
const themeValues={"dusk":{"bg":"#101115","rail":"#141519","surface":"#191a20","text":"#f2f2f7","soft":"#c4c4d0","muted":"#a1a2b4","accent":"#b39aff","accentText":"#1d1335","line":"#303139","canvas":"#14151b","node":"#20212b","edge":"#8889ad","secondary":"#72d9cc","keyword":"#c4a3ff","string":"#96d8bf","comment":"#999cb0","number":"#f1b381","scrollbarThumb":"#666778","scrollbarTrack":"#16171e","positive":"#76d8ad","caution":"#edbd77","negative":"#ff8fa0","notice":"#80bafa","cardRed":"#ee90b0","cardOrange":"#f4a47b","cardAmber":"#f1bf75","cardGreen":"#74daba","cardCyan":"#83baff","cardViolet":"#b39aff"},"daylight":{"bg":"#f8f8fc","rail":"#f1f1f7","surface":"#ffffff","text":"#202130","soft":"#484961","muted":"#646579","accent":"#6948c1","accentText":"#ffffff","line":"#d9d9e7","canvas":"#f6f5fc","node":"#ffffff","edge":"#757492","secondary":"#146e68","keyword":"#7643a4","string":"#1d7155","comment":"#69677b","number":"#97521b","scrollbarThumb":"#828099","scrollbarTrack":"#e6e5ef","positive":"#1c734f","caution":"#895819","negative":"#b33751","notice":"#2863ac","cardRed":"#af3366","cardOrange":"#984912","cardAmber":"#885b0d","cardGreen":"#176751","cardCyan":"#205fab","cardViolet":"#6948c1"},"noir-dark":{"bg":"#0b1219","rail":"#101b26","surface":"#142230","text":"#d9e4e9","soft":"#b7cad2","muted":"#9eb1bc","accent":"#67cbd5","accentText":"#071216","line":"#3a5662","canvas":"#0c1820","node":"#142b37","edge":"#83b3be","secondary":"#b6a4e3","keyword":"#c5a8e8","string":"#d9b77d","comment":"#95b0ba","number":"#a9cce5","scrollbarThumb":"#80a2b0","scrollbarTrack":"#172a36","positive":"#8fc9a8","caution":"#e2b36d","negative":"#f0a0a0","notice":"#b6a4e3","cardRed":"#db91ad","cardOrange":"#d99470","cardAmber":"#e2b36d","cardGreen":"#8fc9a8","cardCyan":"#67cbd5","cardViolet":"#b6a4e3"},"noir-light":{"bg":"#f2f6f7","rail":"#e5edef","surface":"#f9fcfc","text":"#20323a","soft":"#3b515b","muted":"#4f6570","accent":"#126470","accentText":"#ffffff","line":"#94aeb8","canvas":"#e4edf0","node":"#f5f9fa","edge":"#4b6975","secondary":"#62488e","keyword":"#654b8d","string":"#73501c","comment":"#4c6871","number":"#295684","scrollbarThumb":"#5d7a87","scrollbarTrack":"#dce7ea","positive":"#286748","caution":"#825114","negative":"#963f50","notice":"#62488e","cardRed":"#963f50","cardOrange":"#875027","cardAmber":"#825114","cardGreen":"#286748","cardCyan":"#126470","cardViolet":"#62488e"},"midnight":{"bg":"#0a0f15","rail":"#0b1017","surface":"#0f161f","text":"#e8eef6","soft":"#b1bdcf","muted":"#8494a8","accent":"#69ebed","accentText":"#092027","line":"#324657","canvas":"#0b141e","node":"#112532","edge":"#5695a5","secondary":"#b4a2ed","keyword":"#d7a6ff","string":"#8ce2ad","comment":"#a0adbf","number":"#ffc68e","scrollbarThumb":"#7597ac","scrollbarTrack":"#151f29","positive":"#78cba8","caution":"#efba70","negative":"#f093a0","notice":"#baa5f1","cardRed":"#d78287","cardOrange":"#de9b66","cardAmber":"#dfc47c","cardGreen":"#75c6a3","cardCyan":"#70d7df","cardViolet":"#a99be5"},"synthwave":{"bg":"#170f24","rail":"#1d122c","surface":"#271735","text":"#fcf0ff","soft":"#e8cde9","muted":"#c4a8cb","accent":"#ff82cf","accentText":"#291025","line":"#62437c","canvas":"#1e122e","node":"#34204c","edge":"#e6a0f2","secondary":"#87f8e3","keyword":"#ff9bdb","string":"#94f9dc","comment":"#c3a6d5","number":"#ffe394","scrollbarThumb":"#c788bc","scrollbarTrack":"#301c3f","positive":"#87f8e3","caution":"#ffde8a","negative":"#ff8aab","notice":"#b6a1ff","cardRed":"#ff849d","cardOrange":"#ffab7d","cardAmber":"#ffe394","cardGreen":"#a1f6bd","cardCyan":"#87f8e3","cardViolet":"#ca9afe"},"paper":{"bg":"#f9f7f2","rail":"#f1ede5","surface":"#fffdfa","text":"#252423","soft":"#4a4843","muted":"#5d5a52","accent":"#225859","accentText":"#ffffff","line":"#c9c1b3","canvas":"#f4eee3","node":"#fffaf0","edge":"#4a7472","secondary":"#694083","keyword":"#7f256f","string":"#25582d","comment":"#625b50","number":"#93451e","scrollbarThumb":"#665d50","scrollbarTrack":"#e5ded1","positive":"#296045","caution":"#895018","negative":"#972c44","notice":"#644483","cardRed":"#983748","cardOrange":"#974e26","cardAmber":"#825b0c","cardGreen":"#3d6b48","cardCyan":"#276665","cardViolet":"#73558c"},"contrast":{"bg":"#000000","rail":"#090909","surface":"#141414","text":"#ffffff","soft":"#e8e8e8","muted":"#cecece","accent":"#ffed67","accentText":"#111111","line":"#acacac","canvas":"#000000","node":"#151515","edge":"#e6e6e6","secondary":"#83dfff","keyword":"#ffb5e9","string":"#aef5b5","comment":"#d0d0d0","number":"#ffe577","scrollbarThumb":"#e8e8e8","scrollbarTrack":"#171717","positive":"#aef5b5","caution":"#ffed67","negative":"#ff9cb2","notice":"#83dfff","cardRed":"#ff9cb2","cardOrange":"#ffb48c","cardAmber":"#ffed67","cardGreen":"#aef5b5","cardCyan":"#83dfff","cardViolet":"#e5b5ff"}};
const SITE_FILE = '_Site.md';


const titles = {
  notes: 'Notes', canvas: 'Canvas', graph: 'Graph view', writeups: 'Examples',
  projects: 'Projects', about: 'About', diff: 'Code comparison', examples: 'Examples'
};
const palettes = {
  dusk: ['Alpine dusk', '#101115', '#f2f2f7', '#b39aff'],
  daylight: ['Daylight', '#fafafe', '#252635', '#6248aa'],
  midnight: ['Midnight', '#0b1219', '#e4ecf4', '#70d5da'],
  synthwave: ['Synthwave', '#262335', '#f5edf9', '#ff83cb'],
  'noir-dark': ['Noir dark', '#171717', '#f5f5f5', '#e2e2e2'],
  'noir-light': ['Noir light', '#f5f5f5', '#1b1b1b', '#525252'],
  paper: ['Paper', '#fbf7ef', '#302b27', '#8a482b'],
  contrast: ['High contrast', '#000000', '#ffffff', '#ffee60'],
  system: ['Follow device', 'Canvas', 'CanvasText', 'LinkText']
};
const imagePattern = /^data:image\/(?:png|jpeg|gif|webp|x-icon|vnd\.microsoft\.icon);base64,[a-z0-9+/]+={0,2}$/i;
const assetPattern = /^(?:\.\/)?assets\/(?:[\w-]+\/)*[\w.-]+\.(?:svg|png|jpg|jpeg|webp|gif|ico)$/i;
const supported = /\.(?:png|jpe?g|webp|gif|ico)$/i;
const maxImage = 1048576;
const validId = /^[a-z0-9][a-z0-9-]{0,159}$/;
const isMap = value => !!value && typeof value === 'object' && !Array.isArray(value);
const copy = value => JSON.parse(JSON.stringify(value));
const items = list => Array.isArray(list) ? list : [];
const visiblePath = path => path.split('/').every(segment => segment && !/^[_.]/.test(segment) && segment !== '__MACOSX');
const labels = {setup:'Get started',content:'Content',menus:'Navigation',home:'Homepage',general:'Identity & SEO',artwork:'Images',theme:'Appearance',links:'Links',projects:'Projects',boards:'Canvas',reading:'Reading & graph',profiles:'Presets',publish:'Preview & publish'};
const tabIcons=['compass','folder-tree','panel-left','house','signature','image','palette','link','briefcase','layout-dashboard','network','layers','send'];

function newSite(vaultName='My vault') {
  return {
    profile: {title:vaultName.slice(0,60), name:vaultName.slice(0,60), headline:'', intro:'', description:'', bio:'', role:'', hero:'assets/alpine-dusk.webp',favicon:'assets/fold.svg', pages:['notes','canvas','files','graph'], home:[], links:[]},
    studio:Studio.defaults(),
    appearance: {theme:'dusk', size:17, lineHeight:1.72, width:74},
    projects: [], canvases: {}
  };
}

function checkShape(data) {
  if (!isMap(data) || !isMap(data.profile) || !Array.isArray(data.projects)) {
    throw Error('Expected a profile and project list in _Site.md. Check the original file before saving.');
  }
  for (const key of ['appearance','canvases']) {
    if (data[key] != null && !isMap(data[key])) throw Error('Check the '+key+' section in _Site.md.');
  }
  for (const key of ['home','pages','links']) {
    if (data.profile[key] != null && !Array.isArray(data.profile[key])) throw Error('Expected a list for '+key+'.');
  }
  if (data.projects.some(p => !isMap(p))) throw Error('Check the project entries in _Site.md.');
  return data;
}

function checkImage(value) {
  return !value || typeof value === 'string' && (assetPattern.test(value) ||
    (value.length <= 1400000 && imagePattern.test(value)));
}
function validateLinks(list, section) {
  if (items(list).length>12) throw Error(section+' supports up to 12 links.');
  for (const link of items(list)) {
    if (!link?.label?.trim() || link.label.length>55) throw Error(section+' needs a label of 1–55 characters for each link.');
    let url;
    try { url = new URL(link.url); } catch {}
    if (!url || !['https:', 'http:', 'mailto:'].includes(url.protocol) || url.username || url.password ||
        link.url.length>1000 || (url.protocol==='mailto:' && !url.pathname)) {
      throw Error('Check the URL for “'+link.label+'” in '+section+'. Use https:// or mailto:.');
    }
  }
}
function validate(data) {
  checkShape(data);
  if(data.studio){
    Studio.policy(data.studio);
    if(data.studio.canonical&&!/^https?:/.test(Studio.safeUrl(data.studio.canonical))) throw Error('Check the public website address in Identity & SEO.');
    for(const x of [...items(data.studio.nav),...items(data.studio.sections)]) {
      if(!x.hidden&&['url','button'].includes(x.kind)&&!Studio.safeUrl(x.target))throw Error('Enter a complete URL for '+(x.label||x.kind)+'.');
    }
  }
  if (!data.profile.title?.trim()) throw Error('Enter a site title under Identity.');
  for (const key of ['logo','hero','favicon']) {
    if (!checkImage(data.profile[key])) throw Error('Choose a supported image for '+key+' under Images.');
  }
  validateLinks(data.profile.links,'Links');
  for (const [path,board] of Object.entries(data.canvases || {})) {
    if (disabledItem(board)) continue;
    for (const step of items(board?.walkthrough)) {
      if (!step.title?.trim()) throw Error('Give each walkthrough step a title in '+path+'.');
      if (step.check && (!step.check.question?.trim() || !step.check.answer?.trim())) {
        throw Error('Complete the question and answer in “'+step.title+'” or remove the question.');
      }
    }
  }
  const ids = new Set();
  for (const project of data.projects) {
    if (!project.title?.trim()) throw Error('Give each project a title.');
    if (!project.id || ids.has(project.id) || project.id.length>175) throw Error('Check the ID for '+project.title+'.');
    ids.add(project.id);
    if (!checkImage(project.image) && !['lab','bench','terminal'].includes(project.image)) {
      throw Error('Choose a supported image for '+project.title+'.');
    }
    validateLinks(project.links,'Project '+project.title);
  }
}

function uniqueId(name, used) {
  let root = name.toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-+|-+$/g,'').slice(0,80) || 'entry';
  let id = root, count = 1;
  while (used.includes(id)) id = root+'-'+(++count);
  return id;
}

function bundleSettings(original, parseYaml) {
  const match = /^(---[ \t]*\r?\n)([\s\S]*?)^(---[ \t]*(?:\r?\n|$))([\s\S]*)$/m.exec(original);
  if (!match || match.index!==0) throw Error('Could not read the YAML header of _Site.md. Restore a valid file and open the editor again.');
  const data = checkShape(parseYaml(match[2]));
  return {data, body:match[4], end:match[3], newline:match[1].includes('\r')?'\r\n':'\n'};
}

function writeSettings(source, settings, parseYaml, stringifyYaml) {
  validate(settings);
  const original = bundleSettings(source, parseYaml);
  const yaml = stringifyYaml(settings).trimEnd().replace(/\r?\n/g,original.newline);
  const result = '---'+original.newline+yaml+original.newline+original.end+original.body;
  const verify = bundleSettings(result,parseYaml);
  if (JSON.stringify(verify.data)!==JSON.stringify(settings) || verify.body!==original.body) {
    throw Error('A property changed during YAML conversion. The original file is safe.');
  }
  return result;
}

function fileDataUrl(blob) {
  return new Promise((resolve,reject) => {
    const reader=new FileReader();
    reader.onload=()=>resolve(reader.result);
    reader.onerror=()=>reject(Error('Could not read this image.'));
    reader.readAsDataURL(blob);
  });
}

function detectImage(buf) {
  const magic = new Uint8Array(buf,0,Math.min(buf.byteLength,12));
  const starts = (...prefix)=>prefix.every((b,i)=>magic[i]===b);
  if (starts(137,80,78,71,13,10,26,10)) return 'image/png';
  if (starts(255,216,255)) return 'image/jpeg';
  if (starts(71,73,70,56)) return 'image/gif';
  if (starts(0,0,1,0)) return 'image/x-icon';
  if (starts(82,73,70,70) && String.fromCharCode(...magic.slice(8))==='WEBP') return 'image/webp';
  throw Error('Choose a PNG, JPEG, WebP, GIF or ICO file.');
}

async function imageForSite(file, field, doc) {
  const buffer=await file.arrayBuffer();
  const mime=detectImage(buffer);
  const blob=new Blob([buffer],{type:mime});
  const address=URL.createObjectURL(blob);
  try {
    const img=doc.createElement('img');
    img.src=address;
    try { await img.decode(); }
    catch { throw Error('This image could not be decoded. Try another file.'); }
    const limit=({logo:320, favicon:96, hero:1920, image:1440})[field] || 1440;
    const longest=Math.max(img.naturalWidth,img.naturalHeight);
    if (mime==='image/gif' || mime==='image/x-icon') {
      if (file.size>maxImage) throw Error('Use a GIF or ICO smaller than 1 MiB.');
      return await fileDataUrl(blob);
    }
    if (longest<=limit && blob.size<=maxImage) return await fileDataUrl(blob);
    const canvas=doc.createElement('canvas');
    let scale=Math.min(1,limit/longest);
    for (let i=0; i<6; i++) {
      canvas.width=Math.max(1,Math.round(img.naturalWidth*scale));
      canvas.height=Math.max(1,Math.round(img.naturalHeight*scale));
      canvas.getContext('2d').drawImage(img,0,0,canvas.width,canvas.height);
      const reduced=await new Promise(resolve=>canvas.toBlob(resolve,'image/webp',0.88));
      if (reduced && reduced.size<=maxImage) return await fileDataUrl(reduced);
      scale*=0.8;
    }
    throw Error('Try a smaller picture or export as WebP.');
  } finally { URL.revokeObjectURL(address); }
}

function el(parent, tag, className, value) {
  const node=parent.ownerDocument.createElement(tag);
  if (className) node.className=className;
  if (value!==undefined) node.textContent=value;
  parent.appendChild(node);
  return node;
}
function action(parent, title, fn, style='') {
  const button=el(parent,'button',style,title);
  button.type='button';
  button.addEventListener('click',fn);
  return button;
}
const row = parent=>el(parent,'div','vss-row');
const hint = (parent,message)=>el(parent,'p','vss-hint',message);
const group = (parent,name)=>{
  const box=el(parent,'section','vss-group');
  if (name) el(box,'h3','',name);
  return box;
};

function option(select,value,label) {
  const item=el(select,'option','',label);
  item.value=value;
}
function menu(parent,label,values,current,change) {
  const wrap=el(parent,'label','vss-field');
  el(wrap,'span','',label);
  const select=el(wrap,'select','');
  if (current && !values.some(v=>v[0]===current)) option(select,current,'Keep current · '+current);
  for(const [value,title] of values) option(select,value,title);
  select.value=current??'';
  select.addEventListener('change',()=>change(select.value));
  return select;
}

function labelForNode(node) {
  const value=node.label || node.file || node.text || node.url || node.id;
  return String(value).replace(/^#+\s*/, '').split('\n')[0].slice(0,68);
}
function disabledItem(entry) {
  return String(entry?.draft).toLowerCase()==='true' || String(entry?.publish).toLowerCase()==='false';
}

class SettingsEditor {
  constructor(root, data, host) {
    this.root=root;
    this.host=host;
    this.data=data;
    this.active='setup';
    this.version=0;
    this.scan();
    this.root.classList.add('vss');
    this.root.replaceChildren();
    this.busy=false;
    this.dirty=!!host.dirty;
    const top=el(root,'div','vss-top');
    const logo=el(top,'span','vss-appmark');
    host.icon?.(logo,'layers-3');
    this.header=el(top,'div','vss-brand');
    this.name=el(this.header,'strong');
    this.state=el(this.header,'span','vss-hint');
    action(top,'Preview',()=>this.open('publish'),'vss-preview-action');
    this.save=action(top,host.saveLabel||'Save settings',()=>this.run(async()=>{
      validate(this.data);
      await host.save(copy(this.data));
      this.dirty=false;
      this.update();
      this.message(host.success||'Saved to _Site.md. Your next site build will use these settings.');
    }),'vss-primary mod-cta');
    this.notice=el(root,'div','vss-notice');
    this.notice.setAttribute('role','status');
    this.notice.hidden=true;
    const layout=el(root,'div','vss-layout');
    this.nav=el(layout,'nav','vss-nav');
    this.nav.setAttribute('aria-label','Site settings');
    this.tabs=new Map();
    for (const [key,title] of Object.entries(labels)) {
      const b=action(this.nav,title,()=>this.open(key),'vss-tab');
      if(host.icon){b.replaceChildren();host.icon(el(b,'span','vss-symbol'),tabIcons[this.tabs.size]);el(b,'span','',title);}
      this.tabs.set(key,b);
    }
    this.panel=el(layout,'div','vss-panel');
    const controls=el(root,'div','vss-bottom');
    action(controls, host.demo?'Reset preview':'Reload from vault',()=>{
      this.ask('Discard the edits in this window?',()=>host.reload());
    });
    if(host.restore) action(controls,'Restore previous save',()=>{
      this.ask('Load the previous settings for review?',()=>this.run(async()=>{
        this.data=copy(await host.restore());
        if(!this.data.studio)this.data.studio=Studio.defaults(this.data);
        this.changed();
        this.open('general');
        this.message('Previous version loaded. Review it, then choose Save settings to apply.');
      }));
    });
    if(host.done) action(controls,'Close',host.done);
    this.open('setup');
  }

  async run(fn) {
    if (this.busy) return;
    this.busy=true;
    this.root.inert=true;
    this.update();
    try { await fn(); }
    catch (err) { this.message(err.message || 'The action failed.',true); }
    finally { this.busy=false; this.root.inert=false; this.update(); }
  }
  message(text,error=false) {
    this.notice.replaceChildren();
    this.notice.hidden=!text;
    this.notice.classList.toggle('vss-error',error);
    if(text) el(this.notice,'span','',text);
  }
  ask(text,yes) {
    this.message(text);
    const buttons=row(this.notice);
    action(buttons,'Cancel',()=>this.message(''));
    action(buttons,'Continue',()=>{ this.message(''); yes(); },'vss-primary');
  }
  update() {
    this.name.textContent=this.data.profile.title||'Untitled site';
    this.state.textContent=this.busy?'Working…':this.dirty?'Unsaved changes':this.host.demo?'Try the controls':'_Site.md';
    this.save.disabled=this.busy || (!this.dirty && !this.host.demo);
    this.refresh?.();
  }
  changed() {
    this.dirty=true;
    this.version++;
    this.message('');
    this.host.change?.(this.data);
    this.update();
  }
  open(key) {
    this.observer?.disconnect();this.active=key;
    this.message('');
    for (const [id,b] of this.tabs) b.setAttribute('aria-pressed',String(id===key));
    this.refresh=null;
    this.panel.replaceChildren();
    this.panel.scrollTop=0;
    if(!['setup','publish'].includes(key))el(this.panel,'h2','vss-title',labels[key]);
    this[key](this.panel);
    this.update();
  }
  field(parent,obj,key,title,max,large=false) {
    const label=el(parent,'label','vss-field');
    el(label,'span','',title);
    const input=el(label,large?'textarea':'input');
    if (!large) input.type='text';
    else input.rows=3;
    input.maxLength=max;
    input.value=obj[key]??'';
    input.addEventListener('input',()=>{
      obj[key]=input.value;
      this.changed();
    });
    return input;
  }
  check(parent,title,initial,onChange) {
    const label=el(parent,'label','vss-check');
    const toggle=el(label,'input');
    toggle.type='checkbox';
    toggle.checked=initial;
    el(label,'span','',title);
    toggle.addEventListener('change',()=>{ onChange(toggle.checked); this.changed(); });
  }

  preview(parent,withText=true) {
    const box=el(parent,'div','vss-preview');
    box.setAttribute('aria-label','Homepage preview');
    const top=el(box,'div','vss-sample-top');
    const logo=el(top,'img','vss-mark');
    logo.alt='';
    const initials=el(top,'span','vss-initial');
    const name=el(top,'span');
    const hero=el(box,'div','vss-cover');
    const picture=el(hero,'img');
    picture.alt='';
    const copyArea=el(hero,'div','vss-cover-copy');
    const heading=el(copyArea,'strong');
    const intro=el(copyArea,'div');
    const read=withText?el(box,'p','vss-body-sample','Follow the connections between your notes, from one idea to the next.'):null;
    this.refresh=()=>{
      const p=this.data.profile;
      const a=this.data.appearance||{};
      const [,bg,fg,accent]=Object.hasOwn(palettes,a.theme)?palettes[a.theme]:palettes.dusk;
      box.style.setProperty('--sample-bg',a.colors?.bg||bg);
      box.style.setProperty('--sample-fg',a.colors?.text||fg);
      box.style.setProperty('--sample-accent',a.colors?.accent||accent);
      const setImage=(node,value)=>{
        node.hidden=!value || !imagePattern.test(value);
        if (node.hidden) node.removeAttribute('src');
        else if (node.getAttribute('src')!==value) node.src=value;
      };
      setImage(logo,p.logo);
      initials.hidden=!logo.hidden;
      initials.textContent=(p.title?.trim()[0]||'V').toUpperCase();
      name.textContent=p.title;
      setImage(picture,p.hero);
      if(p.hero?.endsWith('alpine-dusk.webp')&&this.host.cover){picture.src=this.host.cover;picture.hidden=false;}
      hero.classList.toggle('vss-photo',!picture.hidden);
      hero.classList.toggle('vss-stock',!!p.hero && picture.hidden);
      heading.textContent=[p.headline,p.headlineAccent].filter(Boolean).join(' ')||p.title;
      intro.textContent=p.intro?.slice(0,160)||'';
      if(read) {
        read.style.fontSize=(Number(a.size)||17)+'px';
        read.style.maxWidth=(Number(a.width)||74)+'ch';
        read.style.lineHeight=Number(a.lineHeight)||1.72;
      }
    };
  }
  general(parent) {
    this.preview(parent,false);
    const p=this.data.profile;
    const basic=group(parent,'Site identity');
    const pair=el(basic,'div','vss-grid');
    this.field(pair,p,'title','Site title',60);
    this.field(pair,p,'name','Display name',80);
    this.field(basic,p,'headline','Homepage headline',90);
    this.field(basic,p,'headlineAccent','Accent text',90);
    this.field(basic,p,'intro','Introduction',350,true);
    this.field(basic,p,'description','Search description',200,true);
    this.field(pair,this.data.studio,'language','Language code (en, hi, …)',12).placeholder='en';
    this.field(pair,this.data.studio,'footer','Footer message',200);
    const sharing=group(parent,'Search and sharing');
    this.field(sharing,this.data.studio,'canonical','Public website address',1024).placeholder='https://example.org/';
    this.check(sharing,'Use the banner as the social preview image',this.data.studio.shareImage===true,value=>{this.data.studio.shareImage=value;});
    hint(sharing,'An optional public address enables the canonical link, social preview and a sitemap for the website entry page.');
    const about=group(parent,'About');
    const col=el(about,'div','vss-grid');
    this.field(col,p,'role','Role',100);
    this.field(col,p,'location','Location',100);
    this.field(about,p,'tagline','Tagline',100);
    this.field(about,p,'bio','Biography',1300,true);
  }

  pickFile(parent,label,accept,callback) {
    const input=el(parent,'input');
    input.type='file';
    input.accept=accept;
    input.hidden=true;
    input.addEventListener('change',()=>{
      const file=input.files?.[0];
      input.value='';
      if(file) this.run(()=>callback(file));
    });
    action(parent,label,()=>input.click());
  }
  image(parent,obj,key,label,defaultPath) {
    const line=el(parent,'div','vss-image');
    const thumb=el(line,'div','vss-thumb'+(key==='hero'||key==='image'?' vss-landscape':''));
    const controls=el(line,'div','vss-image-controls');
    el(controls,'strong','',label);
    const status=hint(controls,'');
    const buttons=row(controls);
    const redraw=()=>{
      const value=obj[key]||'';
      thumb.replaceChildren();
      if (imagePattern.test(value)) {
        const img=el(thumb,'img');
        img.alt=label;
        img.src=value;
        status.textContent='Embedded · '+Math.ceil(value.length*0.75/1024)+' KiB';
      } else {
        status.textContent=value || (key==='logo'?'Default cube':'No image');
        el(thumb,'span','',value?'Asset':key==='logo'?'Cube':'—');
      }
    };
    const set=value=>{obj[key]=value; redraw(); this.changed();};
    const pick=async file=>set(await imageForSite(file,key,parent.ownerDocument));
    if(this.host.chooseImage) {
      action(buttons,'From vault',()=>this.host.chooseImage(file=>this.run(()=>pick(file))));
    }
    this.pickFile(buttons,'Choose file','.png,.webp,.jpg,.jpeg,.gif,.ico',pick);
    if (defaultPath!==undefined) action(buttons,'Default',()=>set(defaultPath));
    if(key!=='logo') action(buttons,'Clear',()=>set(''));
    if(key==='favicon') action(buttons,'Use logo',()=>set(obj.logo||'assets/fold.svg'));
    redraw();
  }
  artwork(parent) {
    this.preview(parent,false);
    const box=group(parent,'Site images');
    hint(box,'Choose a square logo and a wide cover. New images are saved as copies in the settings. Choose again after updating the original.');
    this.image(box,this.data.profile,'logo','Sidebar logo','');
    this.image(box,this.data.profile,'favicon','Browser icon','assets/fold.svg');
    this.image(box,this.data.profile,'hero','Homepage and About cover','assets/alpine-dusk.webp');
    this.field(box,this.data.profile,'credit','Cover credit',110);
    hint(box,'The preview uses placeholders for bundled web assets. Use the site preview for the final crop.');
  }

  theme(parent) {
    const a=this.data.appearance??={};
    this.preview(parent);
    const box=group(parent,'Default palette');
    const options=el(box,'div','vss-palettes');
    for (const [id,[title,bg,fg,accent]] of Object.entries(palettes)) {
      const choose=action(options,'',()=>{
        a.theme=id;
        for (const child of options.children) child.setAttribute('aria-pressed',String(child===choose));
        this.changed();
      },'vss-swatch');
      const dots=el(choose,'span','vss-dots');
      for (const color of [bg,fg,accent]) el(dots,'i').style.backgroundColor=color;
      el(choose,'span','',title);
      choose.setAttribute('aria-pressed',String(id===(a.theme||'dusk')));
    }
    hint(box,'Colors here are approximate. Readers can override your defaults on their device.');
    const reading=group(parent,'Reading');
    for (const [key,title,low,high,step,base,unit] of [
      ['size','Text size',14,22,1,17,' px'],['width','Column width',55,96,1,74,' ch'],
      ['lineHeight','Line spacing',1.4,2,0.01,1.72,'']
    ]) {
      const wrap=el(reading,'label','vss-field');
      const display=el(wrap,'span');
      const slider=el(wrap,'input');
      slider.type='range';
      slider.min=low; slider.max=high; slider.step=step; slider.value=a[key]??base;
      const update=()=>{ display.textContent=title+' · '+(a[key]??base)+unit; };
      slider.addEventListener('input',()=>{ a[key]=Number(slider.value); update(); this.changed(); });
      update();
    }
    this.check(reading,'Enable transitions',a.motion!==false,yes=>{a.motion=yes;});
    const typography=group(parent,'Typography');
    const fonts={inter:'Inter',system:'System sans',atkinson:'Atkinson Hyperlegible',serif:'Source Serif 4',mono:'System mono',jetbrains:'JetBrains Mono',ibm:'IBM Plex Mono',sourceCode:'Source Code Pro'};
    for(const [key,title] of [['headingFont','Headings'],['bodyFont','Body'],['codeFont','Code']]) {
      const choices=key==='codeFont'?['jetbrains','ibm','sourceCode','mono']:['inter','system','atkinson','serif','mono','jetbrains'];
      menu(typography,title,choices.map(id=>[id,fonts[id]]),a[key]||choices[0],id=>{a[key]=id;this.changed();});
    }
    const colors=group(parent,'Custom colors');
    const grid=el(colors,'div','vss-grid');
    for(const [key,label] of Object.entries(colorLabels)) {
      const wrap=el(grid,'label','vss-color');
      const input=el(wrap,'input');
      input.type='color';input.value=a.colors?.[key]||themeValues[a.theme]?.[key]||'#9a84ff';
      input.addEventListener('input',()=>{(a.colors??={})[key]=input.value;this.changed();});
      el(wrap,'span','',label);
      wrap.classList.toggle('override',!!a.colors?.[key]);
    }
    action(colors,'Reset custom colors',()=>{a.colors={};this.changed();this.open('theme');});
    const advanced=el(parent,'details','vss-item');
    el(advanced,'summary','','Advanced · Custom CSS');
    hint(advanced,'These styles are public and affect the reader. Only paste CSS you trust. Check the desktop and phone layouts before publishing.');
    this.field(advanced,this.data.studio,'css','Additional CSS',24000,true).placeholder='.site-menu .nav-link { font-weight: 550; }';
    const imported=group(parent,'Import a theme');
    hint(imported,'Use Export theme in the website’s Reading settings, then import that JSON file here.');
    this.pickFile(imported,'Import theme','.json',async file=>{
      if (file.size>128000) throw Error('Choose a theme export under 128 KB.');
      const raw=JSON.parse(await file.text());
      const settings=raw?.appearance??raw?.settings??raw;
      if (!isMap(settings) || !Object.hasOwn(palettes,settings.theme)) throw Error('Choose a theme export from this template.');
      const allowed=['theme','size','width','lineHeight','motion','headingFont','bodyFont','codeFont','radius','colors','customColors','accent','palette'];
      for (const key of allowed) if (Object.hasOwn(settings,key)) a[key]=settings[key];
      this.changed(); this.open('theme');
      this.message('Theme loaded. Review your reading defaults before saving.');
    });
  }


  order(parent, list, index, after, remove=true) {
    const buttons=row(parent);
    const move=delta=>{
      [list[index],list[index+delta]]=[list[index+delta],list[index]];
      this.changed();
      after(index+delta);
    };
    action(buttons,'Move up',()=>move(-1)).disabled=index===0;
    action(buttons,'Move down',()=>move(1)).disabled=index===list.length-1;
    if(remove) action(buttons,'Remove',()=>this.ask('Remove this entry from the site settings?',()=>{
      list.splice(index,1);
      this.changed();
      after(Math.max(0,index-1));
    }),'vss-danger');
  }
  scan() {
    this.files=this.host.scan().sort((a,b)=>a.path.localeCompare(b.path,undefined,{numeric:true}));
    this.folders=new Set();
    this.index=new Map();
    for(const file of this.files) {
      this.index.set(file.path,file);
      let dir=file.path;
      while(dir.includes('/')) {
        dir=dir.slice(0,dir.lastIndexOf('/'));
        if(this.folders.has(dir))break;
        this.folders.add(dir);
      }
    }
  }
  eligible(includeUnlisted=false) {
    const access=Studio.policy(this.data.studio);
    return this.files.filter(f=>!f.locked&&!disabledItem(this.data.canvases?.[f.path])&&
      (access(f.path)==='published'||includeUnlisted&&access(f.path)==='unlisted'));
  }
  next(parent,title,tab) {
    const bar=row(parent);
    action(bar,title,()=>this.open(tab),'vss-primary');
  }
  setup(parent) {
    this.scan();
    const count=this.eligible(true).length;
    const head=el(parent,'div','vss-welcome');
    el(head,'div','vss-kicker','CURRENT VAULT');
    el(head,'h2','vss-title',this.host.vaultName);
    hint(head,'Choose what readers can see. Your folders and files stay where they are.');
    const stats=el(head,'div','vss-stats');
    for(const [num,label] of [[this.files.filter(f=>f.type==='note').length,'Notes'],[this.files.filter(f=>f.type==='canvas').length,'Canvases'],[this.files.filter(f=>f.type==='file').length,'Other files']]){
      const stat=el(stats,'div');el(stat,'strong','',num.toLocaleString());el(stat,'span','',label);
    }
    const steps=group(parent,'Set up your website');
    for(const [key,title,desc] of [['content','Choose content',count+' of '+this.files.length+' files included in the build'],
      ['menus','Arrange navigation','Use your folders or build a custom menu'],
      ['home','Choose your homepage','Automatic overview, a note, a canvas or your own layout'],
      ['publish','Review your site','Preview the result and check links before export']]){
      const button=action(steps,'',()=>this.open(key),'vss-step');
      const mark=el(button,'span','vss-step-icon');this.host.icon?.(mark,tabIcons[Object.keys(labels).indexOf(key)]);
      const body=el(button,'span');el(body,'strong','',title);el(body,'small','',desc);
      el(button,'span','vss-next','›');
    }
    hint(parent,'This editor saves your site settings locally. Saving never deploys a site.');
  }
  content(parent) {
    this.scan();
    const s=this.data.studio;
    const panel=group(parent,'Visibility');
    hint(panel,'Published items appear in the site. Unlisted items are public by link and in downloaded site data. Private items stay out of the build. More specific choices override the parent folder.');
    const filter=el(panel,'input','vss-filter');filter.type='search';filter.placeholder='Find a folder or file by path';filter.setAttribute('aria-label','Filter paths');
    const line=row(panel);
    const status=el(line,'strong');
    action(line,'Rescan',()=>this.open('content'));
    action(line,'Make all private',()=>this.ask('Clear every inclusion and make the whole vault private?',()=>{
      s.visibility=[];this.changed();this.open('content');
    }));
    const list=el(panel,'div','vss-paths');
    const all=['/',...new Set([...this.folders,...this.index.keys()].sort((a,b)=>a.localeCompare(b,undefined,{numeric:true})))];
    const opened=new Set(['/']);
    const choices=[['','Inherit'],['private','Private'],['published','Published'],['unlisted','Unlisted']];
    let limit=100;
    const draw=()=>{
      list.replaceChildren();
      const access=Studio.policy(s);
      const rules=new Map(s.visibility.map(r=>[r.path,r.state]));
      const eligible=this.eligible(true);
      status.textContent=eligible.length.toLocaleString()+' included · '+eligible.filter(f=>access(f.path)==='unlisted').length+' unlisted';
      const match=filter.value.toLowerCase().trim();
      const paths=all.filter(path=>{
        if(match)return path.toLowerCase().includes(match);
        if(path==='/')return true;
        let parent=path;
        while(parent.includes('/')){
          parent=parent.slice(0,parent.lastIndexOf('/'));
          if(!opened.has(parent))return false;
        }
        return true;
      });
      if(!paths.length)hint(list,'No matching files.');
      for(const path of paths.slice(0,limit)){
        const folder=this.folders.has(path)||path==='/';
        const file=this.index.get(path);
        const locked=file?.locked||disabledItem(this.data.canvases?.[path]);
        const current=locked?'private':access(path);
        const r=el(list,'div','vss-path');
        r.style.setProperty('--indent',match||path==='/'?'0':String(Math.min(6,path.split('/').length-1)));
        r.dataset.state=current;
        const label=path==='/'?'Entire vault':match?path:path.split('/').pop();
        const name=folder&&!match?action(r,'',()=>{if(opened.has(path))opened.delete(path);else opened.add(path);draw();},'vss-dir'):el(r,'div','vss-dir');
        if(folder)name.setAttribute('aria-expanded',String(opened.has(path)));
        if(folder&&path==='/')name.disabled=true;
        name.title=path;
        const mark=el(name,'span');this.host.icon?.(mark,folder?(opened.has(path)?'folder-open':'folder'):file?.type==='canvas'?'layout-dashboard':'file-text');
        el(name,'span','',label);
        if(locked){hint(r,'Draft · private');continue;}
        const opts=choices.map(([id,title])=>[id,id?title:'Inherit · '+current]);
        const select=menu(r,'Visibility for '+label,opts,rules.get(path)||'',value=>{
          const apply=()=>{
            s.visibility=s.visibility.filter(x=>x.path!==path);
            if(value)s.visibility.push({path,state:value});
            this.changed();draw();
          };
          if(path==='/'&&value&&value!=='private'){
            select.value=rules.get(path)||'';
            this.ask('This includes current and future files in all regular folders, including attachments. Existing exceptions still apply. Continue?',apply);
          }else apply();
        });
        select.title=path;
      }
      if(paths.length>limit)action(list,'Show 100 more',()=>{limit+=100;draw();});
    };
    filter.oninput=()=>{limit=100;draw();};
    draw();
    hint(parent,'Folders starting with a dot or underscore, drafts and notes with publish disabled are excluded. Linked files outside your selection must be included separately.');
    const stale=s.visibility.filter(r=>r.path!=='/'&&!this.folders.has(r.path)&&!this.index.has(r.path));
    if(stale.length){
      const box=group(parent,'Rules for missing paths');
      for(const r of stale)action(box,'Forget '+r.path+' · '+r.state,()=>{s.visibility=s.visibility.filter(v=>v!==r);this.changed();this.open('content');});
    }
    this.next(parent,'Next · Navigation','menus');
  }
  targets(kind) {
    const entries=this.eligible();
    if(kind==='folder'){
      const seen=new Set();
      for(const f of entries) {
        let path=f.path;
        while(path.includes('/')){path=path.slice(0,path.lastIndexOf('/'));seen.add(path);}
      }
      return [...seen].sort();
    }
    if(kind==='tag')return [...new Set(entries.flatMap(f=>items(f.tags)))].sort();
    return entries.filter(f=>kind==='file'||kind===f.type||kind==='pdf'&&/\.pdf$/i.test(f.path)).map(f=>f.path);
  }
  picker(parent,obj,key,label,kind,none='Choose a published item') {
    const values=this.targets(kind);
    const wrap=el(parent,'div','vss-picker');
    const render=()=>{
      wrap.replaceChildren();
      const bar=row(wrap);
      el(bar,'span','vss-path-label',label);
      const btn=action(bar,obj[key]||none,()=>{search.hidden=!search.hidden;list.hidden=search.hidden;if(!search.hidden){draw();search.focus();}},'vss-choose');
      btn.title=obj[key]||none;
      const select=value=>{obj[key]=value;this.changed();render();};
      if(obj[key])action(bar,'Clear',()=>select(''));
      const search=el(wrap,'input','vss-filter');search.type='search';search.hidden=true;search.placeholder='Filter '+label.toLowerCase();search.setAttribute('aria-label',search.placeholder);
      const list=el(wrap,'div','vss-suggestions');list.hidden=true;
      const draw=()=>{
        list.replaceChildren();
        const results=values.filter(value=>value.toLowerCase().includes(search.value.toLowerCase()));
        for(const path of results.slice(0,50))action(list,path,()=>select(path));
        if(!results.length)hint(list,'No matching published items. Check Content.');
        if(results.length>50)hint(list,'Type more to narrow the results.');
      };
      search.oninput=draw;
      if(obj[key]&&!values.includes(obj[key]))hint(wrap,'This item is unavailable. Choose a replacement or adjust its visibility.');
    };
    render();
  }
  resolved(parent) {
    const s=this.data.studio;
    const box=group(parent,'Layout preview');
    const preview=el(box,'div','vss-live');
    const note=el(box,'div','vss-hint');
    let timer;
    const paint=()=>{
      if(!box.isConnected||this.active!=='home'&&this.active!=='menus')return;
      const warnings=[];
      const result=Studio.resolve(s,this.eligible(),this.data.profile,this.data.projects,msg=>warnings.push(msg));
      preview.replaceChildren();
      const left=el(preview,'div','vss-live-left');
      el(left,'strong','',this.data.profile.title);
      const addRows=(nodes,level=0)=>{
        for(const item of nodes.slice(0,12)){
          if(item.divider){el(left,'hr');continue;}
          const row=el(left,item.items?'b':'span','',item.label);
          row.style.paddingLeft=level*6+'px';
          if(item.items)addRows(item.items,level+1);
        }
        if(nodes.length>12)el(left,'small','', '+ '+(nodes.length-12)+' more');
      };
      addRows(result.nav);
      if(result.header.length||result.footerLinks.length)hint(left,result.header.length+' header · '+result.footerLinks.length+' footer');
      const right=el(preview,'div','vss-live-right');
      if(result.redirect)el(right,'strong','',s.start&&s.home!=='automatic'?s.start:decodeURIComponent(result.redirect.split('/')[1]));
      else for(const b of result.sections)el(right,'div','',b.label||Studio.blocks[b.kind]);
      note.textContent=warnings.join(' ')||'The full website preview is available under Preview & publish.';

    };
    paint();
    this.refresh=()=>{clearTimeout(timer);timer=setTimeout(paint,140);};
  }
  sortable(parent,list,home=false) {
    const kindLabels=home?Studio.blocks:{page:'Built-in page',folder:'Folder',file:'Note, Canvas or file',tag:'Tag collection',url:'External link',group:'Section heading',divider:'Divider',tree:'Automatic directory'};
    const edit=el(parent,'div','vss-list');
    const bar=row(parent);
    const add=menu(bar,'Add '+(home?'section':'item'),Object.entries(kindLabels),home?'notes':'folder',()=>{});
    let drag;
    const redraw=(focus=-1)=>{
      edit.replaceChildren();
      list.forEach((entry,i)=>{
        const wrap=el(edit,'details','vss-item vss-sort');
        const title=el(wrap,'summary');
        const name=()=>entry.label||(entry.kind==='page'?Studio.pages[entry.target]?.[0]:entry.target?Studio.pretty(entry.target):'')||kindLabels[entry.kind]||entry.kind;
        const handle=el(title,'span','vss-grab','⠿');handle.title='Drag to reorder';title.draggable=true;
        const text=el(title,'span','',name());
        el(title,'small','',entry.hidden?'Hidden':kindLabels[entry.kind]);
        wrap.open=i===focus;
        title.ondragstart=e=>{drag=i;e.dataTransfer.setData('text/plain',String(i));e.dataTransfer.effectAllowed='move';};
        title.ondragend=()=>{drag=null;};
        wrap.ondragover=e=>{if(drag!=null){e.preventDefault();wrap.classList.add('over');}};
        wrap.ondragleave=()=>wrap.classList.remove('over');
        wrap.ondrop=e=>{
          if(drag==null)return;
          e.preventDefault();const [removed]=list.splice(drag,1);list.splice(i,0,removed);drag=null;this.changed();redraw();
        };
        const fill=()=>{
          if(wrap.childElementCount>1)return;
          const fields=el(wrap,'div','vss-list');
          const set=(key,v)=>{entry[key]=v;this.changed();text.textContent=name();};
          const k=entry.kind;
          if(k==='page')menu(fields,'Page',Object.entries(Studio.pages).map(([id,[title]])=>[id,title]),entry.target,val=>set('target',val));
          if(['tag','file','folder','canvas','pdf','note'].includes(k))this.picker(fields,entry,'target',kindLabels[k],k,k==='canvas'?'Use featured canvas':undefined);
          if(['url','button'].includes(k))this.field(fields,entry,'target','URL',1500).placeholder='https://';
          if(k==='markdown')this.field(fields,entry,'text','Markdown',12000,true);
          if(k!=='divider'&&(!home||['notes','canvas','note','tag','folder','folders','pdf','markdown','button','search','paths'].includes(k))) {
            const inp=this.field(fields,entry,'label',home?'Heading or label':'Display name',100);
            inp.placeholder='Automatic';inp.oninput=()=>text.textContent=name();
          }
          if(!home&&!['tree','group','divider'].includes(k)){
            menu(fields,'Position',[['sidebar','Sidebar'],['header','Header'],['footer','Footer']],entry.position||'sidebar',v=>set('position',v));
            menu(fields,'Icon',[['','Automatic'],...Studio.symbols.map(icon=>[icon,icon])],entry.icon||'',v=>set('icon',v));
            if(k==='folder')this.check(fields,'Expand as a directory',entry.expand!==false,yes=>{entry.expand=yes;});
          }
          this.check(fields,'Show on the website',!entry.hidden,yes=>{entry.hidden=!yes;title.lastChild.textContent=yes?kindLabels[k]:'Hidden';});
          this.order(fields,list,i,redraw);
        };
        wrap.ontoggle=()=>{if(wrap.open)fill();else text.textContent=name();};
        if(wrap.open)fill();
        if(i===focus)wrap.scrollIntoView?.({block:'nearest'});
      });
    };
    action(bar,'Add',()=>{
      if(add.value==='tree'&&list.some(e=>e.kind==='tree'))return this.message('There is already a directory in this menu.');
      const entry={kind:add.value};
      if(entry.kind==='page')entry.target='portfolio';
      list.push(entry);this.changed();redraw(list.length-1);
    },'vss-primary');
    redraw();
  }
  menus(parent) {
    this.scan();
    const s=this.data.studio;
    menu(parent,'Navigation mode',[['automatic','Automatic · follow published folders'],['hybrid','Hybrid · custom items and live folders'],['manual','Manual · only items you choose']],s.mode,mode=>{
      s.mode=mode;
      if(!s.nav.length&&mode!=='automatic'){
        s.nav=['portfolio','notes','canvas','graph','files','bookmarks'].map(target=>({kind:'page',target}));
        if(mode==='hybrid')s.nav.push({kind:'tree'});
      }
      this.changed();this.open('menus');
    });
    this.resolved(parent);
    this.check(parent,'Show popular tags below the menu',s.tags!==false,on=>{s.tags=on;});
    if(s.mode!=='automatic'){
      const box=group(parent,'Sidebar order');
      hint(box,'Drag rows or use Move up and Move down. A section heading groups the items below it until the next heading. Hiding a menu item leaves its content public.');
      this.sortable(box,s.nav);
      action(parent,'Import bookmark group',()=>this.run(async()=>{
        const groups=await this.host.bookmarks();
        if(!groups.length)throw Error('Create a group in Obsidian Bookmarks first.');
        const picker=group(parent,'Choose one group');
        const choices=menu(picker,'Bookmarks',groups.map((g,i)=>[String(i),g.title]),'0',()=>{});
        action(picker,'Add group to menu',()=>{
          const g=groups[Number(choices.value)];
          const files=new Set(this.targets('file')),folders=new Set(this.targets('folder'));
          const links=g.items.filter(v=>v.kind==='file'?files.has(v.target):v.kind==='folder'?folders.has(v.target):v.kind==='url'&&Studio.safeUrl(v.target));
          if(!links.length)return this.message('This group has no supported, published links.',true);
          s.nav.push({kind:'group',label:g.title},...links);this.changed();this.open('menus');
          this.message('Imported '+links.length+' links. Private, unlisted and unsupported entries were skipped.');
        });
        picker.scrollIntoView?.({block:'nearest'});
      }));
    }
    if(s.mode!=='manual'||s.nav.some(x=>x.kind==='tree')){
      const aliases=group(parent,'Directory labels');
      hint(aliases,'Rename or hide an item in the automatic directory without changing the vault.');
      const rules=s.aliases??[];
      const draw=()=>{
        tray.replaceChildren();
        for(const [i,a] of rules.entries()){
          const line=el(tray,'div','vss-item');
          el(line,'strong','',a.path);this.field(line,a,'label','Display name',100);
          this.check(line,'Hide from directory',!!a.hidden,on=>{a.hidden=on;});
          action(line,'Remove override',()=>{rules.splice(i,1);this.changed();draw();});
        }
      };
      const tray=el(aliases,'div','vss-list');draw();
      const draft={};
      const kind=menu(aliases,'Override type',[['folder','Folder'],['file','File']],'folder',()=>pick());
      const input=el(aliases,'div');
      const pick=()=>{input.replaceChildren();draft.path='';this.picker(input,draft,'path','Directory item',kind.value);};pick();
      action(aliases,'Add override',()=>{
        if(!draft.path||rules.some(r=>r.path===draft.path))return this.message('Choose a new directory item first.');
        rules.push({path:draft.path,label:''});s.aliases=rules;this.changed();draw();
      });
    }
    this.next(parent,'Next · Homepage','home');
  }
  home(parent) {
    this.scan();
    const s=this.data.studio;
    menu(parent,'When readers arrive',[['automatic','Automatic · Home.md, index.md or overview'],['note','Open a note'],['canvas','Open a canvas'],['documentation','Documentation'],['portfolio','Portfolio'],['blog','Blog'],['custom','Custom sections']],s.home,kind=>{
      s.home=kind;
      if(['canvas','note'].includes(kind)&&!this.targets(kind).includes(s.start))s.start=this.targets(kind)[0]||'';
      if(kind==='custom'&&!s.sections.length)s.sections=['hero','notes','graph','canvas'].map(kind=>({kind}));
      this.changed();this.open('home');
    });
    if(['note','canvas'].includes(s.home))this.picker(parent,s,'start','Homepage',s.home);
    else this.picker(parent,s,'featured','Featured canvas','canvas','First published canvas');
    this.resolved(parent);
    if(s.home==='custom')this.sortable(group(parent,'Homepage sections'),s.sections,true);
    hint(parent,'Empty sections are skipped. You can change site text, images and fonts in the other tabs.');
    this.next(parent,'Preview & publish','publish');
  }
  reading(parent) {
    const s=this.data.studio;
    const box=group(parent,'Reading defaults');
    this.check(box,'Show date, folder and reading time',s.showMeta!==false,y=>{s.showMeta=y;});
    this.check(box,'Render Mermaid diagrams in articles',s.diagrams!==false,y=>{s.diagrams=y;});
    this.check(box,'Open the first guided step when entering a Canvas',s.autoGuide===true,y=>{s.autoGuide=y;});
    this.check(box,'Show graph in automatic navigation and homepage',s.showGraph!==false,y=>{s.showGraph=y;});
    hint(box,'Adjust graph highlights, Canvas cards and connection colors in Appearance. Configure individual walkthroughs under Canvas.');
  }
  profiles(parent) {
    const box=group(parent,'Website profiles');
    hint(box,'Save a full set of settings in this vault. Loading a profile replaces the editor draft only. Check visibility before saving or publishing.');
    const draft={};
    this.field(box,draft,'name','New profile name',60);
    const list=el(box,'div','vss-list');
    const draw=async()=>{
      list.replaceChildren();
      const profiles=await this.host.profiles();
      for(const [i,p] of profiles.entries()){
        const line=row(list);el(line,'strong','',p.name);
        action(line,'Load',()=>this.ask('Replace unsaved settings with this profile?',()=>{this.data=copy(p.data);this.changed();this.open('content');}));
        action(line,'Delete',()=>this.ask('Delete this saved profile?',()=>this.run(async()=>{profiles.splice(i,1);await this.host.profiles(profiles);await draw();})));
      }
    };
    action(box,'Save profile',()=>this.run(async()=>{
      const name=draft.name?.trim();if(!name)throw Error('Give this profile a name.');
      const profiles=await this.host.profiles();
      if(profiles.some(p=>p.name===name))throw Error('Choose a unique profile name.');
      validate(this.data);profiles.push({name,data:copy(this.data)});await this.host.profiles(profiles);await draw();
    }));
    draw().catch(e=>this.message(e.message,true));
    const exchange=group(parent,'Transfer settings');
    hint(exchange,'A settings backup includes your branding, paths, visibility and project content. Keep it private. It has no GitHub token.');
    action(exchange,'Export settings JSON',()=>{
      const url=URL.createObjectURL(new Blob([JSON.stringify({format:'vault-studio-v1',data:this.data},null,2)],{type:'application/json'}));
      const a=el(exchange,'a');a.download='site-settings.json';a.href=url;a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),30000);
    });
    this.pickFile(exchange,'Import settings JSON','.json',async file=>{
      const record=JSON.parse(await file.text());
      if(record?.format!=='vault-studio-v1'||record.data?.studio?.version!==1)throw Error('Choose a Studio settings export.');
      validate(record.data);
      this.ask('Load this backup, including its publication rules and custom CSS? Review Content before publishing.',()=>{
        this.data=copy(record.data);this.changed();this.open('content');
      });
    });
    const appearance=group(parent,'Share a theme');
    action(appearance,'Export theme JSON',()=>{
      const url=URL.createObjectURL(new Blob([JSON.stringify({format:'portfolio-theme',version:1,appearance:this.data.appearance},null,2)],{type:'application/json'}));
      const link=el(appearance,'a');link.download='vault-theme.json';link.href=url;link.click();link.remove();setTimeout(()=>URL.revokeObjectURL(url),30000);
    });
    hint(appearance,'Import the theme in Appearance. Theme exports contain no content or publication rules.');
  }
  publish(parent) {
    this.scan();
    const card=group(parent,'Preview & publish');
    hint(card,'Build a local copy from your current settings, including unsaved edits. Only an explicit export or GitHub publish leaves this preview.');
    const files=this.eligible(true);
    const controls=row(card);
    const button=action(controls,'Build preview',()=>this.run(async()=>{
      validate(this.data);
      const version=this.version;
      this.message('Preparing the local website…');
      const snapshot=await this.host.review(copy(this.data));
      this.review={snapshot,version};
      this.open('publish');
    }),'vss-primary');
    button.disabled=!files.length;
    if(!files.length){
      hint(card,'Select at least one file for your website.');
      this.next(card,'Choose content','content');return;
    }
    const stale=()=>!this.review||this.review.version!==this.version;
    if(stale()){
      hint(controls,files.length+' files selected');
      if(this.review)hint(card,'Content or settings changed. Build again to update the preview.');
      return;
    }
    const {snapshot}=this.review;
    const {report}=snapshot;
    button.textContent='Rebuild preview';
    const open=el(controls,'a','vss-site-link','Open in browser');open.target='_blank';open.rel='noopener noreferrer';open.href=snapshot.url;
    const sizes=el(card,'div','vss-row');
    const frame=el(card,'div','vss-screen');
    const iframe=el(frame,'iframe');
    iframe.title='Local site preview';iframe.setAttribute('sandbox','allow-scripts allow-same-origin allow-downloads allow-popups');iframe.src=snapshot.url;
    let width=1240;
    const scale=()=>{
      if(!frame.clientWidth)return;
      const factor=Math.min(1,frame.clientWidth/width);
      iframe.style.width=width+'px';iframe.style.height=Math.max(650,Math.round(395/factor))+'px';
      iframe.style.transform='scale('+factor+')';frame.style.height=Math.ceil(parseInt(iframe.style.height)*factor)+'px';
    };
    for(const [name,w] of [['Desktop',1240],['Tablet',820],['Phone',390]]){
      const b=action(sizes,name,()=>{width=w;scale();for(const btn of sizes.children)btn.setAttribute('aria-pressed',String(btn===b));});
      b.setAttribute('aria-pressed',String(width===w));
    }
    this.observer=new ResizeObserver(()=>{if(frame.clientWidth)scale();});this.observer.observe(frame);
    const review=group(parent,'Review this release');
    el(review,'strong','',report.files.length+' files · '+report.unlisted.length+' unlisted · '+report.excluded.length+' exclusions');
    const problems=[...report.blocking,...report.issues.map(x=>x.source+' — '+x.message+' · '+x.reference)];
    if(problems.length){
      el(review,'p','vss-error','Resolve these items before export.');
      for(const issue of problems.slice(0,60))el(review,'div','vss-issue',issue);
      const policy=Studio.policy(this.data.studio);
      const offered=new Set();
      for(const issue of report.issues){
        const ref=String(issue.reference).split('#')[0].trim();
        if(!ref||issue.source==='Site Studio')continue;
        const matches=this.files.filter(file=>!file.locked&&policy(file.path)==='private'&&
          [file.path,file.path.replace(/\.md$/i,''),file.path.split('/').pop(),file.path.split('/').pop().replace(/\.md$/i,'')].includes(ref));
        if(matches.length!==1||offered.has(matches[0].path))continue;
        const path=matches[0].path;offered.add(path);
        action(review,'Review inclusion · '+path,()=>this.ask('Include '+path+' as a published file? Check its contents before export.',()=>{
          const s=this.data.studio;
          s.visibility=s.visibility.filter(rule=>rule.path!==path);
          s.visibility.push({path,state:'published'});this.changed();this.open('publish');
        }));
      }
      this.next(review,'Check content selection','content');
      if(problems.length>60)hint(review,(problems.length-60)+' more issues. Resolve the first group and rebuild.');
    }
    const details=el(review,'details','vss-item');el(details,'summary','', 'Included files and direct links');
    const unlisted=new Set(report.unlisted);
    for(const file of report.files){
      const a=el(details,'a','vss-review-file',(unlisted.has(file.path)?'Unlisted · ':'')+file.path);
      a.href=snapshot.url+file.href;a.target='_blank';a.rel='noopener noreferrer';
    }
    if(problems.length)return;
    const output=group(parent,'Release');
    const check=()=>{if(stale())throw Error('The vault or settings changed. Rebuild the preview first.');};
    action(output,'Export to Downloads',()=>this.run(async()=>{
      check();const path=await snapshot.exportSite();
      this.message('Exported the verified website to '+path+'. Deploy only the dist folder.');
    }),'vss-primary');
    hint(output,'Creates a new folder with the static site and a Cloudflare configuration. No vault, plugin, or private review information is included.');
    const git=el(output,'details','vss-item');el(git,'summary','','Publish to GitHub');
    const form=el(git,'div','vss-list');
    hint(form,'Use a dedicated initialized branch. Studio manages dist/ only. For Cloudflare, connect Workers Builds to this branch and use dist as the static assets directory. A push to a connected branch may deploy immediately.');
    const opts={branch:'main'};
    this.field(form,opts,'repository','Repository',160).placeholder='owner/repository';
    this.field(form,opts,'branch','Branch',130);
    const label=el(form,'label','vss-field');el(label,'span','','Fine-grained token with repository contents write access');
    const token=el(label,'input','vss-filter');token.type='password';token.autocomplete='off';
    hint(form,'Used only for this request. Git history can retain previously published files. An unlisted item is still public.');
    const progress=hint(form,'');
    action(form,'Review GitHub publish',()=>{
      const destination={...opts};
      this.ask('Commit '+report.files.length+' content files and the reader to '+destination.repository+' on '+destination.branch+'? This can make them public.',()=>this.run(async()=>{
        check();destination.token=token.value;token.value='';
        try{
          const url=await snapshot.publish(destination,msg=>{progress.textContent=msg;});
          progress.textContent='GitHub commit ready. ';
          const link=el(progress,'a','','View commit');link.href=url;link.target='_blank';link.rel='noopener noreferrer';
          this.message('Published to GitHub. Check your hosting provider for deployment status.');
        }catch(e){progress.textContent='Publish did not complete.';throw e;}
        finally{delete destination.token;}
      }));
    });
  }

  linkList(parent,obj) {
    const list=items(obj.links);
    const draw=()=>{
      parent.replaceChildren();
      list.forEach((entry,index)=>{
        const block=el(parent,'div','vss-item');
        this.field(block,entry,'label','Link label',55);
        this.field(block,entry,'url','URL',1000).placeholder='https://';
        this.order(block,list,index,draw);
      });
      action(parent,'Add link',()=>{
        obj.links=list;
        list.push({label:'',url:''});
        this.changed();
        draw();
        const inputs=parent.querySelectorAll('input');
        inputs[inputs.length-2]?.focus();
      }).disabled=list.length>=12;
    };
    draw();
  }
  links(parent) {
    const box=group(parent,'Profile links');
    hint(box,'Add up to 12 links. Use a full web address or a mailto: link.');
    this.linkList(el(box,'div','vss-list'),this.data.profile);
  }
  projects(parent) {
    const list=this.data.projects;
    const draw=index=>{
      parent.replaceChildren();
      const select=row(parent);
      if (list.length) menu(select,'Project',list.map((p,i)=>[String(i),p.title||'New project']),String(index),i=>draw(Number(i)));
      action(select,'Add project',()=>{
        list.push({id:uniqueId('project',list.map(p=>p.id)), title:'', tags:[], sections:[], links:[]});
        this.changed(); draw(list.length-1);
      });
      const p=list[index];
      if (!p) { hint(parent,'Add a project to connect notes, images and canvases.'); return; }
      const box=group(parent,'Project details');
      const title=this.field(box,p,'title','Project name',150);
      title.addEventListener('input',()=>{
        select.querySelector('select').options[index].textContent=title.value||'New project';
      });
      const grid=el(box,'div','vss-grid');
      this.field(grid,p,'type','Type',85);
      this.field(grid,p,'status','Status',70);
      this.field(box,p,'summary','Summary',550,true);
      const text={value:items(p.tags).join(', ')};
      const tags=this.field(box,text,'value','Tags, separated by commas',1000);
      tags.addEventListener('input',()=>{p.tags=text.value.split(',').map(t=>t.trim()).filter(Boolean).slice(0,16);this.changed();});
      this.image(box,p,'image','Project cover');
      const related=group(parent,'Related content');
      const notes=this.host.notes();
      menu(related,'Published note',[['','None'],...notes],p.note||'',id=>{p.note=id; this.changed();});
      hint(related,'Lists public notes with a stable ID in their properties.');
      const boards=this.data.canvases||{};
      const available=this.host.boards().filter(path=>!disabledItem(boards[path]));
      const selected=available.find(path=>boards[path]?.id && boards[path].id===p.board);
      menu(related,'Canvas',[['','None'],...available.map(path=>[path,boards[path]?.title||path])],selected||p.board||'',path=>{
        if (path) {
          const entry=this.boardEntry(path);
          if (!entry.id) entry.id=uniqueId(path.split('/').pop().replace(/\.canvas$/i,''),Object.values(this.data.canvases).map(b=>b?.id));
          p.board=entry.id;
        } else p.board='';
        this.changed();
      });
      const sections=group(parent,'Project sections');
      items(p.sections).forEach((pair,i)=>{
        if(!Array.isArray(pair)) return;
        const block=el(sections,'div','vss-item');
        this.field(block,pair,0,'Heading',90);
        this.field(block,pair,1,'Text',10000,true);
        this.order(block,p.sections,i,()=>draw(index));
      });
      action(sections,'Add section',()=>{
        (p.sections??=[]).push(['','']); this.changed(); draw(index);
      }).disabled=items(p.sections).length>=18;
      this.linkList(group(parent,'Project links'),p);
      this.order(group(parent,'Project order'),list,index,draw);
    };
    draw(0);
  }

  boardEntry(path) {
    const boards=this.data.canvases??={};
    return boards[path]??={};
  }
  boards(parent) {
    const available=this.host.boards();
    if (!available.length) {hint(parent,'Create a Canvas in a public vault folder to configure it here.');return;}
    if(!available.includes(this.boardPath))this.boardPath=available[0];
    const path=this.boardPath;
    menu(parent,'Canvas file',available.map(file=>[file,file]),path,name=>{
      this.boardPath=name;
      this.open('boards');
    });
    const existing=this.data.canvases?.[path];
    const info=existing||{};
    const box=group(parent,'Canvas details');
    if (!existing) {
      action(box,'Set up this Canvas',()=>{
        this.boardEntry(path);
        this.changed();
        this.open('boards');
      });
      return;
    }
    const title=this.field(box,info,'title','Display title',160);
    title.placeholder=path.split('/').pop().replace(/\.canvas$/,'');
    this.field(box,info,'summary','Summary',600,true);
    this.check(box,'Include in the website build',!disabledItem(info),yes=>{
      info.draft=!yes;
      if(yes && Object.hasOwn(info,'publish')) info.publish=true;
    });
    const steps=items(info.walkthrough);
    const order=group(parent,'Guided walkthrough');
    const tray=el(order,'div','vss-list');
    const render=()=>{
      tray.replaceChildren();
      steps.forEach((step,i)=>{
        const part=el(tray,'details','vss-item');
        const name=el(part,'summary','',(i+1)+'. '+(step.title||'Untitled step'));
        const content=el(part,'div','vss-list');
        const edit=this.field(content,step,'title','Step title',140);
        edit.addEventListener('input',()=>{name.textContent=(i+1)+'. '+edit.value;});
        this.field(content,step,'description','What readers should notice',1500,true);
        if(step.trace) this.field(content,step.trace,'caption','Connection caption',280);
        for (const branch of items(step.branches)) {
          const target=steps.find(s=>s.id===branch.step);
          this.field(content,branch,'label','Branch to '+(target?.title||branch.step),120);
        }
        if (step.check) {
          this.field(content,step.check,'question','Review question',400,true);
          this.field(content,step.check,'answer','Answer',1500,true);
          action(content,'Remove question',()=>{delete step.check;this.changed();render();});
        } else action(content,'Add question',()=>{
          step.check={question:'',answer:''};
          this.changed(); render(); tray.children[i].open=true;
        });
        if(!step.trace && !steps.some(s=>s.trace || items(s.branches).length) && !items(info.lesson?.scenarios).length) {
          this.order(content,steps,i,()=>{
            if (!steps.length) delete info.walkthrough;
            render();
          });
        }
      });
      action(tray,'Add step from a card',()=>this.run(async()=>{
        const board=await this.host.readBoard(path);
        const nodes=items(board.nodes).filter(n=>n.type!=='group' && !steps.some(s=>s.node===n.id));
        if (!nodes.length) throw Error('All available cards already have a step. Add another card in Obsidian Canvas.');
        const picker=el(tray,'div','vss-item');
        const choose=menu(picker,'Card',nodes.map((n,i)=>[String(i),labelForNode(n)]),'0',()=>{});
        const buttons=row(picker);
        action(buttons,'Add to walkthrough',()=>{
          const node=nodes[Number(choose.value)];
          if (!node || steps.some(s=>s.node===node.id)) return;
          const name=labelForNode(node);
          steps.push({id:uniqueId(name,steps.map(s=>s.id)),node:node.id,title:name,description:''});
          info.walkthrough=steps;
          this.changed(); render(); tray.children[steps.length-1].open=true;
        });
        action(buttons,'Cancel',()=>picker.remove());
        picker.scrollIntoView?.({block:'nearest'});
      }));
    };
    render();
    if (steps.some(step=>step.trace||items(step.branches).length)||items(info.lesson?.scenarios).length) {
      hint(order,'This walkthrough uses connected steps. Its order and routes are preserved when you edit the text.');
    }
    for (const scenario of items(info.lesson?.scenarios)) {
      const section=group(parent,'Scenario');
      this.field(section,scenario,'title','Scenario name',120);
      this.field(section,scenario,'description','Description',600,true);
    }
  }
}


const { Plugin, PluginSettingTab, Modal, Notice, FuzzySuggestModal, parseYaml, stringifyYaml, setIcon, requestUrl } = require('obsidian');

class VaultImageChooser extends FuzzySuggestModal {
  constructor(app, pick) {
    super(app);
    this.pick=pick;
    this.setPlaceholder('Find a logo or cover by file name or folder');
  }
  getItems() {
    return this.app.vault.getFiles().filter(file=>supported.test(file.path) && visiblePath(file.path));
  }
  getItemText(file) {return file.path;}
  onChooseItem(file) {
    this.pick({name:file.name, size:file.stat.size, arrayBuffer:()=>this.app.vault.readBinary(file)});
  }
}

function availableNotes(app) {
  const entries=[];
  for (const file of app.vault.getMarkdownFiles()) {
    if (!visiblePath(file.path)) continue;
    const fm=app.metadataCache.getFileCache(file)?.frontmatter;
    if (typeof fm?.id!=='string' || !validId.test(fm.id) || disabledItem(fm)) continue;
    entries.push([fm.id,file.path]);
  }
  return entries.sort((a,b)=>a[1].localeCompare(b[1]));
}

async function saveSite(plugin, session, data) {
  const vault=plugin.app.vault;
  const source=session.source;
  const updated=writeSettings(source,data,parseYaml,stringifyYaml);
  const file=vault.getFileByPath(SITE_FILE);
  const conflict=()=>Error('The settings changed outside this editor. Reload from vault and review those changes before saving.');
  if (session.newFile) {
    if (file) throw conflict();
    await vault.create(SITE_FILE,updated);
  } else {
    if (!file || await vault.read(file)!==source) throw conflict();
    await vault.process(file,current=>{
      if (current!==source) throw conflict();
      return updated;
    });
    plugin.previous=source;
  }
  session.source=updated;
  session.newFile=false;
  session.dirty=false;
  session.data=copy(data);
}

class EditorWindow extends Modal {
  constructor(plugin) {
    super(plugin.app);
    this.plugin=plugin;
  }
  onOpen() {
    this.modalEl.classList.add('vss-modal');
    this.setTitle('Vault Site Studio');
    this.closed=false;
    this.load(false);
  }
  async load(reload) {
    const plugin=this.plugin, app=plugin.app, vault=app.vault;
    const view=this.contentEl;
    view.replaceChildren();
    hint(view,'Opening settings…');
    try {
      let session=plugin.draft;
      if (reload || !session) {
        const file=vault.getFileByPath(SITE_FILE);
        const source=file?await vault.read(file):'---\n'+stringifyYaml(newSite(vault.getName())).trimEnd()+'\n---\n# Website settings\n';
        const data=bundleSettings(source,parseYaml).data;
        const legacy=!Object.hasOwn(data,'studio');
        if(legacy)data.studio=Studio.defaults(data);
        Studio.policy(data.studio);
        session={source,newFile:!file,dirty:!file||legacy,legacy,data};
      }
      if(this.closed) return;
      plugin.draft=session;
      const editor=this.form=new SettingsEditor(view,session.data,{
        ...studioHost(plugin),
        dirty:session.dirty,
        change(data) {session.data=data;session.dirty=true;},
        reload:()=>this.load(true),
        done:()=>this.close(),
        chooseImage:pick=>new VaultImageChooser(app,pick).open(),
        notes:()=>availableNotes(app),
        boards:()=>vault.getFiles().filter(file=>file.extension==='canvas'&&visiblePath(file.path)).map(file=>file.path).sort(),
        readBoard:async path=>{
          const file=vault.getFileByPath(path);
          if (!file) throw Error('The Canvas has moved. Reload the editor.');
          return JSON.parse(await vault.read(file));
        },
        save:data=>saveSite(plugin,session,data),
        restore:async()=>{
          if(!plugin.previous) throw Error('Save a change first. One previous version is available while the plugin is loaded.');
          return bundleSettings(plugin.previous,parseYaml).data;
        }
      });
      if(session.newFile) editor.message('Nothing is published yet. Choose a folder or file to begin.');
      else if(session.legacy)editor.message('Your existing site included all regular folders. Review Content before saving the upgraded settings.');
      else if(session.dirty) editor.message('Resumed your unsaved changes. Use Reload from vault to discard them.');
    } catch(err) {
      if(this.closed) return;
      view.replaceChildren();
      el(view,'p','vss-error',err.message||'Could not open _Site.md.');
      action(view,'Try again',()=>this.load(true));
    }
  }
  onClose() {
    this.form?.observer?.disconnect();
    this.closed=true;
    this.plugin.preview?.dispose();
    this.plugin.preview=null;
    if (this.plugin.draft?.dirty) new Notice('Site settings kept in memory. Reopen the editor to save before quitting Obsidian.');
    else this.plugin.draft=null;
    this.plugin.editor=null;
    this.contentEl.replaceChildren();
  }
}

class SettingsTab extends PluginSettingTab {
  constructor(plugin) {super(plugin.app,plugin); this.plugin=plugin;}
  display() {
    this.containerEl.replaceChildren();
    el(this.containerEl,'h2','','Website');
    hint(this.containerEl,'Manage your site profile, media and navigation in this vault. Save to _Site.md, then publish with your configured build.');
    action(this.containerEl,'Open Vault Site Studio',()=>this.plugin.launch(),'mod-cta');
  }
}

module.exports=class VaultSiteSettings extends Plugin {
  onload() {
    this.addRibbonIcon('sliders-horizontal','Vault Site Studio',()=>this.launch());
    this.addCommand({id:'open-editor',name:'Open Vault Site Studio',callback:()=>this.launch()});
    this.addSettingTab(new SettingsTab(this));
    this.registerEvent(this.app.vault.on('rename',(file,oldPath)=>{
      this.pending=(this.pending||Promise.resolve()).then(()=>trackRename(this,oldPath,file.path)).catch(err=>new Notice('Site paths need review. '+err.message));
    }));
    for(const kind of ['create','delete','modify','rename']) this.registerEvent(this.app.vault.on(kind,file=>{
      if(file.path!==SITE_FILE&&visiblePath(file.path)&&this.editor?.form) this.editor.form.version++;
    }));
  }
  launch() {
    if(this.editor) return;
    this.editor=new EditorWindow(this);
    this.editor.open();
  }
  onunload() {
    this.editor?.close();
    this.previous=null;
    this.draft=null;
  }
};

