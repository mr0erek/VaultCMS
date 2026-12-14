import {esc} from './text.js';
import {icon} from './icons.js';
import {externalUrl} from './site-profile.js';

const link=value=>/^#(?:portfolio|notes|canvas|graph|tags|files|projects|bookmarks|writeups|about)(?:\/[^\s]*)?$/.test(value)?value:externalUrl(value);
const expanded=new Set();
const keyFor=(node,key)=>node.href||key+'-'+node.label;

export function siteMenu(nodes,current,count) {
  function draw(node,key,depth=0) {
    if(!node||depth>32)return '';
    if(node.divider)return '<hr class="site-rule">';
    const title=esc(node.label||'');
    const id=keyFor(node,key);
    if(node.items)return '<section class="nav-group"><div class="nav-caption">'+title+'</div>'+
      node.items.map((item,i)=>draw(item,key+'-'+i,depth+1)).join('')+'</section>';
    const href=link(node.href);
    if(!href)return '';
    const selected=current===href;
    const extra=href==='#bookmarks'?'<small data-saved-count>'+ (count||'') +'</small>':'';
    const attr=href.startsWith('#')?'':' target="_blank" rel="noopener noreferrer"';
    const anchor='<a class="nav-link" title="'+title+'" href="'+esc(href)+'"'+attr+(selected?' aria-current="page"':'')+'>'+
      icon(node.icon||'file',depth?17:19)+'<span>'+title+'</span>'+extra+'</a>';
    if(!node.children?.length)return anchor;
    const active=(n)=>n.href===current||n.children?.some(active);
    const open=expanded.has(id)||node.children.some(active);
    // Render the contents of large collapsed branches only when expanded.
    return '<div class="site-folder">'+anchor+'<details data-tree-key="'+esc(id)+'" '+(open?'open':'')+'>'+
      '<summary aria-label="Toggle '+title+'">'+icon('chevron',14)+'</summary><div class="site-branch">'+
      (open?node.children.map((child,i)=>draw(child,key+'-'+i,depth+1)).join(''):'')+'</div></details></div>';
  }
  const fragments=nodes.map((item,i)=>draw(item,String(i))).join('');
  return '<div class="site-menu">'+fragments+'</div>';
}
export function bindMenu(root,layout,current,count) {
  const container=root.querySelector('.site-menu');
  if(!container)return;
  const lookup=new Map();
  const collect=nodes=>nodes.forEach(item=>{
    if(item.items)collect(item.items);
    if(item.children){lookup.set(item.href,item.children);collect(item.children);}
  });
  collect(layout.nav);
  container.addEventListener('toggle',event=>{
    const box=event.target,id=box.dataset.treeKey;
    if(!id)return;
    if(!box.open){expanded.delete(id);return;}
    expanded.add(id);
    if(box.lastElementChild.childElementCount)return;
    const template=document.createElement('template');
    template.innerHTML=siteMenu(lookup.get(id)||[],current,count);
    box.lastElementChild.append(...template.content.firstElementChild.childNodes);
  },true);
}
export function folderCards(block) {
  const title=block.label||'Browse folders';
  const rows=block.items.map(item=>'<a href="'+esc(link(item.href))+'">'+icon(item.icon,18)+
    '<span>'+esc(item.label)+'</span>'+icon('chevron',15)+'</a>').join('');
  return '<section class="panel folder-cards"><div class="panel-head"><h2>'+icon('folderOpen',19)+esc(title)+
    '</h2><a class="text-link" href="'+esc(link(block.href||'#files'))+'">View all</a></div><div class="site-cards">'+rows+'</div></section>';
}
export function inlineLinks(list) {
  return (list||[]).map(item=>{
    const href=link(item.href);
    return href?'<a href="'+esc(href)+'" title="'+esc(item.label)+'"'+(href.startsWith('#')?'':' rel="noopener noreferrer" target="_blank"')+'>'+esc(item.label)+'</a>':'';
  }).join('');
}
export function actionBlock(block) {
  if(block.kind==='search')return '<button type="button" class="panel site-search" data-action="search">'+icon('search',20)+esc(block.label||'Search this vault')+'<kbd>/</kbd></button>';
  const href=externalUrl(block.href);
  return href?'<div><a class="btn primary" rel="noopener noreferrer" href="'+esc(href)+'">'+esc(block.label||'Open link')+icon('link',16)+'</a></div>':'';
}
export function listed(full) {
  const result={...full};
  for(const key of ['notes','boards','assets','bases'])result[key]=(full[key]||[]).filter(item=>!item.unlisted);
  const visible=new Set(result.notes.map(note=>note.id));
  result.graphRelations=(full.graphRelations||[]).filter(r=>visible.has(r.source)&&visible.has(r.target));
  return result;
}
