import { legacyNamespace } from './legacy-namespace.js';
import { esc } from './text.js';

export const components = Object.freeze({
  client:{label:'Client',color:'5',icon:'client'},
  gateway:{label:'API gateway',color:'6',icon:'gateway'},
  balancer:{label:'Load balancer',color:'6',icon:'graph'},
  service:{label:'Service',color:'5',icon:'server'},
  database:{label:'Database',color:'4',icon:'database'},
  cache:{label:'Cache',color:'3',icon:'cache'},
  queue:{label:'Queue',color:'2',icon:'queue'},
  storage:{label:'Object storage',color:'4',icon:'storage'}
});

export const protocols=['HTTP','HTTPS','gRPC','WebSocket','SQL','Redis','AMQP','Event','TCP','UDP'];
export const legacyCanvasMeta=legacyNamespace.replace(/-([a-z])/g,(_,letter)=>letter.toUpperCase());

const asText = value => typeof value==='string'?value:'';
const escapeMarkdown = value => value.replace(/[\\`*_\[\]#<>]/g,'\\$&');

export function componentDetails(node) {
  const value=node?.vaultMeta??node?.[legacyCanvasMeta];
  if (node?.type==='text' && value && Object.hasOwn(components,value.component) && asText(value.name).trim()) {
    return {component:value.component,name:value.name.trim().slice(0,100),note:asText(value.note).slice(0,500),details:asText(value.details).slice(0,12000)};
  }
}

export function componentCard(component,name,details,note) {
  const information=components[component];
  const data={component,name,details,note:note??''};
  return {type:'text',color:information.color,vaultMeta:data,text:[`## ${escapeMarkdown(name)}`, `**${information.label}**`,
    details, note && `[[${note.replace(/[\[\]|\r\n]/g,'')}|Design note]]`].filter(Boolean).join('\n\n')};
}

export const architectureLayout={
  title:'System request flow',summary:'Trace a request through a gateway, application service, cache, queue, and database.',
  nodes:[
    {id:'boundary',type:'group',label:'Application boundary',x:290,y:0,width:1000,height:605,color:'6'},
    ...[
      ['client','client','Browser or mobile client','Starts a session and sends requests.',0,135],
      ['gateway','gateway','API gateway','Routes requests to the application.',340,135],
      ['service','service','Application service','Owns application logic and durable state.',650,135],
      ['database','database','PostgreSQL','Stores durable records.',980,135],
      ['cache','cache','Redis','Caches frequently requested results.',650,375],
      ['queue','queue','Event queue','Buffers asynchronous work.',980,375]
    ].map(([id,kind,name,description,x,y])=>({id,x,y,width:220,height:132,...componentCard(kind,name,description)})),
    {id:'decisions',type:'text',text:'> [!note]+ Design decisions\n> Add a linked decision record and document how the service degrades if a dependency is unavailable.',
      x:0,y:375,width:225,height:172,color:'5'}
  ],
  edges:[
    ['client','gateway','HTTPS','right','left'],['gateway','service','gRPC','right','left'],
    ['service','database','SQL','right','left'],['service','cache','Redis','bottom','top'],
    ['service','queue','Event','bottom','left']
  ].map(([fromNode,toNode,label,fromSide,toSide],index)=>({id:`architecture-edge-${index}`,fromNode,toNode,label,fromSide,toSide,toEnd:'arrow'}))
};

const mermaidText = value => asText(value).replace(/[\n\r]+/g,' ').replace(/["&<>\[\]{}|#]/g,char=>`#${char.codePointAt(0)};`).slice(0,120);
export function architectureMermaid(board) {
  const items = new Map(board.nodes.filter(node=>node.type!=='group').map((node,index)=>[node.id,{id:'n'+index,node}]));
  const lines=['flowchart LR'];
  for(const {id,node} of items.values()) {
    const component=componentDetails(node);
    const title=component?.name || asText(node.label) || asText(node.file).split('/').at(-1) || asText(node.url)
      || asText(node.text).split('\n').find(line=>line.trim())?.replace(/^#+\s*/,'') || 'Card';
    const label='"'+mermaidText(title)+'"';
    const brackets=component?.component==='database'?`[(${label})]`:component?.component==='client'?`(${label})`:`[${label}]`;
    lines.push(`  ${id}${brackets}`);
  }
  for(const edge of board.edges) {
    const from=items.get(edge.fromNode),to=items.get(edge.toNode);
    if(!from||!to) continue;
    const reverse=edge.fromEnd==='arrow'&&edge.toEnd==='none';
    const arrow=edge.toEnd==='none'?(reverse?'-->':'---'):edge.fromEnd==='arrow'?'<-->':'-->';
    const label=edge.label?`|"${mermaidText(edge.label)}"|`:'';
    lines.push(`  ${(reverse?to:from).id} ${arrow}${label} ${(reverse?from:to).id}`);
  }
  return lines.join('\n')+'\n';
}

export function componentBadge(node) {
  const info=componentDetails(node);
  if(info) return `<span class="component-badge">${esc(components[info.component].label)}</span>`;
  return '';
}
