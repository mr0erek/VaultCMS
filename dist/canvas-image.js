import { componentDetails, components } from './architecture.js';
import { bounds, cleanBoard, cleanExtras, edgePath, canvasColor, strokePath } from './canvas-data.js';
import { esc } from './text.js';
import { faceRules, fonts } from './appearance.js';
import { paintDiagrams } from './obsidian-diagrams.js';
import { asDataUrl } from './site-profile.js';

function caption(node) {
  const component=componentDetails(node);
  if (component) return [component.name,components[component.component].label];
  if (node.type==='file') return [String(node.file??'File').split('/').at(-1).replace(/\.md$/i,''),'Note'];
  if (node.type==='link') {
    try { return [new URL(node.url).hostname,'Website']; }
    catch { return ['Website','']; }
  }
  if (node.type==='group') return [String(node.label||'Group'),''];
  return [String(node.text??'').split('\n').find(line=>line.trim())?.replace(/^#+\s*/,'').replace(/[*`]/g,'')||'Markdown','Text card'];
}

const clampText = (value,width) => {
  const limit=Math.floor(width/8);
  if(limit<1) return '';
  return value.length>limit?value.slice(0,Math.max(0,limit-1))+'…':value;
};

export function canvasSvg(board,styles,snapshot) {
  const {nodes,edges}=cleanBoard(board);
  const {strokes}=cleanExtras(board.vaultMeta);
  const b=bounds(nodes,strokes);
  const margin=22;
  const dimensions={width:Math.ceil(b.w+margin*2),height:Math.ceil(b.h+margin*2)};
  const {width,height}=dimensions;
  const byId=new Map(nodes.map(node=>[node.id,node]));
  const card=node=>{
    const markup=snapshot?.cards.get(node.id);
    if (markup) return `<foreignObject x="${node.x}" y="${node.y}" width="${node.width}" height="${node.height}">${markup}</foreignObject>`;
    const [title,type]=caption(node);
    const line=canvasColor(node.color,styles.palette)||styles.line;
    const x=node.x+13,y=node.y+24;
    const badge=type&&node.height>51
      ? `<text x="${x}" y="${y}" fill="${esc(styles.soft)}" font-size="11">${esc(clampText(type.toUpperCase(),node.width-26))}</text>`:'';
    const titleY=badge?y+21:y;
    const content=node.height>39 ? `<text x="${x}" y="${titleY}" fill="${esc(styles.text)}" font-size="15" font-weight="600">${esc(clampText(title.replace(/\s+/g,' '),node.width-26))}</text>`:'';
    return `<rect x="${node.x}" y="${node.y}" width="${node.width}" height="${node.height}" rx="8" fill="${esc(node.type==='group'?styles.group:styles.node)}" stroke="${esc(line)}"${node.type==='group'?' stroke-dasharray="5 4"':''}/>${badge}${content}`;
  };
  const svg=`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="${b.x-margin} ${b.y-margin} ${width} ${height}" font-family="system-ui,sans-serif">
  <title>${esc(board.title)}</title>
  ${snapshot?`<style>${esc(snapshot.css)}</style>`:''}
  <defs>
    ${edges.map((edge,index)=>`<marker id="image-arrow-${index}" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="5" markerHeight="5" orient="auto-start-reverse">
      <path d="M0 0 10 5 0 10Z" fill="${esc(canvasColor(edge.color,styles.palette)||styles.line)}"/></marker>`).join('')}
    ${snapshot?.grid?`<pattern id="image-grid" patternUnits="userSpaceOnUse" width="20" height="20">
      <circle cx="1" cy="1" r="1" fill="${esc(styles.line)}" opacity=".45"/></pattern>`:''}
  </defs>
  ${!snapshot?.transparent?`<rect x="${b.x-margin}" y="${b.y-margin}" width="${width}" height="${height}" fill="${esc(styles.background)}"/>`:''}
  ${snapshot?.grid?`<rect x="${b.x-margin}" y="${b.y-margin}" width="${width}" height="${height}" fill="url(#image-grid)"/>`:''}
  ${nodes.filter(node=>node.type==='group').map(card).join('')}
  ${strokes.map(stroke=>`<path d="${strokePath(stroke.points)}" stroke="${stroke.color}" fill="none" stroke-width="${stroke.width}" stroke-linecap="round" stroke-linejoin="round"/>`).join('')}
  ${edges.map((edge,index)=>{
    const line=canvasColor(edge.color,styles.palette)||styles.line;
    const {d}=edgePath(byId.get(edge.fromNode),byId.get(edge.toNode),edge);
    return `<path d="${d}" stroke="${esc(line)}" stroke-width="2" fill="none"${edge.fromEnd==='arrow'?` marker-start="url(#image-arrow-${index})"`:''}${edge.toEnd!=='none'?` marker-end="url(#image-arrow-${index})"`:''}/>`;
  }).join('')}
  ${nodes.filter(node=>node.type!=='group').map(card).join('')}
  ${edges.filter(edge=>edge.label).map(edge=>{
    const {x,y}=edgePath(byId.get(edge.fromNode),byId.get(edge.toNode),edge);
    return `<text x="${x}" y="${y-5}" text-anchor="middle" fill="${esc(styles.text)}" stroke="${esc(styles.background)}" stroke-width="4" paint-order="stroke" font-size="13">${esc(String(edge.label).slice(0,100))}</text>`;
  }).join('')}
  </svg>`;
  return {svg,...dimensions};
}

function stillImage(media) {
  // Reuse the decoded image or frame. The browser enforces origin restrictions when it is read.
  const width=media.naturalWidth||media.videoWidth, height=media.naturalHeight||media.videoHeight;
  if (!width || !height) return '';
  const scale=Math.min(1,1920/Math.max(width,height));
  const canvas=document.createElement('canvas');
  canvas.width=Math.max(1,Math.round(width*scale));
  canvas.height=Math.max(1,Math.round(height*scale));
  try {
    canvas.getContext('2d').drawImage(media,0,0,canvas.width,canvas.height);
    return canvas.toDataURL('image/png');
  } catch { return ''; }
}

function blobDataUrl(blob) {
  return new Promise((resolve,reject)=>{
    const reader=new FileReader();
    reader.onload=()=>resolve(reader.result);
    reader.onerror=()=>reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

async function snapshotImage(url) {
  if(!url.startsWith('blob:'+location.origin+'/')) return '';
  try {
    const response=await fetch(url);
    if(!response.ok) return '';
    const blob=await response.blob();
    return blob.type.startsWith('image/')?await blobDataUrl(blob):'';
  } catch { return ''; }
}

async function cleanCard(source) {
  const clone=source.cloneNode(true);
  clone.classList.remove('selected');
  clone.removeAttribute('tabindex');
  clone.removeAttribute('data-node');
  for(const handle of clone.querySelectorAll('.resize-node')) handle.remove();
  const embedded=/^data:image\/(?:png|gif|webp|jpe?g|avif|svg\+xml);base64,[a-z0-9+/]+=*$/i;
  const liveMedia=source.querySelectorAll('img,video,audio,iframe');
  for (const [index,media] of [...clone.querySelectorAll('img,video,audio,iframe')].entries()) {
    const label=media.alt||media.getAttribute('aria-label')||media.title||(
      media.localName==='iframe'?'Embedded preview':media.localName==='audio'?'Audio attachment':'Media attachment');
    if (media.localName==='img' && embedded.test(media.getAttribute('src')??'')) continue;
    const src=media.localName==='img'
      ? await snapshotImage(media.getAttribute('src')??'')||stillImage(liveMedia[index])
      : media.localName==='video'?stillImage(liveMedia[index]):'';
    const replacement=document.createElement(src?'img':'span');
    if(src) { replacement.src=src; replacement.alt=label; }
    else { replacement.className='missing'; replacement.textContent=label; }
    media.replaceWith(replacement);
  }
  for(const details of clone.querySelectorAll('details:not([open])')) {
    for(const child of [...details.children]) if(child.localName!=='summary') child.remove();
  }
  for(const element of clone.querySelectorAll('[data-pdf-src]')) {
    element.textContent=element.dataset.pdfTitle||'PDF attachment';
    element.removeAttribute('data-pdf-src');
  }
  for(const button of clone.querySelectorAll('.code-bar button')) button.remove();
  for(const button of clone.querySelectorAll('button')) {
    const text=document.createElement('span');
    text.textContent=button.hasAttribute('data-youtube')?'YouTube video':button.textContent;
    button.replaceWith(text);
  }
  for(const link of clone.querySelectorAll('a[href]')) link.removeAttribute('href');
  const scroll=source.querySelector('.node-body');
  const body=clone.querySelector('.node-body');
  if(scroll?.scrollTop || scroll?.scrollLeft) {
    const content=document.createElement('div');
    content.style.transform=`translate(${-scroll.scrollLeft}px,${-scroll.scrollTop}px)`;
    content.append(...body.childNodes);
    body.append(content);
  }
  const background=/^url\(["']?(blob:.*?)["']?\)$/.exec(clone.style.backgroundImage);
  if(background) {
    const data=await snapshotImage(background[1]);
    clone.style.backgroundImage=data?`url("${data}")`:'none';
  }
  clone.style.position='relative';
  clone.style.inset='0';
  clone.style.width='100%';
  clone.style.height='100%';
  clone.style.boxShadow='none';
  return clone;
}

async function snapshotFonts(look) {
  const ids=[look.headingFont,look.bodyFont,look.codeFont];
  const files=[...new Set(ids.flatMap(id=>fonts[id].faces.map(face=>face.file)))];
  const sources=new Map(await Promise.all(files.map(async file=>{
    try {
      const response=await fetch(new URL('./assets/'+file,import.meta.url));
      if(response.ok) return [file,asDataUrl(new Uint8Array(await response.arrayBuffer()),'font/woff2')];
    } catch { /* Font stacks include fallbacks. */ }
    return [file,''];
  })));
  return faceRules(ids,file=>sources.get(file));
}

export async function canvasSnapshot(board,styles,stage,look,{transparent,grid}) {
  const include=new Set(board.nodes.map(node=>node.id));
  const fragment=document.createDocumentFragment();
  const cards=new Map();
  for(const source of stage.querySelectorAll('.canvas-node')) {
    if(!include.has(source.dataset.node)) continue;
    const card=await cleanCard(source);
    cards.set(source.dataset.node,card);
    fragment.append(card);
  }
  const sheets=['site.css','syntax.css','obsidian.css','interface.css'];
  const css=[...document.styleSheets].filter(sheet=>sheet.href&&sheets.includes(new URL(sheet.href).pathname.split('/').at(-1)))
    .flatMap(sheet=>[...sheet.cssRules].map(rule=>rule.cssText)).join('\n');
  const root=document.documentElement.style.cssText;
  const [fontCSS]=await Promise.all([snapshotFonts(look),paintDiagrams(fragment)]);
  const serializer=new XMLSerializer();
  return canvasSvg(board,styles,{
    cards:new Map([...cards].map(([id,card])=>[id,serializer.serializeToString(card)])),transparent,grid,
    css:`${css}\n${fontCSS}\n:root{${root}}\n.canvas-node{font-family:var(--sans);line-height:1.5;user-select:none}.canvas-node .node-body{overflow:hidden}`
  });
}

export async function canvasPng({svg,width,height},resolution=2,rendered=false) {
  const blob=new Blob([svg],{type:'image/svg+xml'});
  // A self-contained SVG image can be painted onto Canvas without an external origin.
  const url=rendered?await blobDataUrl(blob):URL.createObjectURL(blob);
  try {
    const image=new Image();
    image.src=url;
    await image.decode();
    const scale=Math.min(resolution,8192/Math.max(width,height),Math.sqrt(24_000_000/(width*height)));
    const canvas=document.createElement('canvas');
    canvas.width=Math.max(1,Math.round(width*scale));
    canvas.height=Math.max(1,Math.round(height*scale));
    canvas.getContext('2d').drawImage(image,0,0,canvas.width,canvas.height);
    return await new Promise((resolve,reject)=>canvas.toBlob(blob=>blob?resolve(blob):reject(Error('PNG export failed.'))));
  } finally {
    if(!rendered) URL.revokeObjectURL(url);
  }
}
