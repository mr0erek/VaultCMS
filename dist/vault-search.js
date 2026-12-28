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
// Adjacent terms are ANDed. Only an unquoted, standalone OR starts a group.
function parseQuery(value) {
  const groups=[[]];
  for(const match of value.matchAll(/(-?)(?:(tag|path|type):)?(?:"([^"]*)"?|(\S+))/giu)) {
    const [,negative,field,quoted,word]=match;
    if(!negative&&!field&&word==='OR') {
      if(groups.at(-1).length) groups.push([]);
      continue;
    }
    const text=fold((quoted??word).trim());
    if(text) groups.at(-1).push({field:field?.toLowerCase(),text,negative:!!negative,quoted:quoted!==undefined});
  }
  if(groups.length>1&&!groups.at(-1).length) groups.pop();
  return groups;
}

// One insertion, deletion, substitution or adjacent transposition.
function nearWord(a,b) {
  if(Math.abs(a.length-b.length)>1) return false;
  if(a.length>b.length) [a,b]=[b,a];
  let i=0;
  while(i<a.length&&a[i]===b[i]) i++;
  if(a.length!==b.length) return a.slice(i)===b.slice(i+1);
  return a.slice(i+1)===b.slice(i+1)||
    (a[i]===b[i+1]&&a[i+1]===b[i]&&a.slice(i+2)===b.slice(i+2));
}

function weight(item,{field,text,negative,quoted}) {
  if(field==='tag') return item.topics.includes(text.replace(/^#/,''))?9:0;
  if(field==='path') return item.location.includes(text)?6:0;
  if(field==='type') return (item.type===text||item.extension===text)?2:0;
  if(item.name.includes(text)) return item.name===text?70:item.name.startsWith(text)?20:14;
  if(item.tags.includes(text)) return 9;
  if(item.location.includes(text)) return 6;
  if(item.text.includes(text)) return 2;
  if(!negative&&!quoted&&text.length>=4&&/^[\p{L}\p{N}]+$/u.test(text)&&
      item.words.some(word=>nearWord(text,word))) return 1;
  return 0;
}

export function buildSearchIndex(state, projects, files) {
  const index=[];
  function add(type,title,path,summary,body,url,topics=[],keywords=[],extension='') {
    const snippet=plain(body);
    const intro=plain(summary);
    const name=fold(title),tags=fold([...topics,...keywords].join(' '));
    index.push({type,title,path,summary:intro,snippet,url,
      name,location:fold(path),tags,topics:topics.map(tag=>fold(tag).replace(/^#/,'')),extension,
      words:(name+' '+tags).match(/[\p{L}\p{N}]+/gu)??[],text:fold([intro,snippet].join(' '))});
  }
  for(const note of state.notes) {
    const title=noteDisplayTitle(note);
    const path=notePath(note);
    add('note',title,path,note.summary,note.body,noteUrl(note),note.tags,[...(note.aliases??[]),writeupFormat(note)]);
    for(const section of searchableSections(note.body)){
      add('heading',section.title,path,title,section.text,noteUrl(note,section.id),note.tags);
    }
  }
  for(const board of state.boards) {
    add('canvas',board.title,board.path||board.title+'.canvas',board.summary,
      board.nodes.map(node=>node.text||node.label||node.file||'').join(' '),'#canvas/'+encodeURIComponent(board.id));
  }
  for(const project of projects) {
    add('project',project.title,project.type,project.summary,project.sections.flat().join(' '),
      '#projects/'+encodeURIComponent(project.id),project.tags);
  }
  for(const entry of files.values()) {
    if(!['base','attachment','unavailable'].includes(entry.kind)) continue;
    const filename=entry.path.split('/').at(-1);
    const extension=filename.includes('.')?filename.split('.').at(-1).toUpperCase():'File';
    add('file',filename,entry.path,'','',fileHref(entry.path),[],[extension],extension.toLowerCase());
  }
  return index;
}

export function searchVault(index, value, scope='all') {
  const groups=parseQuery(value);
  const terms=[...new Set(groups.flat().filter(term=>!term.negative&&!term.field).map(term=>term.text))];
  const query=fold(value.trim());
  const matches=[];
  for(const item of index){
    if(scope!=='all'&&scope!==item.type) continue;
    if(!query && item.type==='heading' && scope==='all') continue;
    let best=null;
    for(const group of groups) {
      let score=0,fuzzy=false;
      for(const term of group) {
        const points=weight(item,term);
        if(term.negative?points:!points) { score=-1; break; }
        if(!term.negative) score+=points;
        if(points===1) fuzzy=true;
      }
      if(score<0) continue;
      if(!best||(best.fuzzy&&!fuzzy)||(best.fuzzy===fuzzy&&score>best.score)) best={item,score,fuzzy};
    }
    if(!best) continue;
    if(item.name===query) best.score+=70;
    if(item.type==='heading') best.score-=1;
    matches.push(best);
  }
  matches.sort((a,b)=>a.fuzzy-b.fuzzy||b.score-a.score);
  const shown=matches.slice(0,35);
  return {total:matches.length,items:shown.map(({item})=>item),terms,
    approximate:new Set(shown.filter(match=>match.fuzzy).map(match=>match.item))};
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
      aria-label="Search the published library" placeholder="Search notes, tags, paths, or files">
  </label>
  <div class="vault-search-filters" role="group" aria-label="Search result type">
    <button type="button" class="btn" data-result-type="all" aria-pressed="true">All</button>
    ${Object.entries(types).map(([key,{filter}])=>`<button type="button" class="btn" data-result-type="${key}" aria-pressed="false">${filter}</button>`).join('')}
  </div>
  <details class="vault-query-help"><summary>Search tips</summary>
    <p>Combine terms, use <code>OR</code> for alternatives, or exclude with <code>-</code>.
    Quotes match a phrase. Unquoted words of four or more characters allow one typo in titles, tags and aliases.</p>
    <p><code>tag:security "trust boundary"</code><br><code>path:Examples -type:heading</code><br>
    <code>type:pdf OR type:canvas</code></p>
    <p>Types: note, heading, canvas, project, file, or a file extension.</p>
  </details>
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
    const {total,items,terms,approximate}=searchVault(index,field.value,scope);
    status.textContent=total>items.length
      ? `Showing ${items.length} of ${total} matches`
      : total===0?'No results. Try another term or select All.':`${total} ${total===1?'result':'results'}`;
    results.innerHTML=items.map(item=>{
      const {label,icon:symbol}=types[item.type];
      const extract=excerpt(item,terms);
      return `<li><a class="result" href="${esc(item.url)}">${icon(symbol,17)}<span>
        <strong>${highlighted(item.title,terms)}</strong>
        <small>${label}${approximate.has(item)?' · Close match':''}${item.path?' · '+highlighted(item.path,terms):''}</small>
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
