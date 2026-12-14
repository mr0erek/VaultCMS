import { icon } from './icons.js';
import { esc, noteDisplayTitle, notePath, noteUrl } from './markdown.js';

function noteTree(notes, current, expanded=false) {
  if (!notes.length) return '<p class="empty">No matching notes.</p>';
  const order = (a,b) => a.localeCompare(b,undefined,{numeric:true});
  const root = {folders:new Map(),notes:[]};
  const currentFolders = notePath(current??{folder:'',title:''}).split('/').slice(0,-1);

  for (const note of notes) {
    const path = notePath(note).split('/').slice(0,-1);
    let branch=root;
    for (const part of path) {
      if (!branch.folders.has(part)) branch.folders.set(part,{folders:new Map(),notes:[]});
      branch=branch.folders.get(part);
    }
    branch.notes.push(note);
  }

  function items(branch, depth, active, parent = '') {
    const files = branch.notes.toSorted((a,b)=>order(noteDisplayTitle(a),noteDisplayTitle(b))).map(note=>
      `<li><a class="library-note" href="${noteUrl(note)}" ${current?.id===note.id?'aria-current="page"':''}>
        ${icon('file',15)}<span>${esc(noteDisplayTitle(note))}</span></a></li>`).join('');
    const folders = [...branch.folders].sort(([a],[b])=>order(a,b)).map(([name,child])=>{
      const containsCurrent=active&&currentFolders[depth]===name;
      const folder=parent?parent+'/'+name:name;
      return `<li><details data-folder="${esc(folder)}" ${expanded||containsCurrent?'open':''}>
        <summary>${icon('folder',15)}<span>${esc(name)}</span>${icon('down',13)}</summary>
        <ul>${items(child,depth+1,containsCurrent,folder)}</ul>
      </details></li>`;
    }).join('');
    return folders+files;
  }
  return `<ul class="reader-tree">${items(root,0,true)}</ul>`;
}

function updateExplorer(root, notes, current, value, openFolders) {
  const input=root.querySelector('input');
  const tree=root.querySelector('[data-note-tree]');
  input.value=value;
  const query=value.trim().toLowerCase().replace(/^#/,'');
  const matches=query?notes.filter(note=>
    [noteDisplayTitle(note),notePath(note),...note.tags,...(note.aliases??[])].some(text=>text.toLowerCase().includes(query))
  ):notes;
  tree.innerHTML=noteTree(matches,current,!!query);
  if(openFolders){
    const open=new Set(openFolders);
    for(const folder of tree.querySelectorAll('details[data-folder]')) folder.open=open.has(folder.dataset.folder);
  }
}

export function noteExplorer(notes, current) {
  return `<div class="reader-explorer">
    <input class="filter" type="search" placeholder="Filter notes" aria-label="Filter notes">
    <div data-note-tree>${noteTree(notes,current)}</div>
    <a class="reader-all-files" href="#files">${icon('folder',15)} Browse vault files</a>
  </div>`;
}

const openInTree = root => [...root.querySelectorAll('details[data-folder][open]')].map(el=>el.dataset.folder);
export function setupNoteExplorer(root, notes, current, previous) {
  const input=root.querySelector('input');
  let unfiltered=previous?.unfiltered??openInTree(root);
  if(previous) updateExplorer(root,notes,current,previous.filter,previous.folders);
  input.addEventListener('input',()=>{
    if(root.dataset.filtering!=='true') unfiltered=openInTree(root);
    root.dataset.filtering=String(Boolean(input.value));
    updateExplorer(root,notes,current,input.value,input.value?null:unfiltered);
  });
  root.dataset.filtering=String(Boolean(input.value));
  return ()=>({filter:input.value,folders:openInTree(root),unfiltered:input.value?unfiltered:openInTree(root)});
}

const tabs = [['outline','Outline'],['backlinks','Backlinks'],['evidence','Evidence']];

export function noteContext(note, markdown, backlinks, id, selected) {
  const sectionLinks=markdown.headings.map(item=>
    `<li data-level="${item.depth}"><a href="${noteUrl(note,item.id)}">${esc(item.title)}</a></li>`).join('');
  const incoming=backlinks.map(other=>
    `<li><a href="${noteUrl(other)}">${esc(noteDisplayTitle(other))}</a></li>`).join('');
  const evidence=markdown.assetRefs.map(({path,href,page,label})=>{
    const name=path.split('/').at(-1);
    const title=label && !/^page=\d+$/i.test(label) ? label : name;
    return `<li><a href="${href}">${icon(/\.pdf$/i.test(path)?'file':'link',15)}<span>${esc(title)}
      ${page?`<span class="evidence-page"> · Page ${esc(page.split('=')[1])}</span>`:''}<small>${esc(path)}</small></span></a></li>`;
  }).join('');
  const content={
    outline:`<ul class="reader-context-list">${sectionLinks}</ul>
      ${sectionLinks?'':'<p>No headings in this note.</p>'}
      <a class="btn note-local-graph" href="#graph/${encodeURIComponent(note.id)}">${icon('graph',15)} Local graph</a>`,
    backlinks:incoming?`<ul class="reader-context-list">${incoming}</ul>`:'<p>No incoming links.</p>',
    evidence:evidence?`<ul class="reader-context-list reader-evidence">${evidence}</ul>`:'<p>No attachments are linked in this note.</p>'
  };
  return `<div class="reader-context">
    <div class="reader-context-tabs" role="tablist" aria-label="Note details">
      ${tabs.map(([key,label])=>`<button type="button" role="tab" id="${id}-${key}-tab" aria-controls="${id}-${key}" aria-selected="${key===selected}" tabindex="${key===selected?0:-1}" data-tab="${key}">${label}</button>`).join('')}
    </div>
    ${tabs.map(([key])=>`<div class="reader-context-content" role="tabpanel" aria-labelledby="${id}-${key}-tab" id="${id}-${key}" tabindex="0" ${key===selected?'':'hidden'}>${content[key]}</div>`).join('')}
  </div>`;
}

export function setupNoteContext(root, onSelect) {
  const buttons=[...root.querySelectorAll('[role=tab]')];
  function select(index) {
    for (const [i,button] of buttons.entries()) {
      const active=i===index;
      button.setAttribute('aria-selected',String(active));
      button.tabIndex=active?0:-1;
      root.querySelector('#'+button.getAttribute('aria-controls')).hidden=!active;
    }
    onSelect(buttons[index].dataset.tab);
  }
  for(const [index,button] of buttons.entries()){
    button.addEventListener('click',()=>select(index));
    button.addEventListener('keydown',event=>{
      const last=buttons.length-1;
      const next={Home:0,End:last,ArrowLeft:index===0?last:index-1,ArrowRight:index===last?0:index+1}[event.key];
      if(next===undefined) return;
      event.preventDefault();
      select(next);
      buttons[next].focus();
    });
  }
}
