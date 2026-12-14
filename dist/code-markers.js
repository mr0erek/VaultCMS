// Read fence metadata without treating whitespace inside a marker or title as a separator.
export function codeOptions(meta) {
  const groups=new Map();
  const specs=[];
  const expression=/(?:^|\s+)(?:(\w+)=)?(\{(?:[^{}"'\\]|\\.|"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*')*\}|"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|\/(?:[^/\\\n]|\\.)+\/[a-z]*|\S+)/g;
  for(const [,key='',token] of meta.slice(0,4096).matchAll(expression)) {
    if(!key||['mark','ins','del'].includes(key)) {
      if('{/"\''.includes(token[0])) specs.push({kind:key||'mark',token});
      else if(key&&/^[0-9,-]+$/.test(token)) specs.push({kind:key,token:'{'+token+'}'});
      else if(!key) groups.set(token,'true');
    } else groups.set(key,unquote(token));
  }
  return {groups,specs:specs.slice(0,32)};
}

function unquote(value) {
  return /^["']/.test(value)?value.slice(1,-1).replace(/\\(['"\\])/g,'$1'):value;
}

function lineRanges(value) {
  const matches=/(?:^|,)[ \t]*(?:("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*')[ \t]*:[ \t]*)?(\d{1,6})(?:[ \t]*-[ \t]*(\d{1,6}))?[ \t]*(?=,|$)/g;
  return [...value.replace(/^\{|\}$/g,'').matchAll(matches)].map(([,label='',from,to=from])=>
    ({from:Number(from),to:Number(to),label:unquote(label)}));
}

function markerRegex(token) {
  const last=token.lastIndexOf('/');
  const pattern=token.slice(1,last);
  const flags=token.slice(last+1);
  const structure=pattern.replace(/\\[^\d]/g,'x').replace(/\[(?:[^\]\\]|\\.)*\]/g,'x').replace(/\(\?:/g,'(');
  // Bound synchronous work in the shared browser renderer.
  if(pattern.length>120||!/^[imu]*$/.test(flags)||/\\[1-9k]|\(\?|[{}]|\)[+*?]/.test(structure)||
    (structure.match(/[+*?]/g)?.length??0)>1||(structure.match(/[|()]/g)?.length??0)>12) return null;
  try { return new RegExp(pattern,flags+'gd'); } catch { return null; }
}

export function prepareMarkers(specs) {
  const lines=[],words=[];
  for(const {kind,token} of specs) {
    if(token.startsWith('{')) {
      lines.push(...lineRanges(token).map(range=>({...range,kind})));
    } else if(token.startsWith('/')) {
      const regex=markerRegex(token);
      if(regex) words.push({kind,regex});
    } else {
      const literal=unquote(token);
      if(literal) words.push({kind,literal});
    }
  }
  return {lines,words};
}

export function inlineRanges(line,words) {
  const found=[];
  for(const {kind,regex,literal} of words) {
    if(found.length>=128) break;
    if(literal) {
      for(let from=0;found.length<128;) {
        const start=line.indexOf(literal,from);
        if(start===-1) break;
        from=start+literal.length;
        found.push({from:start,to:from,kind});
      }
    } else if(line.length<=1024) {
      for(const match of line.matchAll(regex)) {
        for(const range of match.indices.length>1?match.indices.slice(1):match.indices) {
          if(range&&range[1]>range[0]) found.push({from:range[0],to:range[1],kind});
        }
        if(found.length>=128) break;
      }
    }
  }
  return found;
}

export const collapseRanges=lineRanges;
