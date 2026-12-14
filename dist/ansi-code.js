import { esc } from './text.js';

const palette=['#1e232b','#e76e78','#71c598','#dec383','#79aceb','#c597e6','#72c9d4','#d6dce5',
  '#707987','#ff939c','#99e1b4','#ffe0a0','#a6caff','#e4b4ff','#9ce8f1','#ffffff'];
const hex=rgb=>'#'+rgb.map(value=>value.toString(16).padStart(2,'0')).join('');
const byte=value=>Number.isInteger(value)&&value>=0&&value<=255;

function indexedColor(n) {
  if(!byte(n)) return '';
  if(n<16) return palette[n];
  if(n>=232) return hex(Array(3).fill(8+(n-232)*10));
  const value=n-16;
  return hex([Math.floor(value/36),Math.floor(value/6)%6,value%6].map(v=>v===0?0:55+40*v));
}

export function ansiLines(source) {
  const lines=[];
  const active={};
  const sequence=/\x1b\[([0-?]*)([ -/]*)([@-~])/g;
  function colorSpan(raw) {
    if(!raw) return '';
    const classes=['bold','dim','italic','underline','strike'].filter(name=>active[name]).map(name=>'ansi-'+name).join(' ');
    const fg=active.inverse?(active.bg??palette[0]):active.fg;
    const bg=active.inverse?(active.fg??palette[7]):active.bg;
    if(!classes&&!fg&&!bg) return esc(raw);
    return '<span'+(classes?' class="'+classes+'"':'')+(fg?' data-ansi-fg="'+fg+'"':'')+
      (bg?' data-ansi-bg="'+bg+'"':'')+'>'+esc(raw)+'</span>';
  }
  function apply(values) {
    for(let i=0;i<values.length;i++) {
      const value=values[i];
      if(!value) { for(const key in active) delete active[key]; }
      else if(value===1) active.bold=true;
      else if(value===2) active.dim=true;
      else if(value===3) active.italic=true;
      else if(value===4) active.underline=true;
      else if(value===7) active.inverse=true;
      else if(value===9) active.strike=true;
      else if(value===22) active.bold=active.dim=false;
      else if(value===23) active.italic=false;
      else if(value===24) active.underline=false;
      else if(value===27) active.inverse=false;
      else if(value===29) active.strike=false;
      else if(value===39) delete active.fg;
      else if(value===49) delete active.bg;
      else if(value>=30&&value<=37) active.fg=palette[value-30];
      else if(value>=40&&value<=47) active.bg=palette[value-40];
      else if(value>=90&&value<=97) active.fg=palette[value-82];
      else if(value>=100&&value<=107) active.bg=palette[value-92];
      else if(value===38||value===48) {
        const key=value===38?'fg':'bg';
        const mode=values[++i];
        if(mode===5) active[key]=indexedColor(values[++i]);
        if(mode===2) {
          const rgb=values.slice(i+1,i+4);
          if(rgb.length===3&&rgb.every(byte)) active[key]=hex(rgb);
          i+=3;
        }
      }
    }
  }
  // Discard terminal control strings and render only SGR styling.
  const clean=source.replace(/\x1b\][^\x07\x1b]*(?:\x07|\x1b\\|$)/g,'');
  for(const line of clean.split('\n')) {
    let html='',plain='',offset=0;
    for(const match of line.matchAll(sequence)) {
      const part=line.slice(offset,match.index).replace(/\x1b/g,'');
      html+=colorSpan(part);
      plain+=part;
      if(match[3]==='m'&&/^[\d;]*$/.test(match[1])&&!match[2]) apply(match[1].split(';').map(Number));
      offset=match.index+match[0].length;
    }
    const end=line.slice(offset).replace(/\x1b/g,'');
    lines.push({plain:plain+end,html:html+colorSpan(end)});
  }
  return lines;
}
