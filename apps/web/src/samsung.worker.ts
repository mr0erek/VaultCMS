import { zipSync } from 'fflate';
import { buildScenes, imageSize, parseSdocx, renderToCanvas, type Scene } from 'samsung-notes';
import { samsungArchive } from '../../api/src/samsungArchive';

// The renderer only needs document.createElement('canvas'). Keep this adapter
// isolated to this worker; no note content is rendered as HTML or SVG.
Object.defineProperty(self,'document',{ value:{ createElement(tag:string) {
  if (tag!=='canvas') throw Error('Unsupported renderer');
  return new OffscreenCanvas(1,1);
} } });
function render(scene:Scene, images:Map<number,ImageBitmap>, size:number) {
  const scale=Math.min(size/scene.width,2*size/scene.height);
  return renderToCanvas(scene,images,scale) as unknown as OffscreenCanvas;
}
self.onmessage=async ({data}:{data:{blob:Blob;page:number}})=>{
  try {
    const files=await samsungArchive(data.blob,true);
    // Reject a page index that would decode the same large page repeatedly.
    for (const [name,bytes] of Object.entries(files)) {
      if (!name.endsWith('pageIdInfo.dat') || bytes.length<34) continue;
      const view=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
      const count=view.getUint16(32,true);
      if (count>200) throw Error('Too many pages');
      let offset=34;
      const seen=new Set<string>();
      for (let i=0;i<count;i++) {
        const length=view.getUint16(offset,true)*2;
        offset+=2;
        if (length>600 || offset+length+32>bytes.length) throw Error('Invalid index');
        const id=new TextDecoder('utf-16le').decode(bytes.subarray(offset,offset+length));
        if (seen.has(id)) throw Error('Duplicate page');
        seen.add(id);
        offset+=length+32;
      }
    }
    // Repack validated entries without compression. The library's synchronous
    // decoder never receives attacker-controlled compression headers.
    const note=parseSdocx(zipSync(files,{level:0}));
    if (!note.pages.length || note.pages.length>200 || note.warnings.some(w=>/^Page /.test(w)) ||
        note.pages.some(p=>!p.width || !p.height || p.width>100000 || p.height>100000)) throw Error('Unsupported pages');
    if (!note.pages[data.page-1]) return self.postMessage({error:`Page ${data.page} unavailable (${note.pages.length} pages).`});
    let points=0;
    for (const p of note.pages) for (const o of p.objects) {
      if (o.kind==='stroke' && (points+=o.pressures.length)>500000) throw Error('Too many stroke points');
    }
    let pixels=16_000_000;
    const images=new Map<number,ImageBitmap>();
    const ctx=new OffscreenCanvas(1,1).getContext('2d')!;
    const scenes=buildScenes(note,(text,font)=>{ctx.font=font;return ctx.measureText(text).width;});
    let incomplete=!!note.warnings.length;
    const start=Math.floor((data.page-1)/8)*8;
    const batch=scenes.slice(start,start+8);
    for (const scene of batch) {
      for (const item of scene.items) {
        if (item.kind==='pdf') incomplete=true;
        if (item.kind!=='image' || images.has(item.mediaId)) continue;
        const bytes=note.media.get(item.mediaId)?.bytes;
        const size=bytes && imageSize(bytes);
        if (!size || !size.w || !size.h || size.w*size.h>pixels) { incomplete=true; continue; }
        pixels-=size.w*size.h;
        try { images.set(item.mediaId,await createImageBitmap(new Blob([new Uint8Array(bytes)]))); }
        catch { incomplete=true; }
      }
    }
    const page=await render(scenes[data.page-1],images,1600).convertToBlob();
    const thumbs=await Promise.all(batch.map(scene=>render(scene,images,96).convertToBlob()));
    self.postMessage({page,thumbs,start,count:scenes.length,incomplete});
  } catch { self.postMessage({error:'Could not render this Samsung Notes version. Try exporting a PDF from Samsung Notes.'}); }
};
