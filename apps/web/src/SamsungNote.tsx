import { useEffect, useRef, useState } from 'react';
import './samsung.css';

type Result = { page:Blob; thumbs:Blob[]; count:number; start:number; incomplete:boolean };
let active=0;
const waiting=new Set<()=>void>();
function pump() {
  while (active<2 && waiting.size) {
    const task=waiting.values().next().value!;
    waiting.delete(task); active++; task();
  }
}
function ImagePage({blob,alt,zoom=1}:{blob:Blob;alt:string;zoom?:number}) {
  const [src,set]=useState('');
  useEffect(()=>{
    const url=URL.createObjectURL(blob);set(url);
    return ()=>URL.revokeObjectURL(url);
  },[blob]);
  return src ? <img alt={alt} src={src} draggable={false} style={{width:`${zoom*100}%`,maxWidth:'none'}} /> : null;
}
function save(blob:Blob,name:string) {
  const link=document.createElement('a');
  link.href=URL.createObjectURL(blob);link.download=name;link.click();
  setTimeout(()=>URL.revokeObjectURL(link.href),30000);
}
export default function SamsungNote({url,name,initial,savePage,insertPage}:{
  url:string;name:string;initial:number;savePage?:(file:File)=>void;insertPage?:(page:number)=>void;
}) {
  const root=useRef<HTMLSpanElement>(null);
  const [page,go]=useState(initial);
  const [result,set]=useState<Result>();
  const [error,warn]=useState('');
  const [zoom,scale]=useState(1);
  const [visible,show]=useState(false);
  const source=useRef<Blob | null>(null);
  useEffect(()=>{
    const observer=new IntersectionObserver(([e])=>show(e.isIntersecting));
    observer.observe(root.current!);
    return ()=>observer.disconnect();
  },[]);
  useEffect(()=>{
    if (!visible) return;
    const controller=new AbortController();
    let worker: Worker | undefined, timer: number, running=false;
    function finish() {
      waiting.delete(task);
      controller.abort();clearTimeout(timer);worker?.terminate();
      if (running) {running=false;active--;pump();}
    }
    function fail(message:string) {warn(message);finish();}
    async function task() {
      running=true;
      timer=window.setTimeout(()=>fail('Samsung Notes preview timed out.'),25000);
      try {
        if (!source.current) {
          const response=await fetch(url,{signal:controller.signal});
          if (!response.ok) throw Error();
          source.current=await response.blob();
        }
        if (controller.signal.aborted) return;
        worker=new Worker(new URL('./samsung.worker.ts',import.meta.url),{type:'module'});
        worker.onerror=()=>fail('Samsung Notes preview unavailable.');
        worker.onmessage=({data})=>{
          if (data.error) return fail(data.error);
          set(data);finish();
        };
        worker.postMessage({blob:source.current,page});
      } catch { if (!controller.signal.aborted) fail('Cannot load this Samsung note.'); }
    }
    if (!result && !error) { waiting.add(task);pump(); }
    return finish;
  },[page,url,visible,result,error]);
  function turn(n:number) { if (n!==page) {go(n);set(undefined);warn('');scale(1);} }
  const title=`${name.replace(/\.sdocx$/i,'').slice(0,125)}-page-${page}`;
  async function pdf(blob:Blob) {
    const {PDFDocument}=await import('pdf-lib');
    const doc=await PDFDocument.create();
    const image=await doc.embedPng(await blob.arrayBuffer());
    const {width,height}=image.scale(0.5);
    doc.addPage([width,height]).drawImage(image,{width,height});
    save(new Blob([new Uint8Array(await doc.save())],{type:'application/pdf'}),title+'.pdf');
  }
  return <span ref={root} className="samsung-note nodrag nowheel">
    <small>{name} · Private original</small>
    {error ? <span role="alert">{error}</span> : !result ? <small>Rendering page {page}…</small> : <>
      <span className="ink-actions">
        <button type="button" disabled={page<=1} aria-label="Previous page" onClick={()=>turn(page-1)}>‹</button>
        <small>{page} / {result.count}</small>
        <button type="button" disabled={page>=result.count} aria-label="Next page" onClick={()=>turn(page+1)}>›</button>
        <button type="button" aria-label="Zoom page out" onClick={()=>scale(Math.max(.5,zoom-.5))}>−</button>
        <button type="button" aria-label="Zoom page in" onClick={()=>scale(Math.min(5,zoom+.5))}>+</button>
        {document.fullscreenEnabled && <button type="button" aria-label="Toggle note fullscreen" onClick={()=>{
          if (root.current===document.fullscreenElement) void document.exitFullscreen(); else void root.current?.requestFullscreen();
        }}>⛶</button>}
      </span>
      {result.incomplete && <small role="alert">Partial preview: some objects, images or PDF backgrounds were skipped.</small>}
      <span className="ink-page" onPointerDown={e=>{if(e.pointerType==='mouse')e.currentTarget.setPointerCapture(e.pointerId);}}
        onPointerMove={e=>{if(e.currentTarget.hasPointerCapture(e.pointerId) && e.pointerType==='mouse')e.currentTarget.scrollBy(-e.movementX,-e.movementY);}}>
        <ImagePage blob={result.page} alt={`${name} page ${page}`} zoom={zoom} />
      </span>
      {result.count>1 && <span className="ink-thumbs">{result.thumbs.map((blob,i)=><button type="button" key={i} aria-pressed={page===result.start+i+1}
        onClick={()=>turn(result.start+i+1)}><ImagePage blob={blob} alt={`Page ${result.start+i+1}`} /></button>)}</span>}
      <span className="ink-actions">
        <button type="button" onClick={()=>save(result.page,title+'.png')}>PNG</button>
        <button type="button" onClick={()=>void pdf(result.page)}>PDF</button>
        {insertPage && <button type="button" onClick={()=>insertPage(page)}>Insert page {page}</button>}
        {savePage && <button type="button" onClick={()=>savePage(new File([result.page],title+'.png',{type:'image/png'}))}>Save page to Media</button>}
      </span>
      {savePage && <small>Review the page before saving. Select its PNG separately in Studio to publish.</small>}
    </>}
  </span>;
}
