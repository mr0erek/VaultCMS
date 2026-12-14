import { esc } from './text.js';

const calloutOpen=/^ {0,3}(:{3,})(note|tip|important|warning|caution)(?:\[([^\n]*?)\])?[ \t]*(?:\n|$)/i;
const calloutClose=/^ {0,3}(:{3,})[ \t]*(?:\n|$)/;
const fence=/^ {0,3}(`{3,}|~{3,})([^\n]*)/;

export function calloutDirective(source) {
  const open=calloutOpen.exec(source);
  if(!open) return;
  const stack=[open[1].length];
  const offset=open[0].length;
  let cursor=offset;
  let code;
  while(cursor<source.length) {
    const next=source.indexOf('\n',cursor);
    const end=next===-1?source.length:next+1;
    const line=source.slice(cursor,end);
    const delimiter=fence.exec(line);
    if(code) {
      if(delimiter&&delimiter[1][0]===code[0]&&delimiter[1].length>=code.length&&!delimiter[2].trim()) code=undefined;
    } else if(delimiter) {
      code=delimiter[1];
    } else {
      const nested=calloutOpen.exec(line);
      if(nested) {
        if(stack.length>=16) return;
        stack.push(nested[1].length);
      } else if(calloutClose.exec(line)?.[1].length===stack.at(-1)) {
        stack.pop();
        if(!stack.length) return {type:'fuwari-callout',raw:source.slice(0,end),name:open[2].toLowerCase(),title:open[3]??'',body:source.slice(offset,cursor)};
      }
    }
    cursor=end;
  }
}

export function repositoryDirective(source) {
  const match=/^ {0,3}::github\{[ \t]*repo[ \t]*=[ \t]*(["'])([A-Za-z0-9][A-Za-z0-9-]{0,38}\/[A-Za-z0-9_][A-Za-z0-9_.-]{0,99})\1[ \t]*\}[ \t]*(?:\n|$)/.exec(source);
  if(match) return {type:'fuwari-repository',raw:match[0],repo:match[2]};
}

export function repositoryCard(repo) {
  const name=esc(repo);
  return `<div class="repository-card">
    <div class="repository-label">GitHub repository</div>
    <a class="repository-name" href="https://github.com/${name}">${name}</a>
    <p class="repository-description" hidden></p>
    <div class="repository-actions">
      <button type="button" data-load-repository="${name}">Load repository details</button>
      <span class="repository-status" role="status"></span>
    </div>
  </div>\n`;
}
