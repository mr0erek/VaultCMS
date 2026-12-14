import { architectureLayout, componentDetails, legacyCanvasMeta } from './architecture.js';
export const sides = ['top','right','bottom','left'];
export const types = {text:'text',file:'file',link:'link',group:'layers'};
export const canvasColors = [['','Default'],['1','Red'],['2','Orange'],['3','Amber'],['4','Green'],['5','Cyan'],['6','Violet']];
const preset = {1:'card-red',2:'card-orange',3:'card-amber',4:'card-green',5:'card-cyan',6:'card-violet'};
export const validHex = value => typeof value==='string' && /^#[0-9a-f]{6}$/i.test(value);
export function canvasColor(value, resolve = role => `var(--theme-${role})`) {
  if (typeof value==='string' && Object.hasOwn(preset,value)) return resolve(preset[value]);
  return validHex(value) ? value : '';
}
export const clamp = (value,min,max) => Math.min(Math.max(value,min),max);
const hasId = value => typeof value?.id==='string' && value.id.length>0;
const isPoint = value => Array.isArray(value) && value.length===2 && value.every(Number.isFinite);
const string = value => typeof value==='string' ? value : '';

export function cleanExtras(raw = {}) {
  const seen = new Set();
  const strokes = (Array.isArray(raw?.strokes)?raw.strokes:[]).filter(stroke=>{
    if (!hasId(stroke) || seen.has(stroke.id) || !validHex(stroke.color) || !Number.isFinite(stroke.width)
      || stroke.width<1 || stroke.width>36 || !Array.isArray(stroke.points) || stroke.points.length<2
      || stroke.points.length>6000 || !stroke.points.every(isPoint)) return false;
    seen.add(stroke.id);
    return true;
  }).map(({id,color,width,points})=>({id,color,width,points}));
  seen.clear();
  const pins=(Array.isArray(raw?.pins)?raw.pins:[]).filter(pin=>{
    if (!hasId(pin) || seen.has(pin.id) || !string(pin.name).trim() || ![pin.x,pin.y,pin.zoom].every(Number.isFinite)
      || pin.zoom<.035 || pin.zoom>4) return false;
    seen.add(pin.id);
    return true;
  }).map(({id,name,x,y,zoom})=>({id,name:name.slice(0,100),x,y,zoom}));
  return {strokes,pins,snap:raw?.snap===true};
}

export function cleanBoard(raw) {
  if (!raw || typeof raw!=='object' || Array.isArray(raw)
      || (raw.nodes!==undefined && !Array.isArray(raw.nodes))
      || (raw.edges!==undefined && !Array.isArray(raw.edges))) throw Error('Choose a valid JSON Canvas file.');
  const seen=new Set();
  const nodes=(raw.nodes??[]).map(node=>{
    if (!hasId(node) || seen.has(node.id) || !Object.hasOwn(types,node.type)
        || !['x','y','width','height'].every(key=>Number.isSafeInteger(node[key]))
        || node.width<=0 || node.height<=0) throw Error('The canvas contains an invalid or duplicate card.');
    seen.add(node.id);
    const clean={...node};
    delete clean[legacyCanvasMeta];
    const component=componentDetails(node);
    if (component) clean.vaultMeta=component;
    else delete clean.vaultMeta;
    return clean;
  });
  const edgeIds=new Set();
  const edges=(raw.edges??[]).map(edge=>{
    if (!hasId(edge) || edgeIds.has(edge.id) || !seen.has(edge.fromNode) || !seen.has(edge.toNode)) {
      throw Error('The canvas contains an invalid connection.');
    }
    edgeIds.add(edge.id);
    const result={...edge};
    delete result.vaultMeta;
    delete result[legacyCanvasMeta];
    const metadata=edge.vaultMeta??edge[legacyCanvasMeta];
    if (metadata && typeof metadata==='object') {
      const {fromOffset,toOffset}=metadata;
      result.vaultMeta={fromOffset:edgeOffset(fromOffset),toOffset:edgeOffset(toOffset)};
    }
    return result;
  });
  const result={nodes,edges};
  const metadata=raw.vaultMeta??raw[legacyCanvasMeta];
  if (metadata) result.vaultMeta=cleanExtras(metadata);
  return result;
}

export function canvasExport(board, extended) {
  if (extended) {
    const {nodes,edges,vaultMeta}=cleanBoard(board);
    return {nodes,edges,vaultMeta:cleanExtras(vaultMeta)};
  }
  const nodeFields=['id','type','x','y','width','height','color'];
  const fields={text:['text'],file:['file','subpath'],link:['url'],group:['label','background','backgroundStyle']};
  const nodes=board.nodes.map(node=>Object.fromEntries([...nodeFields,...fields[node.type]].filter(key=>node[key]!==undefined).map(key=>[key,node[key]])));
  const edgeFields=['id','fromNode','fromSide','fromEnd','toNode','toSide','toEnd','color','label'];
  return {nodes,edges:board.edges.map(edge=>Object.fromEntries(edgeFields.filter(key=>edge[key]!==undefined).map(key=>[key,edge[key]])))};
}

export function bounds(nodes, strokes=[]) {
  if (!nodes.length && !strokes.length) return {x:0,y:0,w:300,h:170};
  let x=Infinity,y=Infinity,right=-Infinity,bottom=-Infinity;
  for (const node of nodes) {
    x=Math.min(x,node.x);
    y=Math.min(y,node.y);
    right=Math.max(right,node.x+node.width);
    bottom=Math.max(bottom,node.y+node.height);
  }
  for (const stroke of strokes) for (const [px,py] of stroke.points) {
    const r=stroke.width/2;
    x=Math.min(x,px-r); y=Math.min(y,py-r); right=Math.max(right,px+r); bottom=Math.max(bottom,py+r);
  }
  return {x,y,w:Math.max(1,right-x),h:Math.max(1,bottom-y)};
}

const contains = (group,node) => node.x>=group.x && node.y>=group.y
  && node.x+node.width<=group.x+group.width && node.y+node.height<=group.y+group.height;

export function expandedSelection(nodes, ids) {
  const groups=nodes.filter(node=>ids.has(node.id)&&node.type==='group');
  return new Set(nodes.filter(node=>ids.has(node.id)||groups.some(group=>contains(group,node))).map(node=>node.id));
}

export function selectedLayout(board, ids) {
  const included=expandedSelection(board.nodes,ids);
  return {
    nodes:board.nodes.filter(node=>included.has(node.id)),
    edges:board.edges.filter(edge=>included.has(edge.fromNode)&&included.has(edge.toNode))
  };
}

export function cloneLayout(layout, dx, dy, makeId=()=>crypto.randomUUID()) {
  const ids=new Map(layout.nodes.map(node=>[node.id,makeId()]));
  return {
    nodes:layout.nodes.map(node=>({...structuredClone(node),id:ids.get(node.id),x:Math.round(node.x+dx),y:Math.round(node.y+dy)})),
    edges:layout.edges.map(edge=>({...structuredClone(edge),id:makeId(),fromNode:ids.get(edge.fromNode),toNode:ids.get(edge.toNode)}))
  };
}

export function edgeOffset(value) {
  return Number.isFinite(value) ? clamp(value,.05,.95) : .5;
}

const direction={top:[0,-1],right:[1,0],bottom:[0,1],left:[-1,0]};
const port=(n,s,o)=>({
  top:[n.x+n.width*o,n.y],
  right:[n.x+n.width,n.y+n.height*o],
  bottom:[n.x+n.width*o,n.y+n.height],
  left:[n.x,n.y+n.height*o]
})[s];

export function nearestPort(node, x, y) {
  const candidates=[
    ['top',Math.abs(y-node.y),(x-node.x)/node.width],
    ['right',Math.abs(x-node.x-node.width),(y-node.y)/node.height],
    ['bottom',Math.abs(y-node.y-node.height),(x-node.x)/node.width],
    ['left',Math.abs(x-node.x),(y-node.y)/node.height]
  ];
  const [side,,offset]=candidates.reduce((best,entry)=>entry[1]<best[1]?entry:best);
  return {side,offset:Math.round(edgeOffset(offset)*100)/100};
}

function preferredSide(a,b) {
  const x=(b.x+b.width/2)-(a.x+a.width/2);
  const y=(b.y+b.height/2)-(a.y+a.height/2);
  return Math.abs(x)>Math.abs(y) ? (x<0?'left':'right') : (y<0?'top':'bottom');
}

export function edgePath(a,b,edge) {
  const from=sides.includes(edge.fromSide)?edge.fromSide:(a===b?'right':preferredSide(a,b));
  const to=sides.includes(edge.toSide)?edge.toSide:(a===b?'top':preferredSide(b,a));
  const [x1,y1]=port(a,from,edgeOffset(edge.vaultMeta?.fromOffset));
  const [x2,y2]=port(b,to,edgeOffset(edge.vaultMeta?.toOffset));
  const [dx1,dy1]=direction[from], [dx2,dy2]=direction[to];
  const turn=a===b?106:clamp(Math.hypot(x2-x1,y2-y1)*.42,32,245);
  const ax=x1+turn*dx1, ay=y1+turn*dy1, bx=x2+turn*dx2, by=y2+turn*dy2;
  return {d:`M ${x1} ${y1} C ${ax} ${ay} ${bx} ${by} ${x2} ${y2}`,
    x:(x1+3*ax+3*bx+x2)/8,y:(y1+3*ay+3*by+y2)/8,from,to};
}

function layout(title,summary,parts,paths) {
  return {title,summary,nodes:parts.map(([id,type,x,y,width,height,content,color])=>
    ({id,type,x,y,width,height,color,[type==='group'?'label':'text']:content})),
  edges:paths.map(([fromNode,toNode,label],index)=>({id:`edge-${index}`,fromNode,toNode,label,toEnd:'arrow'}))};
}

export const starterLayouts=[
  architectureLayout,
  layout('Request flow','Map a system from client to storage.',[
    ['client','text',0,0,230,140,'## Client\nDescribe the initiating request.','5'],
    ['service','text',320,0,230,140,'## Service\nShow where identity and input are checked.','6'],
    ['store','text',640,0,230,140,'## Data store\nIdentify the data and its owner.','4']
  ],[['client','service','Request'],['service','store','Read or write']]),
  layout('Research map','Connect a central question to evidence and findings.',[
    ['question','text',285,120,230,140,'## Research question\nWhat do you want to understand?','5'],
    ['sources','text',0,0,210,132,'## Sources\nList the primary references.','6'],
    ['evidence','text',590,0,210,132,'## Evidence\nAdd artifacts and direct observations.','4'],
    ['tasks','text',285,355,230,132,'## Open questions\nRecord assumptions to verify.','3']
  ],[['question','sources','Read'],['question','evidence','Verify'],['evidence','tasks','Follow up']]),
  layout('Kanban','Arrange tasks in three status columns.',[
    ['todo','group',0,0,250,370,'To do','6'],
    ['doing','group',295,0,250,370,'In progress','3'],
    ['done','group',590,0,250,370,'Done','4'],
    ['task','text',21,54,206,100,'## First task\nDouble-click to edit.','6']
  ],[])
];

export function strokePath(points) {
  const [first,...rest]=points;
  if (!rest.length) return `M${first[0]} ${first[1]} l.2 .2`;
  const curves=[];
  for (let i=0;i<rest.length-1;i++) {
    const [x,y]=rest[i], [nx,ny]=rest[i+1];
    curves.push(`Q${x} ${y} ${(x+nx)/2} ${(y+ny)/2}`);
  }
  return `M${first[0]} ${first[1]} ${curves.join(' ')} L${rest.at(-1).join(' ')}`;
}
