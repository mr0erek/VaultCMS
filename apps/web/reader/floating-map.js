// Inputs are the visible note set and its resolved outgoing links. Rebuild
// the index from those IDs only, including for intermediate path steps.
export function mapIndex(notes) {
  const index=new Map(notes.map(n=>[n.id,{...n,neighbors:new Set(),out:new Set()}]));
  for(const item of index.values()) for(const id of item.targets) {
    if(item.id===id||!index.has(id)) continue;
    item.out.add(id);item.neighbors.add(id);index.get(id).neighbors.add(item.id);
  }
  return index;
}
export function shortest(index,root,target) {
  if(!index.has(root)||!index.has(target))return [];
  const prev=new Map([[root,null]]),queue=[root];
  for(const id of queue) {
    if(id===target) {
      const path=[];
      for(let at=id;at;at=prev.get(at)) path.unshift(at);
      return path;
    }
    for(const next of index.get(id)?.neighbors??[]) if(!prev.has(next)) {
      prev.set(next,id);queue.push(next);
    }
  }
  return [];
}
const tag=(name,text,cls)=>{
  const el=document.createElement(name);
  if(text)el.textContent=text;
  if(cls)el.className=cls;
  return el;
};
function control(text,label,click) {
  const el=tag('button',text);
  el.type='button';el.title=label;el.setAttribute('aria-label',label);el.onclick=click;
  return el;
}
function shape(parent,name,attrs,text) {
  const el=document.createElementNS('http://www.w3.org/2000/svg',name);
  for(const [k,v] of Object.entries(attrs)) el.setAttribute(k,v);
  if(text) el.textContent=text;
  parent.append(el);return el;
}
export function mountMap(root,notes,current,open,state,options={}) {
  const index=mapIndex(notes);
  if(!index.has(current)) return;
  const trail=state.trail=(state.trail??[]).filter(id=>index.has(id));
  if(!index.has(state.origin)) state.origin=current;
  if(trail.at(-1)!==current) {trail.push(current);if(trail.length>20)trail.shift();}
  const positions=state.positions??=new Map();
  function go(id,restore=false) {
    if(id===current) return;
    positions.set(current,options.scroll?.()??window.scrollY);
    const before=positions.get(id);
    if(open(id)===false || !restore || before===undefined)return;
    requestAnimationFrame(()=>requestAnimationFrame(()=>{
      if(options.restore)options.restore(before);
      else window.scrollTo({top:before,behavior:'instant'});
    }));
  }
  if(!index.has(state.pin)) state.pin='';
  state.depth??=options.depth??1;
  state.left??=options.left??false;
  state.visible??=options.expanded??false;
  const panel=tag('aside',null,'vault-map');
  panel.setAttribute('aria-label','Floating knowledge graph');
  const launch=control('◎  Map','Open floating graph',()=>{state.visible=true;display();search.focus();});
  const body=tag('section'),bar=tag('header'),head=tag('strong','Knowledge map');
  const filters=tag('div',null,'map-row'),search=tag('input'),depth=tag('select');
  search.type='search';search.placeholder='Find a connection…';search.setAttribute('aria-label','Find a connection');
  depth.setAttribute('aria-label','Graph depth');
  for(let i=1;i<=3;i++) depth.add(new Option(`${i} hop${i===1?'':'s'}`,String(i)));
  depth.value=String(state.depth);
  const results=tag('div',null,'map-results'),view=tag('div',null,'map-view'),desc=tag('div',null,'map-info');
  const actions=tag('div',null,'map-row'),history=tag('details');
  history.append(tag('summary','Reading trail'));
  for(const id of trail) history.append(control(index.get(id).title,index.get(id).path,()=>go(id,true)));
  const graph=shape(view,'svg',{viewBox:'-180 -125 360 250',role:'group','aria-label':'Note connections'});
  let focus=state.pin||'',zoom=1,x=0,y=0;
  function position() {
    graph.setAttribute('viewBox',`${x-180/zoom} ${y-125/zoom} ${360/zoom} ${250/zoom}`);
  }
  function place() {
    panel.style.left=panel.style.top=panel.style.right=panel.style.bottom='';
    if(state.position && state.visible && !state.full && innerWidth>700) {
      const {width,height}=panel.getBoundingClientRect();
      panel.style.left=Math.max(0,Math.min(innerWidth-width,state.position.x))+'px';
      panel.style.top=Math.max(0,Math.min(innerHeight-height,state.position.y))+'px';
      panel.style.right=panel.style.bottom='auto';
    }
  }
  function display() {
    panel.dataset.left=String(state.left);
    panel.dataset.full=String(!!state.full);
    panel.dataset.open=String(state.visible);
    launch.hidden=state.visible;body.hidden=!state.visible;
    if(state.visible) draw();
    place();
  }
  function close(){state.visible=false;display();launch.focus();}
  bar.append(head,control('⇆','Switch dock side',()=>{state.left=!state.left;state.position=null;display();}),
    control('⛶','Toggle expanded graph',()=>{state.full=!state.full;display();}),control('−','Minimize graph',close));
  function drag(el,move) {
    el.onpointerdown=e=>{
      if(e.button!==0||e.target.closest('button,[role="button"]'))return;
      el.setPointerCapture(e.pointerId);
      let a=e.clientX,b=e.clientY;
      el.onpointermove=event=>{
        if(!el.hasPointerCapture(event.pointerId))return;
        move(event.clientX-a,event.clientY-b);a=event.clientX;b=event.clientY;
      };
    };
  }
  drag(head,(dx,dy)=>{
    if(innerWidth<=700||state.full)return;
    const box=panel.getBoundingClientRect();
    state.position={x:box.x+dx,y:box.y+dy};place();
  });
  drag(graph,(dx,dy)=>{const scale=graph.getScreenCTM()?.a||1;x-=dx/scale;y-=dy/scale;position();});
  function choose(id) {
    focus=id;results.replaceChildren();search.value='';draw();
    if(!id) search.focus();
    else desc.querySelector('.map-row button')?.focus({preventScroll:true});
  }
  search.onkeydown=e=>{
    if(e.key==='Enter'||e.key==='ArrowDown') {
      const first=results.querySelector('button');
      if(!first||e.isComposing)return;
      e.preventDefault();
      if(e.key==='Enter')first.click();
      else first.focus();
    }
  };
  search.oninput=()=>{
    results.replaceChildren();
    const term=search.value.trim().toLowerCase();
    if(!term){focus=state.pin||'';draw();return;}
    for(const n of index.values()) if(n.id!==current && (n.title+' '+n.path).toLowerCase().includes(term)) {
      results.append(control(n.path,n.path,()=>choose(n.id)));
      if(results.childElementCount===12)break;
    }
    if(!results.childElementCount) results.textContent='No matching notes';
  };
  depth.onchange=()=>{state.depth=Number(depth.value);draw();};
  actions.append(control('−','Zoom graph out',()=>{zoom=Math.max(.6,zoom/1.25);position();}),
    control('Fit','Fit graph',()=>{zoom=1;x=y=0;position();}),
    control('+','Zoom graph in',()=>{zoom=Math.min(5,zoom*1.25);position();}),
    control('Origin','Return to first note',()=>go(state.origin,true)));
  function draw() {
    graph.replaceChildren();desc.replaceChildren();
    const path=focus?shortest(index,current,focus):[];
    const shown=new Map([[current,0]]);
    for(const [id,level] of shown) {
      if(level>=state.depth)continue;
      for(const next of index.get(id).neighbors) if(!shown.has(next)) shown.set(next,level+1);
    }
    const ids=[...new Set([current,...path,...shown.keys()])].slice(0,24);
    const points=new Map([[current,[0,0]]]);
    for(let i=1;i<ids.length;i++) {
      // A three-note chain needs a bend so the second link misses the origin.
      const angle=ids.length===3 ? (i===1?-.75:.75) : (i-1)*2*Math.PI/(ids.length-1)-Math.PI/2;
      points.set(ids[i],[Math.cos(angle)*124,Math.sin(angle)*88]);
    }
    for(const [id,[a,b]] of points) for(const next of index.get(id).out) {
      if(!points.has(next))continue;
      const [c,d]=points.get(next);
      const lit=path.includes(id)&&path.includes(next)&&Math.abs(path.indexOf(id)-path.indexOf(next))===1;
      const line={x1:a,y1:b,x2:c,y2:d,class:lit?'lit':''};
      // Opposite points on an even ring would otherwise imply a link to the center.
      if(id!==current&&next!==current&&Math.hypot(a+c,b+d)<1) {
        shape(graph,'path',{d:`M${a},${b} Q${-b*.7},${a*.7} ${c},${d}`,class:'map-curve '+line.class});
      } else shape(graph,'line',line);
    }
    for(const [id,[a,b]] of points) {
      const n=index.get(id);
      const g=shape(graph,'g',{transform:`translate(${a},${b})`,role:'button',tabindex:0,'aria-label':n.path,
        class:id===current?'origin':path.includes(id)?'lit':''});
      shape(g,'title',{},n.path);
      shape(g,'circle',{r:15,fill:'transparent'});
      shape(g,'circle',{r:id===current?10:7});
      if(ids.length<=10||id===current||path.includes(id))shape(g,'text',{x:a>90?-16:a< -90?16:0,y:25,'text-anchor':'middle'},n.title.length>14?n.title.slice(0,13)+'…':n.title);
      g.onclick=()=>choose(id);
      g.onkeydown=e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();choose(id);}};
    }
    if(focus) {
      const n=index.get(focus);
      desc.append(tag('strong',n.path));
      if(!path.length)desc.append(tag('small','No link path found.'));
      else if(path.length>1) {
        desc.append(tag('small',`${path.length-1} link${path.length===2?'':'s'} · shortest connection`));
        const steps=tag('div',null,'map-steps');
        for(const [i,id] of path.entries()) {
          if(i)steps.append(index.get(path[i-1]).out.has(id)?' → ':' ← ');
          steps.append(control(index.get(id).title,index.get(id).path,()=>go(id)));
        }
        desc.append(steps);
      }
      const buttons=tag('div',null,'map-row');
      const pin=control('','Toggle pinned note',()=>{
        state.pin=state.pin===focus?'':focus;
        showPin();
      });
      function showPin(){
        pin.textContent=state.pin===focus?'Unpin':'Pin';
        pin.setAttribute('aria-pressed',String(state.pin===focus));
      }
      showPin();
      buttons.append(control('Open','Open selected note',()=>go(focus)),pin,
        control('Clear','Clear focus',()=>choose('')));
      desc.append(buttons);
    } else desc.append(tag('small',shown.size===1?'No linked notes yet. Search for another note.':
      `${ids.length} of ${shown.size} notes · Select a dot to see how it connects.`));
    if(options.gaps) {
      const gaps=[...index.values()].filter(item=>!item.neighbors.size);
      const details=tag('details');details.append(tag('summary',`Unlinked notes (${gaps.length})`));
      for(const n of gaps)details.append(control(n.path,n.path,()=>go(n.id)));
      desc.append(details);
    }
    if(options.boards?.length) desc.append(tag('small','Referenced by: '+options.boards.join(', ')));
  }
  filters.append(search,depth);
  body.append(bar,filters,results,view,actions,desc,history);
  panel.append(launch,body);
  panel.onkeydown=e=>{if(e.key==='Escape'){e.stopPropagation();close();}};
  root.append(panel);display();
  const resize=new ResizeObserver(place);
  resize.observe(body);
  window.addEventListener('resize',place);
  return ()=>{resize.disconnect();window.removeEventListener('resize',place);panel.remove();};
}
