import { useLayoutEffect, useRef } from 'react';
import {
  Activity, AlignHorizontalJustifyStart, AlignVerticalJustifyStart, ArrowRight, ArrowRightLeft, Blocks,
  BringToFront, ClipboardPaste, Clock, Cloud, Code2, Copy, CopyPlus, Database, Download, Eye,
  FilePlus, FileText, Globe, Grid3X3, Hand, HardDrive, Keyboard, Layers, LayoutTemplate, Library,
  Link2, ListChecks, Lock, LockOpen, Maximize, Monitor, MousePointer2, MoveHorizontal, MoveVertical,
  Network, Pencil, Plus, Radio, Redo2, Search, SendToBack, Server, Shield, SquareDashed, Trash2,
  Type, Undo2, Upload, Waypoints, Workflow, X, Zap, type LucideIcon,
} from 'lucide-react';
import { colors, type Card } from './canvasModel';
import type { SystemNodeType } from './design/upstream/types';

export const components:Record<SystemNodeType,LucideIcon> = {
  service:Server, database:Database, cache:Zap, queue:Layers, 'load-balancer':Network, client:Monitor,
  cdn:Globe, 'api-gateway':Waypoints, group:SquareDashed, dns:Globe, waf:Shield, worker:Code2,
  serverless:Cloud, 'container-cluster':Blocks, 'object-storage':HardDrive, 'search-index':Search,
  stream:Radio, scheduler:Clock, logging:FileText, monitoring:Activity,
};
export const cardIcons = { text:Type, file:FilePlus, link:Link2, group:SquareDashed };
const cardNames = {text:'Text',file:'File',link:'Link',group:'Group'};
export function fitPadding(width:number,height:number) {
  const bottom=width>840?104:height>580?216:184;
  return {top:`${Math.min(84,height*.22)}px`, bottom:`${Math.min(bottom,height*.38)}px`, left:'30px', right:'30px'} as const;
}

export function CanvasIllustration() {
  return <svg className="canvas-illustration" viewBox="0 0 230 108" aria-hidden="true" fill="none">
    <g stroke="var(--accent)" strokeWidth="1.8" strokeLinecap="round">
      <path d="M63 30 C92 30 61 69 99 69 M135 69 C172 69 139 30 174 30" />
    </g>
    <g transform="rotate(-7 37 32)">
      <rect x="7" y="8" width="59" height="46" rx="8" fill="var(--surface)" stroke="var(--edge)"/>
      <path d="M17 21h22 M17 31h39 M17 39h31" stroke="var(--blue)" strokeWidth="3.5" strokeLinecap="round"/>
      <circle cx="66" cy="32" r="3.5" fill="var(--blue)"/>
    </g>
    <g transform="rotate(7 195 31)">
      <rect x="169" y="8" width="54" height="46" rx="8" fill="var(--surface)" stroke="var(--edge)"/>
      <path d="M177 43l13-17 10 10 6-8 10 15z" fill="var(--success)"/>
      <circle cx="207" cy="20" r="4" fill="var(--gold)"/>
      <circle cx="169" cy="33" r="3.5" fill="var(--success)"/>
    </g>
    <rect x="82" y="42" width="66" height="54" rx="11" fill="var(--primary)"/>
    <Workflow x="99" y="53" width="32" height="32" stroke="white" strokeWidth="1.7"/>
    <circle cx="82" cy="69" r="4" fill="var(--surface)" stroke="var(--accent)" strokeWidth="2"/>
    <circle cx="148" cy="69" r="4" fill="var(--surface)" stroke="var(--accent)" strokeWidth="2"/>
  </svg>;
}

export function CardDock({pan, setPan, add, full, files}:{
  pan:boolean; setPan:(v:boolean)=>void; add:(type:Card['type'])=>void; full:boolean; files:boolean;
}) {
  return <div className="card-dock canvas-float" role="group" aria-label="Board tools">
    <button className="plain" title="Select and move cards (V)" aria-pressed={!pan} onClick={()=>setPan(false)}><MousePointer2 />Select</button>
    <button className="plain" title="Pan without moving cards (H)" aria-pressed={pan} onClick={()=>setPan(true)}><Hand />Pan</button>
    <i />
    {(Object.keys(cardIcons) as Card['type'][]).map(type=>{
      const Icon=cardIcons[type];
      return <button key={type} className="plain" aria-label={`Add ${type}`}
        title={type==='file' && !files?'Add a note or attachment in your vault first':`Add ${type==='text'?'Markdown':type} card`}
        disabled={full || type==='file' && !files} onClick={()=>add(type)}><Icon />{cardNames[type]}</button>;
    })}
  </div>;
}

export function HistoryTools({undo,redo}:{undo?:()=>void;redo?:()=>void}) {
  return <div className="history-tools canvas-float">
    <button className="icon" aria-label="Undo" title="Undo (Ctrl+Z)" disabled={!undo} onClick={undo}><Undo2 /></button>
    <button className="icon" aria-label="Redo" title="Redo (Ctrl+Shift+Z)" disabled={!redo} onClick={redo}><Redo2 /></button>
  </div>;
}

export type Action = [label:string,run:()=>void,icon?:LucideIcon];
export type Point = {x:number;y:number};
const actionIcons:Record<string,LucideIcon>={
  'Edit card':Pencil, 'Edit connection':Pencil, 'Convert to Markdown file':FileText,
  'Add vault file':FilePlus, 'Add Markdown':Type,'Add link':Link2, 'Add group':SquareDashed,
  'Components and templates':LayoutTemplate, 'Auto-layout':Workflow, 'Design checks':ListChecks,
  'Read only':Eye, 'Keyboard shortcuts':Keyboard, 'Select all':MousePointer2, 'Zoom to selection':Maximize,
  'Bring to front':BringToFront, 'Send to back':SendToBack, 'Group selection':SquareDashed,
  'Reverse direction':ArrowRightLeft,'Align left':AlignHorizontalJustifyStart,'Align top':AlignVerticalJustifyStart,
  'Distribute horizontally':MoveHorizontal,'Distribute vertically':MoveVertical,'Remove connection':Trash2,
  Copy, Duplicate:CopyPlus, Paste:ClipboardPaste, Delete:Trash2, Lock, Unlock:LockOpen, Import:Upload, Export:Download,
  Practice:Library, 'Snap to grid':Grid3X3,
};
const hints:Record<string,string>={Copy:'Ctrl C',Duplicate:'Ctrl D',Paste:'Ctrl V',Delete:'Del','Zoom to selection':'F',
  'Group selection':'Ctrl G','Select all':'Ctrl A','Reverse direction':'Shift R','Keyboard shortcuts':'?'};
export function ActionMenu({actions,screen,query,filter,close,palette,chooseColor,title}:{
  actions:Action[];screen:Point;query:string;filter:(q:string)=>void;close:()=>void;palette:boolean;
  chooseColor?:(color:string)=>void;title:string;
}) {
  const container=useRef<HTMLDivElement>(null);
  const matches=actions.filter(([label])=>label.toLowerCase().includes(query.trim().toLowerCase()));
  const touch=matchMedia('(max-width:760px)').matches;
  useLayoutEffect(()=>{
    const el=container.current!;
    const place=()=>{
      if (palette || innerWidth<=760) { el.style.left='';el.style.top='';return; }
      el.style.left=`${Math.max(8,Math.min(screen.x,innerWidth-el.offsetWidth-8))}px`;
      el.style.top=`${Math.max(8,Math.min(screen.y,innerHeight-el.offsetHeight-8))}px`;
    };
    place();
    window.addEventListener('resize',place);
    const previous=document.activeElement;
    if (!touch) el.querySelector('input')?.focus();
    else el.querySelector('button')?.focus({preventScroll:true});
    return ()=>{
      window.removeEventListener('resize',place);
      if (previous instanceof HTMLElement && el.contains(document.activeElement)) previous.focus({preventScroll:true});
    };
  },[screen,palette,touch]);
  useLayoutEffect(()=>{container.current!.querySelector('.command-results')!.scrollTop=0;},[query]);
  function invoke(fn:()=>void) {close();fn();}
  return <>
    {(palette || touch) && <div className="canvas-scrim" onClick={close} />}
    <div className={`canvas-menu${palette?' palette':''}`} role="menu" ref={container} aria-label={title}
      onKeyDown={e=>{
        if (e.key==='Enter' && !e.nativeEvent.isComposing && e.target instanceof HTMLInputElement && matches[0]) invoke(matches[0][1]);
        if (e.key==='Tab') {
          const list=[...e.currentTarget.querySelectorAll<HTMLElement>('input,button')];
          if (e.target===(e.shiftKey?list[0]:list.at(-1))) {
            e.preventDefault();
            (e.shiftKey?list.at(-1):list[0])?.focus();
          }
        }
        if (e.key==='ArrowDown' || e.key==='ArrowUp') {
          const list=[...e.currentTarget.querySelectorAll<HTMLElement>('input,[role=menuitem]')];
          list[(list.indexOf(e.target as HTMLElement)+(e.key==='ArrowDown'?1:-1)+list.length)%list.length]?.focus();
          e.preventDefault();
        }
      }}>
      <div className="menu-search"><Search /><input aria-label="Search commands" value={query} onChange={e=>filter(e.target.value)} placeholder={title} />
        <button className="icon" onClick={close} aria-label="Close menu"><X /></button>
      </div>
      {chooseColor && !query && <div className="swatches">{colors.map((c,i)=><button key={c} style={{background:c}}
        aria-label={`Color ${i+1}`} onClick={()=>invoke(()=>chooseColor(String(i+1)))} />)}</div>}
      <div className="command-results">
        {matches.map(([label,fn,custom],i)=>{
          const Icon=custom ?? actionIcons[label] ?? (label.startsWith('Add ')?Plus:ArrowRight);
          return <button key={i} role="menuitem" className={`plain${Icon===Trash2?' danger':''}`} onClick={()=>invoke(fn)}>
            <Icon /><span>{label}</span>{hints[label] && <kbd aria-hidden="true">{hints[label]}</kbd>}
          </button>;
        })}
        {!matches.length && <p>No matches. Try a different search.</p>}
      </div>
    </div>
  </>;
}
