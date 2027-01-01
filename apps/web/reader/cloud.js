import { asset, endpoint, privateView } from './endpoint.js';
import { cleanSiteConfig } from './site-profile.js';
import { cleanBoard } from './canvas-data.js';
import { publishWalkthroughs } from './canvas-walkthrough.js';
import { publishGraphRelations } from './graph-lessons.js';
import { fileIndex } from './files-workspace.js';
import { listed } from './site-layout.js';
import { fileHref, noteUrl, withoutMarkdown } from './obsidian-paths.js';
import { renderMarkdown } from './markdown.js';
import { Lexer } from './vendor/marked.js';
import { readerTags } from './reader-tags.js';
import { tagUrl } from './library.js';
import {openReader} from './author-reader.js';
import {mountMap} from './floating-map.js';
import {mediaPath} from './vault-paths.js';
import {setOrder,comparePaths} from './discovery.js';
const mapState={};
let mapOptions;
export function noteMap(state,note,targets,goTo) {
  if(!mapOptions||!note||note.unlisted)return;
  const items=state.notes.filter(n=>!n.unlisted).map(n=>({id:n.id,title:n.title,path:n.path,targets:[...targets(n)]}));
  const boards=state.boards.filter(b=>!b.unlisted&&b.nodes.some(n=>n.type==='file'&&n.file===note.path)).map(b=>b.title);
  return mountMap(document.body,items,note.id,id=>goTo('#notes/'+encodeURIComponent(id)),mapState,{...mapOptions,boards});
}

const filename = path => path.split('/').at(-1);
const issues = [];
const siteAssets = new Set();

// Read the complete listed tree before applying a temporary search or collapsed folders.
export function notePager(grid) {
  const links = [...grid.querySelectorAll('.library-pane .reader-tree a.library-note')];
  const index = links.findIndex(a => a.getAttribute('aria-current') === 'page');
  if (index < 0 || links.length < 2) return;
  const nav = document.createElement('nav');
  nav.className = 'note-pager';
  nav.setAttribute('aria-label','Note navigation');
  const position=document.createElement('small'), progress=document.createElement('progress');
  progress.setAttribute('aria-label','Position in note explorer');
  progress.max=links.length;
  progress.value=index+1;
  position.append(`Note ${index+1} of ${links.length}`,progress);
  nav.append(position);
  for (const [source,rel,label] of [[links[index-1],'prev','Previous'], [links[index+1],'next','Next']]) {
    if (!source) continue;
    const link = document.createElement('a');
    link.className = link.rel = rel;
    link.href = source.getAttribute('href');
    const caption = document.createElement('span'), title = document.createElement('strong');
    caption.textContent = label;
    title.textContent = source.querySelector('span').textContent;
    link.append(caption,title);
    nav.append(link);
  }
  grid.querySelector('.reader').append(nav);
}

let feed,collection;
function readerButton(cls) {
  const button=document.createElement('button');
  button.type='button';button.className=cls;
  button.textContent='Author’s RSS Reader';
  button.onclick=()=>openReader(button,collection,feed,privateView);
  return button;
}
export function homeFeeds(main) {
  const stack=main.querySelector('.site-stack');
  if(!stack || !(collection||feed)) return;
  const section=document.createElement('section');
  section.className='panel home-feeds';
  if(collection) section.append(readerButton('btn'));
  if(feed) {
    const subscribe=document.createElement('a');
    subscribe.className='btn';subscribe.textContent='Subscribe to this site via RSS';
    if(privateView) subscribe.setAttribute('aria-disabled','true');
    else {subscribe.href=feed;subscribe.target='_blank';subscribe.rel='noreferrer';}
    section.append(subscribe);
  }
  stack.append(section);
}
export function subscribe(rail) {
  if(collection) rail.querySelector('nav').append(readerButton('nav-link'));
  if (!feed) return;
  const row = document.createElement('div');
  row.className='rss-subscribe';
  row.innerHTML=`<a class="nav-link" target="_blank" rel="noopener noreferrer" type="application/rss+xml">
    <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-linecap="round" stroke-width="2" aria-hidden="true">
    <circle cx="5" cy="19" r="1.5" fill="currentColor"/><path d="M4 11a9 9 0 0 1 9 9M4 4a16 16 0 0 1 16 16"/></svg>
    <span>Subscribe via RSS</span></a>`;
  const link=row.querySelector('a');
  if (privateView) {
    link.setAttribute('aria-disabled','true');
    link.title='Feed available after publication';
  } else {
    link.href=feed;
    const copy=document.createElement('button');
    copy.className='bare';
    copy.textContent='Copy';
    copy.setAttribute('aria-label','Copy RSS feed URL');
    copy.onclick=async ()=>{
      try {
        await navigator.clipboard.writeText(link.href);
        copy.textContent='Copied';
        setTimeout(()=>{copy.textContent='Copy';},2200);
      }
      catch { window.prompt('Copy RSS feed URL',link.href); }
    };
    row.append(copy);
  }
  rail.querySelector('nav').append(row);
}

function noteFromSnapshot({ id, path, text, properties = {}, unlisted = false }) {
  const title = properties.title || Lexer.lex(text).find(token => token.type === 'heading' && token.depth === 1)?.text
    || withoutMarkdown(filename(path));
  return {
    id, path, title, unlisted, body: text, folder: path.split('/').slice(0, -1).join('/') || 'Notes',
    tags: readerTags(text,properties.tags),
    aliases: properties.aliases ?? [], summary: properties.summary ?? '', date: properties.date ?? '', properties,
  };
}

const page = (label, icon, href) => ({ label, icon, href });
function directory(state,design) {
  const { folders, files } = fileIndex(state);
  const aliases=new Map((design.aliases ?? []).map(a=>[a.path,a]));
  const visible=path=>!aliases.get(path)?.hidden;
  function children(path,depth=0,foldersOnly=false) {
    const branch=folders.get(path);
    if(!branch || depth>=30) return [];
    return [...branch.folders,...(foldersOnly?[]:branch.files)].filter(visible).sort(comparePaths).map(file=>{
        if(folders.has(file))return {
          ...page(aliases.get(file)?.label || filename(file),'folder',fileHref(file)),
          ...(depth<29 && {children:children(file,depth+1)}),
        };
        const {kind,item}=files.get(file);
        const label=aliases.get(file)?.label;
        if(kind==='note') return page(label || item.title,'file',noteUrl(item));
        if(kind==='canvas') return page(label || item.title,'board',`#canvas/${encodeURIComponent(item.id)}`);
        return page(label || filename(file),'file',fileHref(file));
      });
  }
  return children;
}

function navigation(state, design, projects, children) {
  const nav = [page('Home', 'home', '#portfolio'), page('Notes', 'file', '#notes')];
  if (state.boards.length) nav.push(page('Canvas', 'board', '#canvas'));
  if (design.graph !== false) nav.push(page('Graph view', 'network', '#graph'));
  nav.push(page('Files', 'folderOpen', '#files'), page('Bookmarks', 'bookmark', '#bookmarks'));
  if (design.navigation) {
    const ordered = design.navigation.map(key => nav.find(item => item.href === '#' + key)).filter(Boolean);
    nav.splice(0, nav.length, ...ordered);
  }
  if (design.menuMode==='manual') return nav;
  if (design.folders !== false) {
    nav.push({ label: 'Vault folders', items: children('') });
  }
  const explore = [];
  if (state.notes.some(n => n.properties.writeup)) explore.push(page('Example library', 'layers', '#writeups'));
  if (projects.length) explore.push(page('Projects', 'projects', '#projects'));
  if (design.about !== false) explore.push(page('About', 'info', '#about'));
  if (explore.length) nav.push({ label: 'Explore', items: explore });
  return nav;
}

function siteConfig({ title, theme, design = {}, media = [] }, state) {
  const sections = ['hero', 'notes'];
  if (design.graph !== false) sections.push('graph');
  if (state.boards.length) sections.push('canvas');
  if (design.diffNote) sections.push('diff');
  if (state.graphRelations.length) sections.push('paths');
  const projects = [...(design.projects ?? []).filter(p=>p.enabled), ...state.notes.filter(note => note.properties.project).map(note => ({
    id: note.id, title: note.title, summary: note.summary, tags: note.tags, note: note.id,
    sections: [['Overview', note.properties.project]],
  }))];
  const forest = theme === 'forest';
  const links=position=>{
    const items=(design.links ?? []).filter(item=>item.position===position)
      .map(({label,url})=>({label,href:url,icon:'link'}));
    const groups=new Map();
    if(design.menuMode!=='automatic') for(const entry of design.shortcuts ?? []) {
      if(entry.position!==position) continue;
      const {label,target}=entry;
      let link;
      if(entry.kind==='folder') link=page(label,'folder',fileHref(target));
      else if(entry.kind==='tag') link=page(label,'hash',tagUrl(target));
      else if(entry.kind==='resource') {
        if(state.boards.some(b=>b.path===target)) link=page(label,'board',`#canvas/${encodeURIComponent(target)}`);
        else if(state.bases.some(b=>b.path===target)) link=page(label,'file',fileHref(target));
      } else if(entry.kind==='media') {
        const file=media.find(f=>f.id===target && !f.unlisted);
        if(file) {
          siteAssets.add(mediaPath(file));
          link=page(label,'file',fileHref(mediaPath(file)));
        }
      } else {
        const note=state.notes.find(item=>item.id===entry.note);
        if(note) link=page(label,'file',noteUrl(note));
      }
      if(!link) continue;
      if(position!=='sidebar' || !entry.group) {items.push(link);continue;}
      if(!groups.has(entry.group)) {
        groups.set(entry.group,[]);
        items.push({label:entry.group,items:groups.get(entry.group)});
      }
      groups.get(entry.group).push(link);
    }
    return items;
  };
  const allowed=[...sections,'search'];
  if (projects.length) allowed.push('projects');
  if (state.notes.some(n=>n.properties.writeup)) allowed.push('examples');
  if (links('profile').length) allowed.push('links');
  if (design.featuredNote) allowed.push('note');
  if (design.customBlock?.text.trim()) allowed.push('markdown');
  const blocks=new Map((design.customBlocks ?? []).map(({key,label,text})=>[key,{kind:'markdown',label,text}]));
  const children=directory(state,design);
  for(const {key,kind,label,target} of design.homeBlocks ?? []) {
    if(kind==='folders' || kind==='folder') {
      const items=children(target,29,kind==='folders');
      if(items.length) blocks.set(key,{kind,label,items,href:target?fileHref(target):'#files'});
    } else if(kind==='tag') blocks.set(key,{kind,label,tag:target});
    else if(kind==='button') blocks.set(key,{kind,label,href:target});
    else if(kind==='pdf') {
      const file=media.find(f=>f.id===target && !f.unlisted && f.mime==='application/pdf');
      if(file) {
        siteAssets.add(mediaPath(file));
        blocks.set(key,{kind,label,path:mediaPath(file)});
      }
    }
  }
  allowed.push(...blocks.keys());
  if(!design.sections && design.folders!==false && design.menuMode!=='manual'){
    const items=children('',29,true).slice(0,6);
    if(items.length){
      blocks.set('folderOverview',{kind:'folders',label:'Browse folders',items});
      sections.splice(1,0,'folderOverview');
    }
  }
  const visibleSections=design.sections?.filter(kind=>allowed.includes(kind)) ?? sections;
  const colors = forest ? { bg: '#0a1b19', rail: '#102722', surface: '#18312b', text: '#e7fff3', accent: '#78e0b7' } : {};
  Object.assign(colors, design.palette);
  if (design.accent) colors.accent = design.accent;
  const config = cleanSiteConfig({
    profile: {
      title, name: design.name || title, headline: design.headline || title, intro: design.intro || '', role: design.role || '',
      description: design.description || design.intro || title, bio: design.bio || design.intro || '', favicon: './assets/fold.svg',
      hero: design.cover === false ? '' : './assets/alpine-dusk.webp',
      headlineAccent:design.headlineAccent, tagline:design.tagline, location:design.location, credit:design.credit,
      links:design.links?.filter(item=>item.position==='profile'),
    },
    appearance: { theme: forest ? 'midnight' : theme, colors, size: design.size ?? 17,
      bodyFont: design.font ?? 'inter', lineHeight: design.lineHeight ?? 1.72, width: design.width ?? 74,
      headingFont:design.headingFont ?? 'inter',codeFont:design.codeFont ?? 'jetbrains',motion:design.motion!==false },
    projects,
    layout: {
      version: 1, nav: [...navigation(state, design, projects, children),...links('sidebar')], header: links('header'), footerLinks: links('footer'), footer: design.footer || 'Published with VaultCMS',
      redirect: design.homeNote ? `#notes/${design.homeNote}` : design.homeCanvas ? `#canvas/${encodeURIComponent(design.homeCanvas)}` : '',
      sections: (visibleSections.length ? visibleSections : ['notes']).map(kind =>
        kind==='note'?{kind,id:design.featuredNote}:kind==='markdown'?{kind,...design.customBlock}:blocks.get(kind) ?? {kind}),
      featured:design.featuredCanvas,language:design.language || 'en',
      tags: design.tags !== false, diagrams: design.diagrams!==false, showGraph: design.graph !== false, diffNote: design.diffNote,
      showMeta:design.showMeta!==false,autoGuide:design.autoGuide===true,
    },
  });
  // Build branding URLs only from validated files in this snapshot. The
  // desktop profile parser deliberately rejects arbitrary remote image URLs.
  for (const key of ['hero','favicon']) if (config.profile[key]?.startsWith('./assets/')) {
    config.profile[key]='/reader/'+config.profile[key].slice(2);
  }
  for (const [key, id] of [['hero', design.coverId], ['logo', design.logoId], ['favicon',design.faviconId]]) {
    const file = media.find(file => file.id === id && !file.unlisted && file.mime.startsWith('image/'));
    if (!file) continue;
    const image = asset(file);
    siteAssets.add(image.path);
    config.profile[key] = image.url;
    if (key === 'logo') config.profile.favicon = image.url;
  }
  for(const project of config.projects ?? []) {
    const id=design.projects?.find(p=>p.id===project.id)?.imageId;
    const file=id && media.find(f=>f.id===id && !f.unlisted && f.mime.startsWith('image/'));
    if(!file) continue;
    const image=asset(file);
    siteAssets.add(image.path);
    project.coverUrl=image.url;
  }
  return config;
}

export async function loadSnapshot() {
  const fail = message => {
    document.querySelector('#boot-title').textContent = message;
    throw Error(message);
  };
  if (!endpoint) fail('Invalid site link.');
  const response = await fetch(endpoint, {
    credentials: privateView ? 'same-origin' : 'omit', cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(20000),
  });
  if (!response.ok) fail(privateView ? 'Sign in and rebuild this preview in Site Studio.' : 'This site is not published.');
  const site = await response.json();
  setOrder(site);
  document.documentElement.lang=site.design?.language || 'en';
  collection=site.authorReader;
  if(site.design?.floatingMap && site.design.graph!==false) mapOptions={
    left:site.design.mapLeft,depth:site.design.mapDepth,expanded:site.design.mapExpanded,
  };
  if (site.design?.rss && /^\/s\/[a-z0-9-]+\/rss\.xml$/.test(site.rssPath)) feed=site.rssPath;
  if (endpoint==='./site.json' && site.rssPath==='./rss.xml') feed=site.rssPath;
  if(privateView || site.design?.discovery==='noindex') {
    const robots=document.head.querySelector('meta[name="robots"]') ?? document.createElement('meta');
    robots.name='robots';
    robots.content='noindex';
    if(!robots.isConnected) document.head.append(robots);
  }
  const state = {
    version: 1, notes: site.notes.map(noteFromSnapshot), assets: (site.media ?? []).map(asset),
    boards: [], bases: [], graphRelations: [],recentNotes:site.recentNotes,
  };
  const guides = {};
  const evidencePaths=new Map();
  for(const n of state.notes) if(!n.unlisted) evidencePaths.set(n.id,n.path);
  for(const m of site.media ?? []) if(!m.unlisted) evidencePaths.set(m.id,mediaPath(m));
  for(const r of site.resources ?? []) if(!r.unlisted && /\.base$/i.test(r.path)) evidencePaths.set(r.path,r.path);
  for (const { path, text, unlisted=false } of site.resources ?? []) {
    if (/\.base$/i.test(path)) {
      state.bases.push({ path, text, unlisted });
      continue;
    }
    const details=site.design?.boards?.find(b=>b.path===path);
    const board = { ...cleanBoard(JSON.parse(text)), path, id: path, unlisted,
      title:details?.title || filename(path).replace(/\.canvas$/i, ''),summary:details?.summary || '' };
    state.boards.push(board);
    if (!site.design?.walkthrough || details?.guide==='off') continue;
    const order=details?.steps;
    const cards=order?order.map(s=>board.nodes.find(n=>n.id===s.node)):
      board.nodes.filter(node => node.type !== 'group').slice(0, 60);
    if (cards.length) guides[path] = { walkthrough: cards.map((node, index) => {
      const incoming = board.edges.find(edge => edge.toNode === node.id && edge.lessonBranch);
      const edge = incoming ?? board.edges.find(edge => edge.fromNode === node.id && edge.toNode === cards[index + 1]?.id);
      const branches = board.edges.filter(edge => edge.fromNode === node.id && edge.lessonBranch)
        .map(edge => ({ label: edge.lessonBranch, step: `step-${cards.findIndex(card => card.id === edge.toNode) + 1}` }));
      const title = node.lessonTitle || (node.file ? filename(node.file).slice(0, 100) : `Card ${index + 1}`);
      const evidence=node.file?[{file:node.file,label:title}]:[];
      const ref=order?.[index].evidence;
      const file=ref && evidencePaths.get(ref.source);
      if(file) {
        if(file===node.file) evidence.length=0;
        evidence.push({file,label:ref.label || filename(file).slice(0,140),page:ref.page});
        siteAssets.add(file);
      }
      return {
        id: `step-${index + 1}`, node: node.id, title,
        description: node.lessonDescription || node.text?.trim().slice(0, 1500) || node.file || node.url?.slice(0, 1500) || 'View card',
        ...(branches.length && { branches }),
        ...(node.lessonQuestion && { check: { question: node.lessonQuestion, answer: node.lessonAnswer } }),
        evidence,
        ...(edge && { trace: { edge: edge.id, caption: edge.label?.trim().slice(0, 360) || 'Follow the connection' } }),
      };
    }) };
  }
  state.boards.sort((a,b)=>comparePaths(a.path,b.path));
  publishWalkthroughs(state, guides, message => issues.push(message));
  publishGraphRelations(state, message => issues.push(message));
  return { defaults: siteConfig(site, listed(state)), allContent: state };
}

// Run the original Markdown resolver against the actual selection, inside
// the authenticated preview only. The live site never receives the report.
export async function reportPreview(state) {
  if (!privateView || parent === window) return;
  const used = new Set(siteAssets);
  const connected = new Set();
  const seen = new Set();
  const duplicates = [];
  for (const board of state.boards) {
    for (const node of board.nodes) used.add(node.file || node.background);
  }
  for (const relation of state.graphRelations) {
    connected.add(relation.source);
    connected.add(relation.target);
  }
  for (const [index, note] of state.notes.entries()) {
    if (index % 8 === 0) await new Promise(resolve => setTimeout(resolve, 0));
    const body = note.body.trim();
    if (body && seen.has(body)) duplicates.push(note.path);
    seen.add(body);
    renderMarkdown(note.body, state.notes, note, {
      ...state, metadataOnly: true, graphOnly: true,
      trace({ kind, key, item }) {
        if (kind === 'route') return;
        if (!item) {
          if (issues.length < 100) issues.push(`${note.path} → ${key.slice(0, 200)}`);
        } else if (kind === 'note' && item.id !== note.id) {
          connected.add(note.id);
          connected.add(item.id);
        } else if (kind === 'file') used.add(item.path);
      },
    });
  }
  parent.postMessage({
    type: 'vaultcms-preview', query: location.search, issues, duplicates,
    orphans: state.notes.filter(note => !connected.has(note.id)).map(note => note.path),
    unused: state.assets.filter(file => !used.has(file.path)).map(file => file.path),
  }, location.origin);
}
