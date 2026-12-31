function element(tag,text,cls) {
  const node=document.createElement(tag);
  if(text) node.textContent=text;
  if(cls) node.className=cls;
  return node;
}
function link(text,href) {
  const a=element('a',text);
  a.href=href;a.target='_blank';a.rel='noopener noreferrer';
  return a;
}
function download(title,sources) {
  const doc=document.implementation.createDocument(null,'opml');
  doc.documentElement.setAttribute('version','2.0');
  const head=doc.createElement('head'),body=doc.createElement('body');
  head.appendChild(doc.createElement('title')).textContent=title;
  doc.documentElement.append(head,body);
  for(const source of sources) {
    const outline=doc.createElement('outline');
    outline.setAttribute('type','rss');
    outline.setAttribute('text',source.title);
    outline.setAttribute('xmlUrl',source.url);
    body.append(outline);
  }
  const file=element('a');
  file.href=URL.createObjectURL(new Blob([new XMLSerializer().serializeToString(doc)],{type:'application/xml'}));
  file.download='subscriptions.opml';file.click();
  setTimeout(()=>URL.revokeObjectURL(file.href),30000);
}
export function openReader(trigger,collection,feed,preview) {
  const dialog=element('dialog',null,'author-reader');
  dialog.setAttribute('aria-label','Author’s RSS Reader');
  const title=collection.title.trim()||'Author’s RSS Reader';
  const close=element('button','Close','btn'),opml=element('button','Download OPML','btn primary');
  const top=element('header');
  top.append(element('h2',title),close);
  const {sources}=collection;
  opml.onclick=()=>download(title,sources);
  const search=element('input',null,'field'),select=element('select',null,'field');
  search.type='search';search.placeholder='Search articles';search.setAttribute('aria-label','Search articles');
  select.setAttribute('aria-label','Filter by source');
  select.add(new Option('All sources',''));
  const directory=element('details');
  directory.append(element('summary',`Original feeds (${sources.length})`));
  for(const s of sources) {
    select.add(new Option(s.title,s.url));
    const row=element('div'),copy=element('button','Copy URL','btn');
    copy.onclick=async()=>{
      try {await navigator.clipboard.writeText(s.url);copy.textContent='Copied';}
      catch {window.prompt('Copy feed URL',s.url);}
    };
    row.append(link(s.title+' · XML ↗',s.url),copy);
    directory.append(row);
  }
  const controls=element('div'),list=element('section');
  controls.append(search,select,opml);
  const articles=sources.flatMap(source=>source.entries.map(item=>({source,item})))
    .sort((a,b)=>b.item.date.localeCompare(a.item.date));
  function render() {
    const q=search.value.toLowerCase().trim();
    list.replaceChildren();
    for(const {source,item} of articles) {
      if(select.value && source.url!==select.value) continue;
      if(q && ![source.title,item.title,item.summary].some(s=>s.toLowerCase().includes(q))) continue;
      const article=element('article');
      article.append(element('small',source.title+(item.date?' · '+new Date(item.date).toLocaleDateString():'')),
        link(item.title+' ↗',item.url),element('p',item.summary));
      list.append(article);
    }
    if(!list.childElementCount) list.append(element('p','No articles in this selection.'));
  }
  search.oninput=select.onchange=render;
  dialog.append(top,element('p','A selection of external articles curated by the author.'),controls,directory);
  if(feed) dialog.append(preview?element('small','Subscribe to this site · available after publication'):link('Subscribe to this site via RSS ↗',feed));
  dialog.append(list);
  close.onclick=()=>dialog.close();
  dialog.onclose=()=>{dialog.remove();trigger.focus();};
  document.body.append(dialog);render();dialog.showModal();search.focus();
}
