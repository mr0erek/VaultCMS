import { icon } from './icons.js';
import { esc, noteDisplayTitle, searchableSections } from './markdown.js';
import { fileHref, notePath, noteUrl } from './obsidian-paths.js';
import { writeupFormat } from './writeups.js';

const types = {
  note:{label:'Note',filter:'Notes',icon:'file'},
  heading:{label:'Section',filter:'Sections',icon:'text'},
  canvas:{label:'Canvas',filter:'Canvases',icon:'canvas'},
  project:{label:'Project',filter:'Projects',icon:'projects'},
  file:{label:'File',filter:'Files',icon:'folder'}
};
const fold = value => value.normalize('NFKD').replace(/\p{M}/gu,'').toLowerCase();
function plain(value='') {
  return String(value)
    .replace(/%%[\s\S]*?%%|<!--[\s\S]*?-->/g,'')
    .replace(/!?\[\[([^\]]+)\]\]/g,(_,value)=>value.split('|').at(-1))
    .replace(/!?\[([^\]]+)\]\([^)]+\)/g,'$1')
    .replace(/<[^>]+>|^\s{0,3}(?:#{1,6}|>|[-*])\s+/gm,' ')
    .replace(/\s+/g,' ').trim();
}
const queryTerms = value => [...new Set(fold(value.trim()).split(/\s+/).filter(Boolean))].slice(0,12);

export function buildSearchIndex(state, projects, files) {
  const index=[];
  function add(type,title,path,summary,body,url,keywords='') {
    const snippet=plain(body);
    const intro=plain(summary);
    index.push({type,title,path,summary:intro,snippet,url,
      name:fold(title), location:fold(path), tags:fold(keywords), text:fold([intro,snippet].join(' '))});
  }
  for(const note of state.notes) {
    const title=noteDisplayTitle(note);
    const path=notePath(note);
    add('note',title,path,note.summary,note.body,noteUrl(note),[...note.tags,...(note.aliases??[]),writeupFormat(note)].join(' '));
    for(const section of searchableSections(note.body)){
      add('heading',section.title,path,title,section.text,noteUrl(note,section.id));
    }
  }
  for(const board of state.boards) {
    add('canvas',board.title,board.path||board.title+'.canvas',board.summary,
      board.nodes.map(node=>node.text||node.label||node.file||'').join(' '),'#canvas/'+encodeURIComponent(board.id));
  }
  for(const project of projects) {
    add('project',project.title,project.type,project.summary,project.sections.flat().join(' '),
      '#projects/'+encodeURIComponent(project.id),project.tags.join(' '));
  }
  for(const entry of files.values()) {
    if(!['base','attachment','unavailable'].includes(entry.kind)) continue;
    const filename=entry.path.split('/').at(-1);
    const extension=filename.includes('.')?filename.split('.').at(-1).toUpperCase():'File';
    add('file',filename,entry.path,'','',fileHref(entry.path),extension);
  }
  return index;
}

export function searchVault(index, value, scope='all') {
  const terms=queryTerms(value);
  const query=fold(value.trim());
  const matches=[];
  for(const item of index){
    if(scope!=='all'&&scope!==item.type) continue;
    let score=item.name===query?70:item.name.startsWith(query)?20:0;
    if(!terms.length && item.type==='heading' && scope==='all') continue;
    for(const term of terms){
      const weight=item.name.includes(term)?14:item.tags.includes(term)?9:item.location.includes(term)?6:item.text.includes(term)?2:0;
      if(!weight) { score=-1; break; }
      score+=weight;
    }
    if(score<0) continue;
    if(item.type==='heading') score-=1;
    matches.push({item,score});
  }
  matches.sort((a,b)=>b.score-a.score);
  return {total:matches.length,items:matches.slice(0,35).map(({item})=>item),terms};
}

function highlighted(value, terms) {
  if(!terms.length) return esc(value);
  const alternatives=terms.toSorted((a,b)=>b.length-a.length)
    .map(term=>term.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')).join('|');
  const pattern=new RegExp(alternatives,'gi');
  let previous=0, output='';
  for(const match of value.matchAll(pattern)){
    output+=esc(value.slice(previous,match.index))+'<mark>'+esc(match[0])+'</mark>';
    previous=match.index+match[0].length;
  }
  return output+esc(value.slice(previous));
}

function excerpt(item,terms) {
  const text=[item.summary,item.snippet].filter(Boolean).join(' · ');
  if(!text) return '';
  const lower=text.toLowerCase();
  const offsets=terms.map(term=>lower.indexOf(term)).filter(index=>index>=0);
  const start=offsets.length?Math.max(0,Math.min(...offsets)-42):0;
  const part=text.slice(start,start+153).trim();
  return (start?'…':'')+highlighted(part,terms)+(start+153<text.length?'…':'');
}

export const searchMarkup=`<div class="vault-search">
  <label class="vault-search-field">${icon('search',17)}
    <input class="filter" id="workspace-search" type="search" maxlength="120" autocomplete="off"
      aria-label="Search the published library" placeholder="Title, section, tag, or filename">
  </label>
  <div class="vault-search-filters" role="group" aria-label="Search result type">
    <button type="button" class="btn" data-result-type="all" aria-pressed="true">All</button>
    ${Object.entries(types).map(([key,{filter}])=>`<button type="button" class="btn" data-result-type="${key}" aria-pressed="false">${filter}</button>`).join('')}
  </div>
  <p class="vault-search-status" role="status"></p>
  <ul class="result-list vault-search-results"></ul>
</div>`;

export function mountSearch(dialog,index) {
  const field=dialog.querySelector('#workspace-search');
  const results=dialog.querySelector('.vault-search-results');
  const status=dialog.querySelector('.vault-search-status');
  const filters=[...dialog.querySelectorAll('[data-result-type]')];
  let scope='all';
  function update(){
    const {total,items,terms}=searchVault(index,field.value,scope);
    status.textContent=total>items.length
      ? `Showing ${items.length} of ${total} matches`
      : total===0?'No results. Try another term or select All.':`${total} ${total===1?'result':'results'}`;
    results.innerHTML=items.map(item=>{
      const {label,icon:symbol}=types[item.type];
      const extract=excerpt(item,terms);
      return `<li><a class="result" href="${esc(item.url)}">${icon(symbol,17)}<span>
        <strong>${highlighted(item.title,terms)}</strong>
        <small>${label}${item.path?' · '+highlighted(item.path,terms):''}</small>
        ${extract?`<span class="result-excerpt">${extract}</span>`:''}
      </span></a></li>`;
    }).join('');
  }
  function focusResult(index){
    const links=[...results.querySelectorAll('a')];
    if(index<0) field.focus();
    else links[Math.min(index,links.length-1)]?.focus();
  }
  field.addEventListener('input',update);
  field.addEventListener('keydown',event=>{
    if(event.isComposing) return;
    if(event.key==='ArrowDown') { event.preventDefault(); focusResult(0); }
    if(event.key==='Enter') { event.preventDefault(); results.querySelector('a')?.click(); }
  });
  results.addEventListener('keydown',event=>{
    if(!['ArrowDown','ArrowUp'].includes(event.key)) return;
    const links=[...results.querySelectorAll('a')];
    const index=links.indexOf(event.target.closest('a'));
    if(index<0) return;
    event.preventDefault();
    focusResult(index+(event.key==='ArrowDown'?1:-1));
  });
  for(const filter of filters) filter.addEventListener('click',()=>{
    scope=filter.dataset.resultType;
    for (const button of filters) button.setAttribute('aria-pressed',String(button===filter));
    update();
  });
  update();
}
