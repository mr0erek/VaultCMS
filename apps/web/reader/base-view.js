import { basesView } from './obsidian-queries.js';
import { noteUrl } from './obsidian-paths.js';

// Use the same escaped, bounded query engine as Markdown and Canvas embeds.
// Search narrows the input before the view's filters, sorting and row limit.
export function renderRows(root,data,index,notes,query,link=noteUrl) {
  const needle=query.trim().toLowerCase();
  const filtered=needle?notes.filter(n=>[n.title,n.path,...n.tags].some(v=>v.toLowerCase().includes(needle))):notes;
  try {
    root.innerHTML=basesView({...data,views:[data.views[index]]},'',filtered,undefined,link);
  } catch {
    root.textContent='Check the view settings in the Base source.';
  }
  const count=root.querySelectorAll('tbody tr,li').length;
  const title=root.querySelector('h4');
  if(title) {
    const total=document.createElement('small');
    total.textContent=`${count} ${count===1?'record':'records'}`;
    title.append(total);
  }
}

export function mountBase(root,item,files,anchor) {
  // Cloud Base snapshots contain only the validated public JSON projection.
  let data;
  try { data=JSON.parse(item.text); } catch { /* An older view may be unavailable. */ }
  if(!Array.isArray(data?.views) || !data.views.length) {
    root.textContent='This Base has no supported views.';
    return;
  }
  const notes=[...files.values()].filter(f=>f.kind==='note'&&!f.item.unlisted).map(f=>f.item);
  const controls=document.createElement('div');
  controls.className='base-toolbar';
  const results=document.createElement('div');
  results.className='base-results';
  const select=(name,choices)=>{
    const field=document.createElement('select');
    field.setAttribute('aria-label',name);
    for(const [key,label] of choices) field.add(new Option(label,key));
    controls.append(field);
    return field;
  };
  const views=select('Base view',data.views.map((v,i)=>[i,v.name||`View ${i+1}`]));
  views.selectedIndex=Math.max(0,data.views.findIndex(v=>v.name===anchor));
  const layout=select('Result layout',[['table','Table'],['cards','Cards'],['list','List']]);
  const sort=select('Sort records',[['','View order'],['ASC','Name A–Z'],['DESC','Name Z–A']]);
  const search=document.createElement('input');
  search.type='search';
  search.placeholder='Search records';
  search.setAttribute('aria-label','Search records');
  controls.append(search);
  const view=()=>data.views[views.selectedIndex];
  function draw() {
    const selected={...view(),type:layout.value};
    if(sort.value) selected.sort=[{property:'file.name',direction:sort.value}];
    renderRows(results,{...data,views:[selected]},0,notes,search.value);
  }
  views.onchange=()=>{ layout.value=view().type; sort.value=''; draw(); };
  layout.onchange=sort.onchange=search.oninput=draw;
  root.replaceChildren(controls,results);
  views.onchange();
}
