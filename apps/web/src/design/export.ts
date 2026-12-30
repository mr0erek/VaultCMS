import { caption, color, type Board } from '../canvasModel';
import { toDesign } from './upstream/ai-format';
import { graph } from './model';

export function download(blob: Blob, filename: string) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 30000);
}
// Never collect rendered DOM: linked notes and owner-only attachment previews stay out.
export function diagram(board: Board, resolution=2, transparent=false) {
  const nodes = board.nodes;
  const minX = Math.min(...nodes.map(n => n.x)) - 32, minY = Math.min(...nodes.map(n => n.y)) - 32;
  const w = Math.max(...nodes.map(n => n.x + n.width)) - minX + 32;
  const h = Math.max(...nodes.map(n => n.y + n.height)) - minY + 32;
  const scale = Math.min(resolution, 4096/w, 4096/h);
  const width = Math.ceil(w*scale), height = Math.ceil(h*scale);
  const esc = (text: string) => text.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;')
    .replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g,'');
  const parts = [`<svg xmlns="http://www.w3.org/2000/svg" viewBox="${minX} ${minY} ${w} ${h}" width="${width}" height="${height}" font-family="sans-serif" font-size="15" fill="#202940">
    <defs><marker id="arrow" orient="auto-start-reverse" refX="8" refY="4" markerWidth="8" markerHeight="8"><path d="M0 0 L8 4 L0 8Z"/></marker></defs>
    <rect x="${minX}" y="${minY}" width="${w}" height="${h}" fill="${transparent?'none':'#f5f6fa'}"/>`];
  const byId = new Map(nodes.map(n => [n.id,n]));
  for (const n of [...nodes].sort((a,b) => Number(b.type==='group')-Number(a.type==='group'))) {
    const fill = color(n.color) ?? '#8581bc';
    const lines = (n.text || caption(n)).slice(0,2000).split('\n').flatMap(line =>
      line.match(new RegExp(`.{1,${Math.max(1,Math.floor((n.width-22)/9))}}`, 'gu')) ?? ['']);
    parts.push(`<svg x="${n.x}" y="${n.y}" width="${n.width}" height="${n.height}" overflow="hidden">
      <rect x="1" y="1" width="${Math.max(0,n.width-2)}" height="${Math.max(0,n.height-2)}" rx="10" stroke="${fill}" stroke-width="2" fill="${n.type==='group'?fill:'white'}" fill-opacity="${n.type==='group'?'.12':'1'}"/>
      ${lines.slice(0,Math.floor(n.height/20)).map((line,i)=>`<text x="10" y="${21+i*20}">${esc(line)}</text>`).join('')}</svg>`);
  }
  function end(id: string, side: string) {
    const n = byId.get(id)!;
    return [n.x+n.width*(side==='left'?0:side==='right'?1:.5), n.y+n.height*(side==='top'?0:side==='bottom'?1:.5)];
  }
  for (const e of board.edges) {
    const [x,y] = end(e.fromNode,e.fromSide ?? 'right'), [u,v] = end(e.toNode,e.toSide ?? 'left');
    parts.push(`<path d="M${x} ${y} L${u} ${v}" stroke="${color(e.color) ?? '#5b647d'}" stroke-width="2" marker-end="${e.toEnd==='none'?'none':'url(#arrow)'}" marker-start="${e.fromEnd==='arrow'?'url(#arrow)':'none'}"/>
      <text x="${(x+u)/2}" y="${(y+v)/2-5}" text-anchor="middle">${esc(e.label ?? '')}</text>`);
  }
  return { width, height, svg: new Blob([...parts,'</svg>'], { type: 'image/svg+xml' }) };
}
export async function exportBoard(board: Board, format: string, resolution=2, transparent=false, copy=false) {
  const text = (value:string, name:string)=>copy?navigator.clipboard.writeText(value):download(new Blob([value]),name);
  if (format === 'Canvas') return text(JSON.stringify(board),'Board.canvas');
  if (format === 'JSON') {
    const { nodes, edges } = graph(board);
    return text(JSON.stringify(toDesign(nodes,edges),null,2), 'Architecture.json');
  }
  if (format === 'Mermaid') {
    const clean = (s: string) => s.replace(/[^\p{L}\p{N} ._-]/gu,' ');
    const index = new Map(board.nodes.map((n,i)=>[n.id,`n${i}`]));
    const lines = board.nodes.map(n=>`${index.get(n.id)}["${clean(caption(n))}"]`);
    for (const e of board.edges) lines.push(`${index.get(e.fromNode)} ${e.fromEnd==='arrow'?'<':''}--${e.toEnd==='none'?'-':'>'}${e.label?`|"${clean(e.label)}"|`:''} ${index.get(e.toNode)}`);
    return text(['flowchart TD',...lines].join('\n'), 'Board.mmd');
  }
  const { svg, width, height } = diagram(board,resolution,transparent);
  if (format === 'SVG') return copy?navigator.clipboard.writeText(await svg.text()):download(svg,'Board.svg');
  const image = new Image();
  image.src = URL.createObjectURL(svg);
  try {
    await image.decode();
    const canvas = document.createElement('canvas');
    canvas.width = width; canvas.height = height;
    canvas.getContext('2d')!.drawImage(image,0,0);
    const blob=await new Promise<Blob>((resolve,reject)=>canvas.toBlob(b=>b?resolve(b):reject(Error('Image too large.'))));
    if (copy) return navigator.clipboard.write([new ClipboardItem({'image/png':blob})]);
    download(blob,'Board.png');
  } finally { URL.revokeObjectURL(image.src); }
}
