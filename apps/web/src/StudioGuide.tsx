import { useMemo, useState } from 'react';
import { ArrowDown, ArrowUp } from 'lucide-react';
import type { GuideStep } from './api';
import type { Entry } from './Studio';

function parseCards(text:string) {
  try {
    const board=JSON.parse(text);
    if(!Array.isArray(board.nodes) || board.nodes.length>500 || !Array.isArray(board.edges ?? [])) return;
    const branches=new Set((board.edges ?? []).filter((e:{lessonBranch?:string})=>e.lessonBranch?.trim())
      .map((e:{toNode:string})=>e.toNode));
    const cards=new Map<string,string>();
    for(const n of board.nodes) {
      if(n.type==='group') continue;
      if(typeof n.id!=='string' || !/^[a-zA-Z0-9_-]{1,100}$/.test(n.id) || cards.has(n.id)) return;
      const label=[n.lessonTitle,n.file,n.text,n.url,n.id].find(v=>typeof v==='string' && v.trim());
      cards.set(n.id,label.trim().replace(/\s+/g,' ').slice(0,80));
    }
    return {cards,branches};
  } catch {return;}
}

export function StudioGuide({text,listed,steps,save}:{
  text:string;listed:Entry[];steps?:GuideStep[];save:(steps?:GuideStep[])=>void;
}) {
  const parsed=useMemo(()=>parseCards(text),[text]);
  const [active,choose]=useState('');
  if(!parsed || !parsed.cards.size || parsed.cards.size>60)
    return <small>To customize this lesson, check the Canvas source and use 1–60 cards, excluding groups.</small>;
  const {cards,branches}=parsed;
  const order:GuideStep[]=steps?.filter(s=>cards.has(s.node)) ?? [];
  for(const node of cards.keys()) if(!order.some(s=>s.node===node)) order.push({node});
  const index=Math.max(0,order.findIndex(s=>s.node===active));
  const current=order[index];
  const sources=listed.filter(f=>f.group!=='resourcePaths' || /\.base$/i.test(f.path));
  const evidence=current.evidence;
  const file=sources.find(f=>f.id===evidence?.source);
  const stale=steps && (steps.length!==order.length || steps.some(s=>!cards.has(s.node)));
  function move(by:number) {
    const next=order.slice();
    next.splice(index+by,0,...next.splice(index,1));
    choose(current.node);
    save(next);
  }
  function link(evidence?:GuideStep['evidence']) {
    save(order.map(s=>s===current?{node:s.node,evidence}:s));
  }
  return <details className="studio-options">
    <summary>Lesson order and evidence · {order.length}</summary>
    <small>Reorder the guide without moving Canvas cards. Branch choices stay attached to their cards. The first step must be on the main path.</small>
    {stale && <div className="studio-address">
      <small role="alert">The board changed. Review the updated order below. Removed cards lose their evidence and new cards appear last.</small>
      <button className="secondary" onClick={()=>save(order)}>Use updated card list</button>
    </div>}
    <label>Lesson card<select value={current.node} onChange={e=>choose(e.target.value)}>
      {order.map(({node},i)=><option value={node} key={node}>{i+1}. {branches.has(node)?'Branch · ':''}{cards.get(node)}</option>)}
    </select></label>
    <div className="studio-presets">
      <button className="secondary" disabled={!index || index===1 && branches.has(current.node)} onClick={()=>move(-1)}><ArrowUp/>Earlier</button>
      <button className="secondary" disabled={index===order.length-1 || !index && branches.has(order[1]?.node)} onClick={()=>move(1)}><ArrowDown/>Later</button>
    </div>
    {branches.has(order[0].node) && <small role="alert">Move a main-path card to the top before previewing.</small>}
    <label>Evidence source<select value={file?.id ?? ''} onChange={e=>link(e.target.value?{source:e.target.value,label:''}:undefined)}>
      <option value="">Use card references only</option>
      {sources.map(f=><option value={f.id} key={f.id}>{f.path}</option>)}
    </select></label>
    {evidence && file && <>
      <label>Evidence label<input maxLength={140} placeholder={file.path.split('/').pop()} value={evidence.label}
        onChange={e=>link({...evidence,label:e.target.value})}/></label>
      {file.pdf && <label>PDF page (optional)<input inputMode="numeric" placeholder="First page" maxLength={6}
        value={evidence.page ?? ''} onChange={e=>{
          if(/^(?:[1-9]\d{0,5})?$/.test(e.target.value)) link({...evidence,page:Number(e.target.value)||undefined});
        }}/></label>}
    </>}
    {evidence && !file && <button className="plain" onClick={()=>link()}>Remove unavailable evidence</button>}
    <small>One listed note, Base or attachment per card. The label and destination are public with the lesson.</small>
    {steps && <button className="plain" onClick={()=>save(undefined)}>Reset order and evidence</button>}
  </details>;
}
