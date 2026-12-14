import { components, componentDetails } from './architecture.js';
import { icon } from './icons.js';
import { esc, notePath, renderCanvasCard } from './markdown.js';
import { findCanvasFile } from './obsidian-paths.js';
import { attachmentType, attachmentUrl } from './obsidian-media.js';
import { paintDiagrams } from './obsidian-diagrams.js';
import { bounds, clamp, cleanExtras, cloneLayout, edgePath, expandedSelection, nearestPort, selectedLayout, types, canvasColor, validHex, strokePath } from './canvas-data.js';

const svgNS='http://www.w3.org/2000/svg';
const step=20;
function control(glyph,attr,label) {
  return `<button type="button" class="btn icon-btn" ${attr} title="${label}" aria-label="${label}">${icon(glyph,15)}</button>`;
}

export function mountCanvas(container,initial,notes,{onChange,openNode,openEdge,openText,assets,bases,boards,readOnly=false}) {
  let board={...structuredClone(initial),vaultMeta:cleanExtras(structuredClone(initial.vaultMeta))};
  const branchEdges=new Set(initial.walkthrough?.flatMap(step=>(step.branches??[]).map(branch=>branch.edge)));
  let saved=structuredClone(board);
  let camera={x:0,y:0,zoom:1};
  let cameraTarget;
  let guidedNode;
  let guidedView;
  let canvasBounds;
  let cardElements=new Map();
  const nodeMarkup=new Map();
  let selected=new Set();
  let selectedEdge='';
  let selectedStroke='';
  let tool='select';
  let source;
  const styles=getComputedStyle(container);
  const themeColor=key=>styles.getPropertyValue('--theme-'+key).trim();
  let inkColor=themeColor('accent');
  let inkWidth=3;
  let motion;
  let pinch;
  let touchScroll;
  let blockClick=false;
  let frame=0;
  let cameraFrame=0;
  const history=[];
  const future=[];
  const touches=new Map();
  const handlers=new AbortController();
  const motionPreference=matchMedia('(prefers-reduced-motion: reduce)');
  const reducedMotion=()=>motionPreference.matches || document.documentElement.dataset.motion==='disabled';
  const on=(el,event,fn,options={})=>el.addEventListener(event,fn,{signal:handlers.signal,...options});
  container.innerHTML=`<div class="canvas-stage" tabindex="0" aria-label="Interactive canvas">
    <div class="canvas-world">
      <svg class="canvas-ink" width="1" height="1" aria-label="Canvas drawings"></svg>
      <svg class="canvas-edges" width="1" height="1" aria-label="Canvas connections"></svg>
      <div class="canvas-nodes"></div>
    </div>
    <div class="selection-box" hidden></div>
    <div class="canvas-float zoom-tools">${control('minus','data-zoom="-1"','Zoom out')}<span class="zoom-label"></span>${control('plus','data-zoom="1"','Zoom in')}${control('fit','data-fit','Fit board')}</div>
    <canvas class="minimap" width="300" height="192" aria-label="Canvas minimap" title="Click to reposition"></canvas>
    <div class="canvas-empty" hidden><strong>${readOnly?'This canvas has no cards':'Start with a card'}</strong></div>
  </div><div class="canvas-status" role="status"></div>`;

  const stage=container.querySelector('.canvas-stage');
  const world=stage.querySelector('.canvas-world');
  const edges=world.querySelector('.canvas-edges');
  const ink=world.querySelector('.canvas-ink');
  const cards=world.querySelector('.canvas-nodes');
  const mini=stage.querySelector('.minimap');
  const ctx=mini.getContext('2d');
  const box=stage.querySelector('.selection-box');
  const status=container.querySelector('.canvas-status');
  const zoomLabel=stage.querySelector('.zoom-label');

  function select(ids=[]) {
    selected=new Set(ids);
    selectedEdge='';
    selectedStroke='';
  }

  function drawCards() {
    cards.innerHTML=board.nodes.map(node=>{
      const color=canvasColor(node.color);
      const component=componentDetails(node);
      const file=node.type==='file' && typeof node.file==='string'?node.file:'';
      const fileType=/\.base$/i.test(file)?'Base':attachmentType(file)?(attachmentType(file)==='application/pdf'?'PDF':'Media'):'Note';
      const label=component ? components[component.component].label : ({text:'Markdown',file:fileType,link:'Link',group:typeof node.label==='string' && node.label || 'Group'})[node.type];
      const background=node.type==='group' && findCanvasFile(assets??[],node.background,board.path,item=>item.path);
      const image=background&&attachmentType(background.path)?.startsWith('image/')&&attachmentUrl(background);
      const backgroundSize=({ratio:'contain',repeat:'auto'})[node.backgroundStyle]||'cover';
      const backgroundCSS=image?`background-image:url(${image});background-size:${backgroundSize};background-position:center;background-repeat:${node.backgroundStyle==='repeat'?'repeat':'no-repeat'};`:'';
      const contentKey=JSON.stringify([node.type,node.text,node.file,node.url,node.subpath]);
      if (nodeMarkup.get(node.id)?.key!==contentKey) nodeMarkup.set(node.id,{key:contentKey,html:renderCanvasCard(node,board,notes,{assets,bases,boards})});
      return `<article tabindex="0" aria-label="${esc(label)} card" class="canvas-node ${node.type}${component?' architecture-card':''}" data-node="${esc(node.id)}"
        style="left:${node.x}px;top:${node.y}px;width:${node.width}px;height:${node.height}px;${color ? '--node-color:'+color+';' : ''}${backgroundCSS}">
        <div class="node-head">${icon(component?components[component.component].icon:types[node.type],14)}<span>${esc(label)}</span></div>
        <div class="node-body" tabindex="0" data-card-scroll>${nodeMarkup.get(node.id).html}</div>
        ${readOnly?'':'<span class="resize-node" aria-hidden="true"></span>'}</article>`;
    }).join('');
    cardElements=new Map([...cards.children].map(card=>[card.dataset.node,card]));
    paintDiagrams(cards);
  }

  function drawSelection(updateControls=true) {
    for (const [id,card] of cardElements) {
      const active=selected.has(id) || source?.id===id;
      card.classList.toggle('selected',active);
      card.classList.toggle('guided-card',id===guidedNode);
      card.classList.toggle('lesson-boundary',board.lesson?.boundaries.includes(id)??false);
      card.classList.toggle('lesson-evidence',board.lesson?.evidenceCards.includes(id)??false);
    }
    for (const mark of ink.querySelectorAll('.ink-mark')) mark.classList.toggle('selected',mark.dataset.id===selectedStroke);
    stage.dataset.tool=tool;
    const count=board.nodes.filter(n=>n.type!=='group').length;
    const text=readOnly?`${count} ${count===1?'card':'cards'} · ${board.edges.length} ${board.edges.length===1?'connection':'connections'}${board.vaultMeta.strokes.length?' · '+board.vaultMeta.strokes.length+' drawings':''}`:
      tool==='connect' ? (source ? 'Select a destination. Hold Shift to fix the anchor at the point you click.' : 'Select a source card. Hold Shift for a custom anchor.')
      : tool==='draw' ? 'Drag to draw · Use Select to move or remove a drawing'
      : tool==='pan' ? 'Drag to pan · Scroll to zoom'
      : selectedEdge ? 'Connection selected · Edit its label, arrows, or anchors'
      : selectedStroke ? 'Drawing selected · Drag to move it'
      : selected.size ? `${selected.size} ${selected.size===1?'card':'cards'} selected · Shift-click to extend selection`
      : `${board.nodes.length} cards · ${board.edges.length} connections · ${board.vaultMeta.strokes.length} drawings`;
    if (status.textContent!==text) status.textContent=text;
    if (!updateControls) return;
    container.dispatchEvent(new CustomEvent('canvas-selection',{detail:{
      selection:!!(selected.size||selectedEdge||selectedStroke),editable:selected.size===1||!!selectedEdge,
      canDuplicate:!!(selected.size||selectedStroke),canSaveLayout:!!selected.size,tool,snap:board.vaultMeta.snap,
      canUndo:!!history.length,canRedo:!!future.length,
      canFocus:!!(selected.size||selectedStroke), canGroup:selected.size>1, canColor:!!(selected.size||selectedEdge),
      color:selectedEdge ? board.edges.find(item=>item.id===selectedEdge)?.color
        : selected.size===1 ? board.nodes.find(item=>selected.has(item.id))?.color : undefined
    }}));
  }

  function drawEdges() {
    const byId=new Map(board.nodes.map(node=>[node.id,node]));
    const paths=[], defs=[];
    for (const [index,edge] of board.edges.entries()) {
      const from=byId.get(edge.fromNode), to=byId.get(edge.toNode);
      if (!from||!to) continue;
      const {d,x,y}=edgePath(from,to,edge);
      const trace=edge.id===guidedView?.edge;
      const branch=branchEdges.has(edge.id);
      const color=trace&&guidedView.scenario?'var(--theme-caution)':branch?'var(--theme-notice)':
        trace||edge.id===selectedEdge?'var(--theme-accent)':canvasColor(edge.color)||'var(--theme-edge)';
      const marker=`edge-arrow-${index}`;
      defs.push(`<marker id="${marker}" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="5" markerHeight="5" orient="auto-start-reverse"><path d="M0 0 10 5 0 10Z" fill="${color}"/></marker>`);
      paths.push(`<path data-line-index="${index}" class="${trace?'lesson-trace':''}" d="${d}" fill="none" stroke="${color}" stroke-width="${trace?3:2}" ${branch?'stroke-dasharray="7 5"':''} ${edge.fromEnd==='arrow'?`marker-start="url(#${marker})"`:''} ${edge.toEnd!=='none'?`marker-end="url(#${marker})"`:''}/>
        ${trace&&!reducedMotion()?`<path class="lesson-pulse" pathLength="100" d="${d}" fill="none" stroke="${color}"/>`:''}
        <path class="edge-hit" data-edge="${esc(edge.id)}" tabindex="0" role="button" aria-label="${esc(edge.label||'Canvas connection')}" d="${d}" fill="none" stroke="transparent" stroke-width="16"/>
        ${typeof edge.label==='string'&&edge.label ? `<text x="${x}" y="${y-7}" fill="var(--theme-text)" text-anchor="middle" font-size="13" font-family="var(--font-code)" paint-order="stroke" stroke="var(--theme-canvas)" stroke-width="4">${esc(edge.label)}</text>` : ''}`);
    }
    edges.innerHTML='<defs>'+defs.join('')+'</defs>'+paths.join('')+'<path class="pending-edge" hidden fill="none"/>';
  }

  function drawPending(event) {
    const path=edges.querySelector('.pending-edge');
    const from=board.nodes.find(node=>node.id===source?.id);
    if (!from || !event) { path.setAttribute('hidden',''); return; }
    const [x,y]=pointAt(event);
    const target={x,y,width:0,height:0};
    path.setAttribute('d',edgePath(from,target,{
      fromSide:source.port?.side,vaultMeta:{fromOffset:source.port?.offset}
    }).d);
    path.removeAttribute('hidden');
  }

  function drawInk() {
    ink.innerHTML=board.vaultMeta.strokes.map(stroke=>{
      const d=strokePath(stroke.points);
      return `<g class="ink-mark${stroke.id===selectedStroke?' selected':''}" data-id="${esc(stroke.id)}">
        <path class="ink-visible" d="${d}" stroke="${stroke.color}" stroke-width="${stroke.width}"/>
        <path class="ink-hit" data-stroke="${esc(stroke.id)}" tabindex="0" role="button" aria-label="Canvas drawing" d="${d}" stroke-width="${Math.max(stroke.width+7,14)}"/>
        </g>`;
    }).join('')+'<path class="ink-live"/>';
  }

  function miniTransform() {
    const b=canvasBounds;
    const scale=Math.min((mini.width-36)/b.w,(mini.height-30)/b.h);
    return {scale,x:(mini.width-b.w*scale)/2-b.x*scale,y:(mini.height-b.h*scale)/2-b.y*scale};
  }

  function drawMini() {
    const m=miniTransform();
    ctx.clearRect(0,0,mini.width,mini.height);
    for (const node of board.nodes) {
      ctx.globalAlpha=node.type==='group'?.18:.45;
      ctx.fillStyle=canvasColor(node.color,themeColor)||themeColor('edge');
      ctx.fillRect(m.x+node.x*m.scale,m.y+node.y*m.scale,node.width*m.scale,node.height*m.scale);
    }
    ctx.globalAlpha=.5;
    for (const stroke of board.vaultMeta.strokes) {
      ctx.strokeStyle=stroke.color;
      ctx.lineWidth=Math.max(1,stroke.width*m.scale);
      ctx.beginPath();
      for (const [index,[x,y]] of stroke.points.entries()) {
        const px=m.x+x*m.scale, py=m.y+y*m.scale;
        if (index===0) ctx.moveTo(px,py); else ctx.lineTo(px,py);
      }
      ctx.stroke();
    }
    ctx.globalAlpha=.85;
    ctx.strokeStyle=themeColor('accent');
    ctx.lineWidth=2;
    ctx.strokeRect(m.x-camera.x*m.scale/camera.zoom,m.y-camera.y*m.scale/camera.zoom,
      stage.clientWidth*m.scale/camera.zoom,stage.clientHeight*m.scale/camera.zoom);
    ctx.fillStyle=themeColor('number');
    for (const pin of board.vaultMeta.pins) {
      ctx.beginPath();
      ctx.arc(m.x+pin.x*m.scale,m.y+pin.y*m.scale,4,0,Math.PI*2);
      ctx.fill();
    }
    ctx.globalAlpha=1;
  }

  function drawCamera() {
    world.style.transform=`translate(${camera.x}px,${camera.y}px) scale(${camera.zoom})`;
    const spacing=Math.max(5,step*camera.zoom);
    stage.style.backgroundSize=`${spacing}px ${spacing}px`;
    stage.style.backgroundPosition=`${camera.x}px ${camera.y}px`;
    zoomLabel.textContent=`${Math.round(camera.zoom*100)}%`;
    drawMini();
  }

  function fit(b=canvasBounds) {
    stopCamera();
    const compact=stage.clientWidth<530;
    const bottom=compact?76:105;
    const usable=stage.clientHeight-bottom-24;
    const zoom=board.nodes.length||board.vaultMeta.strokes.length
      ?clamp(Math.min((stage.clientWidth-(compact?32:88))/b.w,usable/b.h),.035,1.45):1;
    camera={zoom,x:(stage.clientWidth-b.w*zoom)/2-b.x*zoom,y:24+(usable-b.h*zoom)/2-b.y*zoom};
    drawCamera();
  }

  function stopCamera() {
    cancelAnimationFrame(cameraFrame);
    cameraFrame=0;
    cameraTarget=null;
  }

  function zoomBy(factor,x,y,nextX=x,nextY=y) {
    stopCamera();
    const zoom=clamp(camera.zoom*factor,.035,4);
    camera.x=nextX-(x-camera.x)*zoom/camera.zoom;
    camera.y=nextY-(y-camera.y)*zoom/camera.zoom;
    camera.zoom=zoom;
    drawCamera();
  }

  function glide(vx,vy) {
    if (reducedMotion() || Math.hypot(vx,vy)<.32) return;
    stopCamera();
    let previous=performance.now();
    const animate=now=>{
      const elapsed=Math.min(32,now-previous);
      previous=now;
      camera.x+=vx*elapsed; camera.y+=vy*elapsed;
      const decay=Math.exp(-elapsed/112);
      vx*=decay; vy*=decay;
      drawCamera();
      if (Math.hypot(vx,vy)>.025) cameraFrame=requestAnimationFrame(animate);
    };
    cameraFrame=requestAnimationFrame(animate);
  }

  function jump(x,y,zoom=camera.zoom) {
    stopCamera();
    const start={...camera};
    const target={x:stage.clientWidth/2-x*zoom,y:stage.clientHeight/2-y*zoom,zoom};
    cameraTarget={x,y,zoom};
    const t0=performance.now();
    const animate=now=>{
      const progress=reducedMotion()?1:Math.min(1,(now-t0)/220);
      const t=1-(1-progress)**3;
      camera={x:start.x+(target.x-start.x)*t,y:start.y+(target.y-start.y)*t,zoom:start.zoom+(target.zoom-start.zoom)*t};
      drawCamera();
      if (progress<1) cameraFrame=requestAnimationFrame(animate);
      else cameraTarget=null;
    };
    cameraFrame=requestAnimationFrame(animate);
  }

  function redraw() {
    canvasBounds=bounds(board.nodes,board.vaultMeta.strokes);
    drawCards();
    drawEdges();
    drawInk();
    drawSelection();
    drawMini();
    stage.querySelector('.canvas-empty').hidden=!!(board.nodes.length||board.vaultMeta.strokes.length);
    container.dispatchEvent(new CustomEvent('canvas-data'));
  }

  function persist(next) {
    if (readOnly || !onChange(structuredClone(next))) return false;
    saved=structuredClone(next);
    return true;
  }

  function commit() {
    const previous=saved;
    if (!persist(board)) {
      board=structuredClone(saved);
      select();
      redraw();
      return false;
    }
    history.push(previous);
    if (history.length>40) history.shift();
    future.length=0;
    redraw();
    return true;
  }

  function restore(from,to) {
    const next=from.at(-1);
    if (!next) return;
    const previous=saved;
    if (!persist(next)) return;
    from.pop();
    to.push(previous);
    board=structuredClone(next);
    select();
    source=null;
    redraw();
  }

  function pointAt(event) {
    const rect=stage.getBoundingClientRect();
    return [(event.clientX-rect.left-camera.x)/camera.zoom,(event.clientY-rect.top-camera.y)/camera.zoom];
  }

  function center() {
    return {x:(stage.clientWidth/2-camera.x)/camera.zoom,y:(stage.clientHeight/2-camera.y)/camera.zoom,zoom:camera.zoom};
  }

  function setTool(value) {
    tool=value;
    source=null;
    if (tool!=='select') select();
    drawEdges();
    drawSelection();
  }

  function connectTo(id,port) {
    if (!source) { source={id,port}; drawSelection(); return; }
    if (source.id===id && (!source.port || !port || (source.port.side===port.side&&source.port.offset===port.offset))) {
      source=null; drawEdges(); drawSelection(); return;
    }
    const edge={id:crypto.randomUUID(),fromNode:source.id,toNode:id,toEnd:'arrow'};
    if (source.port) edge.fromSide=source.port.side;
    if (port) edge.toSide=port.side;
    if (source.port||port) edge.vaultMeta={fromOffset:source.port?.offset??.5,toOffset:port?.offset??.5};
    board.edges.push(edge);
    select();
    selectedEdge=edge.id;
    source=null;
    tool='select';
    commit();
  }

  function begin(event,kind,info={}) {
    event.preventDefault();
    stage.focus({preventScroll:true});
    stage.setPointerCapture(event.pointerId);
    motion={kind,pointer:event.pointerId,startX:event.clientX,startY:event.clientY,moved:false,...info};
    stage.classList.toggle('dragging',kind==='pan'||kind==='drag'||kind==='ink-drag');
  }

  function readPinch() {
    const [a,b]=touches.values();
    return {x:(a.x+b.x)/2,y:(a.y+b.y)/2,distance:Math.max(1,Math.hypot(a.x-b.x,a.y-b.y))};
  }

  function cardOverflow(target, axis) {
    for (let element=target; element && element!==stage; element=element.parentElement) {
      if (!element.matches('.node-body,.code-scroll,.query-table,.md table,.mermaid-block')) continue;
      if (axis==='x' ? element.scrollWidth>element.clientWidth+2 : element.scrollHeight>element.clientHeight+2) return element;
    }
  }

  function start(event) {
    if (event.button!==0 || event.target.closest('.canvas-float,.minimap')) return;
    stopCamera();
    blockClick=false;
    if (event.pointerType==='touch') {
      const rect=stage.getBoundingClientRect();
      touches.set(event.pointerId,{x:event.clientX-rect.left,y:event.clientY-rect.top});
      if (touches.size===2 && (!motion||motion.kind==='pan')) {
        stage.setPointerCapture(event.pointerId);
        pinch=readPinch();
        touchScroll=null;
        motion=null;
        blockClick=true;
        stage.classList.add('dragging');
        return;
      }
    }
    if (motion||pinch) return;
    const card=event.target.closest('.canvas-node');
    const id=card?.dataset.node;
    const node=board.nodes.find(item=>item.id===id);
    const edge=event.target.closest('.edge-hit')?.dataset.edge;
    const drawing=event.target.closest('.ink-hit')?.dataset.stroke;
    if (tool==='draw') {
      const points=[pointAt(event).map(Math.round)];
      begin(event,'draw',{stroke:{id:crypto.randomUUID(),color:inkColor,width:inkWidth,points}});
      return;
    }
    if (tool==='pan' || (!node&&!edge&&!drawing&&(readOnly||!event.shiftKey))) {
      if (tool==='select') { select(); drawEdges(); drawSelection(); }
      begin(event,'pan',{x:camera.x,y:camera.y,lastX:event.clientX,lastY:event.clientY,lastTime:event.timeStamp,vx:0,vy:0});
      return;
    }
    if (tool==='connect') {
      if (node) {
        blockClick=true; event.preventDefault();
        connectTo(id,event.shiftKey ? nearestPort(node,...pointAt(event)) : undefined);
      }
      return;
    }
    if (node && event.pointerType==='touch' && !event.target.closest('input,audio,video,iframe')) {
      const horizontal=cardOverflow(event.target,'x');
      const vertical=cardOverflow(event.target,'y');
      if (horizontal || vertical) {
        touchScroll={id:event.pointerId,x:event.clientX,y:event.clientY,horizontal,vertical,
          left:horizontal?.scrollLeft,top:vertical?.scrollTop,moved:false};
        return;
      }
    }
    if (readOnly) return;
    if (event.target.closest('a,button,summary,input,audio,video,iframe') && !event.shiftKey) return;
    if (edge) {
      select(); selectedEdge=edge; drawEdges(); drawSelection();
      return;
    }
    if (drawing) {
      select(); selectedStroke=drawing;
      const stroke=board.vaultMeta.strokes.find(item=>item.id===drawing);
      drawEdges(); drawSelection();
      begin(event,'ink-drag',{stroke,points:stroke.points});
      return;
    }
    if (!node) {
      begin(event,'box',{previous:new Set(selected)});
      return;
    }
    if (event.shiftKey) {
      event.preventDefault();
      selected.has(id)?selected.delete(id):selected.add(id);
      selectedEdge=''; selectedStroke='';
      drawEdges(); drawSelection();
      return;
    }
    if (!selected.has(id)) select([id]);
    drawEdges(); drawSelection();
    if (event.target.closest('.resize-node')) {
      begin(event,'resize',{node,width:node.width,height:node.height,card});
    } else if (event.target.closest('.node-head')) {
      const moving=expandedSelection(board.nodes,selected);
      const items=board.nodes.filter(item=>moving.has(item.id)).map(item=>({node:item,x:item.x,y:item.y,card:cardElements.get(item.id)}));
      begin(event,'drag',{items,anchor:node,x:node.x,y:node.y});
    }
  }

  function layoutFrame() {
    if (frame) return;
    frame=requestAnimationFrame(()=>{
      frame=0;
      canvasBounds=bounds(board.nodes,board.vaultMeta.strokes);
      drawEdges(); drawMini();
    });
  }

  function move(event) {
    if (touches.has(event.pointerId)) {
      const rect=stage.getBoundingClientRect();
      touches.set(event.pointerId,{x:event.clientX-rect.left,y:event.clientY-rect.top});
      if (pinch) {
        const next=readPinch();
        zoomBy(next.distance/pinch.distance,pinch.x,pinch.y,next.x,next.y);
        pinch=next;
        return;
      }
    }
    if (event.pointerId===touchScroll?.id) {
      const dx=event.clientX-touchScroll.x, dy=event.clientY-touchScroll.y;
      if (!touchScroll.moved) {
        if (Math.hypot(dx,dy)<7) return;
        stage.setPointerCapture(event.pointerId);
        touchScroll.moved=true;
        blockClick=true;
      }
      if (touchScroll.horizontal) touchScroll.horizontal.scrollLeft=touchScroll.left-dx/camera.zoom;
      if (touchScroll.vertical) touchScroll.vertical.scrollTop=touchScroll.top-dy/camera.zoom;
      return;
    }
    if (!motion || event.pointerId!==motion.pointer) {
      if (tool==='connect' && source) drawPending(event);
      return;
    }
    const dx=event.clientX-motion.startX, dy=event.clientY-motion.startY;
    if (!motion.moved && Math.hypot(dx,dy)<3) return;
    motion.moved=true;
    const snap=value=>Math.round(value/(board.vaultMeta.snap?step:1))*(board.vaultMeta.snap?step:1);
    switch (motion.kind) {
      case 'pan': {
        const dt=Math.max(1,event.timeStamp-motion.lastTime);
        motion.vx=clamp((event.clientX-motion.lastX)/dt,-2.7,2.7);
        motion.vy=clamp((event.clientY-motion.lastY)/dt,-2.7,2.7);
        motion.lastX=event.clientX; motion.lastY=event.clientY; motion.lastTime=event.timeStamp;
        camera.x=motion.x+dx; camera.y=motion.y+dy;
        drawCamera();
        return;
      }
      case 'box': {
        const rect=stage.getBoundingClientRect();
        const left=Math.min(event.clientX,motion.startX)-rect.left, top=Math.min(event.clientY,motion.startY)-rect.top;
        box.hidden=false;
        Object.assign(box.style,{left:`${left}px`,top:`${top}px`,width:`${Math.abs(dx)}px`,height:`${Math.abs(dy)}px`});
        const x1=(left-camera.x)/camera.zoom,y1=(top-camera.y)/camera.zoom;
        const x2=x1+Math.abs(dx)/camera.zoom,y2=y1+Math.abs(dy)/camera.zoom;
        selected=new Set(motion.previous);
        for (const node of board.nodes) {
          if (node.x<x2 && node.x+node.width>x1 && node.y<y2 && node.y+node.height>y1) selected.add(node.id);
        }
        selectedEdge=''; selectedStroke='';
        drawSelection(false);
        return;
      }
      case 'draw': {
        const {stroke}=motion;
        const point=pointAt(event).map(Math.round);
        const last=stroke.points.at(-1);
        if (stroke.points.length<6000 && Math.hypot(point[0]-last[0],point[1]-last[1])*camera.zoom>=2) stroke.points.push(point);
        const path=ink.querySelector('.ink-live');
        path.setAttribute('d',strokePath(stroke.points));
        path.setAttribute('stroke',stroke.color);
        path.setAttribute('stroke-width',stroke.width);
        return;
      }
      case 'ink-drag': {
        const {stroke,points}=motion;
        stroke.points=points.map(([x,y])=>[x+Math.round(dx/camera.zoom),y+Math.round(dy/camera.zoom)]);
        drawInk();
        return;
      }
      case 'resize': {
        const {node,card}=motion;
        node.width=Math.max(100,snap(motion.width+dx/camera.zoom));
        node.height=Math.max(65,snap(motion.height+dy/camera.zoom));
        card.style.width=`${node.width}px`; card.style.height=`${node.height}px`;
        break;
      }
      case 'drag': {
        const x=snap(motion.x+dx/camera.zoom)-motion.x;
        const y=snap(motion.y+dy/camera.zoom)-motion.y;
        for (const item of motion.items) {
          item.node.x=item.x+x; item.node.y=item.y+y;
          item.card.style.left=`${item.node.x}px`; item.card.style.top=`${item.node.y}px`;
        }
      }
    }
    layoutFrame();
  }

  function finish(event) {
    touches.delete(event.pointerId);
    if (touchScroll?.id===event.pointerId) touchScroll=null;
    if (pinch && touches.size<2) { pinch=null; stage.classList.remove('dragging'); }
    if (!motion || event.pointerId!==motion.pointer) return;
    const ended=motion;
    motion=null;
    stage.classList.remove('dragging');
    box.hidden=true;
    if (ended.kind==='box') { drawEdges(); drawSelection(); return; }
    if (ended.kind==='pan') {
      if (ended.moved && event.type==='pointerup' && event.timeStamp-ended.lastTime<65) glide(ended.vx,ended.vy);
      return;
    }
    if (event.type==='pointercancel') {
      board=structuredClone(saved);
      redraw();
      return;
    }
    if (ended.kind==='draw') {
      if (ended.stroke.points.length<2) {
        ink.querySelector('.ink-live').removeAttribute('d');
        return;
      }
      board.vaultMeta.strokes.push(ended.stroke);
    }
    if (ended.moved) commit();
  }

  function place(node,at) {
    const location=at||center();
    node.x=Math.round(location.x-node.width/2);
    node.y=Math.round(location.y-node.height/2);
    if (!at && node.type!=='group') {
      const gap=24;
      for (const other of board.nodes.filter(item=>item.type!=='group').sort((a,b)=>a.x-b.x)) {
        const overlaps=node.x<other.x+other.width+gap && node.x+node.width+gap>other.x
          && node.y<other.y+other.height+gap && node.y+node.height+gap>other.y;
        if (overlaps) node.x=other.x+other.width+gap;
      }
    }
    if (board.vaultMeta.snap) {
      node.x=Math.round(node.x/step)*step;
      node.y=Math.round(node.y/step)*step;
    }
    board.nodes.push(node);
    select([node.id]);
    tool='select'; source=null;
    const persisted=commit();
    if (persisted && camera.x+(node.x+node.width)*camera.zoom>stage.clientWidth-30) fit();
    return persisted;
  }

  const api={
    repaint:drawMini,
    view() { return cameraTarget??center(); },
    previewChoice(destination) {
      for(const [id,card] of cardElements) card.classList.toggle('branch-preview',id===destination);
      for(const path of edges.querySelectorAll('path[data-line-index]')) {
        const edge=board.edges[path.dataset.lineIndex];
        path.classList.toggle('route-preview',!!destination&&edge.fromNode===guidedNode&&edge.toNode===destination);
      }
    },
    showCard(id,view,lesson=null) {
      api.previewChoice(null);
      size={width:stage.clientWidth,height:stage.clientHeight};
      guidedView=lesson;
      guidedNode=id;
      if(lesson) stage.dataset.lessonView=lesson.layer;
      else delete stage.dataset.lessonView;
      drawSelection(false);
      drawEdges();
      if(view) {
        stopCamera();
        camera={zoom:view.zoom,x:stage.clientWidth/2-view.x*view.zoom,y:stage.clientHeight/2-view.y*view.zoom};
        drawCamera();
      } else if(id&&cardElements.has(id)) {
        const edge=board.edges.find(item=>item.id===lesson?.edge);
        const nearby=lesson?.focusCards??(lesson?.layer==='evidence'&&board.lesson?.evidenceCards.length
          ?board.lesson.evidenceCards:edge?[edge.fromNode,edge.toNode]:[]);
        const focus=new Set([id,...nearby]);
        const box=bounds(board.nodes.filter(item=>focus.has(item.id)));
        const zoom=clamp(Math.min((stage.clientWidth-48)/box.w,(stage.clientHeight-130)/box.h),.035,1.35);
        jump(box.x+box.w/2,box.y+box.h/2,zoom);
      } else fit();
    },
    cleanup() { handlers.abort(); observer.disconnect(); cancelAnimationFrame(frame); stopCamera(); },
    add:place,
    addNote(note,at) { place({id:crypto.randomUUID(),type:'file',file:notePath(note),width:270,height:190,color:'5'},at); },
    tool(value) { setTool(value===tool?'select':value); },
    ink(color,width) { if (validHex(color)) inkColor=color; inkWidth=clamp(Number(width)||3,1,36); },
    toggleSnap() { board.vaultMeta.snap=!board.vaultMeta.snap; commit(); },
    edit() {
      const node=selected.size===1 && board.nodes.find(item=>selected.has(item.id));
      const edge=board.edges.find(item=>item.id===selectedEdge);
      if (node) openNode(node,values=>{ Object.assign(node,values); return commit(); });
      if (edge) openEdge(edge,values=>{ Object.assign(edge,values); return commit(); });
    },
    delete() {
      if (!selected.size&&!selectedEdge&&!selectedStroke) return;
      board.edges=board.edges.filter(edge=>edge.id!==selectedEdge&&!selected.has(edge.fromNode)&&!selected.has(edge.toNode));
      board.nodes=board.nodes.filter(node=>!selected.has(node.id));
      board.vaultMeta.strokes=board.vaultMeta.strokes.filter(stroke=>stroke.id!==selectedStroke);
      select();
      commit();
    },
    duplicate() {
      if (selectedStroke) {
        const stroke=board.vaultMeta.strokes.find(item=>item.id===selectedStroke);
        const copy={...stroke,id:crypto.randomUUID(),points:stroke.points.map(([x,y])=>[x+32,y+32])};
        board.vaultMeta.strokes.push(copy);
        selectedStroke=copy.id;
        commit();
      } else if (selected.size) {
        const copied=cloneLayout(selectedLayout(board,selected),32,32);
        board.nodes.push(...copied.nodes); board.edges.push(...copied.edges);
        select(copied.nodes.map(node=>node.id));
        commit();
      }
    },
    selectedLayout() { return structuredClone(selectedLayout(board,selected)); },
    selectionSnapshot() {
      const layout=selectedLayout(board,selected);
      const strokes=board.vaultMeta.strokes.filter(item=>item.id===selectedStroke);
      return structuredClone({...layout,vaultMeta:{strokes}});
    },
    color(color) {
      for(const node of board.nodes) if(selected.has(node.id)) node.color=color;
      const edge=board.edges.find(item=>item.id===selectedEdge);
      if(edge) edge.color=color;
      return commit();
    },
    fitSelection() {
      const {nodes,vaultMeta}=api.selectionSnapshot();
      fit(bounds(nodes,vaultMeta.strokes));
    },
    groupSelection(label) {
      if(selected.size<2) return false;
      const b=bounds(selectedLayout(board,selected).nodes);
      const node={id:crypto.randomUUID(),type:'group',label,
        x:b.x-24,y:b.y-52,width:b.w+48,height:b.h+76};
      board.nodes.unshift(node);
      select([node.id]);
      return commit();
    },
    insert(layout) {
      const b=bounds(layout.nodes);
      const c=center();
      const copy=cloneLayout(layout,c.x-b.x-b.w/2,c.y-b.y-b.h/2);
      board.nodes.push(...copy.nodes); board.edges.push(...copy.edges);
      select(copy.nodes.map(node=>node.id));
      tool='select'; source=null;
      if (commit()) fit();
    },
    pins() { return board.vaultMeta.pins; },
    addPin(name) { board.vaultMeta.pins.push({id:crypto.randomUUID(),name,...center()}); return commit(); },
    deletePin(id) { board.vaultMeta.pins=board.vaultMeta.pins.filter(pin=>pin.id!==id); return commit(); },
    jumpPin(id) { const pin=board.vaultMeta.pins.find(item=>item.id===id); if (pin) jump(pin.x,pin.y,pin.zoom); },
    undo() { restore(history,future); },
    redo() { restore(future,history); }
  };

  on(stage,'pointerdown',start);
  on(stage,'pointermove',move);
  on(window,'pointerup',finish);
  on(window,'pointercancel',finish);
  on(stage,'pointerleave',()=>{ if (source) drawPending(); });
  on(stage,'wheel',event=>{
    if (tool==='select' && !event.ctrlKey && !event.metaKey &&
      (cardOverflow(event.target,'y') || cardOverflow(event.target,'x'))) return;
    event.preventDefault();
    const r=stage.getBoundingClientRect();
    zoomBy(Math.exp(clamp(-event.deltaY,-230,230)*.002),event.clientX-r.left,event.clientY-r.top);
  },{passive:false});
  on(stage,'click',event=>{
    const zoom=event.target.closest('[data-zoom]');
    if (zoom) zoomBy(zoom.dataset.zoom==='1'?1.2:1/1.2,stage.clientWidth/2,stage.clientHeight/2);
    if (event.target.closest('[data-fit]')) fit();
    if (blockClick || (event.target.closest('.canvas-node a') && (tool!=='select'||event.shiftKey))) event.preventDefault();
    blockClick=false;
  });
  on(stage,'dblclick',event=>{
    if(readOnly||tool!=='select'||event.target.closest('a,button,summary,input,audio,video,iframe,[data-card-scroll],.canvas-float,.minimap')) return;
    if(event.target.closest('.canvas-node,.edge-hit')) api.edit();
    else if(!event.target.closest('.ink-hit')) {
      const [x,y]=pointAt(event);
      openText?.(node=>place(node,{x,y}));
    }
  });
  on(stage,'keydown',event=>{
    if (event.target.closest('a,button,summary,input,audio,video,iframe') || event.target.matches('[data-card-scroll]')) return;
    const card=event.target.closest('.canvas-node');
    const edge=event.target.closest('.edge-hit')?.dataset.edge;
    const drawing=event.target.closest('.ink-hit')?.dataset.stroke;
    if (event.key==='Escape') { select(); setTool('select'); return; }
    if (!readOnly && ['Delete','Backspace'].includes(event.key)) {
      event.preventDefault();
      if (selected.size||selectedEdge||selectedStroke) api.delete();
      return;
    }
    if (!readOnly && ['Enter',' '].includes(event.key) && (card||edge||drawing)) {
      event.preventDefault();
      if (card && tool==='connect') { connectTo(card.dataset.node); return; }
      select(card?[card.dataset.node]:[]);
      selectedEdge=edge||''; selectedStroke=drawing||'';
      drawEdges(); drawSelection();
      if (!event.shiftKey && (card||edge)) api.edit();
      return;
    }
    if (['+','=','-'].includes(event.key)) {
      event.preventDefault();
      zoomBy(event.key==='-'?1/1.2:1.2,stage.clientWidth/2,stage.clientHeight/2);
      return;
    }
    const delta={ArrowLeft:[60,0],ArrowRight:[-60,0],ArrowUp:[0,60],ArrowDown:[0,-60]}[event.key];
    if (!delta) return;
    event.preventDefault();
    if (!readOnly && card && event.shiftKey) {
      const node=board.nodes.find(item=>item.id===card.dataset.node);
      const [dx,dy]=delta.map(amount=>-amount/60*(board.vaultMeta.snap?step:10));
      const moving=expandedSelection(board.nodes,new Set([node.id]));
      for (const item of board.nodes) if (moving.has(item.id)) { item.x+=dx; item.y+=dy; }
      if (commit()) cardElements.get(node.id)?.focus({preventScroll:true});
    } else { stopCamera(); camera.x+=delta[0]; camera.y+=delta[1]; drawCamera(); }
  });
  on(mini,'click',event=>{
    const r=mini.getBoundingClientRect(),m=miniTransform();
    jump((mini.width*(event.clientX-r.left)/r.width-m.x)/m.scale,(mini.height*(event.clientY-r.top)/r.height-m.y)/m.scale);
  });
  on(stage,'dragover',event=>{ if (!readOnly && event.dataTransfer.types.includes('application/x-vault-note')) { event.preventDefault(); event.dataTransfer.dropEffect='copy'; } });
  on(stage,'drop',event=>{
    if(readOnly) return;
    const id=event.dataTransfer.getData('application/x-vault-note');
    const note=notes.find(item=>item.id===id);
    if (note) {
      event.preventDefault();
      const [x,y]=pointAt(event);
      api.addNote(note,{x,y});
    }
  });

  let size={width:stage.clientWidth,height:stage.clientHeight};
  const observer=new ResizeObserver(()=>{
    const width=stage.clientWidth,height=stage.clientHeight;
    if(size.width===width&&size.height===height) return;
    if(guidedNode&&guidedView) {api.showCard(guidedNode,null,guidedView);return;}
    if(cameraTarget) {
      const {x,y,zoom}=cameraTarget;
      stopCamera();
      camera={zoom,x:width/2-x*zoom,y:height/2-y*zoom};
    } else {
      camera.x+=(width-size.width)/2;
      camera.y+=(height-size.height)/2;
    }
    size={width,height};
    drawCamera();
  });
  observer.observe(stage);
  redraw();
  fit();
  return api;
}
