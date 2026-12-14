import { icon } from './icons.js';
import { esc, noteUrl, noteDisplayTitle, markdownStructure } from './markdown.js';
import { forceSimulation, forceLink, forceManyBody, forceCollide, forceX, forceY } from './vendor/d3-force.js';
import { graphIndex } from './graph.js';
import { canvasColor, bounds, edgePath } from './canvas-data.js';
import { stepHref } from './canvas-guide.js';
import { codeFrame } from './code-frame.js';
import { noteList, noteStyle, tagUrl, tone } from './library.js';

export function shelves(notes,title,more,href) {
  return `<section class="panel shelf">
    <div class="panel-head"><h2>${icon('recent',20)}${esc(title)}</h2>
      <a href="${href}" class="text-link">${esc(more)}</a></div>
    ${notes.length?noteList(notes,true):'<p class="empty">No notes have been published.</p>'}
  </section>`;
}

// Keep the overview bounded. The full graph remains the place to explore every note.
export function previewNetwork(notes,targets,relations) {
  const sample=notes.slice(0,18);
  const graph=graphIndex(sample,targets,relations);
  const vertices=sample.map(note=>({id:note.id,label:noteDisplayTitle(note),color:noteStyle(note).color,
    href:noteUrl(note),r:7+Math.min(4,graph.nodes.get(note.id).neighbors.size*.8),kind:'note'}));
  const byId=new Map(vertices.map(n=>[n.id,n]));
  const tags=new Map();
  const links=graph.edges.map(({source,target})=>({source:byId.get(source),target:byId.get(target),type:'link'}));
  for(const note of sample) {
    const source=byId.get(note.id);
    for(const tag of note.tags.slice(0,3)) {
      if(!tags.has(tag)) {
        const vertex={label:'#'+tag,href:tagUrl(tag),r:4.6,color:tone(tag),kind:'tag'};
        vertices.push(vertex);
        tags.set(tag,vertex);
      }
      links.push({source,target:tags.get(tag),type:'tag'});
    }
    const {headings,locations}=markdownStructure(note.body);
    for(const h of headings.filter(h=>locations.has(h.id)).slice(0,sample.length>10?1:3)) {
      const vertex={label:source.label+' · '+h.title,href:noteUrl(note,h.id),r:3.7,color:source.color,kind:'heading'};
      vertices.push(vertex);
      links.push({source,target:vertex,type:'heading'});
    }
  }
  forceSimulation(vertices).stop()
    .force('links',forceLink(links).distance(edge=>({link:89,tag:62,heading:36})[edge.type]).strength(.75))
    .force('charge',forceManyBody().strength(-87))
    .force('collision',forceCollide(n=>n.r+8))
    .force('x',forceX().strength(.045)).force('y',forceY().strength(.15)).tick(120);
  for(const axis of ['x','y']) {
    const values=vertices.map(v=>v[axis]);
    const min=Math.min(...values),delta=Math.max(...values)-min;
    const padding=axis==='x'?7:10;
    for(const vertex of vertices) vertex[axis]=delta?
      +(padding+(vertex[axis]-min)/delta*(100-2*padding)).toFixed(2):50;
  }
  return {vertices,links};
}

export function graphPreview(network) {
  const {vertices,links}=network;
  const paths=links.map(({source:a,target:b,type})=>
    `<line class="map-line map-${type}" x1="${a.x}%" y1="${a.y}%" x2="${b.x}%" y2="${b.y}%"/>`).join('');
  const points=vertices.map(node=>`<a class="map-point tone-${node.color} map-${node.kind}"
    style="left:${node.x}%;top:${node.y}%;--diameter:${2*node.r}px" href="${esc(node.href)}"
    aria-label="${esc(node.label)}" ${node.kind!=='note'?'tabindex="-1"':''}></a>`).join('');
  return `<section class="panel connection-preview">
    <div class="panel-head"><h2><a href="#graph">${icon('network',20)}Knowledge graph</a></h2>
      <a href="#graph" class="bare" aria-label="Open full note graph" title="Open full graph">${icon('expand',17)}</a></div>
    <div class="map-field" role="group" aria-label="Linked notes, tags, and headings">
      <svg aria-hidden="true" width="100%" height="100%">${paths}</svg>
      ${points||'<p class="empty">No notes to map yet.</p>'}
      <span class="map-caption" hidden></span>
    </div></section>`;
}

export function mountPreview(root,network) {
  const field=root.querySelector('.map-field');
  const points=[...field.querySelectorAll('.map-point')];
  const lines=[...field.querySelectorAll('.map-line')];
  const caption=field.querySelector('.map-caption');
  const rows=[...root.querySelectorAll('[data-preview-note]')];
  function lightUp(active) {
    const neighbors=new Set([active]);
    for(const [i,edge] of network.links.entries()) {
      const match=edge.source===active||edge.target===active;
      lines[i].classList.toggle('lit',match);
      if(match) {neighbors.add(edge.source); neighbors.add(edge.target);}
    }
    field.classList.toggle('highlighting',!!active);
    for(const [i,node] of network.vertices.entries()) {
      points[i].classList.toggle('lit',neighbors.has(node));
      points[i].classList.toggle('picked',node===active);
    }
    for(const row of rows) row.closest('li').classList.toggle('linked',row.dataset.previewNote===active?.id);
    caption.hidden=!active;
    caption.textContent=active?.label??'';
  }
  function bind(el,vertex) {
    if(!vertex) return;
    el.addEventListener('pointerenter',e=>{if(e.pointerType!=='touch') lightUp(vertex);});
    el.addEventListener('pointerleave',()=>lightUp());
    el.addEventListener('focus',()=>lightUp(vertex));
    el.addEventListener('blur',()=>lightUp());
  }
  points.forEach((el,i)=>bind(el,network.vertices[i]));
  rows.forEach(el=>bind(el,network.vertices.find(v=>v.id===el.dataset.previewNote)));
}

// Draw the saved geometry, including real endpoints and the author's groups.
export function boardMiniature(board) {
  const nodes=board.nodes.slice(0,60);
  if(!nodes.length) return icon('board',32);
  const box=bounds(nodes);
  const map=new Map(nodes.map(n=>[n.id,n]));
  const paths=board.edges.slice(0,120).map(edge=>{
    const a=map.get(edge.fromNode),b=map.get(edge.toNode);
    if(!a||!b) return '';
    return `<path d="${edgePath(a,b,edge).d}" stroke="var(--theme-edge)" stroke-width="6" fill="none" stroke-linecap="round"/>`;
  }).join('');
  const tile=node=>{
    const group=node.type==='group';
    const color=canvasColor(node.color)||'var(--accent)';
    return `<g transform="translate(${node.x},${node.y})" style="color:${color}">
      <rect width="${node.width}" height="${node.height}" rx="13" fill="currentColor" fill-opacity="${group ? .045 : .19}" stroke="currentColor" stroke-opacity="${group ? .5 : .9}" stroke-width="${group?3:5}" ${group?'stroke-dasharray="12 10"':''}/>
      ${group?'':[.5,.74,.64].map((n,i)=>`<rect x="${node.width*.12}" y="${node.height*(.21+i*.22)}" width="${node.width*n}" height="${node.height*.075}" rx="4" fill="currentColor" opacity="${i ? .52 : .95}"/>`).join('')}</g>`;
  };
  return `<svg aria-hidden="true" viewBox="${box.x-12} ${box.y-12} ${box.w+24} ${box.h+24}">${nodes.filter(n=>n.type==='group').map(tile).join('')}${paths}${nodes.filter(n=>n.type!=='group').map(tile).join('')}</svg>`;
}

export function canvasPreview(board,title) {
  if(!board) return '';
  const href=stepHref(board.id);
  const first=board.walkthrough?.[0]?.id;
  const cards=board.nodes.filter(node=>node.type!=='group').length;
  return `<section class="panel board-preview">
    <div class="panel-head"><h2>${icon('board',19)}${esc(title||'Featured canvas')}</h2>
      <a href="${href}" class="bare" aria-label="Open featured canvas" title="Open canvas">${icon('expand',17)}</a>
    </div>
    <div class="board-summary"><div><h3><a href="${href}">${esc(board.title)}</a></h3>
      <p>${cards} ${cards===1?'card':'cards'} · ${board.edges.length} ${board.edges.length===1?'link':'links'}</p>
      <a class="text-link" href="${stepHref(board.id,first)}">${icon(first?'play':'board',15)}${first?'Start walkthrough':'Open canvas'}</a>
    </div>
    <a class="board-mini" href="${href}" tabindex="-1" aria-hidden="true">${boardMiniature(board)}</a></div>
  </section>`;
}

export function diffExample(note) {
  if(!note) return '';
  const excerpts=[['Before','profile:\n  title: Draft site\n  pages:\n    - notes'],
    ['After','profile:\n  title: Vault Library\n  pages:\n    - notes\n    - canvas'],
    ['Diff','  profile:\n-   title: Draft site\n+   title: Vault Library\n    pages:\n      - notes\n+     - canvas']];
  return `<section class="panel diff-demo">
    <div class="panel-head"><h2>${icon('diff',18)}Code changes</h2>
      <div role="group" aria-label="Compare code">${excerpts.map(([label],index)=>`<button class="bare" data-example="${index}" aria-pressed="${index===2}">${label}</button>`).join('')}</div>
    </div>
    ${excerpts.map(([label,text],i)=>`<div class="diff-mode" ${i===2?'':'hidden'}>${codeFrame({lang:(i===2?'diff lang="yaml"':'yaml')+' title="_Site.md"',text})}</div>`).join('')}
    <a class="text-link" href="${noteUrl(note)}">See diff variations</a>
  </section>`;
}
