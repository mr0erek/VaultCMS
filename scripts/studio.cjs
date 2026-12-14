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
module.exports = Studio;
