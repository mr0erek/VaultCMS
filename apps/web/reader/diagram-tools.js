// Export pixels only. Never reattach Mermaid's author-controlled CSS or links.
async function download(svg) {
  const clone=svg.cloneNode(true);
  const props=['fill','stroke','stroke-width','stroke-dasharray','stroke-linecap','font-family','font-size',
    'font-weight','text-anchor','opacity','rx','ry','letter-spacing','fill-opacity','stroke-opacity'];
  const nodes=clone.querySelectorAll('*');
  svg.querySelectorAll('*').forEach((node,i)=>{
    const style=getComputedStyle(node);
    for(const key of props) {
      const value=style.getPropertyValue(key);
      if(value && !value.includes('url(')) nodes[i].style.setProperty(key,value);
    }
  });
  const {width,height}=svg.viewBox.baseVal;
  const scale=Math.min(2,4096/width,4096/height);
  const canvas=document.createElement('canvas');
  canvas.width=Math.max(1,Math.round(width*scale));
  canvas.height=Math.max(1,Math.round(height*scale));
  clone.removeAttribute('style');
  clone.setAttribute('width',canvas.width);
  clone.setAttribute('height',canvas.height);
  const picture=new Image();
  // The production reader allows data images and disallows blob images.
  picture.src='data:image/svg+xml;charset=utf-8,'+encodeURIComponent(new XMLSerializer().serializeToString(clone));
  await picture.decode();
  const ctx=canvas.getContext('2d');
  ctx.fillStyle=getComputedStyle(svg).getPropertyValue('--theme-bg').trim();
  ctx.fillRect(0,0,canvas.width,canvas.height);
  ctx.drawImage(picture,0,0);
  const blob=await new Promise(resolve=>canvas.toBlob(resolve));
  const link=document.createElement('a');
  link.download='diagram.png';
  link.href=URL.createObjectURL(blob);
  link.click();
  setTimeout(()=>URL.revokeObjectURL(link.href),30000);
}

export function enhanceDiagram(block,variants) {
  if(!block.parentNode) return;
  for(const svg of variants) {
    const width=svg.viewBox.baseVal.width;
    if(width>0 && Number.isFinite(width)) svg.style.setProperty('--natural',`${width}px`);
    // The sanitized SVG no longer has the sequence number's background marker.
    for(const n of svg.querySelectorAll('text.sequenceNumber')) {
      const dot=document.createElementNS(svg.namespaceURI,'circle');
      dot.setAttribute('cx',n.getAttribute('x'));
      dot.setAttribute('cy',Number(n.getAttribute('y'))-4);
      dot.setAttribute('r',n.textContent.length>2?12:9);
      dot.setAttribute('class','step-dot');
      n.before(dot);
    }
  }
  const frame=document.createElement('section');
  const dialog=document.createElement('dialog');
  const tools=document.createElement('div');
  frame.className='diagram-frame';
  dialog.className='diagram-focus';
  dialog.setAttribute('aria-label','Diagram viewer');
  tools.className='diagram-tools';
  const label=document.createElement('strong');
  label.textContent=variants[0].getAttribute('aria-roledescription')?.startsWith('sequence')?'Sequence':'Diagram';
  tools.append(label);
  const button=(caption,title,act)=>{
    const b=document.createElement('button');
    b.type='button';
    b.textContent=caption;
    b.title=title;
    b.setAttribute('aria-label',title);
    b.onclick=act;
    tools.append(b);
    return b;
  };
  let zoom=100;
  const resize=value=>{
    zoom=Math.max(1,Math.min(value,300));
    block.style.setProperty('--scale',zoom/100);
    reset.textContent=`${zoom}%`;
    minus.disabled=zoom<=25;
    plus.disabled=zoom>=300;
    if(value===100) block.scrollTo(0,0);
  };
  const minus=button('−','Zoom out',()=>resize(zoom-25));
  const reset=button('100%','Reset zoom',()=>resize(100));
  const plus=button('+','Zoom in',()=>resize(zoom+25));
  button('Fit','Fit diagram to width',()=>{
    const svg=variants.find(s=>s.getClientRects().length);
    if(svg) resize(Math.min(100,Math.floor(zoom*block.clientWidth/svg.getBoundingClientRect().width)));
  });
  const save=button('PNG','Download diagram as PNG',async()=>{
    save.disabled=true;
    try { await download(variants.find(svg=>svg.getClientRects().length)); save.textContent='PNG'; }
    catch { save.textContent='Retry'; }
    finally { save.disabled=false; }
  });
  const expand=button('Expand','Fullscreen diagram',()=>{
    if(dialog.open) return dialog.close();
    dialog.append(tools,block);
    expand.textContent='Close';
    expand.setAttribute('aria-label',expand.title='Close diagram');
    dialog.showModal();
    expand.focus();
  });
  dialog.onclose=()=>{
    frame.prepend(tools,block);
    expand.textContent='Expand';
    expand.setAttribute('aria-label',expand.title='Fullscreen diagram');
    expand.focus({preventScroll:true});
  };
  dialog.onkeydown=e=>e.stopPropagation();
  block.tabIndex=0;
  block.setAttribute('aria-label','Scrollable diagram');
  block.replaceWith(frame);
  frame.append(tools,block,dialog);
}
