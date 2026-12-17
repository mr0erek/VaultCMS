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
  publishingHealth(parent,{report,url}) {
    const {health}=report;
    const card=group(parent,'Publishing health');
    const stats=el(card,'div','vss-stats vss-health');
    for(const [label,value] of [
      ['Notes',health.notes],['Attachments',health.attachments],['Unlisted',report.unlisted.length],
      ['Broken references',report.issues.length],['Build errors',report.blocking.length],
      ['Site size',(health.bytes/1048576).toFixed(2)+' MiB']
    ]) {
      const stat=el(stats,'div');
      el(stat,'strong','',value.toLocaleString());
      el(stat,'span','',label);
    }
    hint(card,'Orphan notes have no connections in the listed graph. Attachments without note or Canvas references may still be shared directly. These findings are advisory.');
    const byPath=new Map(report.files.map(file=>[file.path,file.href]));
    for(const [label,items] of [
      ['Orphan notes',health.orphans],['Attachments without references',health.unreferenced],
      ['Duplicate groups',health.duplicates],['Unlisted files (public by link)',report.unlisted]
    ]) {
      const details=el(card,'details','vss-item');
      el(details,'summary','',label+' · '+items.length);
      if(!items.length) {hint(details,'None');continue;}
      for(const item of items) {
        const paths=Array.isArray(item)?item:[item];
        const group=el(details,'div','vss-health-group');
        for(const path of paths) {
          const link=el(group,'a','vss-review-file',path);
          link.href=url+byPath.get(path);
          link.target='_blank';link.rel='noopener noreferrer';
        }
      }
    }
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
    this.publishingHealth(parent,snapshot);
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
