// Vault Site Studio | MIT. Source modules in studio/ and scripts/studio.cjs.
'use strict';

// STUDIO_CORE
// STUDIO_RUNTIME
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
  // STUDIO_VIEWS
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

