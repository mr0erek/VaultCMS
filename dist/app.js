import { siteMenu, bindMenu, folderCards, actionBlock, listed, inlineLinks } from './site-layout.js';
import { canvasSvg, canvasPng, canvasSnapshot } from './canvas-image.js';
import { architectureMermaid } from './architecture.js';
import { handleMedia, showNotePdfs } from './obsidian-media.js';
import { paintDiagrams } from './obsidian-diagrams.js';
import { icon } from './icons.js';
import { esc, findNote, notePath, noteUrl, noteDisplayTitle, noteMarkdown, renderMarkdown } from './markdown.js';
import { canvasExport } from './canvas-data.js';
import { mountCanvas } from './canvas.js';
import { guideMarkup, mountCanvasGuide, stepHref } from './canvas-guide.js';
import { mountGraph } from './graph.js';
import { fileIndex, mountFiles } from './files-workspace.js';
import { faceRules, fonts, lookVariables } from './appearance.js';
import { loadSiteConfig, pageLabels, projectImage } from './site-profile.js';
import { setupReaderSettings } from './reader-settings.js';
import { noteExplorer, noteContext, setupNoteExplorer, setupNoteContext } from './note-navigation.js';

import { buildSearchIndex, mountSearch, searchMarkup } from './vault-search.js';
import { indexWriteups, mountWriteups } from './writeups.js';
import { shelves, previewNetwork, graphPreview, mountPreview, canvasPreview, diffExample } from './overview.js';
import { bookmarks, watchBookmarks, switchBookmark, bookmarkAction, topicsByUse, tone, tagUrl, tagLinks, readingTime, collectionControls, mountCollection } from './library.js';

async function loadVault() {
  const response=await fetch(new URL('./vault-content.json',import.meta.url),{
    cache:'no-cache',signal:AbortSignal.timeout(8000)
  });
  if(!response.ok) throw Error('The published vault index is missing.');
  const data=await response.json();
  if(data.version!==1||!Array.isArray(data.notes)||!Array.isArray(data.boards))
    throw Error('The published vault index is invalid.');
  return data;
}

const [defaults,allContent]=await Promise.all([loadSiteConfig(),loadVault()]);
const layout=defaults.layout;
const state=listed(allContent);
const directFiles=fileIndex(allContent);
function directItem(kind,id) {
  return id?selected(allContent[kind],id):state[kind][0];
}
const rail = document.querySelector('#rail');
const navScrim=document.querySelector('#nav-scrim');
const compactNav=matchMedia('(max-width: 790px)');
const compactNotes=matchMedia('(max-width: 1080px)');
const splitNotes=matchMedia('(min-width: 1440px)');
const topbar = document.querySelector('#topbar');
const main = document.querySelector('#main');
const dialog = document.querySelector('#dialog');
const settingsDialog = document.querySelector('#reader-settings');
const toastBox = document.querySelector('#toast');
let latestToast;
let cleanup;
let repaint;
const renderedNotes=new Map();
const noteEdges=new Map();

const config=()=>defaults;
const projects=()=>defaults.projects??[];
const profile=()=>defaults.profile;
const fontSheet=document.createElement('style');
fontSheet.textContent=faceRules(Object.keys(fonts),file=>'./assets/'+file);
document.head.append(fontSheet);

function applyLook(look,dark) {
  const root=document.documentElement;
  for (const [key,value] of Object.entries(lookVariables(look,dark))) root.style.setProperty(key,value);
  root.dataset.motion=look.motion?'enabled':'disabled';
  document.querySelector('meta[name=theme-color]').content=root.style.getPropertyValue('--theme-bg');
  setSchemeIcon();
  repaint?.();
}
const settings=setupReaderSettings(settingsDialog,defaults.appearance,applyLook,download,toast);

function socialLinks(items) {
  if (!items.length) return '';
  return `<div class="button-row profile-links">${items.map(item=>`<a class="btn" href="${esc(item.url)}" target="_blank" rel="noopener noreferrer">${icon('external',14)} ${esc(item.label)}</a>`).join('')}</div>`;
}

function toast(message) {
  toastBox.textContent = message;
  clearTimeout(latestToast);
  latestToast = setTimeout(() => { toastBox.textContent = ''; }, 4400);
}

const hash = (page, id = '') => `#${page}${id ? '/' + encodeURIComponent(id) : ''}`;
const labels = { portfolio:layout?'Home':'Overview', files:'Files', bookmarks:'Bookmarks', tags:'Tags', ...pageLabels, recover:'Recover browser vaults' };
const vaultFiles=fileIndex(state);
let searchIndex;
let writeups;
let captureView;
let currentCanvas;
let refreshSaved;
let activeEntry;
const readerHistory=new Map();
history.scrollRestoration='manual';
const pageIcons={files:'folderOpen',projects:'projects',writeups:'layers',notes:'file',canvas:'board',graph:'network',about:'info'};
const tag = text => `<span class="chip">${esc(text)}</span>`;
const chips = list => `<div class="chips">${list.map(tag).join('')}</div>`;
const link = (href, content, className = '') => `<a class="${className}" href="${esc(href)}">${content}</a>`;
const button = (action, label, symbol, className = '') => `<button class="btn ${className}" type="button" data-action="${action}">${symbol ? icon(symbol,15) : ''}${label}</button>`;
const iconButton = (action, label, symbol, attr = '') => `<button class="btn icon-btn" type="button" data-action="${action}" aria-label="${label}" title="${label}" ${attr}>${icon(symbol,16)}</button>`;
const textLink = (href, label) => link(href, esc(label), 'text-link');
const downloadName = value => value.replace(/[\\/:*?"<>|]/g, '-').slice(0, 100).trim() || 'Untitled';

function route(fragment=location.hash) {
  if((!fragment||fragment==='#portfolio')&&/^#(?:notes|canvas)\/[^/]+$/.test(layout?.redirect))fragment=layout.redirect;
  const parts=fragment.slice(1).split('/');
  if(parts.length>3) return {};
  try {
    const [page='portfolio',id='',anchor='']=parts.map(decodeURIComponent);
    const resolved=['vault','publish','settings'].includes(page)?'recover':page||'portfolio';
    if(!Object.hasOwn(labels,resolved) || (id&&!['notes','files','canvas','graph','projects','tags'].includes(resolved)) ||
      (anchor&&(!id||(!['notes','files','canvas'].includes(resolved)&&!(resolved==='graph'&&anchor==='path'))))) return {};
    return {page:resolved,id,anchor};
  } catch { return {}; }
}

function selected(items,id) {
  return id?items.find(item=>item.id===id):items[0];
}

function createEntry(returnTo) {
  return {id:Date.now().toString(36)+'-'+Math.random().toString(36).slice(2),returnTo};
}

function rememberView(trigger) {
  if(!activeEntry) return;
  const focused=trigger||document.activeElement;
  const href=main.contains(focused)?focused.closest('a[href^="#"]')?.getAttribute('href'):null;
  readerHistory.set(activeEntry.id,{view:captureView?.(),x:window.scrollX,y:window.scrollY,href});
  if(readerHistory.size>80) readerHistory.delete(readerHistory.keys().next().value);
}

function showEntry(entry,snapshot,focus,trigger) {
  activeEntry=entry;
  if(rail.classList.contains("open")) setNavigation(false);
  if(dialog.open) dialog.close();
  if(settingsDialog.open) settingsDialog.close();
  const {page,id,anchor}=route();
  if(currentCanvas&&page==='canvas'&&currentCanvas.id===(id||state.boards[0]?.id)) {
    currentCanvas.open(anchor,snapshot?.view,focus&&!snapshot,trigger?.dataset.guideMove);
    if(snapshot) restoreView(snapshot,focus);
    return;
  }
  render(snapshot,focus);
}

function goTo(target,trigger) {
  if(location.hash===target) {
    if(dialog.open) dialog.close();
    if(rail.classList.contains('open')) setNavigation(false);
    const {page,anchor}=route(target);
    if(page==='notes'&&anchor) showSection(document.getElementById('heading-'+anchor),true);
    return;
  }
  rememberView(trigger);
  const from=route(), to=route(target);
  const note=from.page==='notes'&&from.id?selected(state.notes,from.id):null;
  if(note&&to.page==='notes'&&to.id===from.id&&to.anchor&&document.getElementById('heading-'+to.anchor)){
    if(dialog.open) dialog.close();
    history.replaceState(history.state,'',target);
    showSection(document.getElementById('heading-'+to.anchor),true);
    return;
  }
  const kind=to.page==='files'?vaultFiles.files.get(to.id)?.kind:null;
  const isFile=['attachment','unavailable','base'].includes(kind);
  const returnTo=currentCanvas?.guided()&&(to.page==='notes'||isFile)?'canvas':
    ['graph','writeups','bookmarks','tags'].includes(from.page)&&to.page==='notes'?from.page:
    from.page==='notes'&&!from.id&&to.page==='notes'?'notes':note&&isFile?'note':undefined;
  const entry=createEntry(returnTo);
  history.pushState({vaultEntry:entry},'',target);
  showEntry(entry,null,true,trigger);
}

function navigate(page,id) {
  goTo(hash(page,id));
}

function restoreEntry() {
  let entry=history.state?.vaultEntry;
  if(activeEntry&&entry?.id===activeEntry.id) return;
  rememberView();
  if(!entry) {
    entry=createEntry();
    history.replaceState({vaultEntry:entry},'');
  }
  showEntry(entry,readerHistory.get(entry.id),Boolean(activeEntry));
}

function setNavigation(open, restoreFocus=false) {
  const menu=topbar.querySelector('.mobile-menu');
  rail.classList.toggle('open',open);
  document.body.classList.toggle('nav-open',open);
  main.inert=open;
  topbar.querySelector('.top-actions')?.toggleAttribute('inert',open);
  navScrim.hidden=!open;
  menu?.setAttribute('aria-expanded',String(open));
  if (open) (rail.querySelector('[aria-current=page]') || rail.querySelector('.nav-link'))?.focus({preventScroll:true});
  if (!open && restoreFocus) menu?.focus({preventScroll:true});
}

compactNav.addEventListener('change',()=>setNavigation(false));
navScrim.addEventListener('click',()=>setNavigation(false,true));

const usedTags=topicsByUse(state.notes);
const shortcuts=[
  ['Search the vault','Ctrl / ⌘ K'],['Quick search','/'],['Toggle navigation','Alt + B'],
  ['Focus note, canvas, or graph','Alt + F'],['Exit focus or dismiss a panel','Esc'],
  ['Previous or next guided step','[   ]'],['Show keyboard shortcuts','?']
];
const bookmarkCount=()=>state.notes.reduce((n,note)=>n+Number(bookmarks.has(note.id)),0);
const barToggle=(action,label,symbol,extra='')=>`<button type="button" class="bare ${extra}" data-action="${action}" title="${label}" aria-label="${label}">${icon(symbol,19)}</button>`;

// Retain the visible paragraph or code block when the columns reflow.
function setLayoutClass(name,enabled) {
  if(document.body.classList.contains(name)===enabled) return;
  const content=window.scrollY>0&&main.querySelector('.reader > .md');
  const limit=topbar.offsetHeight+4;
  const block=content&&[...content.children].find(node=>node.getBoundingClientRect().bottom>limit);
  const top=block&&block.getBoundingClientRect().top;
  document.body.classList.toggle(name,enabled);
  if(block) window.scrollBy({top:block.getBoundingClientRect().top-top,behavior:'instant'});
}

function setRailCompact(value) {
  setLayoutClass('rail-closed',value);
  const trigger=topbar.querySelector('.desktop-menu');
  trigger?.setAttribute('aria-expanded',String(!value));
  try {sessionStorage.setItem('vault-compact-nav',String(value));} catch { /* Optional. */ }
}
try { setRailCompact(sessionStorage.getItem('vault-compact-nav')==='true'); } catch { /* Optional. */ }

function focusMode(enabled) {
  if(!topbar.querySelector('[data-action="focus-mode"]')) enabled=false;
  setLayoutClass('focus-mode',enabled);
  const btn=topbar.querySelector('[data-action="focus-mode"]');
  if(!btn) return;
  btn.innerHTML=icon(enabled?'contract':'expand',19);
  btn.setAttribute('aria-pressed',String(enabled));
  btn.title=enabled?'Exit focus mode (Esc)':'Focus mode (Alt + F)';
  btn.setAttribute('aria-label',enabled?'Exit focus mode':'Focus mode');
}

function chrome(page, label) {
  const brand=profile();
  const {page:section,id}=route();
  const library=brand.pages.filter(id=>['notes','canvas','graph'].includes(id));
  const secondary=brand.pages.filter(id=>!library.includes(id));
  const item=(id,symbol=pageIcons[id])=>`<a class="nav-link" href="#${id}" ${id===page?'aria-current="page"':''}>
      ${icon(symbol,19)}<span>${esc(labels[id])}</span>${id==='bookmarks'?`<small data-saved-count>${bookmarkCount()||''}</small>`:''}</a>`;
  const navTags=usedTags.length&&layout?.tags!==false?`<section class="nav-group nav-tags">
      <div class="nav-caption"><span>Tags</span><a href="#tags" aria-label="View all tags" title="View all tags">${icon('grid',15)}</a></div>
      ${usedTags.slice(0,5).map(([tag,count])=>`<a class="nav-link tone-${tone(tag)}" href="${esc(tagUrl(tag))}" ${section==='tags'&&id===tag?'aria-current="page"':''}>
        ${icon('hash',16)}<span>${esc(tag)}</span><small>${count}</small></a>`).join('')}</section>`:'';
  const home=!location.hash||location.hash==='#portfolio';
  const currentRoute=home?'#portfolio':hash(section,id);
  const custom=layout?siteMenu(layout.nav,currentRoute,bookmarkCount())+'<div class="small-header-links">'+inlineLinks(layout.header)+'</div>':'';
  const oldScroll=rail.scrollTop;
  rail.innerHTML=`
    <a class="brand" href="#portfolio"><img src="${esc(brand.logo||'./assets/fold.svg')}" alt="" width="34" height="34"><strong>${esc(brand.title)}</strong></a>
    <nav aria-label="Main">
      ${layout?custom:`<section class="nav-group">
        <div class="nav-caption">Library</div>
        ${item('portfolio','overview')}${library.map(id=>item(id)).join('')}${item('files')}${item('bookmarks','bookmark')}
      </section>
      ${secondary.length?`<section class="nav-group"><div class="nav-caption">Explore</div>${secondary.map(id=>item(id)).join('')}</section>`:''}
      `}${navTags}
    </nav>
    <div class="rail-bottom"><button class="nav-link" data-action="keys">${icon('keyboard',18)}<span>Keyboard shortcuts</span><kbd>?</kbd></button></div>`;
  if(layout)bindMenu(rail,layout,currentRoute,bookmarkCount());
  rail.scrollTop=oldScroll;
  const canFocus=section==='graph'||section==='canvas'||(section==='notes'&&id);
  topbar.innerHTML=`<div class="crumb">
    <button class="bare mobile-menu" data-action="menu" aria-controls="rail" aria-expanded="false" aria-label="Toggle navigation">${icon('menu',21)}</button>
    <button class="bare desktop-menu" data-action="compact" aria-controls="rail" aria-expanded="${!document.body.classList.contains('rail-closed')}" aria-label="Toggle sidebar" title="Toggle sidebar (Alt + B)">${icon('panel',19)}</button>
    <i class="bar-divider"></i><a class="root-crumb" href="${section==='notes'&&id?'#notes':section==='tags'&&id?'#tags':'#portfolio'}">${section==='notes'&&id?'Notes':section==='tags'&&id?'Tags':'Library'}</a><span class="root-crumb">${icon('chevron',14)}</span><span>${esc(label)}</span></div>
    ${layout?.header?.length?'<nav aria-label="Header links" class="extra-header">'+inlineLinks(layout.header)+'</nav>':''}
    <div class="top-actions">
      <button class="btn search-trigger" data-action="search" aria-label="Search vault">${icon('search',17)}<span>Search vault…</span><kbd>${/Mac|iP(hone|ad)/.test(navigator.platform)?'⌘':'Ctrl'} K</kbd></button>
      ${canFocus?barToggle('focus-mode','Focus mode','expand'):''}
      ${barToggle('toggle-theme','Switch color scheme','sun','scheme-toggle')}
      <i class="bar-divider"></i>${barToggle('reader-settings','Reading settings','sliders')}
    </div>${section==='notes'&&id?'<span class="reading-progress" aria-hidden="true"></span>':''}`;
  setNavigation(false);
  focusMode(canFocus&&document.body.classList.contains('focus-mode'));
  setSchemeIcon();
}

function setSchemeIcon(){
  const toggle=topbar.querySelector('.scheme-toggle');
  if(!toggle) return;
  const dark=document.documentElement.style.colorScheme==='dark';
  toggle.innerHTML=icon(dark?'sun':'moon',20);
  toggle.title=dark?'Switch to light theme':'Switch to dark theme';
  toggle.setAttribute('aria-label',toggle.title);
}

function syncBookmarks() {
  const count=rail.querySelector('[data-saved-count]');
  if(count) count.textContent=bookmarkCount()||'';
  for (const el of main.querySelectorAll('[data-bookmark]')) {
    const saved=bookmarks.has(el.dataset.bookmark);
    el.setAttribute('aria-pressed',String(saved));
    el.title=saved?'Remove bookmark':'Bookmark note';
  }
}

watchBookmarks(()=>{
  refreshSaved?.();
  syncBookmarks();
});

function collectionPage(page,id,previous) {
  if(page==='tags'&&!id) {
    main.innerHTML=`<div class="page collection-page">${heading('Tags')}
      <div class="all-topics">${usedTags.map(([tag,n])=>`<a class="panel tone-${tone(tag)}" href="${esc(tagUrl(tag))}">
      ${icon('hash',18)}<strong>${esc(tag)}</strong><small>${n} ${n===1?'note':'notes'}</small></a>`).join('')||'<p class="empty">No tags yet.</p>'}</div></div>`;
    return;
  }
  const saved=page==='bookmarks';
  const notes=id?state.notes.filter(note=>note.tags.includes(id)):state.notes;
  const description=saved?'Saved on this browser.':'';
  main.innerHTML=`<div class="page collection-page">${heading(id?'#'+id:labels[page],description,
    id?textLink('#tags','All tags'):'')}${collectionControls}</div>`;
  const collection=mountCollection(main,notes,saved,previous);
  captureView=collection.snapshot;
  if(saved) refreshSaved=collection.update;
}

function footer() {
  const brand=profile();
  return `<footer class="footer"><span>${esc(brand.title)}${brand.name!==brand.title?' · '+esc(brand.name):''}</span>${layout?.footerLinks?.length?'<nav aria-label="Footer links" class="extra-footer">'+inlineLinks(layout.footerLinks)+'</nav>':''}<span>${esc(layout?.footer||brand.location||'Published from Obsidian')}</span></footer>`;
}


function projectCards(items) {
  if (!items.length) return '<p class="empty">No projects have been published.</p>';
  return '<div class="project-grid">' + items.map(project => {
    const image=projectImage(project);
    return `<a href="${hash('projects',project.id)}" class="project-card">
    ${image||project.status?`<figure class="${image?'':'text-status'}">${image?`<img src="${esc(image)}" alt="" loading="lazy">`:''}${project.status?`<span>${esc(project.status)}</span>`:''}</figure>`:''}
    <section><h3>${esc(project.title)}</h3><p>${esc(project.summary)}</p>${project.tags.length?chips(project.tags):''}</section></a>`;
  }).join('') + '</div>';
}

function noteRows(items) {
  return `<ul class="note-list">${items.map(note => `<li><a class="note-row" href="${noteUrl(note)}">${icon('file',17)}
    <div><strong>${esc(noteDisplayTitle(note))}</strong><small>${esc(note.folder)}${note.tags[0] ? ' / #' + esc(note.tags[0]) : ''}</small></div>${icon('chevron',14)}</a></li>`).join('')}</ul>`;
}

let network;
function landing() {
  const brand=profile();
  const pages=new Set(brand.pages);
  const home=new Set(brand.home);
  const board=selected(state.boards,layout?.featured)||state.boards[0];
  if(layout) {
    if(!state.notes.length){pages.delete('notes');pages.delete('writeups');}
    if(!projects().length)pages.delete('projects');
  }
  const actions=[
    layout&&!state.notes.length&&(state.assets.length||state.bases.length)?link('#files',icon('folderOpen',18)+'Browse files','btn primary hero-btn'):
    pages.has('notes')?link('#notes',icon('book',18)+'Browse notes','btn primary hero-btn'):
      pages.has('writeups')?link('#writeups',icon('file',18)+'Browse examples','btn primary hero-btn'):
      pages.has('projects')&&link('#projects',icon('projects',18)+'Browse projects','btn primary hero-btn'),
    (layout||pages.has('canvas'))&&board&&link(hash('canvas',board.id),icon('board',18)+'Open canvas','btn hero-btn')
  ].filter(Boolean).join('');
  const content={
    notes:()=>shelves(state.notes.slice(0,6),'Recent notes','View all','#notes'),
    examples:()=>shelves((writeups??=indexWriteups(state)).slice(0,6).map(x=>x.note),'Examples','All examples','#writeups'),
    canvas:()=>canvasPreview(board),
    graph:()=>graphPreview(network??=previewNetwork(state.notes,noteTargets,state.graphRelations)),
    diff:()=>diffExample(state.notes.find(n=>n.id==='code-changes')),
    projects:()=>`<section class="home-projects"><div class="section-bar"><h2>Selected projects</h2>${textLink('#projects','All projects')}</div>${projectCards(projects())}</section>`
  };
  const columns=[[],[]],extra=[];
  if(!layout)for(const name of home) {
    const section=content[name]?.();
    if(!section) continue;
    if(name==='projects'||name==='diff') extra.push(section);
    else columns[Number(['graph','canvas'].includes(name))].push(section);
  }
  const hero=`<section class="hero">
      ${brand.hero?`<img class="hero-image" src="${esc(brand.hero)}" alt="" fetchpriority="high">`:''}
      <div class="hero-content">
        ${brand.tagline?`<div class="eyebrow">${esc(brand.tagline)}</div>`:''}
        <h1>${esc(brand.headline||brand.name)}${brand.headlineAccent?` <span>${esc(brand.headlineAccent)}</span>`:''}</h1>
        ${brand.intro?`<p>${esc(brand.intro)}</p>`:''}
        ${actions?`<div class="hero-actions">${actions}</div>`:''}
        ${layout?.sections.some(b=>b.kind==='links')?'':socialLinks(brand.links)}
      </div>
      ${brand.hero&&brand.credit?`<span class="hero-credit">${esc(brand.credit)}</span>`:''}
    </section>`;
  if(layout) {
    const card=(label,body,href)=>`<section class="panel home-block">${label?`<div class="panel-head"><h2>${esc(label)}</h2>${href?textLink(href,'Open'):''}</div>`:''}<div class="md">${body}</div></section>`;
    const block=b=>{
      const title=b.label;
      switch(b.kind){
        case 'hero':return hero;
        case 'folders':case 'folder':return folderCards(b);
        case 'tag':return shelves(state.notes.filter(n=>n.tags.includes(b.tag)).slice(0,6),title||'#'+b.tag,'View all',tagUrl(b.tag));
        case 'notes':return shelves(state.notes.slice(0,6),title||'Recent notes','View all','#notes');
        case 'canvas':return canvasPreview(b.id?selected(state.boards,b.id):board,title);
        case 'note':{
          const n=selected(state.notes,b.id);
          return n?card(title||noteDisplayTitle(n),getMarkdown(n).html,noteUrl(n)):'';
        }
        case 'pdf':{
          const doc=state.assets.find(a=>a.path===b.path);
          return doc?card(title||b.path.split('/').pop(),renderMarkdown('![['+b.path+']]',state.notes,undefined,state).html,hash('files',b.path)):'';
        }
        case 'markdown':return card(title,renderMarkdown(b.text,state.notes,undefined,state).html);
        case 'search':case 'button':return actionBlock(b);
        case 'links':return socialLinks(brand.links);
        case 'paths':{
          const paths=state.notes.filter(n=>state.graphRelations.some(r=>r.type==='prerequisite'&&r.target===n.id));
          return paths.length?card(title||'Learning paths',paths.map(n=>`<p>${textLink(hash('graph',n.id)+'/path',noteDisplayTitle(n))}</p>`).join('')):'';
        }
        default:return Object.hasOwn(content,b.kind)?content[b.kind]():'';
      }
    };
    const parts=[];
    for(let i=0;i<layout.sections.length;i++) {
      const b=layout.sections[i];
      const html=block(b);
      if(!html)continue;
      if(['notes','tag','examples'].includes(b.kind)&&['graph','canvas'].includes(layout.sections[i+1]?.kind)) {
        let right=block(layout.sections[++i]);
        if(layout.sections[i+1]?.kind==='canvas')right+=block(layout.sections[++i]);
        parts.push(`<div class="dashboard site-pair"><div class="notes-column">${html}</div><div class="visual-column">${right}</div></div>`);
      } else parts.push(b.kind==='hero'?html:`<div class="dashboard">${html}</div>`);
    }
    main.innerHTML=`<div class="page overview-page"><div class="site-stack">${parts.join('')||hero}</div>${footer()}</div>`;
    if(layout.diagrams)paintDiagrams(main);
    cleanup=showNotePdfs(main);
  } else main.innerHTML=`<div class="page overview-page">${hero}
    <div class="dashboard">${columns.map((parts,i)=>parts.length?`<div class="${i?'visual-column':'notes-column'}">${parts.join('')}</div>`:'').join('')}${extra.join('')}</div>
    ${footer()}</div>`;
  if(main.querySelector('.map-field')) mountPreview(main,network);
  main.querySelector('.diff-demo')?.addEventListener('click',event=>{
    const target=event.target.closest('[data-example]');
    if(!target) return;
    for(const b of main.querySelectorAll('[data-example]')) b.setAttribute('aria-pressed',String(target===b));
    main.querySelectorAll('.diff-mode').forEach((mode,index)=>{mode.hidden=index!==Number(target.dataset.example);});
  });
}


function heading(title, description = '', tools = '') {
  return `<div class="heading"><div><h1>${esc(title)}</h1>${description ? `<p>${esc(description)}</p>` : ''}</div>${tools ? `<div class="button-row">${tools}</div>` : ''}</div>`;
}

function projectPage(project) {
  if (!project) {
    main.innerHTML = `<div class="page">${heading('Projects')}${projectCards(projects())}${footer()}</div>`;
    return;
  }
  const note=state.notes.find(item=>item.id===project.note);
  const board=state.boards.find(item=>item.id===project.board);
  const image=projectImage(project);
  main.innerHTML = `<div class="page"><section class="detail-hero panel ${image?'':'detail-no-image'}"><div class="detail-intro">
    ${project.type||project.status?`<div class="eyebrow">${[project.type,project.status].filter(Boolean).map(esc).join(' · ')}</div>`:''}
    <h1>${esc(project.title)}</h1><p>${esc(project.summary)}</p>${project.tags.length?chips(project.tags):''}
    ${socialLinks(project.links??[])}</div>
    ${image?`<img src="${esc(image)}" alt="Illustrative artwork for the project">`:''}</section>
    <div class="detail-body"><section class="panel">${project.sections.map(([title,text])=>`<h2>${esc(title)}</h2><p>${esc(text)}</p>`).join('')||'<p class="empty">No case study has been published.</p>'}</section>
    <aside class="panel">${note||board?'<h2>Related work</h2>':''}${note ? noteRows([note]) : ''}${board ? link(hash('canvas',board.id),icon('canvas',16)+esc(board.title),'note-row') : ''}${textLink('#projects','All projects')}</aside></div>${footer()}</div>`;
}

function aboutPage() {
  const brand=profile();
  main.innerHTML = `<div class="page"><section class="detail-hero panel ${brand.hero?'':'detail-no-image'}"><div class="detail-intro">
    ${brand.location?`<div class="eyebrow">${icon('pin',15)} ${esc(brand.location)}</div>`:''}<h1>${esc(brand.name)}</h1><p>${esc(brand.role)}</p>
    <div class="about-bio">${brand.bio.split(/\n+/).filter(Boolean).map(paragraph=>`<p>${esc(paragraph)}</p>`).join('')}</div>${socialLinks(brand.links)}
    </div>${brand.hero?`<img src="${esc(brand.hero)}" alt="">`:''}</section>${footer()}</div>`;
}

function noteTargets(note) {
  if (!noteEdges.has(note.id)) noteEdges.set(note.id,renderMarkdown(note.body,state.notes,note,{graphOnly:true,metadataOnly:true}).targets);
  return noteEdges.get(note.id);
}

function getMarkdown(note) {
  if (!renderedNotes.has(note.id)) renderedNotes.set(note.id,renderMarkdown(note.body,allContent.notes,note,{assets:allContent.assets,bases:allContent.bases,boards:allContent.boards}));
  return renderedNotes.get(note.id);
}

const shownPanels={files:false,context:true};
function notePage(note,previous,missingSection) {
  if(previous?.panels) Object.assign(shownPanels,previous.panels);
  let contextTab=previous?.tab??'outline';
  let mobileExplorer;

  const md=note?getMarkdown(note):null;
  const backlinks=note?state.notes.filter(other=>other!==note && noteTargets(other).has(note.id)):[];
  const context=id=>note?noteContext(note,md,backlinks,id,contextTab):'<p class="empty">No note selected.</p>';
  const reader=note?`<div class="reader-tools">
    <div class="shelf-byline"><span>${esc(note.folder)}</span><i></i>${readingTime(note)}${note.date?`<time>${esc(note.date)}</time>`:''}</div>
    <div class="note-actions">${bookmarkAction(note)}${barToggle('share-note','Copy note link','link')}${barToggle('export-note','Download Markdown','download')}</div>
    </div>
    ${md.firstHeading===noteDisplayTitle(note)?'':`<h1>${esc(noteDisplayTitle(note))}</h1>`}
    ${note.summary ? `<p class="summary">${esc(note.summary)}</p>` : ''}${tagLinks(note.tags)}
    <article class="md">${md.html}</article>`:'<p class="empty">No notes have been published.</p>';
  main.innerHTML = `<div class="page reader-page">
    ${missingSection?`<div class="reader-notice" role="status">This section is unavailable. ${textLink(noteUrl(note),'Open the whole note')}</div>`:''}
    <div class="reader-panel-tools" role="group" aria-label="Reader panels">
      ${activeEntry.returnTo?returnButton(activeEntry.returnTo):''}
      <button class="btn" type="button" data-reader-panel="files" aria-label="Browse notes" title="Browse notes">${icon('folderOpen',17)}<span>Browse notes</span></button>
      <button class="btn" type="button" data-reader-panel="context" aria-label="Note details" title="Note details">${icon('panel',17)}<span>Note details</span></button>
    </div>
    <div class="panel note-workspace">
      <aside class="library-pane" id="reader-files-panel" aria-label="Note explorer">${noteExplorer(state.notes,note)}</aside>
      <section class="reader">${reader}</section>
      <aside class="outline" id="reader-context-panel" aria-label="Note details"></aside>
    </div></div>`;
  const grid=main.querySelector('.note-workspace');
  const tools=main.querySelector('.reader-panel-tools');
  const panels={files:grid.querySelector('.library-pane'),context:grid.querySelector('.outline')};
  const buttons=Object.fromEntries([...tools.querySelectorAll('[data-reader-panel]')].map(btn=>[btn.dataset.readerPanel,btn]));

  function renderContext() {
    panels.context.innerHTML=context('reader-desktop');
    if(note) setupNoteContext(panels.context,key=>{contextTab=key;});
  }
  function updatePanels() {
    if(!splitNotes.matches&&shownPanels.files&&shownPanels.context) shownPanels.files=false;
    for(const [key,panel] of Object.entries(panels)){
      const mobile=compactNotes.matches;
      const open=!mobile&&shownPanels[key];
      panel.hidden=!open;
      buttons[key].setAttribute('aria-expanded',String(open));
      if(mobile){
        buttons[key].setAttribute('aria-haspopup','dialog');
        buttons[key].removeAttribute('aria-controls');
        buttons[key].removeAttribute('aria-expanded');
      }else{
        buttons[key].removeAttribute('aria-haspopup');
        buttons[key].setAttribute('aria-controls',panel.id);
      }
    }
    grid.classList.toggle('with-files',!panels.files.hidden);
    grid.classList.toggle('with-context',!panels.context.hidden);
  }

  const desktopExplorer=setupNoteExplorer(panels.files,state.notes,note,previous?.explorer);
  renderContext();
  updatePanels();
  const abort=new AbortController();
  const options={signal:abort.signal};
  splitNotes.addEventListener('change',updatePanels,options);
  compactNotes.addEventListener('change',()=>{
    if(dialog.classList.contains('reader-panel-dialog')&&dialog.open) dialog.close();
    renderContext();
    updatePanels();
  },options);
  tools.addEventListener('click',event=>{
    const key=event.target.closest('[data-reader-panel]')?.dataset.readerPanel;
    if(!key) return;
    if(!compactNotes.matches){
      shownPanels[key]=!shownPanels[key];
      if(!splitNotes.matches&&shownPanels[key]) shownPanels[key==='context'?'files':'context']=false;
      updatePanels();
      return;
    }
    const isFiles=key==='files';
    const explorer=mobileExplorer?.()??desktopExplorer();
    openDialog(isFiles?'Browse notes':'Note details',isFiles?noteExplorer(state.notes,note):context('reader-mobile'),panel=>{
      panel.classList.add('reader-panel-dialog');
      if(isFiles) mobileExplorer=setupNoteExplorer(panel.querySelector('.reader-explorer'),state.notes,note,explorer);
      else if(note) setupNoteContext(panel,tab=>{contextTab=tab;});
    });
  },options);
  const details=[...grid.querySelectorAll('.reader .md details')];
  for(const index of previous?.details??[]) if(details[index]) details[index].open=true;
  captureView=()=>({
    panels:{...shownPanels},tab:contextTab,explorer:compactNotes.matches&&mobileExplorer?mobileExplorer():desktopExplorer(),
    details:details.flatMap((item,index)=>item.open?[index]:[]),
    pdfs:[...grid.querySelectorAll('.reader .pdf-preview')].flatMap((item,index)=>item.querySelector('iframe')?[index]:[])
  });
  const progress=topbar.querySelector('.reading-progress');
  const headings=md.headings.map(({id})=>document.getElementById('heading-'+id));
  let frame;
  function markPosition() {
    const extent=document.documentElement.scrollHeight-window.innerHeight;
    const ratio=extent>0?Math.min(1,Math.max(0,window.scrollY/extent)):0;
    progress.style.transform='scaleX('+ratio+')';
    let active=-1;
    for(const [i,heading] of headings.entries()) {
      if(!heading?.getClientRects().length) continue;
      if(heading.getBoundingClientRect().top>topbar.offsetHeight+85&&ratio<.999) break;
      active=i;
    }
    for(const [i,link] of panels.context.querySelectorAll('#reader-desktop-outline a:not(.note-local-graph)').entries()) {
      if(i===active) link.setAttribute('aria-current','location');
      else link.removeAttribute('aria-current');
    }
  }
  function schedule() { cancelAnimationFrame(frame);frame=requestAnimationFrame(markPosition); }
  window.addEventListener('scroll',schedule,{...options,passive:true});
  const resized=new ResizeObserver(schedule);
  resized.observe(grid);
  schedule();
  cleanup=()=>{abort.abort();resized.disconnect();cancelAnimationFrame(frame);};
}

function openDialog(title, content, setup) {
  if (dialog.open) dialog.close();
  dialog.classList.remove('reader-panel-dialog','vault-search-dialog','guide-drawer');
  dialog.innerHTML = `<div class="dialog-head"><h2 id="dialog-title">${esc(title)}</h2>${iconButton('close-dialog','Close dialog','close')}</div><div class="dialog-body">${content}</div>`;
  dialog.showModal();
  setup?.(dialog);
  (dialog.querySelector('input, textarea, select, [data-autofocus]') || dialog.querySelector('button'))?.focus();
}

function searchDialog() {
  searchIndex??=buildSearchIndex(state,projects(),vaultFiles.files);
  openDialog('Search vault',searchMarkup,modal=>{
    modal.classList.add('vault-search-dialog');
    mountSearch(modal,searchIndex);
  });
}

function download(filename, contents, type) {
  const href=URL.createObjectURL(contents instanceof Blob?contents:new Blob([contents],{type}));
  const a=document.createElement('a');
  a.href=href; a.download=filename; a.click();
  setTimeout(()=>URL.revokeObjectURL(href),30000);
}

function returnButton(destination) {
  const labels={canvas:'Back to canvas',graph:'Back to graph',note:'Back to note',writeups:'Back to examples',tags:'Back to tag',bookmarks:'Back to bookmarks',notes:'Back to notes'};
  return button('return-reader',labels[destination],'undo','reader-return');
}

function canvasPage(board,anchor,previous) {
  if (!board) {
    main.innerHTML=`<div class="page">${heading('Canvas')}<p class="empty">No canvases have been published.</p></div>`;
    return;
  }
  const exports=`<details class="canvas-exports">
    <summary class="btn">${icon('download',15)} Export ${icon('down',13)}</summary>
    <div class="canvas-export-menu">${button('export-board','Standard .canvas','canvas')}
    ${button('export-board-full','With drawings, pins &amp; components','layers')}
    ${button('export-canvas-image','Canvas image…','download')}
    ${button('export-board-mermaid','Mermaid source','text')}
    ${button('export-board-svg','Diagram SVG','download')}${button('export-board-png','Diagram PNG','download')}</div></details>`;
  const guide=board.walkthrough?.length;
  main.innerHTML=`<div class="page canvas-page">
    <section class="panel canvas-panel"><div class="canvas-head">
      <div class="board-title">
        <h1 class="${!board.unlisted&&state.boards.length>1?'sr-only':''}">${esc(board.title)}</h1>
        ${!board.unlisted&&state.boards.length>1?`<select class="field" id="board-picker" aria-label="Select canvas">${state.boards.map(item=>`<option value="${esc(item.id)}" ${item.id===board.id?'selected':''}>${esc(item.title)}</option>`).join('')}</select>`:''}
        ${board.summary?`<p>${esc(board.summary)}</p>`:''}
      </div>
      <div class="button-row">
        ${guide?`<a class="btn primary" href="${stepHref(board.id,board.walkthrough[0].id)}" data-guide-mode>Start walkthrough</a>`:''}
        ${exports}
      </div></div>
    ${guide?guideMarkup(board):'<p class="reader-notice guide-unavailable" role="status" hidden>This walkthrough step is unavailable.</p>'}
    <div class="canvas-view-layout"><div class="canvas-area" id="canvas-workspace"></div>
      ${guide?'<aside class="canvas-guide-sidebar" aria-label="Guided step" hidden></aside>':''}
    </div></section></div>`;
  main.querySelector('#board-picker')?.addEventListener('change',event=>navigate('canvas',event.target.value));
  const canvas=mountCanvas(main.querySelector('#canvas-workspace'),board,state.notes,{
    readOnly:true, assets:allContent.assets, bases:allContent.bases, boards:allContent.boards
  });
  const walkthrough=mountCanvasGuide(main.querySelector('.canvas-panel'),board,{
    openDetails:(title,content)=>openDialog(title,content,panel=>panel.classList.add('guide-drawer')),
    copyLink:async()=>{
      try {
        await navigator.clipboard.writeText(location.href);
        toast('Step link copied');
      } catch {
        openDialog('Share this step',`<input type="url" class="field" readonly aria-label="Step URL" value="${esc(location.href)}">`,
          panel=>panel.querySelector('input').select());
      }
    },
    updateLesson:lesson=>canvas.showCard(lesson?.node,null,lesson),
    previewChoice:node=>canvas.previewChoice(node),
    goTo
  });
  main.querySelector('[data-action="export-canvas-image"]').addEventListener('click',event=>{
    event.target.closest('details').open=false;
    exportCanvasImage(board,canvas.selectionSnapshot(),main.querySelector('.canvas-stage'));
  });
  let freeCamera;
  currentCanvas={
    id:board.id,guided:walkthrough.active,
    open(step,view,focus,keepMove) {
      const guided=walkthrough.active();
      if(step&&!guided) freeCamera=view?.browseCamera??canvas.view();
      const lesson=walkthrough.show(step,{focus,keepMove,snapshot:view?.lesson});
      canvas.showCard(lesson?.node,view?.camera??(!lesson&&guided?freeCamera:undefined),lesson);
    }
  };
  currentCanvas.open(anchor||(layout?.autoGuide?board.walkthrough?.[0]?.id:''),previous);
  repaint=canvas.repaint;
  captureView=()=>({camera:canvas.view(),browseCamera:freeCamera,lesson:walkthrough.snapshot()});
  cleanup=()=>{ walkthrough.cleanup(); canvas.cleanup(); };
}


function imageStyles() {
  const style=getComputedStyle(document.documentElement);
  const theme=name=>style.getPropertyValue('--theme-'+name).trim();
  return {line:theme('edge'),text:theme('text'),soft:theme('soft'),node:theme('node'),
    group:theme('surface'),background:theme('canvas'),palette:theme};
}

function exportCanvasImage(board,selection,stage) {
  const canExportSelection=selection.nodes.length||selection.vaultMeta.strokes.length;
  const look=settings.look();
  openDialog('Export canvas image',`<form class="dialog-form">
    <label>Area<select class="field" name="area"><option value="board">Whole canvas</option>
      ${canExportSelection?'<option value="selection">Selection</option>':''}</select></label>
    <div class="field-grid">
      <label>Format<select class="field" name="format"><option value="png">PNG</option><option value="svg">SVG</option></select></label>
      <label>PNG resolution<select class="field" name="scale"><option value="1">1×</option><option value="2" selected>2×</option><option value="3">3×</option></select></label>
    </div>
    <label><input type="checkbox" name="grid" checked> Show canvas grid</label>
    <label><input type="checkbox" name="transparent"> Transparent background</label>
    <p>Shows rendered cards at their saved size. Interactive embeds appear as labels.</p>
    <p data-image-status role="status" hidden></p>
    <div class="button-row">${button('close-dialog','Cancel')}<button type="submit" class="btn primary">Download image</button></div>
  </form>`,modal=>{
    const form=modal.querySelector('form');
    const submit=form.querySelector('[type="submit"]');
    const status=form.querySelector('[data-image-status]');
    form.elements.format.addEventListener('change',()=>{form.elements.scale.disabled=form.elements.format.value==='svg';});
    form.addEventListener('submit',async event=>{
      event.preventDefault();
      const values=new FormData(form);
      const cropped=values.get('area')==='selection';
      const target=cropped?{...board,...selection}:board;
      const format=values.get('format');
      const name=downloadName(board.title)+(cropped?' - selection':'');
      status.hidden=false;
      status.textContent='Rendering canvas…';
      submit.disabled=true;
      const stop=new AbortController();
      modal.addEventListener('close',()=>stop.abort(),{once:true,signal:stop.signal});
      try {
        const image=await canvasSnapshot(target,imageStyles(),stage,look,{
          transparent:values.has('transparent'),grid:values.has('grid')
        });
        const file=format==='svg'?image.svg:await canvasPng(image,Number(values.get('scale')),true);
        if(stop.signal.aborted || !form.isConnected) return;
        download(name+'.'+format,file,format==='svg'?'image/svg+xml':'image/png');
        modal.close();
      } catch(error) {
        if(!stop.signal.aborted) {
          status.textContent=error.message||'The canvas image could not be exported.';
          submit.disabled=false;
        }
      } finally { stop.abort(); }
    });
  });
}

function graph(id,anchor,previous) {
  const learning=anchor==='path';
  const target=learning&&state.notes.find(note=>note.id===id);
  const title=target?'Learning path':'Graph view';
  const description=target?noteDisplayTitle(target):'Explore the connections between your Markdown notes.';
  main.innerHTML=`<div class="page graph-page">${heading(title,description)}<section class="panel graph-panel" id="graph-panel"></section></div>`;
  const view=mountGraph(main.querySelector('#graph-panel'),state.notes,noteTargets,id,
    {learning,previous,relations:state.graphRelations??[],goTo});
  cleanup=view.cleanup;
  captureView=view.snapshot;
}

function unavailablePage(page) {
  const type={notes:'Note',files:'File or folder',canvas:'Canvas',projects:'Project',graph:'Note'}[page]??'Page';
  const target=page?hash(page):'#portfolio';
  main.innerHTML=`<div class="page">${heading(type+' unavailable')}
    <section class="panel unavailable-page"><p>This link may refer to content that moved or has yet to be published.</p>
      ${link(target,'Browse '+(page?esc(labels[page]).toLowerCase():'the portfolio'),'btn primary')}</section></div>`;
}

function showSection(target,focus) {
  if(!target) return;
  for(let parent=target.parentElement;parent;parent=parent.parentElement) if(parent.tagName==='DETAILS') parent.open=true;
  if(focus) {
    target.tabIndex=-1;
    target.focus({preventScroll:true});
  }
  target.scrollIntoView({behavior:'instant'});
}

function restoreView(snapshot,focus) {
  const previousLink=snapshot.href&&[...main.querySelectorAll('a[href^="#"]')].find(link=>
    link.getAttribute('href')===snapshot.href&&link.getClientRects().length);
  if(focus) (previousLink||main).focus({preventScroll:true});
  window.scrollTo({left:snapshot.x,top:snapshot.y,behavior:'instant'});
}

function render(snapshot,focus) {
  delete document.body.dataset.boot;
  cleanup?.();
  cleanup=null;
  repaint=null;
  captureView=null;
  currentCanvas=null;
  refreshSaved=null;
  const {page,id,anchor}=route();
  const project=page==='projects' && projects().find(item=>item.id===id);
  const note=page==='notes' && id && directItem('notes',id);
  const board=page==='canvas' && directItem('boards',id);
  const missing=!page || Boolean(id && ((page==='projects'&&!project) || (page==='notes'&&!note) ||
    (page==='canvas'&&!board) || (page==='graph'&&!selected(state.notes,id)) ||
    (page==='files'&&!directFiles.files.has(id)&&!vaultFiles.folders.has(id))));
  const title=missing?'Unavailable':page==='tags'&&id?'#'+id:project?.title || board?.title || (note && noteDisplayTitle(note)) || labels[page];
  const current=config();
  document.title=`${title} · ${current.profile.title}`;
  document.querySelector('meta[name=description]').content=current.profile.description;
  const favicon=document.querySelector('link[rel=icon]');
  if(current.profile.favicon) favicon.href=current.profile.favicon;
  else favicon.removeAttribute('href');
  chrome(note&&activeEntry.returnTo==='writeups'?'writeups':page,title);
  if(missing) unavailablePage(page);
  else {
    if (page==='portfolio') landing();
    if (page==='bookmarks'||page==='tags'||(page==='notes'&&!id)) collectionPage(page,id,snapshot?.view);
    if (page==='projects') projectPage(project);
    if (page==='writeups') {
      main.innerHTML=`<div class="page writeups-page">${heading('Examples','Markdown, code formatting, and Obsidian publishing examples.')}
        <section id="writeup-archive" aria-label="Example library"></section>${footer()}</div>`;
      writeups??=indexWriteups(state);
      captureView=mountWriteups(main.querySelector('#writeup-archive'),writeups,snapshot?.view);
    }
    if (page==='about') aboutPage();
    if (page==='files') {
      const destination=activeEntry.returnTo||(activeEntry.originNote?'note':'');
      const back=destination?returnButton(destination):'';
      main.innerHTML=`<div class="page files-page">${heading('Files','',back)}<div id="file-workspace"></div></div>`;
      const index=directFiles.files.get(id)?.item?.unlisted?
        fileIndex({...state,assets:allContent.assets.filter(f=>!f.unlisted||f.path===id),bases:allContent.bases.filter(f=>!f.unlisted||f.path===id),notes:allContent.notes.filter(f=>!f.unlisted||f.path===id),boards:allContent.boards.filter(f=>!f.unlisted||f.path===id)}):vaultFiles;
      const files=mountFiles(main.querySelector('#file-workspace'),index,layout?profile().title:'Published vault',id,anchor,snapshot?.view);
      cleanup=files.cleanup;
      captureView=files.snapshot;
    }
    if (page==='notes'&&id) {
      notePage(note,snapshot?.view,anchor&&note&&!getMarkdown(note).anchors.has(anchor));
      if(layout?.diagrams!==false)paintDiagrams(main);
      if(layout?.showMeta===false)main.querySelector('.reader-tools .shelf-byline')?.remove();
      const stopPdf=showNotePdfs(main,snapshot?.view?.pdfs);
      const stopNotes=cleanup;
      cleanup=()=>{ stopNotes?.(); stopPdf?.(); };
    }
    if (page==='canvas') canvasPage(board,anchor,snapshot?.view);
    if (page==='graph') graph(id,anchor,snapshot?.view);
    if (page==='recover') {
      main.innerHTML=`<div class="page vault-page">${heading('Recover browser vaults','Export content saved by the earlier workspace on this device.')}
        <div id="recovery" class="panel"><p class="empty" role="status">Looking for saved vaults…</p></div></div>`;
      const panel=main.querySelector('#recovery');
      import('./vault-recovery.js').then(({mountRecovery})=>{
        if (panel.isConnected) mountRecovery(panel,{download,downloadName});
      }).catch(()=>{panel.textContent='Browser recovery could not load.';});
    }
  }
  const visiblePage=main.firstElementChild;
  if(visiblePage) visiblePage.dataset.reveal=snapshot||anchor?'fade':page==='portfolio'?'stagger':'page';
  const target=!missing&&anchor&&page==='notes'?document.getElementById(`heading-${anchor}`):null;
  if(snapshot) {
    restoreView(snapshot,focus);
  } else if(target) {
    showSection(target,focus);
  } else {
    if(focus) main.focus({preventScroll:true});
    window.scrollTo({left:0,top:0,behavior:'instant'});
  }
}

document.addEventListener('click',handleMedia);
document.addEventListener('click',event=>{
  if (event.target.closest('.skip')) {
    event.preventDefault();
    main.focus();
    return;
  }
  for(const details of document.querySelectorAll('details.canvas-exports[open],details.graph-options[open],details.lesson-options[open]')) {
    if(!details.contains(event.target)) details.open=false;
  }
  const target=event.target.closest('a[href^="#"]');
  if(target&&!event.defaultPrevented&&event.button===0&&!event.metaKey&&!event.ctrlKey&&!event.altKey&&!event.shiftKey&&
    !target.hasAttribute('download')&&(!target.target||target.target==='_self')) {
    event.preventDefault();
    goTo(target.getAttribute('href'),target);
    return;
  }
  const savedButton=event.target.closest('[data-bookmark]');
  if(savedButton&&main.contains(savedButton)) {
    const before=[...main.querySelectorAll('[data-bookmark]')].indexOf(savedButton);
    switchBookmark(savedButton.dataset.bookmark,toast);
    refreshSaved?.();
    syncBookmarks();
    if(!savedButton.isConnected) {
      const items=[...main.querySelectorAll('[data-bookmark]')];
      (items[before]||items.at(-1)||main.querySelector('.empty-collection a'))?.focus({preventScroll:true});
    }
    return;
  }
  const trigger=event.target.closest('[data-action]');
  if (!trigger) return;
  const {id}=route();
  const note=directItem('notes',id);
  const board=directItem('boards',id);
  switch (trigger.dataset.action) {
    case 'compact': setRailCompact(!document.body.classList.contains('rail-closed')); break;
    case 'focus-mode': focusMode(!document.body.classList.contains('focus-mode')); break;
    case 'toggle-theme': settings.toggleScheme(); break;
    case 'keys':
      setNavigation(false);
      openDialog('Keyboard shortcuts','<dl class="keyboard-list">'+shortcuts.map(([name,key])=>`<div><dt>${name}</dt><dd><kbd>${key}</kbd></dd></div>`).join('')+'</dl>');
      break;
    case 'share-note':
      navigator.clipboard?.writeText(location.href).then(()=>toast('Note link copied')).catch(shareFallback) ?? shareFallback();
      break;
    case 'menu': setNavigation(!rail.classList.contains('open')); break;
    case 'reader-settings': setNavigation(false); settings.open(trigger); break;
    case 'search': setNavigation(false); searchDialog(); break;
    case 'close-dialog': dialog.close(); break;
    case 'return-reader': history.back(); break;
    case 'export-note': download(downloadName(notePath(note).split('/').at(-1).replace(/\.md$/i,''))+'.md',noteMarkdown(note),'text/markdown;charset=utf-8'); break;
    case 'export-board-svg':
    case 'export-board-png': {
      try {
        const artifact=canvasSvg(board,imageStyles());
        const name=downloadName(board.title);
        if(trigger.dataset.action==='export-board-svg') download(name+'.svg',artifact.svg,'image/svg+xml');
        else canvasPng(artifact).then(blob=>download(name+'.png',blob,'image/png')).catch(error=>toast(error.message));
        const menu=trigger.closest('details');
        if(menu) menu.open=false;
      } catch(error) { toast(error.message||'Diagram export failed.'); }
      break;
    }
    case 'export-board-mermaid': {
      download(downloadName(board.title)+'.mmd',architectureMermaid(board),'text/plain;charset=utf-8');
      const menu=trigger.closest('details');
      if(menu) menu.open=false;
      break;
    }
    case 'export-board':
    case 'export-board-full': {
      const extended=trigger.dataset.action==='export-board-full';
      download(downloadName(board.title)+(extended?' - extended':'')+'.canvas',JSON.stringify(canvasExport(board,extended),null,2)+'\n','application/json');
      const menu=trigger.closest('details');
      if (menu) menu.open=false;
      break;
    }
  }
});

function shareFallback(){
  openDialog('Copy note link',`<input class="field link-fallback" aria-label="Note URL" readonly value="${esc(location.href)}">`,
    panel=>panel.querySelector('input').select());
}

document.addEventListener('keydown',event=>{
  if(event.defaultPrevented||event.isComposing) return;
  if (event.key==='Escape' && rail.classList.contains('open')) {
    setNavigation(false,true);
    return;
  }
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase()==='k') {
    event.preventDefault();
    if (settingsDialog.open) return;
    if (dialog.querySelector('#workspace-search') && dialog.open) dialog.querySelector('#workspace-search').focus();
    else if (!dialog.open) {setNavigation(false);searchDialog();}
    return;
  }
  if(dialog.open||settingsDialog.open||event.ctrlKey||event.metaKey) return;
  if(event.key==='Escape') {
    const menu=main.querySelector('details.canvas-exports[open],details.graph-options[open],details.lesson-options[open]');
    if(menu) {menu.open=false;menu.querySelector('summary').focus();return;}
  }
  if(event.key==='Escape'&&document.body.classList.contains('focus-mode')) {focusMode(false);return;}
  if(event.target.closest('input,textarea,select,[contenteditable]')) return;
  if(event.altKey&&event.key.toLowerCase()==='b') {
    event.preventDefault();
    if(compactNav.matches) setNavigation(!rail.classList.contains('open'),true);
    else setRailCompact(!document.body.classList.contains('rail-closed'));
  }
  if(event.altKey&&event.key.toLowerCase()==='f'&&topbar.querySelector('[data-action="focus-mode"]')) {
    event.preventDefault(); setNavigation(false); focusMode(!document.body.classList.contains('focus-mode'));
  }
  if(!event.altKey&&event.key==='/') {event.preventDefault();setNavigation(false);searchDialog();}
  if(!event.altKey&&event.key==='?') {event.preventDefault();rail.querySelector('[data-action=keys]').click();}
});
window.addEventListener('hashchange',restoreEntry);
window.addEventListener('popstate',restoreEntry);
restoreEntry();
