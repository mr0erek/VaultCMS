import { noteDisplayTitle } from './markdown.js';
import { forceSimulation, forceLink, forceManyBody, forceCollide, forceX, forceY } from './vendor/d3-force.js';
import { icon } from './icons.js';
import { esc, noteUrl } from './markdown.js';
import { prerequisiteOrder, relationLabels } from './graph-learning.js';

const palette = ['--theme-accent','--theme-secondary','--theme-string','--theme-number','--theme-keyword','--theme-edge'];
const clamp = (n, low, high) => Math.max(low,Math.min(n,high));
const option = (value,label=value) => `<option value="${esc(value)}">${esc(label)}</option>`;
const graphButton = (glyph, action, label) => `<button type="button" class="btn icon-btn" data-graph-action="${action}" aria-label="${label}" title="${label}">${icon(glyph,16)}</button>`;

const pair=(a,b)=>JSON.stringify([a,b]);
const graphHref=id=>id?'#graph/'+encodeURIComponent(id):'#graph';

export function graphIndex(notes, targets, relations=[]) {
  const nodes=new Map(notes.map(note=>[note.id,{note,incoming:new Set(),outgoing:new Set(),neighbors:new Set()}]));
  const edges=[];
  const authored=new Set();
  const link=(from,to)=>{
    const source=nodes.get(from), target=nodes.get(to);
    if(!source||!target||from===to) return false;
    source.outgoing.add(to);
    target.incoming.add(from);
    source.neighbors.add(to);
    target.neighbors.add(from);
    return true;
  };
  for(const relation of relations) {
    if(!link(relation.source,relation.target)||!Object.hasOwn(relationLabels,relation.type)) continue;
    authored.add(pair(relation.source,relation.target));
    authored.add(pair(relation.target,relation.source));
    edges.push({...relation,id:edges.length});
  }
  for(const note of notes) for(const target of targets(note)) {
    if(!link(note.id,target)||authored.has(pair(note.id,target))) continue;
    edges.push({id:edges.length,source:note.id,target,type:'link',href:noteUrl(note)});
  }
  return {nodes,edges};
}

// Degree filters use the entire listed graph. Hiding a folder must not create orphans.
export function filterConnections(notes,{nodes,edges},filter='') {
  const degree={
    orphan:node=>!node.neighbors.size,
    linked:node=>node.neighbors.size>0,
    incoming:node=>!node.incoming.size,
    outgoing:node=>!node.outgoing.size
  };
  if(Object.hasOwn(degree,filter)) notes=notes.filter(note=>degree[filter](nodes.get(note.id)));
  const visible=new Set(notes.map(note=>note.id));
  const byType=Object.hasOwn(relationLabels,filter);
  const shown=edges.filter(edge=>visible.has(edge.source)&&visible.has(edge.target)&&(!byType||edge.type===filter));
  if(byType) {
    const endpoints=new Set(shown.flatMap(edge=>[edge.source,edge.target]));
    notes=notes.filter(note=>endpoints.has(note.id));
  }
  return {notes,edges:shown};
}

export function neighborhood(nodes, root, depth) {
  const visited = new Set([root]);
  let frontier = [root];
  for (let step=0; step<depth && frontier.length; step++) {
    const next = [];
    for (const id of frontier) {
      for (const neighbor of nodes.get(id)?.neighbors ?? []) {
        if (visited.has(neighbor)) continue;
        visited.add(neighbor);
        next.push(neighbor);
      }
    }
    frontier = next;
  }
  return visited;
}

export function mountGraph(container,notes,targets,focusId,{relations=[],learning=false,previous,goTo}={}) {
  const {nodes,edges}=graphIndex(notes,targets,relations);
  const course=learning?prerequisiteOrder(relations,focusId):null;
  const courseIds=new Set(course?.steps??[]);
  const outgoing=new Map();
  for(const edge of edges) {
    for(const id of [edge.source,edge.target]) {
      if(!outgoing.has(id)) outgoing.set(id,[]);
      outgoing.get(id).push(edge);
    }
  }
  const folders = [...new Set(notes.map(note => note.folder))].sort((a,b) => a.localeCompare(b));
  const folderColors = new Map(folders.map((folder,i) => [folder,`var(${palette[i%palette.length]})`]));
  const tags = [...new Set(notes.flatMap(note => note.tags))].sort((a,b) => a.localeCompare(b));
  const normalized = new Map(notes.map(note => [note.id,[noteDisplayTitle(note),note.folder,...note.tags,...(note.aliases??[])].join(' ').toLowerCase()]));
  let root = nodes.has(focusId) ? focusId : '';
  let selected = root || (nodes.has('research-index') ? 'research-index' : notes[0]?.id);
  if(previous?.selected&&nodes.has(previous.selected)) selected=previous.selected;
  let hovered='';
  let connection=previous?.connection??null;
  let cameraFrame=0;
  let cameraTarget;
  let overviewLabels=[];
  let camera = {x:0,y:0,zoom:1};
  let layout = [];
  let links = [];
  let nodeElements = new Map();
  let pointer;
  let pinch;
  const fingers=new Map();
  const pinchPosition=()=>{
    const [a,b]=[...fingers.values()];
    const bounds=svg.getBoundingClientRect();
    return {x:(a.x+b.x)/2-bounds.left,y:(a.y+b.y)/2-bounds.top,
      distance:Math.max(1,Math.hypot(a.x-b.x,a.y-b.y))};
  };
  let suppressClick = false;
  let previousSize;
  const positions=new Map(previous?.positions??[]);
  const placed=new Set(positions.keys());
  const abort = new AbortController();
  const on = (el,name,fn,options={}) => el.addEventListener(name,fn,{signal:abort.signal,...options});

  container.classList.toggle('graph-course',learning);
  container.innerHTML = `<div class="graph-toolbar">
    ${learning?`<a class="btn" href="${graphHref(focusId)}">Explore note graph</a><span class="mono-label">Learning path</span>`:''}
    <label class="graph-search">${icon('search',16)}<input class="field" type="search" placeholder="Find a note" aria-label="Filter graph notes"></label>
    <label><span>Folder</span><select class="field" data-filter="folder">${option('','All folders')}${folders.map(folder=>option(folder)).join('')}</select></label>
    <label><span>Tag</span><select class="field" data-filter="tag">${option('','All tags')}${tags.map(tag=>option(tag)).join('')}</select></label>
    <label><span>Connections</span><select class="field" data-filter="connections">
      ${option('','All notes')}${option('linked','Connected only')}${option('orphan','Orphans only')}
      ${option('incoming','No incoming links')}${option('outgoing','No outgoing links')}
      <optgroup label="Relationship">${Object.entries(relationLabels).map(([key,label])=>option(key,label)).join('')}</optgroup>
    </select></label>
    <label class="graph-depth" hidden><span>Depth</span><select class="field" data-filter="depth">${[1,2,3].map(num=>option(String(num),`${num} ${num===1?'hop':'hops'}`)).join('')}</select></label>
    <details class="graph-options"><summary class="btn">Display</summary><div class="graph-option-panel">
      <label><input type="checkbox" data-filter="labels" checked> Show note labels</label>
      <label><span>Link spacing</span><input type="range" min="85" max="235" value="150" data-filter="spacing"></label>
      <label><span>Node repulsion</span><input type="range" min="100" max="1000" step="50" value="450" data-filter="repulsion"></label>
    </div></details>
    <button type="button" class="btn ghost" data-graph-action="global" hidden>Reset filters</button>
  </div>
  <div class="graph-layout">
    <div class="graph-stage" tabindex="0" aria-label="Visual note graph">
      <svg class="graph-surface" role="group" aria-label="Notes and connections"><defs>
        <marker id="graph-arrow" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="6" markerHeight="6" orient="auto">
          <path d="M0 0 8 4 0 8Z" fill="context-stroke"/></marker></defs>
        <g class="graph-world"><g class="graph-edges"></g><g class="graph-topics" aria-hidden="true"></g><g class="graph-nodes"></g></g></svg>
      <div class="graph-empty" hidden><strong>No matching notes</strong><p>Change the filters or return to the full graph.</p></div>
      <div class="graph-view-label"><span class="dot"></span><span data-graph-scope></span></div>
      <div class="canvas-float zoom-tools">${graphButton('minus','out','Zoom out')}<span class="zoom-label"></span>${graphButton('plus','in','Zoom in')}${graphButton('fit','fit','Fit graph')}</div>
    </div>
    <aside class="graph-inspector" aria-label="Graph note details"></aside>
  </div>
  <div class="graph-footer"><span role="status"></span><span>Drag nodes to arrange · Scroll to zoom</span></div>`;

  const stage = container.querySelector('.graph-stage');
  const svg = stage.querySelector('svg');
  const world = svg.querySelector('.graph-world');
  const edgeLayer = world.querySelector('.graph-edges');
  const nodeLayer = world.querySelector('.graph-nodes');
  const topics=world.querySelector('.graph-topics');
  const inspector = container.querySelector('.graph-inspector');
  const input = container.querySelector('input[type=search]');
  const fields = Object.fromEntries([...container.querySelectorAll('[data-filter]')].map(el => [el.dataset.filter,el]));
  const status = container.querySelector('.graph-footer [role=status]');
  const motion=matchMedia('(prefers-reduced-motion: reduce)');
  const hasMotion=()=>!motion.matches&&document.documentElement.dataset.motion!=='disabled';
  if(previous) {
    input.value=previous.query;
    for(const [name,value] of Object.entries(previous.fields??{})) {
      const field=fields[name];
      if(!field) continue;
      if(field.type==='checkbox') field.checked=value;
      else field.value=value;
    }
  }
  const simulation = forceSimulation()
    .force('links',forceLink().id(node=>node.id).distance(+fields.spacing.value).strength(.33))
    .force('charge',forceManyBody().strength(-fields.repulsion.value).distanceMax(780))
    .force('collide',forceCollide(node=>node.radius+31))
    .force('x',forceX().strength(stage.clientWidth<470 ? .135 : .066))
    .force('y',forceY().strength(stage.clientWidth<470 ? .036 : .063))
    .velocityDecay(.52)
    .stop();

  function drawCamera() {
    world.setAttribute('transform',`translate(${camera.x} ${camera.y}) scale(${camera.zoom})`);
    stage.querySelector('.zoom-label').textContent = `${Math.round(camera.zoom*100)}%`;
    const showTopics=!learning&&!root&&!fields.folder.value&&!fields.tag.value&&!fields.connections.value&&!input.value&&camera.zoom<.72&&layout.length>12&&overviewLabels.length>1;
    stage.classList.toggle('graph-topic-overview',showTopics);
    stage.classList.toggle('graph-close-up',camera.zoom>=1.18);
    if(!cameraTarget&&!pointer?.moved&&!pinch) placeLabels();
  }

  function stopCamera(){
    cancelAnimationFrame(cameraFrame);
    cameraTarget=null;
  }

  function moveCamera(target,animate=true) {
    stopCamera();
    if(!animate||!hasMotion()){
      camera=target;
      drawCamera();
      return;
    }
    const start={...camera};
    const startTime=performance.now();
    cameraTarget=target;
    const frame=now=>{
      const progress=Math.min(1,Math.max(0,(now-startTime)/245));
      const t=1-(1-progress)**3;
      camera={x:start.x+(target.x-start.x)*t,y:start.y+(target.y-start.y)*t,zoom:start.zoom+(target.zoom-start.zoom)*t};
      drawCamera();
      if(progress<1&&hasMotion()) cameraFrame=requestAnimationFrame(frame);
      else {
        camera=target;
        cameraTarget=null;
        drawCamera();
      }
    };
    cameraFrame=requestAnimationFrame(frame);
  }

  function fit(animate=false) {
    let left = -60, right = 60, top = -48, bottom = 48;
    if (layout.length) {
      left=Infinity; right=-Infinity; top=Infinity; bottom=-Infinity;
      for (const node of layout) {
        left=Math.min(left,node.x-node.radius-46);
        right=Math.max(right,node.x+node.radius+46);
        top=Math.min(top,node.y-node.radius-27);
        bottom=Math.max(bottom,node.y+node.radius+43);
      }
    }
    const width=stage.clientWidth, height=stage.clientHeight;
    const zoom=clamp(Math.min((width-50)/(right-left),(height-112)/(bottom-top)),.08,1.35);
    moveCamera({x:width/2-(left+right)/2*zoom,y:(height-18)/2-(top+bottom)/2*zoom,zoom},animate);
  }

  function zoomBy(factor,x=stage.clientWidth/2,y=stage.clientHeight/2) {
    stopCamera();
    const zoom=clamp(camera.zoom*factor,.08,5);
    camera={x:x-(x-camera.x)*zoom/camera.zoom,y:y-(y-camera.y)*zoom/camera.zoom,zoom};
    drawCamera();
  }

  // Work in screen coordinates so zooming never makes the text unreadable
  // or cuts off long titles near the edges of the viewport.
  const measure=document.createElement('canvas').getContext('2d');
  const widths=new Map();
  function labelWidth(text,size) {
    if(!widths.has(text)) {
      measure.font='620 16px '+getComputedStyle(stage).fontFamily;
      widths.set(text,measure.measureText(text).width/16);
    }
    return widths.get(text)*size+6;
  }

  function placeLabels() {
    const w=stage.clientWidth,h=stage.clientHeight,z=camera.zoom;
    if(!w||!h) return;
    const point=node=>({x:camera.x+node.x*z,y:camera.y+node.y*z,r:node.radius*z});
    const font=clamp(13*z,12,16);
    const grouped=stage.classList.contains('graph-topic-overview');
    world.style.setProperty('--graph-font',font/z+'px');
    world.style.setProperty('--label-stroke',4/z+'px');
    const ranked=layout.filter(node=>{
      const {x,y,r}=point(node);
      return x+r>=0&&x-r<=w&&y+r>=0&&y-r<=h;
    }).sort((a,b)=>priority(b)-priority(a));
    function priority(node) {return node.id===hovered?3:node.id===selected?2:0;}
    const occupied=ranked.map(node=>{
      const {x,y,r}=point(node);
      return {x,y,hw:r+3,hh:r+3};
    });
    for(const ui of stage.querySelectorAll('.graph-view-label,.zoom-tools')) {
      occupied.push({x:ui.offsetLeft+ui.offsetWidth/2,y:ui.offsetTop+ui.offsetHeight/2,hw:ui.offsetWidth/2,hh:ui.offsetHeight/2});
    }
    function reserve(candidates,width,required=false) {
      const hw=Math.min(width/2,w/2-7),hh=font*.62;
      const options=candidates.map(([x,y])=>({x:clamp(x,hw+7,w-hw-7),y,hw,hh}));
      const fits=a=>a.y-a.hh>4&&a.y+a.hh<h-4&&!occupied.some(b=>
        Math.abs(b.x-a.x)<b.hw+a.hw+3&&Math.abs(b.y-a.y)<b.hh+a.hh+3);
      const best=options.find(fits) || (required&&options.find(a=>a.y-hh>4&&a.y+hh<h-4));
      if(best) occupied.push(best);
      return best;
    }

    for(const node of ranked) {
      const el=nodeElements.get(node.id),important=priority(node)>0;
      const eligible=important||(!grouped&&fields.labels.checked&&(layout.length<150||nodes.get(node.id).neighbors.size>3));
      if(!eligible) {el.classList.add('label-collides'); continue;}
      const {x,y,r}=point(node);
      const text=el.querySelector('text'),width=labelWidth(text.textContent,font);
      const dy=r+font*.63+7,dx=r+width/2+8;
      const choice=reserve([[x,y+dy],[x,y-dy],[x+dx,y],[x-dx,y],[x,y+dy+font+4],[x,y-dy-font-4]],width,important);
      el.classList.toggle('label-collides',!choice);
      if(!choice) continue;
      text.setAttribute('x',(choice.x-x)/z);
      text.setAttribute('y',(choice.y-y+font*.35)/z);
    }
    // Note titles take precedence. The inspector always has the full relation.
    for(const edge of links) {
      const {source,target,el,label}=edge;
      if(!el.classList.contains('chosen')&&!(z>=1.18&&edge.type!=='link'&&el.classList.contains('active'))) continue;
      const a=point(source),b=point(target);
      const dx=b.x-a.x,dy=b.y-a.y,len=Math.hypot(dx,dy)||1;
      const candidates=[];
      for(const distance of [14,-14,24,-24]) for(const fraction of [.5,.35,.65]) {
        candidates.push([a.x+dx*fraction-dy/len*distance,a.y+dy*fraction+dx/len*distance]);
      }
      const choice=reserve(candidates,labelWidth(label.textContent,font*.92));
      el.classList.toggle('no-room',!choice);
      if(choice) {
        label.setAttribute('x',(choice.x-camera.x)/z);
        label.setAttribute('y',(choice.y-camera.y+font*.31)/z);
      }
    }
  }

  function drawPositions() {
    for(const node of layout) nodeElements.get(node.id).setAttribute('transform',`translate(${node.x} ${node.y})`);
    for(const {source,target,line,hit,parallel=0} of links) {
      const dx=target.x-source.x,dy=target.y-source.y;
      const distance=Math.hypot(dx,dy)||1;
      const ux=dx/distance,uy=dy/distance;
      const x1=source.x+ux*source.radius-uy*parallel,y1=source.y+uy*source.radius+ux*parallel;
      const x2=target.x-ux*(target.radius+5)-uy*parallel,y2=target.y-uy*(target.radius+5)+ux*parallel;
      for(const element of [line,hit]) {
        element.setAttribute('x1',x1); element.setAttribute('y1',y1);
        element.setAttribute('x2',x2); element.setAttribute('y2',y2);
      }
    }
  }

  function updateOverview() {
    const groups=new Map();
    for(const node of layout) {
      const folder=nodes.get(node.id).note.folder;
      const group=groups.get(folder)??{x:0,y:0,n:0};
      group.x+=node.x;
      group.y+=node.y;
      group.n++;
      groups.set(folder,group);
    }
    overviewLabels=[...groups];
    topics.innerHTML=overviewLabels.map(([folder,group])=>
      `<text x="${group.x/group.n}" y="${group.y/group.n-27}" text-anchor="middle">${esc(folder)} · ${group.n}</text>`).join('');
  }

  function highlight() {
    const related=nodes.get(hovered)?.neighbors;
    for (const [id,el] of nodeElements) {
      const isSelected=id===selected;
      el.classList.toggle('selected',isSelected);
      el.classList.toggle('hovered',id===hovered);
      el.classList.toggle('dimmed',!!related && id!==hovered && !related.has(id));
      el.classList.toggle('hide-label',!fields.labels.checked && !isSelected && id!==hovered);
      el.setAttribute('aria-pressed',String(isSelected));
    }
    for (const edge of links) {
      const focus=hovered || selected;
      const active=edge.source.id===focus || edge.target.id===focus;
      edge.el.classList.toggle('active',active);
      edge.el.classList.toggle('dimmed',!!hovered&&!active);
      edge.el.classList.toggle('chosen',connection===edge.id);
      edge.el.setAttribute('aria-pressed',String(connection===edge.id));
    }
    placeLabels();
  }

  const noteList = ids => [...ids].map(id=>nodes.get(id).note).sort((a,b)=>a.title.localeCompare(b.title)).map(note =>
    `<button type="button" class="graph-related" data-graph-note="${esc(note.id)}">${icon('file',14)}<span>${esc(noteDisplayTitle(note))}</span></button>`).join('');

  function whyConnected(edge) {
    if(!edge) return '';
    const from=noteDisplayTitle(nodes.get(edge.source).note);
    const to=noteDisplayTitle(nodes.get(edge.target).note);
    const why=edge.why;

    return `<section class="graph-why" aria-label="Why connected?">
      <h3>Why connected?</h3><p class="graph-relation-title">${esc(from)} <strong>${relationLabels[edge.type].toLowerCase()}</strong> ${esc(to)}</p>
      ${why?`<p>${esc(why)}</p>`:''}<a class="btn" href="${esc(edge.href)}">Open source note</a></section>`;
  }

  function learningList() {
    if(!course) return '';
    const title=noteDisplayTitle(nodes.get(focusId).note);
    return `<section class="graph-learning-list"><h3>Path to ${esc(title)}</h3>
      ${course.steps.length===1?'<p>This note has no authored prerequisites.</p>':''}
      <ol>${course.steps.map(id=>{
        const description=nodes.get(id).note;
        return `<li><button type="button" class="graph-related" data-graph-note="${esc(id)}" ${id===selected?'aria-current="step"':''}>${esc(noteDisplayTitle(description))}</button></li>`;
      }).join('')}</ol></section>`;
  }

  function showNote() {
    const data=nodes.get(selected);
    inspector.scrollTop=0;
    const legend=`<div class="graph-legend"><h3>Folders</h3>${folders.map(folder=>
      `<button type="button" data-legend-folder="${esc(folder)}" aria-pressed="${fields.folder.value===folder}"><span style="--folder-color:${folderColors.get(folder)}"></span>${esc(folder)}</button>`).join('')||'<p class="empty">No folders</p>'}</div>`;
    if (!data || !nodeElements.has(selected)) {
      inspector.innerHTML=`<div class="graph-note-detail"><h2>Note details</h2><p>Select a node to see its links.</p></div>${legend}`;
      return;
    }
    const {note,incoming,outgoing:linked}=data;
    const adjacent=(outgoing.get(note.id)??[]).filter(edge=>edge.type!=='link');
    inspector.innerHTML=`${learningList()}<div class="graph-note-detail">
      <span class="eyebrow">${icon('folder',14)} ${esc(note.folder)}</span><h2>${esc(noteDisplayTitle(note))}</h2>
      ${note.summary ? `<p>${esc(note.summary)}</p>` : ''}
      ${note.tags.length ? `<div class="chips">${note.tags.map(tag=>`<button type="button" class="chip" data-legend-tag="${esc(tag)}" aria-pressed="${fields.tag.value===tag}">#${esc(tag)}</button>`).join('')}</div>` : ''}
      <div class="button-row"><a class="btn primary" href="${noteUrl(note)}">${icon('file',15)} Open note</a>
        ${learning?'':`<button type="button" class="btn" data-graph-action="focus">${icon('graph',15)} Focus here</button>
        <a class="btn" href="${graphHref(note.id)}/path">Learning path</a>`}</div>
      ${whyConnected(edges[connection])}
      ${adjacent.length?`<h3>Relationships</h3><div class="graph-related-list">${adjacent.map(edge=>{
        const other=edge.source===note.id?edge.target:edge.source;
        return `<button type="button" class="graph-related graph-relation-item" data-why-edge="${edge.id}">
          <span><strong>${esc(noteDisplayTitle(nodes.get(other).note))}</strong><small>${relationLabels[edge.type]}</small></span></button>`;
      }).join('')}</div>`:''}
      <h3>Incoming connections <span>${incoming.size}</span></h3><div class="graph-related-list">${noteList(incoming)||'<p class="empty">No incoming links</p>'}</div>
      <h3>Outgoing connections <span>${linked.size}</span></h3><div class="graph-related-list">${noteList(linked)||'<p class="empty">No outgoing links</p>'}</div>
      </div>${legend}`;
  }

  function rebuild({animate=false,reflow=false,preserve=false}={}) {
    const previousSelection=selected;
    simulation.stop();
    hovered='';
    const terms=input.value.toLowerCase().trim().split(/\s+/).filter(Boolean);
    const local=root ? neighborhood(nodes,root,+fields.depth.value) : null;
    const candidates=course?course.steps.map(id=>nodes.get(id).note):notes.filter(note=>(!local||local.has(note.id))
      &&(!fields.folder.value||note.folder===fields.folder.value)
      &&(!fields.tag.value||note.tags.includes(fields.tag.value))
      &&terms.every(term=>normalized.get(note.id).includes(term.replace(/^#/,''))));
    const {notes:filtered,edges:shownEdges}=course
      ? {notes:candidates,edges:edges.filter(edge=>edge.type==='prerequisite'&&courseIds.has(edge.source)&&courseIds.has(edge.target))}
      : filterConnections(candidates,{nodes,edges},fields.connections.value);
    const requiresLayout=reflow||filtered.some(note=>!Number.isFinite(positions.get(note.id)?.x));
    const visible=new Set(filtered.map(note=>note.id));
    if (!visible.has(selected)) selected=filtered[0]?.id;
    layout=filtered.map(note=>{
      const saved=positions.get(note.id);
      const node=saved || {id:note.id,radius:7+Math.min(11,Math.sqrt(nodes.get(note.id).neighbors.size)*3)};
      positions.set(note.id,node);
      return node;
    });
    if(connection!==null&&!shownEdges.some(e=>e.id===connection)) connection=null;
    const counts=new Map();
    const edgePair=edge=>pair(...[edge.source,edge.target].sort());
    for(const edge of shownEdges) counts.set(edgePair(edge),(counts.get(edgePair(edge))??0)+1);
    const assigned=new Map();
    edgeLayer.innerHTML=shownEdges.map(edge=>{
      const title=noteDisplayTitle(nodes.get(edge.source).note)+' '+relationLabels[edge.type].toLowerCase()+' '+noteDisplayTitle(nodes.get(edge.target).note);
      return `<g class="graph-connection relation-${edge.type}" tabindex="0" role="button" data-why-edge="${edge.id}" aria-label="${esc(title)}">
        <title>${esc(title)}</title><line class="graph-edge" marker-end="url(#graph-arrow)"/>
        <line class="graph-edge-hit"/><text class="graph-relation-label" text-anchor="middle">${relationLabels[edge.type]}</text></g>`;
    }).join('');
    links=shownEdges.map((edge,index)=>{
      const el=edgeLayer.children[index];
      const key=edgePair(edge), used=assigned.get(key)??0;
      assigned.set(key,used+1);
      const parallel=(used-(counts.get(key)-1)/2)*11*(edge.source<edge.target?1:-1);
      return {...edge,el,parallel,line:el.querySelector('.graph-edge'),hit:el.querySelector('.graph-edge-hit'),label:el.querySelector('text')};
    });
    nodeLayer.innerHTML=layout.map(node=>{
      const data=nodes.get(node.id);
      const color=folderColors.get(data.note.folder);
      const title=noteDisplayTitle(data.note);
      const label=title.length>35 ? title.slice(0,34)+'…' : title;
      return `<g class="graph-node" data-graph-node="${esc(node.id)}" role="button" tabindex="0"
        aria-label="${esc(title)}" style="--node-ink:${color}">
        <title>${esc(title)}</title><circle class="graph-node-halo" r="${node.radius+9}"/>
        <circle class="graph-node-dot" r="${node.radius}"/><text y="${node.radius+21}" text-anchor="middle">${esc(label)}</text>
      </g>`;
    }).join('');
    nodeElements=new Map([...nodeLayer.children].map(el=>[el.dataset.graphNode,el]));
    simulation.force('links').links([]);
    simulation.nodes(layout);
    simulation.force('links').links(links);
    if(course) {
      const levels=new Map();
      for(const node of layout) {
        const level=course.levels.get(node.id);
        if(!levels.has(level)) levels.set(level,[]);
        levels.get(level).push(node);
      }
      for(const [level,row] of levels) for(const [index,node] of row.entries()) {
        if(!placed.has(node.id)) {
          node.x=(index-(row.length-1)/2)*225;
          node.y=level*122;
        }
      }
    } else if(requiresLayout) {
      const fixed=[];
      if(!reflow) for(const node of layout) {
        if(!placed.has(node.id)) continue;
        node.fx=node.x; node.fy=node.y;
        fixed.push(node);
      }
      simulation.alpha(1).tick(filtered.length>150?48:102);
      for(const node of fixed) {delete node.fx; delete node.fy;}
    }
    for(const node of layout) placed.add(node.id);
    drawPositions();
    updateOverview();
    if(preserve&&selected&&selected===previousSelection) {stopCamera();drawCamera();}
    else fit(animate);
    highlight();
    showNote();
    fields.depth.closest('label').hidden=!root||learning;
    const filtering=!!(terms.length||fields.tag.value||fields.folder.value||fields.connections.value);
    const reset=container.querySelector('[data-graph-action=global]');
    reset.hidden=learning||(!root&&!filtering);
    reset.textContent=root?'Show full graph':'Reset filters';
    container.querySelector('[data-graph-scope]').textContent=learning?'Prerequisite order':root?`Near ${noteDisplayTitle(nodes.get(root).note)}`:filtering?'Filtered graph':'Full vault';
    container.querySelector('.graph-empty').hidden=!!layout.length;
    status.textContent=`${layout.length} of ${notes.length} ${notes.length===1?'note':'notes'} · ${links.length} ${links.length===1?'connection':'connections'}`;
  }

  function inspect(id) {
    if (!nodeElements.has(id)) return;
    selected=id;
    connection=null;
    highlight();
    showNote();
  }

  function panTo(id) {
    const node=positions.get(id);
    if(node&&nodeElements.has(id)) {
      moveCamera({x:stage.clientWidth/2-node.x*camera.zoom,y:stage.clientHeight/2-node.y*camera.zoom,zoom:camera.zoom});
    }
  }

  function showConnection(id,focus=false) {
    const edge=edges[id];
    if(!edge) return;
    connection=id;
    if(selected!==edge.source&&selected!==edge.target) selected=edge.source;
    highlight();
    showNote();
    if(focus) {
      const panel=inspector.querySelector('.graph-why');
      if(panel) {panel.tabIndex=-1;panel.focus({preventScroll:true});panel.scrollIntoView({block:'nearest'});}
    }
  }

  function focus(id) {
    root=id;
    connection=null;
    if(id) selected=id;
    input.value='';
    fields.folder.value='';
    fields.tag.value='';
    fields.connections.value='';
    history.replaceState(history.state,'',graphHref(root));
    rebuild({animate:true});
  }

  on(container,'click',event=>{
    const action=event.target.closest('[data-graph-action]')?.dataset.graphAction;
    const related=event.target.closest('[data-graph-note]')?.dataset.graphNote;
    const folder=event.target.closest('[data-legend-folder]')?.dataset.legendFolder;
    const tag=event.target.closest('[data-legend-tag]')?.dataset.legendTag;
    const relation=event.target.closest('[data-why-edge]')?.dataset.whyEdge;
    if(relation!==undefined&&!event.defaultPrevented&&!suppressClick) showConnection(Number(relation),!event.target.closest('svg')||stage.clientWidth<500);
    if (action==='in') zoomBy(1.23);
    if (action==='out') zoomBy(1/1.23);
    if (action==='fit') fit(true);
    if (action==='focus') focus(selected);
    if (action==='global') focus('');
    if (related) {
      if (!nodeElements.has(related)) focus(related);
      else { inspect(related); panTo(related); }
    }
    if (folder!==undefined) { fields.folder.value=fields.folder.value===folder?'':folder; rebuild({animate:true,preserve:true}); }
    if (tag!==undefined) { fields.tag.value=fields.tag.value===tag?'':tag; rebuild({animate:true,preserve:true}); }
  });
  on(input,'input',()=>rebuild({preserve:true}));
  for (const [name,field] of Object.entries(fields)) {
    on(field,'change',()=>{
      if (name==='labels') { highlight(); return; }
      if (name==='spacing') simulation.force('links').distance(+field.value);
      if (name==='repulsion') simulation.force('charge').strength(-field.value);
      rebuild({animate:name==='depth',reflow:name==='spacing'||name==='repulsion',
        preserve:name==='folder'||name==='tag'});
    });
  }
  on(svg,'pointerover',event=>{
    if (pointer||pinch) return;
    const id=event.target.closest('[data-graph-node]')?.dataset.graphNode;
    if (id && id!==hovered) { hovered=id; highlight(); }
  });
  on(svg,'pointerout',event=>{
    const next=event.relatedTarget instanceof Element && event.relatedTarget.closest('[data-graph-node]')?.dataset.graphNode;
    if (hovered && hovered!==next) { hovered=next||''; highlight(); }
  });
  on(svg,'pointerdown',event=>{
    if(event.pointerType==='touch') {
      if(fingers.size>=2) return;
      fingers.set(event.pointerId,{x:event.clientX,y:event.clientY});
      if(fingers.size===2) {
        stopCamera();
        pinch={...pinchPosition(),camera:{...camera}};
        for(const id of fingers.keys()) svg.setPointerCapture(id);
        pointer=null;
        suppressClick=true;
        stage.classList.add('dragging');
        return;
      }
    }
    if (event.button!==0 || pointer||pinch) return;
    stopCamera();
    suppressClick=false;
    const element=event.target.closest('[data-graph-node]');
    const node=element && positions.get(element.dataset.graphNode);
    pointer={id:event.pointerId,startX:event.clientX,startY:event.clientY,node,
      ox:node?.x ?? camera.x,oy:node?.y ?? camera.y,moved:false};
  });
  on(svg,'pointermove',event=>{
    if(fingers.has(event.pointerId)) fingers.set(event.pointerId,{x:event.clientX,y:event.clientY});
    if(pinch) {
      const {x,y,distance}=pinchPosition();
      const initial=pinch.camera;
      const zoom=clamp(initial.zoom*distance/pinch.distance,.08,5);
      camera={zoom,x:x-(pinch.x-initial.x)*zoom/initial.zoom,y:y-(pinch.y-initial.y)*zoom/initial.zoom};
      drawCamera();
      return;
    }
    if (!pointer || event.pointerId!==pointer.id) return;
    const dx=event.clientX-pointer.startX, dy=event.clientY-pointer.startY;
    if (!pointer.moved && Math.hypot(dx,dy)<5) return;
    if (!pointer.moved) {
      svg.setPointerCapture(event.pointerId);
      pointer.moved=true;
      stage.classList.add('dragging');
    }
    if (pointer.node) {
      pointer.node.x=pointer.ox+dx/camera.zoom;
      pointer.node.y=pointer.oy+dy/camera.zoom;
      pointer.node.vx=pointer.node.vy=0;
      drawPositions();
      updateOverview();
      placeLabels();
    } else { camera.x=pointer.ox+dx; camera.y=pointer.oy+dy; drawCamera(); }
  });
  const finish = event => {
    fingers.delete(event.pointerId);
    if(pinch&&fingers.size<2) {
      pinch=null;
      stage.classList.remove('dragging');
      placeLabels();
    }
    if (!pointer || event.pointerId!==pointer.id) return;
    suppressClick=pointer.moved;
    pointer=null;
    stage.classList.remove('dragging');
    if(suppressClick) placeLabels();
  };
  on(window,'pointerup',finish);
  on(window,'pointercancel',finish);
  on(svg,'click',event=>{
    if (suppressClick) { suppressClick=false; event.preventDefault(); return; }
    const id=event.target.closest('[data-graph-node]')?.dataset.graphNode;
    if (id) inspect(id);
  });
  on(svg,'dblclick',event=>{
    const id=event.target.closest('[data-graph-node]')?.dataset.graphNode;
    if(id) goTo?.(noteUrl(nodes.get(id).note));
  });
  on(stage,'wheel',event=>{
    event.preventDefault();
    const rect=stage.getBoundingClientRect();
    zoomBy(Math.exp(clamp(-event.deltaY,-220,220)*.002),event.clientX-rect.left,event.clientY-rect.top);
  },{passive:false});
  on(stage,'keydown',event=>{
    const id=event.target.closest('[data-graph-node]')?.dataset.graphNode;
    const edge=event.target.closest('[data-why-edge]')?.dataset.whyEdge;
    if(edge!==undefined&&['Enter',' '].includes(event.key)) {event.preventDefault();showConnection(Number(edge),true);return;}
    if (id && ['Enter',' '].includes(event.key)) { event.preventDefault(); inspect(id); return; }
    if (['+','=','-'].includes(event.key)) { event.preventDefault(); zoomBy(event.key==='-'?1/1.23:1.23); return; }
    const delta={ArrowLeft:[50,0],ArrowRight:[-50,0],ArrowUp:[0,50],ArrowDown:[0,-50]}[event.key];
    if (delta) { event.preventDefault(); stopCamera(); camera.x+=delta[0]; camera.y+=delta[1]; drawCamera(); }
  });
  previousSize=`${stage.clientWidth}:${stage.clientHeight}`;
  const observer=new ResizeObserver(()=>{
    const size=`${stage.clientWidth}:${stage.clientHeight}`;
    if(size!==previousSize) {previousSize=size; fit();}
  });
  observer.observe(stage);
  document.fonts?.ready.then(()=>{
    if(abort.signal.aborted) return;
    widths.clear();
    placeLabels();
  });
  rebuild();
  if(previous?.camera) moveCamera(previous.camera,false);
  return {
    cleanup(){abort.abort();observer.disconnect();simulation.stop();stopCamera();},
    snapshot(){
      return {camera:{...(cameraTarget??camera)},selected,connection,query:input.value,
        fields:Object.fromEntries(Object.entries(fields).map(([name,field])=>[name,field.type==='checkbox'?field.checked:field.value])),
        positions:[...positions].map(([id,node])=>[id,{id,x:node.x,y:node.y,radius:node.radius}])};
    }
  };
}
