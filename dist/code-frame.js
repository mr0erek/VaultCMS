import { esc } from './text.js';
import highlight from './vendor/highlight.js';
import { ansiLines } from './ansi-code.js';
import { codeOptions, collapseRanges, inlineRanges, prepareMarkers } from './code-markers.js';

const languageId=/^[a-z0-9_+-]{1,36}$/i;
const terminal=/^(?:ansi|bash|bat|cmd|console|fish|powershell|ps1|sh|shell|shellsession|zsh)$/i;
const within=(range,line)=>line>=range.from&&line<=range.to;
const markerClass={mark:'code-marked',ins:'code-inserted',del:'code-deleted'};
const importance={mark:1,ins:2,del:3};
const topMarker=items=>items.reduce((best,item)=>!best||importance[item.kind]>importance[best.kind]?item:best,null);

function splitHighlighted(html) {
  const open=[];
  return html.split('\n').map(line=>{
    const prefix=open.join('');
    for(const tag of line.match(/<span\b[^>]*>|<\/span>/g)??[]) {
      if(tag.startsWith('</')) open.pop();
      else open.push(tag);
    }
    return prefix+line+'</span>'.repeat(open.length);
  });
}

function fileCaption(source) {
  const match=/^\s*(?:\/\/|#|<!--|\/\*)[ \t]*([\w./@-]+\.[A-Za-z0-9]{1,12})[ \t]*(?:-->|\*\/)?[ \t]*$/.exec(source.split('\n',1)[0]);
  return match?.[1]??'';
}

function codeLines(source,language) {
  if(language==='ansi') return ansiLines(source);
  const markup=language&&highlight.getLanguage(language)
    ?highlight.highlight(source,{language,ignoreIllegals:true}).value:esc(source);
  const plain=source.split('\n');
  return splitHighlighted(markup).map((html,index)=>({plain:plain[index],html}));
}

const entities={'&amp;':'&','&lt;':'<','&gt;':'>','&quot;':'"','&#x27;':"'",'&#39;':"'"};

function decorate(html,ranges) {
  if(!ranges.length) return html;
  const edges=[...new Set(ranges.flatMap(({from,to})=>[from,to]))].sort((a,b)=>a-b);
  const runs=edges.slice(0,-1).flatMap((from,index)=>{
    const marker=topMarker(ranges.filter(range=>range.from<=from&&range.to>from));
    return marker?[{from,to:edges[index+1],kind:marker.kind}]:[];
  });
  let offset=0,current=0;
  return html.split(/(<\/?span\b[^>]*>)/).map(part=>{
    if(part.startsWith('<')) return part;
    const text=part.replace(/&(?:amp|lt|gt|quot|#x27|#39);/g,value=>entities[value]);
    const end=offset+text.length;
    let result='',position=offset;
    while(current<runs.length&&runs[current].from<end) {
      const run=runs[current];
      if(run.to>position) {
        const from=Math.max(run.from,position);
        const to=Math.min(run.to,end);
        result+=esc(text.slice(position-offset,from-offset))+
          '<span class="code-inline '+markerClass[run.kind]+'">'+esc(text.slice(from-offset,to-offset))+'</span>';
        position=to;
      }
      if(run.to>end) break;
      current++;
    }
    result+=esc(text.slice(position-offset));
    offset=end;
    return result;
  }).join('');
}

function diffLines(source,language,options) {
  if(language!=='diff'&&options.get('useDiffSyntax')!=='true') return {source,types:[]};
  const rows=source.split('\n');
  const patch=rows.some(row=>/^(?:@@|--- |\+\+\+ |\*\*\* |diff |\d+(?:,\d+)?[acd]\d)/.test(row));
  let inHunk=false;
  const types=rows.map(row=>{
    if(/^diff /.test(row)) inHunk=false;
    if(/^@@+ /.test(row)) inHunk=true;
    if(patch&&!inHunk&&/^(?:---|\+\+\+) /.test(row)) return '';
    return row.startsWith('+')?'ins':row.startsWith('-')?'del':'';
  });
  if(patch||!types.some(Boolean)) return {source,types};
  const removeSpace=rows.every((row,index)=>!row||(types[index]?/^[+-] /.test(row):row.startsWith('  ')));
  const normalized=rows.map((row,index)=>types[index]?row.slice(removeSpace?2:1):removeSpace?row.slice(2):row);
  return {source:normalized.join('\n'),types};
}

export function codeFrame(token) {
  if(token.text.length>100000) return '<pre><code>'+esc(token.text)+'</code></pre>';
  // The Markdown lexer unescapes punctuation in the info string before regex markers are parsed.
  const fenceInfo=/^ {0,3}(?:`{3,}|~{3,})([^\r\n]*)/.exec(token.raw??'')?.[1];
  const [,name='',meta='']=/^(\S*)\s*([\s\S]*)$/.exec((fenceInfo??token.lang??'').trim())??[];
  const {groups:options,specs}=codeOptions(meta);
  const language=(languageId.test(name)?name:'').toLowerCase();
  const override=options.get('lang')??'';
  const syntax=languageId.test(override)?override.toLowerCase():language;
  const wrap=options.get('wrap')!=='false';
  const indent=wrap&&options.get('preserveIndent')!=='false';
  const defaultFrame=terminal.test(language)?'terminal':'code';
  const askedFrame=options.get('frame');
  const frame=['code','terminal','none'].includes(askedFrame)?askedFrame:defaultFrame;
  const caption=frame==='code'&&!options.has('title')?fileCaption(token.text):'';
  const title=options.get('title')||caption||(frame==='terminal'?'Terminal':language||'Plain text');
  const numbered=options.get('showLineNumbers')==='true'&&!options.has('hideLineNumbers');
  const requested=Number(options.get('startLineNumber'));
  const start=Number.isSafeInteger(requested)&&requested>0&&requested<1000000?requested:1;
  const markers=prepareMarkers(specs);
  const collapsed=collapseRanges(options.get('collapse')??'');
  const captionEnd=token.text.indexOf('\n');
  const source=caption?(captionEnd<0?'':token.text.slice(captionEnd+1)):token.text;
  const diff=diffLines(source,language,options);
  const grouped=[];
  for(const [index,{plain,html}] of codeLines(diff.source,syntax).entries()) {
    const row=index+1;
    const marker=topMarker(markers.lines.filter(range=>within(range,row)));
    const kind=marker?.kind??diff.types[index];
    const hidden=collapsed.some(range=>within(range,row));
    if(grouped.at(-1)?.hidden!==hidden) grouped.push({hidden,rows:[]});
    const label=marker?.from===row&&marker.label;
    const spaces=indent?Math.min(32,/^[ \t]*/.exec(plain)[0].replace(/\t/g,'    ').length):0;
    const lineNumber=numbered?' data-line="'+(start+index)+'"':'';
    const indentAttr=spaces?' data-indent="'+spaces+'"':'';
    const rendered=decorate(html,inlineRanges(plain,markers.words));
    const labelMarkup=label?`<span class="code-marker-label">${esc(label)}</span>`:'';
    grouped.at(-1).rows.push(`<span class="code-line${kind?' '+markerClass[kind]:''}"${lineNumber}>`+
      `${labelMarkup}<span class="code-text"${indentAttr}>${rendered}</span></span>`);
  }
  const content=grouped.map(({hidden,rows})=>hidden
    ?`<details class="code-collapse"><summary>${rows.length} collapsed ${rows.length===1?'line':'lines'}</summary>${rows.join('')}</details>`
    :rows.join('')).join('');
  const header=frame==='none'?'':`<span class="code-caption">${esc(title)}</span>${syntax&&title.toLowerCase()!==syntax?`<span class="code-language">${esc(syntax)}</span>`:''}`;
  return `<div class="code-frame code-frame-${frame}${wrap?' code-wrap':''}">
    <div class="code-bar">${header}<button type="button" data-copy-code="">Copy</button></div>
    <div class="code-scroll" tabindex="0" aria-label="Code block"><div class="code-body hljs language-${syntax}">${content}</div></div></div>\n`;
}
