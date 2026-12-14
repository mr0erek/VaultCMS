import DOMPurify from './vendor/purify.js';

let engine;
let queue = Promise.resolve();
let serial = 0;
const diagrams = new Map();

function loadEngine() {
  if (!engine) engine = new Promise((resolve,reject)=>{
    const script=document.createElement('script');
    script.src=new URL('./vendor/mermaid.min.js',import.meta.url).href;
    script.onload=()=>{
      const mermaid=globalThis.mermaid;
      if (!mermaid) { reject(Error('Mermaid is unavailable.')); return; }
      mermaid.initialize({startOnLoad:false,securityLevel:'strict',htmlLabels:false,suppressErrorRendering:true,maxTextSize:18000,maxEdges:200,
        fontFamily:'system-ui, sans-serif',flowchart:{padding:12,rankSpacing:38},
        secure:['secure','securityLevel','startOnLoad','maxTextSize','maxEdges','suppressErrorRendering','htmlLabels','themeCSS']});
      resolve(mermaid);
    };
    script.onerror=reject;
    document.head.append(script);
  });
  return engine;
}

function draw(source) {
  if (diagrams.has(source)) return diagrams.get(source);
  const job=queue.then(async()=>{
    // Configuration belongs to the renderer, rather than text in an imported vault.
    const safe=source.replace(/^---\s*\n[\s\S]*?\n---\s*\n/,'').replace(/%%\{[\s\S]*?\}%%/g,'');
    const mermaid=await loadEngine();
    const stage=document.createElement('div');
    stage.className='diagram-staging';
    stage.style.cssText='position:fixed;left:-10000px;top:0;width:900px;pointer-events:none';
    document.body.append(stage);
    try {
      const {svg}=await mermaid.render('vault-mermaid-'+(++serial),safe,stage);
      return DOMPurify.sanitize(svg,{USE_PROFILES:{svg:true,svgFilters:true},FORBID_TAGS:['style','foreignobject','a','image'],
        FORBID_ATTR:['style','href','xlink:href'],KEEP_CONTENT:true});
    } finally { stage.remove(); }
  });
  queue=job.catch(()=>{});
  if (diagrams.size>=50) diagrams.delete(diagrams.keys().next().value);
  diagrams.set(source,job);
  return job;
}

async function diagramElement(source) {
  const clean=document.createElement('template');
  clean.innerHTML=await draw(source);
  const svg=clean.content.querySelector('svg');
  if (!svg) throw Error('Missing diagram');
  // Repeated diagrams need distinct marker and element IDs in the same document.
  const ids=new Map([...clean.content.querySelectorAll('[id]')].map(node=>[node.id,`diagram-${++serial}-${node.id}`]));
  for (const node of clean.content.querySelectorAll('*')) {
    if (node.id) node.id=ids.get(node.id);
    for (const attr of [...node.attributes]) {
      const value=attr.value.replace(/url\(#([^)]+)\)/g,(match,id)=>ids.has(id)?`url(#${ids.get(id)})`:match);
      if (value!==attr.value) node.setAttribute(attr.name,value);
    }
  }
  const width=svg.viewBox.baseVal.width;
  if (svg.classList.contains('flowchart') && width>0 && Number.isFinite(width)) {
    svg.style.setProperty('--flow-width',width+'px');
  }
  return svg;
}

// Only reflow short, single-row chains. Preserve authored branches and groups.
function stackedSource(source,svg) {
  const header=/^(\s*(?:flowchart|graph)\s+)LR\b/i;
  if (!header.test(source) || svg.viewBox.baseVal.width<400 || svg.querySelector('.cluster')) return;
  const nodes=[...svg.querySelectorAll('g.node')];
  if (nodes.length<2 || nodes.length>8 || svg.querySelectorAll('.flowchart-link').length!==nodes.length-1) return;
  const rows=nodes.map(n=>n.transform.baseVal[0]?.matrix.f);
  if (Math.max(...rows)-Math.min(...rows)<1) return source.replace(header,'$1TB');
}

export function paintDiagrams(root) {
  return Promise.all([...root.querySelectorAll('.mermaid-block')].slice(0,35).map(async block=>{
    if (block.classList.contains('diagram-drawn') || block.classList.contains('diagram-failed')) return;
    const source=block.querySelector('.mermaid-source')?.textContent;
    if (!source) return;
    try {
      const svg=await diagramElement(source);
      const variants=[svg];
      const stacked=stackedSource(source,svg);
      if (stacked) {
        const narrow=await diagramElement(stacked).catch(()=>null);
        if (narrow && narrow.viewBox.baseVal.width<svg.viewBox.baseVal.width) {
          svg.classList.add('flow-wide');
          narrow.classList.add('flow-narrow');
          variants.push(narrow);
        }
      }
      if (!block.classList.contains('diagram-drawn')) {
        block.prepend(...variants);
        block.classList.add('diagram-drawn');
      }
    } catch { block.classList.add('diagram-failed'); }
  }));
}
