import {mediaPath,treeIndex,leaf,parentOf} from './vault-paths.js';
import {fileHref} from './obsidian-paths.js';
import {publishedAssetUrl} from './endpoint.js';

let rank=new Map();
export function setOrder(site){
  const paths=[...site.notes,...site.resources??[]].filter(f=>!f.unlisted).map(f=>f.path)
    .concat((site.media??[]).filter(f=>!f.unlisted).map(mediaPath));
  rank=new Map(treeIndex(paths,[],site.order).flat.map((p,i)=>[p,i]));
}
export const comparePaths=(a,b)=>(rank.get(a)??Infinity)-(rank.get(b)??Infinity)||a.localeCompare(b,'en',{numeric:true});

export function readingTools(root,note){
  if(!note||note.unlisted)return;
  const article=root.querySelector('.reader .md');
  if(!article)return;
  const byline=root.querySelector('.shelf-byline span');
  if(byline && parentOf(note.path)){
    byline.replaceChildren();
    let path='';
    for(const part of parentOf(note.path).split('/')){
      if(path)byline.append(' / ');
      path=path?path+'/'+part:part;
      const link=document.createElement('a');
      link.href=fileHref(path);
      link.textContent=part;
      byline.append(link);
    }
  }
  const bar=document.createElement('progress');
  bar.className='read-progress';
  bar.setAttribute('aria-label','Reading progress');
  article.before(bar);
  function update(){
    const rect=article.getBoundingClientRect();
    bar.value=Math.max(0,Math.min(1,(innerHeight-rect.top)/Math.max(rect.height,1)));
  }
  const resize=new ResizeObserver(update);
  resize.observe(article);
  window.addEventListener('scroll',update,{passive:true});
  return ()=>{resize.disconnect();window.removeEventListener('scroll',update);};
}

export function fullscreenBoard(panel){
  const button=document.createElement('button');
  button.className='btn board-expand';
  const sync=()=>{
    const full=document.fullscreenElement===panel||panel.classList.contains('expanded-board');
    button.textContent=full?'Exit full screen':'Full screen';
    button.setAttribute('aria-pressed',String(full));
    if(!panel.classList.contains('is-guided'))requestAnimationFrame(()=>panel.querySelector('[data-fit]')?.click());
  };
  button.onclick=async()=>{
    if(document.fullscreenElement===panel)return document.exitFullscreen();
    if(!panel.classList.contains('expanded-board')&&document.fullscreenEnabled){
      try{await panel.requestFullscreen();return;}catch{/* Embedded previews may restrict fullscreen. */}
    }
    panel.classList.toggle('expanded-board');sync();
  };
  const escape=e=>{
    if(e.key==='Escape'&&panel.classList.contains('expanded-board')){
      panel.classList.remove('expanded-board');sync();
    }
  };
  button.textContent='Full screen';
  panel.querySelector('.canvas-head .button-row').prepend(button);
  document.addEventListener('fullscreenchange',sync);
  document.addEventListener('keydown',escape);
  return ()=>{
    document.removeEventListener('fullscreenchange',sync);
    document.removeEventListener('keydown',escape);
  };
}

function imageEntry(file){
  return file?.kind==='attachment' && !file.item.unlisted && /\.(png|jpg|jpeg|gif|webp)$/i.test(file.path)
    && publishedAssetUrl(file.item.url);
}
export function lightbox(files,selected){
  const images=[...files.values()].filter(imageEntry).sort((a,b)=>comparePaths(a.path,b.path));
  let index=images.indexOf(selected);
  if(index<0)return;
  const dialog=document.createElement('dialog');
  dialog.className='photo-view';
  dialog.setAttribute('aria-label','Image viewer');
  const picture=new Image(),caption=document.createElement('strong'),tools=document.createElement('div');
  caption.setAttribute('aria-live','polite');
  function show(i){
    index=(i+images.length)%images.length;
    const file=images[index];
    picture.src=imageEntry(file);
    picture.alt=leaf(file.path);
    picture.classList.remove('actual-size');
    caption.textContent=`${index+1} / ${images.length} · ${file.path}`;
  }
  const zoom=()=>picture.classList.toggle('actual-size');
  picture.onclick=zoom;
  for(const [title,action] of [['Previous',()=>show(index-1)],['Next',()=>show(index+1)],['Zoom',zoom],['Close',()=>dialog.close()]]){
    if(images.length===1&&['Previous','Next'].includes(title))continue;
    const b=document.createElement('button');
    b.className='btn';b.textContent=title;b.onclick=action;tools.append(b);
  }
  dialog.onkeydown=e=>{
    if(e.key==='ArrowLeft'||e.key==='ArrowRight'){e.stopPropagation();show(index+(e.key==='ArrowLeft'?-1:1));}
  };
  const frame=document.createElement('div');
  frame.append(picture);
  dialog.append(caption,frame,tools);
  dialog.onclose=()=>dialog.remove();
  document.body.append(dialog);
  show(index);
  dialog.showModal();
}
export function fileViews(results,paths,files){
  let gallery=false;
  const items=results.querySelector('.file-items');
  if(!items)return;
  const images=paths.map(p=>files.get(p)).filter(imageEntry);
  if(!images.length)return;
  const grid=document.createElement('div');
  grid.className='photo-grid';
  const toggle=document.createElement('button');
  toggle.className='btn';
  function draw(){
    toggle.textContent=gallery?'List view':`Gallery · ${images.length}`;
    items.hidden=gallery;
    grid.hidden=!gallery;
    if(!gallery||grid.childElementCount)return;
    for(const file of images){
      const button=document.createElement('button'),img=new Image();
      img.loading='lazy';img.alt='';img.src=imageEntry(file);
      button.title=file.path;
      button.append(img,leaf(file.path));
      button.onclick=()=>lightbox(files,file);
      grid.append(button);
    }
  }
  toggle.onclick=()=>{gallery=!gallery;draw();};
  results.querySelector('.file-list-head').append(toggle);
  results.append(grid);
  draw();
}
