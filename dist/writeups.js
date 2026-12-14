import { stepHref } from './canvas-guide.js';
import { icon } from './icons.js';
import { noteDisplayTitle } from './markdown.js';
import { findCanvasFile, notePath, noteUrl } from './obsidian-paths.js';
import { esc } from './text.js';

const fold = value => value.normalize('NFKD').replace(/\p{M}/gu,'').toLowerCase();

export function writeupFormat(note) {
  const format=note.properties?.writeup??note.properties?.category;
  return typeof format==='string'?format.trim():'';
}

export function writeupCanvas(note, boards) {
  const path=note.properties?.writeup_canvas;
  if(!writeupFormat(note)||typeof path!=='string'||!path.trim()) return null;
  const key=path.trim();
  return {kind:'canvas',key,item:findCanvasFile(boards,key,notePath(note),board=>board.path)};
}

export function indexWriteups({notes,boards,graphRelations=[]}) {
  const guidedNotes=new Set(graphRelations.filter(relation=>relation.type==='prerequisite').map(relation=>relation.target));
  return notes.flatMap(note=>{
    const format=writeupFormat(note);
    if(!format) return [];
    const title=noteDisplayTitle(note);
    const topics=[...new Set(note.tags.map(tag=>tag.trim()).filter(Boolean))];
    return [{note,title,format,topics,canvas:writeupCanvas(note,boards)?.item,learningPath:guidedNotes.has(note.id),
      formatKey:fold(format),topicKeys:topics.map(fold),
      keywords:fold([title,note.summary,format,...topics,...(note.aliases??[])].join(' '))}];
  });
}

export function filterWriteups(entries, {query='',format='',topic=''}={}) {
  const terms=fold(query.trim()).split(/\s+/).filter(Boolean);
  return entries.filter(entry=>(!format||entry.formatKey===format)&&(!topic||entry.topicKeys.includes(topic))&&
    terms.every(term=>entry.keywords.includes(term)));
}

function filterOptions(labels) {
  const options=new Map();
  for(const label of labels) if(!options.has(fold(label))) options.set(fold(label),label);
  return [...options].sort((a,b)=>a[1].localeCompare(b[1])).map(([key,label])=>
    `<option value="${esc(key)}">${esc(label)}</option>`).join('');
}

function writeupCard({note,title,format,topics,canvas,learningPath}) {
  const step=canvas?.walkthrough?.[0];
  const links=[
    canvas&&`<a class="btn ghost" href="${esc(stepHref(canvas.id,step?.id))}">${icon('canvas',16)}${step?'Guided Canvas':'Canvas'}</a>`,
    learningPath&&`<a class="btn ghost" href="#graph/${encodeURIComponent(note.id)}/path">${icon('graph',16)}Learning path</a>`
  ].filter(Boolean);
  const date=/^\d{4}-\d{2}-\d{2}$/.test(note.date)?`<time datetime="${esc(note.date)}">${esc(note.date)}</time>`:'';
  return `<li class="panel writeup-card">
    <div class="writeup-card-meta"><span>${esc(format)}</span>${date}</div>
    <h2><a href="${noteUrl(note)}">${esc(title)}</a></h2>
    ${note.summary?`<p>${esc(note.summary)}</p>`:''}
    ${topics.length?`<div class="chips">${topics.map(topic=>`<span class="chip">${esc(topic)}</span>`).join('')}</div>`:''}
    ${links.length?`<div class="button-row writeup-card-links">${links.join('')}</div>`:''}
  </li>`;
}

export function mountWriteups(root, entries, previous) {
  root.innerHTML=`<div class="panel writeup-filters">
    <label>Search examples<span class="writeup-input">${icon('search',17)}
      <input class="field" type="search" maxlength="120" placeholder="Title, summary, or tag" data-writeup-query>
    </span></label>
    <label>Format<span class="writeup-select"><select class="field" data-writeup-format>
      <option value="">All formats</option>${filterOptions(entries.map(entry=>entry.format))}
    </select>${icon('down',16)}</span></label>
    <label>Topic<span class="writeup-select"><select class="field" data-writeup-topic>
      <option value="">All topics</option>${filterOptions(entries.flatMap(entry=>entry.topics))}
    </select>${icon('down',16)}</span></label>
  </div>
  <div class="writeup-status"><p role="status"></p><button class="btn ghost" type="button" data-writeup-clear hidden>Clear filters</button></div>
  <ul class="writeup-list" aria-label="Published write-ups"></ul>`;
  const field=root.querySelector('[data-writeup-query]');
  const formats=root.querySelector('[data-writeup-format]');
  const topics=root.querySelector('[data-writeup-topic]');
  const clear=root.querySelector('[data-writeup-clear]');
  const status=root.querySelector('[role="status"]');
  const results=root.querySelector('.writeup-list');
  const snapshot=()=>({query:field.value,format:formats.value,topic:topics.value});
  field.value=previous?.query??'';
  formats.value=previous?.format??'';
  topics.value=previous?.topic??'';

  function update() {
    const filters=snapshot();
    const matches=filterWriteups(entries,filters);
    clear.hidden=!filters.query&&!filters.format&&!filters.topic;
    status.textContent=matches.length?`${matches.length} ${matches.length===1?'example':'examples'}`:
      entries.length?'No examples match these filters.':'No examples have been published.';
    results.innerHTML=matches.map(writeupCard).join('');
  }
  field.addEventListener('input',update);
  formats.addEventListener('change',update);
  topics.addEventListener('change',update);
  clear.addEventListener('click',()=>{
    field.value='';
    formats.value='';
    topics.value='';
    update();
    field.focus();
  });
  update();
  return snapshot;
}
