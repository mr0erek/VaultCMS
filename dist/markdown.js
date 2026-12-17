import { Marked, Lexer } from './vendor/marked.js';
import DOMPurify from './vendor/purify.js';
import katex from './vendor/katex.js';
import { load, dump, JSON_SCHEMA } from './vendor/js-yaml.js';
import { esc, slug } from './text.js';
import { findNote, notePath, noteUrl, fileHref, decodePath, findAttachment, findCanvasFile, findFile, withoutMarkdown } from './obsidian-paths.js';
import { attachmentType, attachmentUrl, videoEmbed, webPreview, webUrl } from './obsidian-media.js';
import { codeFrame } from './code-frame.js';
import { calloutDirective, repositoryDirective, repositoryCard } from './markdown-directives.js';
import { basesView, dataview } from './obsidian-queries.js';

export { esc, slug, findNote, notePath, noteUrl };
const wiki = /^(!?)\[\[([^\]\n]+)\]\]/;
const callout = /^\[!([\w-]+)\]([+-]?)[ \t]*([^\n]*)(?:\n|$)/i;
const semanticHtml=/^<\/?(?:abbr|br|dd|details|dl|dt|kbd|mark|samp|small|sub|summary|sup)(?=[\s/>])/i;
const aliases = Object.fromEntries([
  ['summary','abstract'],['tldr','abstract'],['hint','tip'],['important','tip'],['check','success'],['done','success'],
  ['help','question'],['faq','question'],['caution','warning'],['attention','warning'],['fail','failure'],['missing','failure'],
  ['error','danger'],['cite','quote']
]);
const icons = { note:'✎', abstract:'≡', info:'ⓘ', todo:'☐', tip:'✦', success:'✓', question:'?', warning:'⚠',
  failure:'×', important:'!', caution:'⚠', danger:'⚡', bug:'⊗', example:'⌘', quote:'❝' };

// Callout titles use inline Markdown. Accept a heading prefix as a title marker.
function calloutCaption(caption, name) {
  const title=caption.trim();
  const prefix=/^(?:#{1,6}(?:[ \t]+|$)|#{2,6}(?=[\p{L}\p{N}]))/u.exec(title);
  const text=prefix?title.slice(prefix[0].length).replace(/[ \t]+#+$/,'').trimEnd():title;
  return text || name[0].toUpperCase()+name.slice(1);
}

export function yaml(value, strict=false) {
  try {
    const parsed = load(value,{schema:JSON_SCHEMA});
    if (parsed == null) return {};
    if (typeof parsed !== 'object' || Array.isArray(parsed)) throw Error('Expected YAML properties.');
    return plainYaml(parsed);
  } catch (error) {
    if (strict) throw error;
    return {};
  }
}

function plainYaml(value, depth=0, budget={remaining:4000}, visiting=new Set()) {
  if (--budget.remaining<0) throw Error('YAML property limit exceeded.');
  if (depth>15 || visiting.has(value)) throw Error('YAML nesting limit exceeded.');
  if (value===null || typeof value!=='object') return value;
  visiting.add(value);
  const checked=Array.isArray(value) ? value.map(item=>plainYaml(item,depth+1,budget,visiting))
    : Object.fromEntries(Object.entries(value).map(([key,item])=>[key,plainYaml(item,depth+1,budget,visiting)]));
  visiting.delete(value);
  return checked;
}

export function headingKey(value) {
  const name = decodePath(String(value ?? '').replace(/^#/, ''));
  return name.startsWith('^') ? `block-${slug(name.slice(1))}` : slug(name.split('#').at(-1));
}

function wikiParts(target) {
  const [destination, ...labelParts] = target.split('|');
  const [name, ...headings] = destination.split('#');
  return {name:name.trim(), heading:headings.join('#'), label:labelParts.join('|').trim() || headings.at(-1)?.trim() || name.trim(), options:labelParts.at(-1)};
}

const gatherBlocks = (tokens, visit) => {
  for (const token of tokens) {
    visit(token);
    if (token.type === 'blockquote') gatherBlocks(token.tokens,visit);
    if (token.type === 'list') for (const item of token.items) gatherBlocks(item.tokens,visit);
  }
};

const inlinePlain = value => value.replace(/\[\[([^\]]+)\]\]|!?\[([^\]]+)\]\([^)]*\)|[*_~`]/g, (match,wiki,link) => {
  if (wiki) return wiki.split('|').at(-1);
  return link ?? '';
});
function plainTitle(value) {
  if (!/[[!*_~`\\]/.test(value)) return value;
  const text=value.replace(/!?\[\[([^\]\n]+)\]\]/g,(_match,target)=>wikiParts(target).label);
  const flatten=tokens=>tokens.map(token=>token.tokens?flatten(token.tokens):token.text??token.raw).join('');
  return flatten(Lexer.lexInline(text)).trim()||value;
}

// Saved imports keep their original metadata and source. Normalize derived titles only when displayed.
export function noteDisplayTitle(note) {
  return note.title===note.importedFields?.title && !note.properties?.title ? plainTitle(note.title) : note.title;
}

const headingBase = value => slug(inlinePlain(value))||'heading';

const blockRef = /(?:^|[ \t]+)\^([a-z\d-]+)[ \t]*$/i;
const structures=new Map();

export function markdownStructure(body) {
  if(structures.has(body)) return structures.get(body);
  const parsed=renderMarkdown(body,[],undefined,{metadataOnly:true,graphOnly:true,collectSections:true});
  if(body.length<=250000) {
    structures.set(body,parsed);
    if(structures.size>48) structures.delete(structures.keys().next().value);
  }
  return parsed;
}

function sectionMarkdown(location,includeSubheadings) {
  const {tokens,index}=location;
  const depth=includeSubheadings?tokens[index].depth:6;
  const end=tokens.findIndex((token,i)=>i>index&&token.type==='heading'&&token.depth<=depth);
  return tokens.slice(index,end<0?undefined:end).map(token=>token.raw).join('');
}

export function searchableSections(body) {
  const {headings,locations}=markdownStructure(body);
  return headings.filter(heading=>locations.has(heading.id)).map(heading=>({
    id:heading.id,title:heading.title,text:sectionMarkdown(locations.get(heading.id),false)
  }));
}

export function noteSection(body, reference='') {
  if (!reference || reference === '#') return body;
  const key=headingKey(reference);
  const {locations,blocks}=markdownStructure(body);
  if(locations.has(key)) return sectionMarkdown(locations.get(key),true);
  if(blocks.has(key)) return blocks.get(key);
  // Older imports can contain a block ID in a tight list item.
  if(String(reference).replace(/^#/,'').startsWith('^')){
    let found;
    gatherBlocks(new Marked().lexer(body),token=>{
      if(found||token.type!=='text') return;
      const match=blockRef.exec(token.text);
      if(match&&headingKey('^'+match[1])===key) found=token.text.slice(0,match.index);
    });
    return found;
  }
}

function math(text, displayMode) {
  if (text.length > 10000) return `<code>${esc(text)}</code>`;
  try { return katex.renderToString(text,{output:'mathml',displayMode,throwOnError:true,trust:false,maxExpand:250,maxSize:25}); }
  catch { return `<code class="math-source">${esc(text)}</code>`; }
}

function attachment(asset, caption, width, fragment, sanitized=false) {
  const url = attachmentUrl(asset);
  if (!url) return '<span class="missing">Attachment unavailable</span>';
  const name = esc(caption || asset.path.split('/').at(-1));
  const type=attachmentType(asset.path);
  const source=sanitized&&url.startsWith('blob:')?'data-vault-src':'src';
  if (type.startsWith('image/')) return `<img ${source}="${url}" alt="${name}"${width?` width="${width}"`:''}>`;
  if (type.startsWith('audio/') || type.startsWith('video/')) {
    const tag=type.split('/')[0];
    return `<${tag} controls preload="none" ${source}="${url}" aria-label="${name}"></${tag}>`;
  }
  const parameters=new URLSearchParams(typeof fragment==='string'?fragment.replace(/^#/,''):'');
  const page=parameters.get('page');
  const height=parameters.get('height');
  const pageAttr=/^[1-9]\d{0,5}$/.test(page??'') ? ` data-pdf-page="${page}"` : '';
  const heightAttr=/^[1-9]\d{0,3}$/.test(height??'') ? ` data-pdf-height="${height}"` : '';
  return `<div class="pdf-preview" data-pdf-src="${url}" data-pdf-title="${name}"${pageAttr}${heightAttr}><span>${name}</span> <button type="button" data-open-pdf="">Open PDF preview</button> <button type="button" data-pdf="">Download PDF</button></div>`;
}

export function renderMarkdown(body, notes=[], current, options={}) {
  const targets = new Set();
  const approved = options.approved;
  const cap = { remaining:750000, depth:0 };
  const assetKeys = new Set();
  const assetRefs = new Map();
  const baseKeys = new Set();
  const headings = [];
  const anchorKeys = new Set();
  const positions=options.collectSections?new WeakMap():null;
  const locations=new Map();
  const blocks=new Map();
  const reference=(kind,key,item,anchor='')=>options.trace?.({kind,key,item,anchor});
  const source = options.source ?? (current?.title ? notePath(current) : undefined);
  const markdown = new Marked({gfm:true});
  const context = {note:current, path:source, stack:new Set(current?[current.id]:[]), anchors:options.anchors!==false};
  const allowed = note => !approved || approved.has(note.id);
  const availableNotes = notes.filter(note=>!note.unlisted&&allowed(note));
  const open = node => node && noteUrl(node);
  const boardUrl = board => `#canvas/${encodeURIComponent(board.id)}`;
  const unavailable = label => `<span class="missing">${esc(label || 'Reference unavailable')}</span>`;

  function locate(tokens) {
    for(const [index,token] of tokens.entries()) {
      if(['heading','paragraph','obsidian-footnote-definition'].includes(token.type)) positions.set(token,{tokens,index});
      else if(token.type==='blockquote') locate(token.tokens);
      else if(token.type==='list') for(const item of token.items) locate(item.tokens);
    }
  }

  function parseBlocks(source) {
    if(!positions) return markdown.parse(source);
    const tokens=markdown.lexer(source);
    locate(tokens);
    return markdown.parser(tokens);
  }

  function rememberAsset(asset, label, fragment) {
    const requested = new URLSearchParams(String(fragment??'').replace(/^#/, '')).get('page');
    const page = /\.pdf$/i.test(asset.path) && /^[1-9]\d{0,5}$/.test(requested??'') ? 'page='+requested : '';
    assetKeys.add(asset.path);
    const href=fileHref(asset.path,page);
    if(!assetRefs.has(href) || (!assetRefs.get(href).label && label)) {
      assetRefs.set(href,{path:asset.path,href,page,label:label?.trim()?plainTitle(label):''});
    }
    return href;
  }

  function attachmentLink(asset, labelHtml, fragment, label) {
    if (options.assetsApproved && !options.assetsApproved.has(asset.path)) return `<span class="missing">${labelHtml}</span>`;
    const href=rememberAsset(asset,label,fragment);
    return `<a class="attachment-link" href="${href}">${labelHtml}</a>`;
  }

  function renderAsset(asset, label, width, fragment) {
    if (!asset || (options.assetsApproved && !options.assetsApproved.has(asset.path))) return unavailable(label);
    if (options.graphOnly) return '';
    rememberAsset(asset,label,fragment);
    return attachment(asset,label,width,fragment,true);
  }

  function inlineLink(token, renderer) {
    const {href,text} = token;
    const url = webUrl(href);
    if (!context.inlineHeading && url && videoEmbed(href) && decodePath(href) === decodePath(text)) return webPreview(href);
    if (/^#(?:notes|canvas|projects|graph|files)(?:\/|$)/i.test(href)||href==='#writeups') {
      reference('route',href);
      return false;
    }
    if (/^(?:[a-z][a-z+.-]*:|\/\/)/i.test(href)) return false;
    const [path,...parts] = href.split('#');
    const key = headingKey(parts.join('#'));
    if (/\.canvas$/i.test(path)) {
      const board=findFile(options.boards??[],path,context.path,item=>item.path||item.title+'.canvas');
      reference('canvas',path,board,parts.join('#'));
      return board && (!options.boardsApproved||options.boardsApproved.has(board.id))
        ? `<a href="${boardUrl(board)}">${renderer.parser.parseInline(token.tokens)}</a>` : unavailable(text);
    }
    const target = path ? findNote(notes,path,context.path) : context.note;
    if(!path||/\.(?:md|markdown)$/i.test(path)||(target&&!/\.[^/]+$/.test(path))) {
      if(href) reference('note',path||href,target,key);
      if(target&&allowed(target)) {
        targets.add(target.id);
        return `<a href="${noteUrl(target,key)}">${renderer.parser.parseInline(token.tokens)}</a>`;
      }
      if(href) return unavailable(plainTitle(text));
    }
    const asset = findAttachment(options.assets,path,context.path);
    const base=findFile(options.bases??[],path,context.path,item=>item.path);
    if(base) {
      reference('base',path,base);
      return `<a href="${fileHref(base.path)}">${renderer.parser.parseInline(token.tokens)}</a>`;
    }
    if(path) reference('file',path,asset,parts.join('#'));
    if (asset) return attachmentLink(asset,renderer.parser.parseInline(token.tokens),parts.join('#'),text);
    if (attachmentType(path)) return unavailable(plainTitle(text));
    return false;
  }

  function renderCallout(name,fold,caption,body,normalize=true) {
    const type=normalize&&Object.hasOwn(aliases,name)?aliases[name]:name;
    const mark=Object.hasOwn(icons,type)?icons[type]:icons.note;
    const title=markdown.parseInline(calloutCaption(caption,name));
    const content=parseBlocks(body);
    const label=`<span class="callout-icon" aria-hidden="true">${mark}</span><span>${title}</span>`;
    return fold
      ? `<details class="callout callout-${type}"${fold==='+'?' open':''}><summary>${label}</summary><div class="callout-body">${content}</div></details>\n`
      : `<div class="callout callout-${type}"><div class="callout-title">${label}</div><div class="callout-body">${content}</div></div>\n`;
  }

  markdown.use({
    renderer: {
      html(token) {
        const source=token.text.trimStart();
        if(!options.metadataOnly&&!options.graphOnly&&!context.inlineHeading&&/^<iframe\b/i.test(source)) {
          const inert=document.createElement('template');
          inert.innerHTML=source;
          const frame=inert.content.firstElementChild;
          const url=frame?.getAttribute('src');
          if(frame?.localName==='iframe'&&inert.content.children.length===1&&videoEmbed(url))
            return webPreview(url,frame.getAttribute('title'));
        }
        return semanticHtml.test(source)?token.text:esc(token.text);
      },
      link(token) { return inlineLink(token,this); },
      image(token) {
        if (videoEmbed(token.href) && !context.inlineHeading) return webPreview(token.href,token.text);
        const [path,...fragment]=token.href.split('#');
        const asset = findAttachment(options.assets,path,context.path);
        if(path&&!/^(?:[a-z][a-z+.-]*:|\/\/)/i.test(path)) reference('file',path,asset,fragment.join('#'));
        if (asset) return context.inlineHeading ? attachmentLink(asset,esc(token.text||path),fragment.join('#'),token.text) : renderAsset(asset,token.text,undefined,fragment.join('#'));
        if (!webUrl(token.href) || options.publication) return `<span class="image-omitted">${esc(token.text||'Image unavailable')}</span>`;
        return false;
      },
      code(token) {
        if (options.graphOnly) return '';
        const language = token.lang?.trim().toLowerCase();
        if (language === 'mermaid' && token.text.length <= 18000)
          return `<div class="mermaid-block"><pre class="mermaid-source"><code>${esc(token.text)}</code></pre></div>`;
        if (language==='dataview') return dataview(token.text,availableNotes,context.note,open);
        if (language==='base') return basesView(yaml(token.text),'',availableNotes,context.note,open);
        if (language==='dataviewjs') return `<div class="query-output"><p>Open this block in Obsidian to run DataviewJS.</p>${codeFrame(token)}</div>`;
        return codeFrame(token);
      },
      heading(token) {
        const base = headingBase(token.text);
        let key=base;
        if (context.anchors) {
          for (let i=2;anchorKeys.has(key);i++) key=`${base}-${i}`;
          anchorKeys.add(key);
          headings.push({id:key,title:plainTitle(token.text),depth:token.depth});
          if(positions?.has(token)) locations.set(key,positions.get(token));
        }
        context.inlineHeading=true;
        try {
          return `<h${token.depth}${context.anchors?` id="heading-${key}"`:''}>${this.parser.parseInline(token.tokens)}</h${token.depth}>\n`;
        } finally { context.inlineHeading=false; }
      },
      paragraph(token) {
        const match = blockRef.exec(token.text);
        if (match) {
          const key = headingKey('^'+match[1]);
          const id = context.anchors && !anchorKeys.has(key) ? ` id="heading-${key}"` : '';
          if (id) {
            anchorKeys.add(key);
            if(positions) {
              const text=token.text.slice(0,match.index);
              const location=positions.get(token);
              const earlier=location?.tokens.slice(0,location.index).findLast(item=>item.type!=='space');
              blocks.set(key,text.trim()?text:earlier?.raw);
            }
          }
          return `<div class="md-block"${id}>${markdown.parseInline(token.text.slice(0,match.index))}</div>\n`;
        }
        const html = this.parser.parseInline(token.tokens);
        return /<(?:div class="(?:web-preview|transclusion|query-output|pdf-preview)|video |audio )/.test(html) ? `<div class="md-paragraph">${html}</div>\n` : `<p>${html}</p>\n`;
      },
      blockquote(token) {
        const match = callout.exec(token.text);
        if (!match) return false;
        const [,name,fold,caption]=match;
        return renderCallout(name.toLowerCase(),fold,caption,token.text.slice(match[0].length));
      }
    },
    extensions: [{
      name:'fuwari-callout',level:'block',start:src=>src.search(/^ {0,3}:{3,}(?:note|tip|important|warning|caution)(?=[\[ \t\n]|$)/im),
      tokenizer:calloutDirective,
      renderer:token=>renderCallout(token.name,'',token.title,token.body,false)
    },{
      name:'fuwari-repository',level:'block',start:src=>src.search(/^ {0,3}::github\{/m),
      tokenizer:repositoryDirective,
      renderer:token=>options.graphOnly?'':repositoryCard(token.repo)
    },{
      name:'obsidian-wiki',level:'inline',start:src=>src.search(/!?\[\[/),
      tokenizer(value) {
        const match = wiki.exec(value);
        if (match) return {type:'obsidian-wiki',raw:match[0],value:match[2],embed:Boolean(match[1])};
      },
      renderer(token) {
        const {name,heading,label,options:dimension} = wikiParts(token.value);
        const target = name ? findNote(notes,name,context.path) : context.note;
        const asset = name && findAttachment(options.assets,name,context.path);
        if (token.embed && webUrl(name)) return context.inlineHeading ? `<a href="${esc(name)}">${esc(label)}</a>` : webPreview(name,label);
        if (/\.canvas$/i.test(name)) {
          const board=findFile(options.boards??[],name,context.path,item=>item.path||item.title+'.canvas');
          reference('canvas',name,board,heading);
          return board && (!options.boardsApproved||options.boardsApproved.has(board.id))
            ? `<a href="${boardUrl(board)}">${esc(label)}</a>` : unavailable(label);
        }
        if (/\.base$/i.test(name)) {
          const base = findFile(options.bases??[],name,context.path,item=>item.path);
          reference('base',name,base);
          if(base&&!token.embed) return `<a href="${fileHref(base.path)}">${esc(label)}</a>`;
          if (context.inlineHeading) return esc(label);
          if (options.graphOnly) return '';
          if (base && (!options.basesApproved || options.basesApproved.has(base.path))) {
            baseKeys.add(base.path);
            return basesView(yaml(base.text),heading,availableNotes,context.note,open);
          }
          return unavailable(label);
        }
        if (asset) {
          reference('file',name,asset,heading);
          if (!token.embed || context.inlineHeading) return attachmentLink(asset,esc(label),heading,label);
          return renderAsset(asset,dimension && !/^\d+(?:x\d+)?$/.test(dimension)?dimension:'',Math.min(1600,Number(dimension?.split('x')[0]))||undefined,heading);
        }
        reference('note',name||'#'+heading,target,headingKey(heading));
        if (!target || !allowed(target)) return unavailable(label);
        targets.add(target.id);
        if (!token.embed || context.inlineHeading) return `<a href="${noteUrl(target,headingKey(heading))}">${esc(label)}</a>`;
        if (options.graphOnly) return '';
        const section = context.stack.has(target.id) || cap.depth >= 8 ? undefined : noteSection(target.body,heading);
        if (section === undefined || section.length > cap.remaining) return unavailable('Embedded note or section unavailable');
        cap.remaining -= section.length;
        cap.depth++;
        const previous = {...context};
        Object.assign(context,{note:target,path:notePath(target),stack:new Set([...context.stack,target.id]),anchors:false});
        const content = parseBlocks(section);
        Object.assign(context,previous);
        cap.depth--;
        return `<div class="transclusion"><a class="embed-source" href="${noteUrl(target,headingKey(heading))}">${esc(label)}</a>${content}</div>`;
      }
    },{
      name:'obsidian-mark',level:'inline',start:src=>src.indexOf('=='),
      tokenizer(value) {
        const match = /^==([^=\n]+)==/.exec(value);
        if (match) return {type:'obsidian-mark',raw:match[0],text:match[1]};
      },
      renderer(token) { return `<mark>${esc(token.text)}</mark>`; }
    },{
      name:'obsidian-footnote-definition',level:'block',start:src=>src.search(/^\[\^[^\]\s]+\]:/m),
      tokenizer(value) {
        const match=/^\[\^([^\]\s]+)\]:[ \t]*([^\n]*)(?:\n((?:(?: {4}|\t)[^\n]*(?:\n|$))*))?(?:\n+|$)?/.exec(value);
        if (match) return {type:'obsidian-footnote-definition',raw:match[0],key:match[1],content:match[2]+'\n'+(match[3]??'').replace(/^(?: {4}|\t)/gm,'')};
      },
      renderer(token) {
        const key='footnote-'+slug(token.key);
        const id=context.anchors&&!anchorKeys.has(key)?` id="heading-${key}"`:'';
        if(id) {
          anchorKeys.add(key);
          if(positions) blocks.set(key,token.content);
        }
        return `<div class="footnote"${id}><span>${esc(token.key)}</span>${parseBlocks(token.content)}</div>\n`;
      }
    },{
      name:'obsidian-footnote',level:'inline',start:src=>src.indexOf('[^'),
      tokenizer(value) {
        const match=/^\[\^([^\]\s]+)\]/.exec(value);
        if(match) return {type:'obsidian-footnote',raw:match[0],key:match[1]};
      },
      renderer(token) {
        const key='footnote-'+slug(token.key);
        const body=context.note&&context.anchors?`<a href="${noteUrl(context.note,key)}">${esc(token.key)}</a>`:esc(token.key);
        return `<sup class="footnote-ref">${body}</sup>`;
      }
    },{
      name:'obsidian-comment-block',level:'block',start:src=>src.search(/^%%/m),
      tokenizer(value) {
        const match=/^%%[\s\S]*?%%[ \t]*(?:\n+|$)/.exec(value);
        if (match) return {type:'obsidian-comment-block',raw:match[0]};
      },
      renderer() { return ''; }
    },{
      name:'obsidian-comment',level:'inline',start:src=>src.indexOf('%%'),
      tokenizer(value) {
        const match = /^%%[\s\S]*?%%/.exec(value);
        if (match) return {type:'obsidian-comment',raw:match[0]};
      },
      renderer() { return ''; }
    },{
      name:'obsidian-math-block',level:'block',start:src=>src.search(/^\$\$/m),
      tokenizer(value) {
        const match = /^\$\$[ \t]*\n?([\s\S]+?)\n?\$\$[ \t]*(?:\n+|$)/.exec(value);
        if (match) return {type:'obsidian-math-block',raw:match[0],text:match[1].trim()};
      },
      renderer(token) { return `<div class="math-block">${math(token.text,true)}</div>\n`; }
    },{
      name:'obsidian-math-inline',level:'inline',start:src=>src.indexOf('$'),
      tokenizer(value) {
        const match = /^\$(?![\s$])([^$\n]*?\S)\$(?![\d$])/.exec(value);
        if (match) return {type:'obsidian-math-inline',raw:match[0],text:match[1]};
      },
      renderer(token) { return math(token.text,false); }
    }]
  });
  const parsed=parseBlocks(body);
  if(options.metadataOnly) return {headings,anchors:anchorKeys,locations,blocks,targets};
  const content = document.createElement('template');
  content.innerHTML = DOMPurify.sanitize(parsed,{
    USE_PROFILES:{html:true,mathMl:true},
    FORBID_TAGS:['style','form','iframe'],FORBID_ATTR:['style'],ALLOW_DATA_ATTR:false,
    ADD_URI_SAFE_ATTR:['data-vault-src','data-pdf-src'],
    ADD_ATTR:['data-copy-code','data-line','data-video-src','data-pdf','data-open-pdf','data-pdf-src','data-vault-src','data-pdf-title','data-pdf-page','data-pdf-height','data-load-repository','data-ansi-fg','data-ansi-bg','data-indent']
  });
  for (const link of content.content.querySelectorAll('a[href]')) {
    if (webUrl(link.getAttribute('href'))) {
      link.target='_blank';
      link.rel='noopener noreferrer';
    }
  }
  for(const media of content.content.querySelectorAll('img[data-vault-src],audio[data-vault-src],video[data-vault-src]')) {
    const value=media.dataset.vaultSrc;
    if(value.startsWith('blob:')) media.setAttribute('src',value);
    media.removeAttribute('data-vault-src');
  }
  for (const image of content.content.querySelectorAll('img')) {
    image.loading='lazy';
    image.referrerPolicy='no-referrer';
  }
  for(const span of content.content.querySelectorAll('[data-ansi-fg],[data-ansi-bg],[data-indent]')) {
    for(const [attr,property] of [['ansiFg','color'],['ansiBg','background-color']]) {
      const value=span.dataset[attr];
      if(/^#[0-9a-f]{6}$/.test(value??'')) span.style.setProperty(property,value);
      delete span.dataset[attr];
    }
    if(/^(?:[1-9]|[12][0-9]|3[0-2])$/.test(span.dataset.indent??'')) span.style.setProperty('--code-indent',span.dataset.indent+'ch');
    delete span.dataset.indent;
  }
  const first=content.content.firstElementChild;
  const firstHeading=first?.tagName==='H1' ? first.textContent.trim() : undefined;
  return {html:content.innerHTML,headings,targets,anchors:anchorKeys,assetKeys,assetRefs:[...assetRefs.values()],baseKeys,firstHeading};
}

export function renderCanvasCard(node,board,notes,options={}) {
  if (node.type==='link') return webPreview(node.url);
  if (node.type==='group') return '';
  const context = {...options,source:board.path,anchors:false};
  if (node.type==='file') {
    const asset=findCanvasFile(options.assets??[],node.file,board.path,asset=>asset.path);
    const note=findCanvasFile(notes,node.file,board.path,notePath,withoutMarkdown)??findNote(notes,node.file,board.path);
    const missing='<span class="missing">File unavailable</span>';
    if (asset) {
      if (options.assetsApproved && !options.assetsApproved.has(asset.path)) return missing;
      return `<div class="md">${attachment(asset,undefined,undefined,node.subpath)}</div>`;
    }
    const base=findCanvasFile(options.bases??[],node.file,board.path,item=>item.path);
    if (base) {
      if (options.basesApproved && !options.basesApproved.has(base.path)) return missing;
      const available=notes.filter(item=>!item.unlisted&&(!options.approved||options.approved.has(item.id)));
      const view=decodePath(String(node.subpath??'').replace(/^#/,''));
      return `<div class="md">${basesView(yaml(base.text),view,available,undefined,item=>noteUrl(item))}</div>`;
    }
    if (!note || (options.approved && !options.approved.has(note.id))) return missing;
    const section=noteSection(note.body,node.subpath);
    return `<a class="card-source" href="${noteUrl(note,headingKey(node.subpath))}">Open ${esc(noteDisplayTitle(note))}</a>
      <div class="md">${section===undefined?'<span class="missing">Section unavailable</span>':renderMarkdown(section,notes,note,{...context,source:notePath(note)}).html}</div>`;
  }
  return `<div class="md">${renderMarkdown(typeof node.text==='string'?node.text:'',notes,undefined,context).html}</div>`;
}

function frontmatter(value) {
  const match = /^---\r?\n([\s\S]*?)^---[ \t]*(?:\r?\n|$)/m.exec(value);
  if (!match || match.index !== 0) return { fields:{}, body:value, header:'' };
  return { fields:yaml(match[1]), body:value.slice(match[0].length), header:match[0] };
}

const textProperty = value => typeof value==='string'?value:'';
const listProperty = value => (Array.isArray(value)?value:typeof value==='string'?[value]:[])
  .filter(item=>['string','number','boolean'].includes(typeof item)).map(String);

export function parseNote(value, filename) {
  const {fields,body,header}=frontmatter(value.replace(/^\uFEFF/,''));
  const title=textProperty(fields.title)||(/^ {0,3}#(?:[ \t]|$)/m.test(body)
    ? new Marked().lexer(body).find(token=>token.type==='heading'&&token.depth===1)?.text.trim()
    : undefined)||withoutMarkdown(filename);
  const display={title,folder:textProperty(fields.folder)||'Imported',tags:listProperty(fields.tags??fields.tag).map(tag=>tag.replace(/^#/,'')),
    aliases:listProperty(fields.aliases??fields.alias),summary:textProperty(fields.summary)||textProperty(fields.description),
    date:textProperty(fields.date)||textProperty(fields.published)||new Date().toISOString().slice(0,10)};
  return {...display,body,properties:fields,frontmatter:header,importedFields:display};
}

export function noteMarkdown(note) {
  if (note.importedFields && ['title','folder','tags','aliases','summary','date']
    .every(key=>JSON.stringify(note[key])===JSON.stringify(note.importedFields[key]))) return (note.frontmatter??'')+note.body;
  const fields={...(note.properties??{}),title:note.title,folder:note.folder,tags:note.tags,
    aliases:note.aliases??[],summary:note.summary,date:note.date};
  return '---\n'+dump(fields,{schema:JSON_SCHEMA,noRefs:true,lineWidth:-1,skipInvalid:true})+'---\n'+note.body;
}
