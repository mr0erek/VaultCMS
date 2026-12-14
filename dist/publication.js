import { componentDetails } from './architecture.js';
import { attachmentUrl, inlineAttachments, mediaScript } from './obsidian-media.js';
import { paintDiagrams } from './obsidian-diagrams.js';
import { bounds, cleanBoard, cleanExtras, edgePath, canvasColor } from './canvas-data.js';
import { esc, findNote, headingKey, noteDisplayTitle, renderMarkdown, renderCanvasCard } from './markdown.js';
import { publicationSelection } from './vault-backup.js';
import { faceRules, fonts, themes, visitorAppearanceCSS } from './appearance.js';
import { asDataUrl, cleanSiteConfig, imageRef, projectImage } from './site-profile.js';

export const releaseGroups = [
  ['projects','Projects'],['notes','Notes'],['boards','Canvases']
];
const kindFor = { projects:'project',notes:'note',boards:'canvas' };
const elementId = (kind,id) => `${kind}-${id}`;
const fragment = id => '#' + encodeURIComponent(id);
const href = (kind,id) => fragment(elementId(kind,id));
const decode = value => { try { return decodeURIComponent(value); } catch { return value; } };
const string = value => typeof value==='string' ? value : '';
const plural = (number,name,pluralName=name+'s') => `${number} ${number===1?name:pluralName}`;

export function publicSelection(workspace, projects, raw) {
  const chosen = publicationSelection(raw);
  return Object.fromEntries(releaseGroups.map(([key])=>{
    const ids=new Set(chosen[key]);
    const collection=key==='projects'?projects:workspace[key];
    return [key,collection.filter(item=>ids.has(item.id))];
  }));
}

export function selectWafExample(workspace, projects) {
  const project=projects.find(item=>item.id==='transformer-waf');
  if (!project) return publicationSelection();
  const board=workspace.boards.find(item=>item.id===project.board);
  const notes=new Set([project.note]);
  for (const node of board?.nodes??[]) {
    if (node.type!=='file' || typeof node.file!=='string') continue;
    const note=findNote(workspace.notes,node.file,board.path);
    if (note) notes.add(note.id);
  }
  return publicationSelection({ projects:[project.id],notes:[...notes],boards:board?[board.id]:[] });
}

function safeExternal(value) {
  try {
    const url=new URL(value);
    if (['https:','http:'].includes(url.protocol) && !url.username && !url.password) return url.href;
  } catch { /* Relative paths are handled separately. */ }
  return '';
}

function summarizePlain(html) {
  const element=document.createElement('template');
  element.innerHTML=html;
  return element.content.textContent.trim().replace(/\s+/g,' ');
}

const renderOptions = (workspace, approved) => ({
  publication:true,approved:approved.note,assets:workspace.assets,bases:workspace.bases,
  assetsApproved:approved.asset,basesApproved:approved.base,boards:workspace.boards,boardsApproved:approved.canvas
});

function visitorMarkdown(body, workspace, approved, review, current, scope) {
  return visitorMarkup(renderMarkdown(body,workspace.notes,current,renderOptions(workspace,approved)).html,approved,review,scope);
}

function visitorMarkup(html, approved, review, scope) {
  const template=document.createElement('template');
  template.innerHTML=html;
  const links = new Set();
  const headings = new Set();
  const targets = [];
  for (const heading of template.content.querySelectorAll('[id^="heading-"]')) {
    const key=heading.id.slice('heading-'.length);
    heading.id=`${scope}-heading-${key}`;
    headings.add(key);
  }
  const unavailable = element => {
    const span=document.createElement('span');
    span.className='unavailable';
    span.textContent='Reference unavailable';
    element.replaceWith(span);
    review.omittedLinks++;
  };
  for (const element of template.content.querySelectorAll('.missing')) unavailable(element);
  for (const element of template.content.querySelectorAll('.image-omitted')) {
    element.textContent='Image omitted';
    review.omittedImages++;
  }
  for (const source of template.content.querySelectorAll('img[src],audio[src],video[src],[data-pdf-src]')) {
    review.includedMedia++;
  }
  for (const link of template.content.querySelectorAll('a')) {
    const target=link.getAttribute('href')??'';
    const assetRoute=/^#files\/([^/]+)(?:\/.*)?$/.exec(target);
    if (assetRoute) {
      const path=decode(assetRoute[1]);
      const asset=approved.assetFiles.get(path);
      const url=asset&&attachmentUrl(asset);
      if(!url) { unavailable(link); continue; }
      link.setAttribute('href',url);
      link.setAttribute('download',path.split('/').at(-1));
      review.includedMedia++;
      continue;
    }
    const external=safeExternal(target);
    if (external) {
      link.href=external;
      link.target='_blank';
      link.rel='noopener noreferrer';
      link.removeAttribute('title');
      continue;
    }
    const route=/^#(notes|canvas|projects)\/([^/]+)(?:\/(.+))?$/.exec(target);
    let kind,id,heading;
    if (route) {
      const key=route[1]==='canvas'?'boards':route[1];
      kind=kindFor[key];
      id=decode(route[2]);
      heading=route[3] && decode(route[3]);
    } else if (target.startsWith('#') && headings.has(headingKey(target.slice(1)))) {
      link.setAttribute('href',fragment(`${scope}-heading-${headingKey(target.slice(1))}`));
      continue;
    }
    if (!id || !approved[kind]?.has(id)) { unavailable(link); continue; }
    if (kind==='note') links.add(id);
    link.setAttribute('href',href(kind,id));
    link.removeAttribute('title');
    if (heading && kind==='note') targets.push({link,id,heading});
  }
  return {template,links,headings,targets};
}

function resolveAnchors(markdown, byNote) {
  for (const {link,id,heading} of markdown.targets) {
    if (byNote.get(id)?.headings.has(heading)) link.setAttribute('href',fragment(`${elementId('note',id)}-heading-${heading}`));
  }
  return markdown.template.innerHTML;
}

const tags = items => items?.length
  ? `<div class="tags">${items.map(tag=>`<span class="tag">${esc(tag)}</span>`).join('')}</div>` : '';
const noteLink = (note,label=noteDisplayTitle(note)) => `<a href="${href('note',note.id)}">${esc(label)}</a>`;
const boardLink = board => `<a href="${href('canvas',board.id)}">${esc(board.title)}</a>`;
const entryTitle = (kind,item) => `<h3><a href="${href(kind,item.id)}">${esc(kind==='note'?noteDisplayTitle(item):item.title)}</a></h3>`;
const safeSrc = value => /^data:image\/(?:webp|png|jpeg|gif|svg\+xml|x-icon|vnd\.microsoft\.icon);base64,[a-z0-9+/=]+$/i.test(value ?? '') ? value : '';
const assetSource=(images,reference)=>safeSrc(reference)||safeSrc(images[reference]);
const publicLinks=items=>items?.length?`<div class="visitor-links">${items.map(item=>`<a href="${esc(item.url)}" target="_blank" rel="noopener noreferrer">${esc(item.label)}</a>`).join('')}</div>`:'';

function renderBoard(board, workspace, approved, review, noteContent) {
  const data=cleanBoard(board);
  const nodes=[];
  const cards=new Map();
  for (const [index,node] of data.nodes.entries()) {
    let body,description;
    const scope=`${elementId('canvas',board.id)}-card-${index}`;
    if (node.type==='group') {
      body=description=esc(string(node.label)||'Group');
    } else {
      const rendered=renderCanvasCard(node,board,workspace.notes,renderOptions(workspace,approved));
      if (/^<span class="missing">/.test(rendered)) { review.omittedCards++; continue; }
      body=resolveAnchors(visitorMarkup(rendered,approved,review,scope),noteContent);
      const note=node.type==='file' ? findNote(workspace.notes,node.file,board.path) : undefined;
      description=note&&approved.note.has(note.id)?noteLink(note):esc(summarizePlain(body).slice(0,180)||'Canvas card');
    }
    nodes.push(node);
    cards.set(node.id,{body,description});
  }
  const byId=new Map(nodes.map(node=>[node.id,node]));
  const edges=data.edges.filter(edge=>byId.has(edge.fromNode)&&byId.has(edge.toNode));
  const strokes=cleanExtras(board.vaultMeta).strokes;
  const b=bounds(nodes,strokes);
  const outline=nodes.filter(node=>node.type!=='group').map(node=>`<li>${cards.get(node.id).description}</li>`).join('');
  if (!(nodes.length||strokes.length)) return '<p>No public cards on this board.</p>';
  const marker=`${elementId('canvas',board.id)}-arrow`;
  const markerRef=`url(${fragment(marker)})`;
  const card = node => `<foreignObject x="${node.x}" y="${node.y}" width="${node.width}" height="${node.height}">
    <div xmlns="http://www.w3.org/1999/xhtml" class="board-card ${node.type}${componentDetails(node)?' architecture-card':''}" style="--card-border:${canvasColor(node.color)||'var(--theme-edge)'}">${cards.get(node.id).body}</div></foreignObject>`;
  return `<div class="board"><svg viewBox="${b.x-18} ${b.y-18} ${b.w+36} ${b.h+36}" role="group" aria-label="${esc(board.title)} diagram">
    <defs><marker id="${esc(marker)}" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="5" markerHeight="5" orient="auto-start-reverse"><path d="M0 0 10 5 0 10Z" fill="var(--theme-edge)"/></marker></defs>
    ${nodes.filter(node=>node.type==='group').map(card).join('')}
    ${strokes.map(stroke=>`<polyline points="${stroke.points.map(point=>point.join(',')).join(' ')}" fill="none" stroke="${stroke.color}" stroke-width="${stroke.width}" stroke-linecap="round" stroke-linejoin="round"/>`).join('')}
    ${edges.map(edge=>{
      const path=edgePath(byId.get(edge.fromNode),byId.get(edge.toNode),edge);
      const label=string(edge.label);
      return `<path d="${path.d}" fill="none" stroke="${canvasColor(edge.color)||'var(--theme-edge)'}" stroke-width="2"${edge.fromEnd==='arrow'?` marker-start="${markerRef}"`:''}${edge.toEnd!=='none'?` marker-end="${markerRef}"`:''}/>
        ${label?`<text x="${path.x}" y="${path.y-6}" fill="var(--theme-text)" stroke="var(--theme-canvas)" paint-order="stroke" stroke-width="4" text-anchor="middle" font-size="13">${esc(label)}</text>`:''}`;
    }).join('')}
    ${nodes.filter(node=>node.type!=='group').map(card).join('')}
    </svg></div>${outline?`<details class="board-list"><summary>Read cards as a list</summary><ol>${outline}</ol></details>`:''}`;
}

function graph(notes, content) {
  if (notes.length<2) return '';
  const edges=notes.flatMap(note=>[...content.get(note.id).links].filter(id=>id!==note.id).map(id=>[note.id,id]));
  if (!edges.length) return '';
  const visible=notes.filter(note=>edges.some(pair=>pair.includes(note.id))).slice(0,25);
  const center=[350,195];
  const positions=new Map(visible.map((note,index)=>{
    const a=(index/visible.length)*2*Math.PI-Math.PI/2;
    return [note.id,[center[0]+Math.cos(a)*234,center[1]+Math.sin(a)*131]];
  }));
  return `<section class="collection" id="note-graph"><h2>Published note graph</h2>
   <div class="graph"><svg viewBox="0 0 700 390" role="group" aria-label="Connections between published notes">
     ${edges.filter(([from,to])=>positions.has(from)&&positions.has(to)).map(([from,to])=>{
       const [x1,y1]=positions.get(from),[x2,y2]=positions.get(to);
       return `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="var(--theme-edge)"/>`;
     }).join('')}
     ${visible.map(note=>{
       const [x,y]=positions.get(note.id);
       const title=noteDisplayTitle(note);
       const label=title.length>22 ? title.slice(0,21)+'…' : title;
       return `<a href="${href('note',note.id)}" aria-label="${esc(title)}"><title>${esc(title)}</title>
         <circle cx="${x}" cy="${y}" r="8" fill="var(--theme-accent)"/><text x="${x}" y="${y+24}" text-anchor="middle">${esc(label)}</text></a>`;
     }).join('')}
   </svg></div>${visible.length<notes.filter(note=>edges.some(pair=>pair.includes(note.id))).length?'<p>Up to 25 connected notes are shown. Open any note for its full list of published links.</p>':''}</section>`;
}

const script = `
const input=document.querySelector('#visitor-search');
const entries=[...document.querySelectorAll('[data-search-entry]')];
const sections=[...document.querySelectorAll('[data-search-section]')];
const status=document.querySelector('#search-status');
function filter(){
  if(!input)return;
  const searched=input.value.trim().toLowerCase();
  const terms=searched.split(/\\s+/).filter(Boolean);
  for(const entry of entries) entry.hidden=!terms.every(term=>entry.textContent.toLowerCase().includes(term));
  for(const section of sections) section.hidden=![...section.querySelectorAll('[data-search-entry]')].some(entry=>!entry.hidden);
  const matches=entries.filter(entry=>!entry.hidden).length;
  status.textContent=searched ? matches+(matches===1?' match':' matches') : '';
}
input?.addEventListener('input',filter);
for(const link of document.querySelectorAll('a[href^="#"]')) link.addEventListener('click',event=>{
  if(input?.value){input.value='';filter();}
  if(location.href.startsWith('about:srcdoc')){
    event.preventDefault();
    const id=decodeURIComponent(link.getAttribute('href').slice(1));
    const target=document.getElementById(id);
    for(let parent=target?.parentElement;parent;parent=parent.parentElement) if(parent.tagName==='DETAILS') parent.open=true;
    target?.scrollIntoView();
  }
});
const appearance=document.querySelector('#visitor-theme');
const size=document.querySelector('#visitor-size');
const root=document.documentElement;
const preference='portfolio-reading-v1:'+document.title;
let saved={};
try { saved=JSON.parse(localStorage.getItem(preference))||{}; } catch {}
if([...appearance.options].some(item=>item.value===saved.theme)) appearance.value=saved.theme;
if([...size.options].some(item=>item.value===saved.size)) size.value=saved.size;
function applyReading(){
  if(appearance.value) root.dataset.readerTheme=appearance.value;
  else delete root.dataset.readerTheme;
  if(size.value) root.style.setProperty('--visitor-size',size.value+'px');
  else root.style.removeProperty('--visitor-size');
}
for(const control of [appearance,size]) control.addEventListener('change',()=>{
  applyReading();
  try { localStorage.setItem(preference,JSON.stringify({theme:appearance.value,size:size.value})); } catch {}
});
applyReading();

`;

const policy = "default-src 'none'; connect-src https://api.github.com; img-src data:; media-src data:; frame-src blob: https://www.youtube-nocookie.com; font-src data:; style-src 'unsafe-inline'; script-src 'unsafe-inline'; base-uri 'none'; form-action 'none'";

export async function buildPublication(workspace, projects, selection, {css,art={},fontCSS='',config=cleanSiteConfig(workspace.site)}) {
  const {profile,appearance}=config;
  const hero=assetSource(art,profile.hero);
  const logo=assetSource(art,profile.logo);
  const favicon=assetSource(art,profile.favicon);
  const chosen=publicSelection(workspace,projects,selection);
  const approved=Object.fromEntries(releaseGroups.map(([kind])=>[kindFor[kind],new Set(chosen[kind].map(item=>item.id))]));
  approved.asset=new Set(selection.assets??[]);
  const included=(workspace.assets??[]).filter(item=>approved.asset.has(item.path));
  const assets=await inlineAttachments(included,96*1024*1024);
  workspace={...workspace,assets};
  approved.assetFiles=new Map(assets.map(item=>[item.path,item]));
  approved.base=new Set(selection.bases??[]);
  const review={omittedLinks:0,omittedCards:0,omittedImages:0,includedMedia:0};
  const content=new Map(chosen.notes.map(note=>[note.id,visitorMarkdown(note.body,workspace,approved,review,note,elementId('note',note.id))]));
  const projectList=chosen.projects.map(project=>{
    const note=chosen.notes.find(item=>item.id===project.note);
    const board=chosen.boards.find(item=>item.id===project.board);
    const artwork=assetSource(art,projectImage(project));
    const related=[note&&noteLink(note),board&&boardLink(board)].filter(Boolean);
    return `<article class="entry" id="${esc(elementId('project',project.id))}" data-search-entry>
      <div class="kicker">${esc(project.type)} · ${esc(project.status)}</div>${entryTitle('project',project)}<p>${esc(project.summary)}</p>${tags(project.tags)}
      <div class="project-columns"><div class="reading">${project.sections.map(([label,value])=>`<h4>${esc(label)}</h4><p>${esc(value)}</p>`).join('')}</div>
      <div>${artwork?`<img src="${artwork}" class="art" alt="Project artwork">`:''}
        ${publicLinks(project.links)}${related.length?`<div class="reading"><h4>Related work</h4><ul>${related.map(item=>`<li>${item}</li>`).join('')}</ul></div>`:''}</div></div></article>`;
  });
  const noteList=chosen.notes.map(note=>{
    const related=chosen.notes.filter(other=>other.id!==note.id&&content.get(other.id).links.has(note.id));
    return `<article class="entry" id="${esc(elementId('note',note.id))}" data-search-entry>
      <div class="kicker">${esc(note.folder)}</div>${entryTitle('note',note)}
      ${note.summary?`<p>${esc(note.summary)}</p>`:''}${tags(note.tags)}
      <div class="note-text">${resolveAnchors(content.get(note.id),content)}</div>
      ${related.length?`<div class="reading"><h4>Backlinks</h4><ul>${related.map(other=>`<li>${noteLink(other)}</li>`).join('')}</ul></div>`:''}
      </article>`;
  });
  const boards=chosen.boards.map(board=>`<article class="entry" id="${esc(elementId('canvas',board.id))}" data-search-entry>
    ${entryTitle('canvas',board)}${board.summary?`<p>${esc(board.summary)}</p>`:''}${renderBoard(board,workspace,approved,review,content)}</article>`);
  const order=[...new Set([...profile.pages.map(id=>id==='canvas'?'canvases':id),'projects','notes','canvases'])];
  const sections={projects:['Projects',projectList],notes:['Notes',noteList],canvases:['Canvases',boards]};
  const groups=order.filter(key=>sections[key]?.[1].length).map(key=>[key,...sections[key]]);
  const graphHtml=profile.pages.includes('graph')?graph(chosen.notes,content):'';
  const metadata=`${profile.title} · ${profile.name}`;
  const html=`<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${policy}">
<meta name="viewport" content="width=device-width,initial-scale=1"><meta name="description" content="${esc(profile.description)}">
${favicon?`<link rel="icon" href="${favicon}">`:''}
<title>${esc(metadata)}</title><style>${fontCSS + visitorAppearanceCSS(appearance) + css}</style></head>
<body><header><div class="bar"><a class="brand" href="#overview">${logo?`<img src="${logo}" alt="">`:''}${esc(profile.title)}</a><nav aria-label="Portfolio">
${groups.map(([id,label])=>`<a href="#${id}">${label}</a>`).join('')}${graphHtml?'<a href="#note-graph">Note graph</a>':''}
${profile.pages.includes('about')&&profile.bio?'<a href="#about">About</a>':''}</nav>
<details class="visitor-preferences"><summary>Reading settings</summary><div>
<label>Theme<select id="visitor-theme"><option value="">Site default</option><option value="system">System</option>${Object.entries(themes).map(([id,theme])=>`<option value="${id}">${theme.label}</option>`).join('')}</select></label>
<label>Text size<select id="visitor-size"><option value="">Site default</option>${[14,16,18,20,22,24].map(size=>`<option value="${size}">${size} px</option>`).join('')}</select></label>
</div></details></div></header>
<main class="content"><section class="hero" id="overview">
${hero?`<img class="hero-image" src="${hero}" alt="">`:''}
<div class="hero-copy"><div class="kicker">${esc(profile.tagline||profile.role)}</div>
<h1>${esc(profile.headline||profile.name)}${profile.headlineAccent?` <span>${esc(profile.headlineAccent)}</span>`:''}</h1>
<p>${esc(profile.intro)}</p>${publicLinks(profile.links)}</div>
${hero&&profile.credit?`<span class="visitor-credit">${esc(profile.credit)}</span>`:''}</section>
${groups.length?`<div class="search"><label for="visitor-search">Search published work</label><input type="search" id="visitor-search" placeholder="Project, note, or canvas"><small id="search-status" role="status"></small></div>`:''}
${groups.map(([id,label,entries])=>`<section class="collection" id="${id}" data-search-section><h2>${label}</h2><div class="list">${entries.join('')}</div></section>`).join('')}
${graphHtml}${profile.pages.includes('about')&&profile.bio?`<section class="collection" id="about"><h2>About ${esc(profile.name)}</h2>
${profile.bio.split(/\n+/).filter(Boolean).map(text=>`<p>${esc(text)}</p>`).join('')}</section>`:''}
<footer>${[profile.title,profile.name,profile.location].filter(Boolean).map(esc).join(' · ')}</footer></main><script>${script}
${mediaScript}</script></body></html>`;
  const snapshot=document.createElement('template');
  snapshot.innerHTML=html.slice(html.indexOf('<body>')+6,html.lastIndexOf('</body>'));
  await paintDiagrams(snapshot.content);
  const finalHtml=html.slice(0,html.indexOf('<body>')+6)+snapshot.innerHTML+'</body></html>';
  return {html:finalHtml,review,summary:[plural(chosen.projects.length,'project'),plural(chosen.notes.length,'note'),plural(chosen.boards.length,'canvas','canvases')].join(' · ')};
}

export async function getReleaseResources(chosen, config=cleanSiteConfig()) {
  async function asset(path) {
    const response=await fetch(new URL(path,import.meta.url));
    if (!response.ok) throw Error('The visitor preview could not load a site asset. Check your config paths.');
    return response;
  }
  const {profile,appearance}=config;
  const refs=[profile.logo,profile.favicon,profile.hero,...chosen.projects.map(projectImage)];
  const images=[...new Set(refs.filter(ref=>imageRef(ref)&&!safeSrc(ref)))];
  const fontIds=[appearance.headingFont,appearance.bodyFont,appearance.codeFont];
  const files=[...new Set(fontIds.flatMap(id=>fonts[id].faces.map(face=>face.file)))];
  const imageTypes={svg:'svg+xml',png:'png',jpg:'jpeg',jpeg:'jpeg',webp:'webp',gif:'gif',ico:'x-icon'};
  const [css,syntax,obsidian,controls,art,fontData]=await Promise.all([
    asset('./visitor.css').then(result=>result.text()),
    asset('./syntax.css').then(result=>result.text()),
    asset('./obsidian.css').then(result=>result.text()),
    asset('./interface.css').then(result=>result.text()),
    Promise.all(images.map(async file=>[file,asDataUrl(
      new Uint8Array(await (await asset(file)).arrayBuffer()),'image/'+imageTypes[file.toLowerCase().split('.').at(-1)]
    )])),
    Promise.all(files.map(async file=>[file,asDataUrl(
      new Uint8Array(await (await asset('./assets/'+file)).arrayBuffer()),'font/woff2'
    )]))
  ]);
  const sources=Object.fromEntries(fontData);
  return {css:css+syntax+obsidian+controls,art:Object.fromEntries(art),fontCSS:faceRules(fontIds,file=>sources[file]),config};
}
