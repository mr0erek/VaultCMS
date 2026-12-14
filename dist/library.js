import { icon } from './icons.js';
import { esc, noteDisplayTitle, noteUrl, notePath } from './markdown.js';

const bookmarkKey='vault-bookmarks-v1';
function readBookmarks() {
  try {
    const ids=JSON.parse(localStorage.getItem(bookmarkKey));
    if (Array.isArray(ids)) return new Set(ids.filter(id=>typeof id==='string'));
  } catch { /* The reader also works without browser storage. */ }
  return new Set();
}
export const bookmarks=readBookmarks();
export function watchBookmarks(onChange) {
  window.addEventListener('storage',event=>{
    if(event.key!==bookmarkKey&&event.key!==null) return;
    const next=readBookmarks();
    bookmarks.clear();
    for(const id of next) bookmarks.add(id);
    onChange();
  });
}
export function switchBookmark(id,announce) {
  const save=!bookmarks.has(id);
  if(save) bookmarks.add(id);
  else bookmarks.delete(id);
  try {
    localStorage.setItem(bookmarkKey,JSON.stringify([...bookmarks]));
    announce(save?'Note bookmarked':'Bookmark removed');
  } catch { announce('Bookmarks are available for this visit only.'); }
}

const accents=['violet','cyan','green','amber','red','orange'];
const topics=new Map([
  ['markdown',['file','violet']],['code',['code','cyan']],['diff',['diff','green']],
  ['media',['quote','amber']],['obsidian',['network','red']],['publishing',['layers','cyan']],
  ['canvas',['board','orange']],['graph',['network','red']],['guide',['book','violet']],
  ['examples',['grid','amber']],['setup',['sliders','green']],['sample',['book','green']]
]);
export function tone(tag) {
  return topics.get(tag?.toLowerCase())?.[1]??accents[[...String(tag)].reduce((n,c)=>n+c.codePointAt(0),0)%accents.length];
}
export function noteStyle(note) {
  const tag=note.tags[0];
  return {symbol:topics.get(tag?.toLowerCase())?.[0]??'file',color:tone(tag||note.folder)};
}
export const tagUrl=name=>'#tags/'+encodeURIComponent(name);
export function topicsByUse(notes) {
  const map=new Map();
  for(const note of notes) for(const tag of new Set(note.tags)) map.set(tag,(map.get(tag)??0)+1);
  return [...map].sort((a,b)=>b[1]-a[1]||a[0].localeCompare(b[0]));
}

export function tagLinks(tags) {
  return tags.length?`<div class="chips topics">${tags.map(value=>`<a class="chip tone-${tone(value)}" href="${esc(tagUrl(value))}">#${esc(value)}</a>`).join('')}</div>`:'';
}

export function readingTime(note) {
  const words=note.body.trim().split(/\s+/).length;
  return Math.max(1,Math.ceil(words/190))+' min read';
}

export function bookmarkAction(note) {
  const saved=bookmarks.has(note.id);
  const title=saved?'Remove bookmark':'Bookmark note';
  return `<button class="bare save-note" type="button" data-bookmark="${esc(note.id)}" aria-pressed="${saved}" aria-label="Bookmark ${esc(noteDisplayTitle(note))}" title="${title}">${icon('bookmark',18)}</button>`;
}

export function noteList(notes,compact=false) {
  return `<ul class="shelf-list">${notes.map(note=>{
    const {symbol,color}=noteStyle(note);
    const date=/^\d{4}-\d{2}-\d{2}$/.test(note.date)?note.date:'';
    return `<li class="shelf-row tone-${color}">
      <a href="${noteUrl(note)}" class="shelf-link" data-preview-note="${esc(note.id)}">
        <span class="shelf-icon">${icon(symbol,21)}</span>
        <span class="shelf-info"><strong>${esc(noteDisplayTitle(note))}</strong>
        ${!compact&&note.summary?`<span class="shelf-summary">${esc(note.summary)}</span>`:''}
        <span class="shelf-byline"><span>${esc(note.folder)}</span><i></i>${readingTime(note)}${!compact&&date?`<i></i><time datetime="${date}">${date}</time>`:''}</span></span>
      </a>
      ${tagLinks(note.tags.slice(0,1))}${bookmarkAction(note)}
    </li>`;
  }).join('')}</ul>`;
}

export const collectionControls=`<div class="collection-controls">
  <label class="filter-box">${icon('search',18)}<input class="field" aria-label="Filter notes" type="search" placeholder="Filter by title, folder, or tag" maxlength="120"></label>
  <select class="field" aria-label="Sort notes">
    <option value="newest">Newest first</option><option value="oldest">Oldest first</option>
    <option value="alpha">Title A–Z</option><option value="folder">By folder</option>
  </select></div>
  <div class="result-count" role="status"></div>
  <div class="panel collection-list"></div>`;

export function filterNotes(notes,term,order) {
  const words=term.trim().toLowerCase().split(/\s+/).map(word=>word.replace(/^#/,''));
  const rows=notes.filter(note=>{
    const haystack=[noteDisplayTitle(note),notePath(note),note.summary,...note.tags,...(note.aliases??[])].join(' ').toLowerCase();
    return words.every(word=>haystack.includes(word));
  });
  const title=(a,b)=>noteDisplayTitle(a).localeCompare(noteDisplayTitle(b),undefined,{numeric:true});
  if(order==='alpha') rows.sort(title);
  if(order==='folder') rows.sort((a,b)=>a.folder.localeCompare(b.folder)||title(a,b));
  if(order==='oldest') rows.sort((a,b)=>a.date.localeCompare(b.date));
  if(order==='newest') rows.sort((a,b)=>b.date.localeCompare(a.date));
  return rows;
}

export function mountCollection(root,notes,savedOnly,previous) {
  const input=root.querySelector('input');
  const sort=root.querySelector('select');
  const status=root.querySelector('[role=status]');
  const list=root.querySelector('.collection-list');
  const limit=50;
  let count=previous?.count??limit;
  input.value=previous?.query??'';
  sort.value=previous?.sort??'newest';
  function update() {
    const pool=savedOnly?notes.filter(n=>bookmarks.has(n.id)):notes;
    const items=filterNotes(pool,input.value,sort.value);
    status.textContent=items.length+(items.length===1?' note':' notes');
    const next=Math.min(limit,items.length-count);
    if(items.length) list.innerHTML=noteList(items.slice(0,count))+
      (next>0?`<div class="show-more"><button class="btn" data-show-more>Show ${next} more</button></div>`:'');
    else {
      const blank=savedOnly&&!pool.length;
      list.innerHTML=`<div class="empty-collection">${icon(blank?'bookmark':input.value?'search':'book',30)}
        <h2>${blank?'No bookmarks yet':input.value?'No matching notes':'No notes yet'}</h2>
        <p>${blank?'Use the bookmark icon on a note to keep it here in this browser.':input.value?'Try a different title, tag, or folder.':'New notes will appear here when published.'}</p>
        ${blank?'<a class="btn primary" href="#notes">Browse notes</a>':input.value?'<button class="btn" data-clear-query>Clear filter</button>':''}</div>`;
    }
  }
  function reset() {count=limit; update();}
  list.addEventListener('click',event=>{
    if(event.target.closest('[data-show-more]')) {
      const first=count;
      count+=limit;
      update();
      list.querySelectorAll('.shelf-link')[first]?.focus();
    } else if(event.target.closest('[data-clear-query]')) {
      input.value=''; reset(); input.focus();
    }
  });
  input.addEventListener('input',reset);
  sort.addEventListener('change',reset);
  update();
  return {update,snapshot:()=>({query:input.value,sort:sort.value,count})};
}
