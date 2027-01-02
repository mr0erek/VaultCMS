import { posix } from 'node:path';
import { z } from 'zod';
import { isMap,isScalar,isSeq,parseDocument } from 'yaml';
import { childOf, leaf, mediaPath, parentOf, pathKey, pathsConflict, treeIndex } from '../../vault-paths.mjs';
import { fileChanges } from './resourceDraft.js';
import { pruneEvidence, resources } from './publication.js';
import type { ExplorerDraft } from './explorerDraft.js';

const path=z.string().min(1).max(240);
export const organization=z.strictObject({
  operation:z.enum(['folder','move','copy','trash']),
  // All 300 notes, 50 resources, 1,000 media files and 1,000 folders.
  paths:z.array(path).max(2350),
  destination:z.string().max(240),
  name:path.optional(),
  before:path.optional(),
});
type Command=z.infer<typeof organization>;
const inside=(p:string,folder:string)=>p===folder||p.startsWith(folder+'/');
const valid=(p:string)=>p.length<=240 && p.split('/').every(s=>s && s===s.trim() &&
  !/^[._]|[.]$|[\\:*?"<>|#\[\]\x00-\x1f\x7f]/.test(s));

function baseLinks(text:string,changes:Map<string,string>){
  const document=parseDocument(text,{uniqueKeys:true});
  if(document.errors.length||!isMap(document.contents))return text;
  let edited=false;
  function update(node:unknown,depth=0){
    if(depth>12)return;
    if(isSeq(node))for(const item of node.items)update(item,depth+1);
    if(isMap(node))for(const key of ['and','or','not'])update(node.get(key,true),depth+1);
    if(!isScalar(node)||typeof node.value!=='string')return;
    node.value=node.value.replace(/^(\s*file\.(?:folder|path)\s*(?:==?|!=)\s*|(?:\s*file\.(?:inFolder|path\.startsWith|folder\.startsWith)\(\s*))(["'])([^'"]+)\2(\s*\)?\s*)$/,
      (full,prefix,quote,raw,suffix)=>{
        const target=changes.get(raw.replace(/\/$/,''));
        if(!target||target.includes(quote))return full;
        edited=true;
        return prefix+quote+target+(raw.endsWith('/')?'/':'')+quote+suffix;
      });
  }
  update(document.get('filters',true));
  const views=document.get('views',true);
  if(isSeq(views))for(const view of views.items)if(isMap(view))update(view.get('filters',true));
  return edited?document.toString({lineWidth:0}):text;
}

// Resolve against the old tree. Do not guess when short names are ambiguous.
function linkEditor(paths:string[],changes:Map<string,string>) {
  const exact=new Map<string,string|null>(),short=new Map<string,string|null>();
  for(const p of paths) {
    for(const alias of new Set([p,p.replace(/\.(markdown|md)$/i,'')])) {
      const k=pathKey(alias),name=leaf(k);
      exact.set(k,exact.has(k)?null:p);
      short.set(name,short.has(name)?null:p);
    }
  }
  function resolve(raw:string,source:string,canvas=false) {
    if(!raw || raw.length>720 || /^(?:[a-z]+:|\/\/)/i.test(raw))return;
    let key=raw;
    if(!canvas)try{key=decodeURIComponent(raw);}catch{return;}
    const k=pathKey(key);
    const relative=pathKey(posix.normalize(childOf(parentOf(source),key)));
    const rooted=exact.get(k.replace(/^\//,''));
    const nearby=key.startsWith('/')?undefined:exact.get(relative);
    return (canvas?rooted||nearby:nearby||rooted) || (!k.includes('/')?short.get(k):undefined);
  }
  function markdown(text:string,source:string) {
    const next=changes.get(source)??source;
    function replace(raw:string,wiki:boolean) {
      const old=resolve(raw,source);
      if(!old || (!changes.has(old)&&next===source))return raw;
      const target=changes.get(old)??old;
      if(target===old && !raw.includes('/') && parentOf(source)===parentOf(next))return raw;
      if(wiki)return /\.(md|markdown)$/i.test(raw)?target:target.replace(/\.(md|markdown)$/i,'');
      const ref=raw.startsWith('/')?'/'+target:posix.relative('/'+parentOf(next),'/'+target);
      return ref.split('/').map(part=>encodeURIComponent(part).replaceAll('(','%28').replaceAll(')','%29')).join('/');
    }
    let fence='';
    return text.split('\n').map(line=>{
      const marker=/^ {0,3}(`{3,}|~{3,})/.exec(line)?.[1];
      if(marker||fence) {
        if(!fence)fence=marker!;
        else if(marker?.startsWith(fence))fence='';
        return line;
      }
      if(/^(?: {4}|\t)/.test(line))return line;
      return line.replace(/`[^`]*`|(?<!\\)\[\[([^\]#|]{1,720})(?=[#|\]])|(?<!\\)\]\((<?)([^#()\s>]{1,720})(?=[#\s)>])/g,
        (all,wiki,angle,md)=>wiki?'[['+replace(wiki,true):md?']('+angle+replace(md,false):all);
    }).join('\n');
  }
  return (file:{text:string;path:string})=>{
    if(!changes.size)return file.text;
    if(/\.(md|markdown)$/i.test(file.path))return markdown(file.text,file.path);
    if(/\.base$/i.test(file.path))return baseLinks(file.text,changes);
    if(!/\.canvas$/i.test(file.path))return file.text;
    let board;
    try{board=JSON.parse(file.text);}catch{return file.text;}
    if(!Array.isArray(board?.nodes))return file.text;
    let changed=false;
    for(const node of board.nodes) {
      const key=node?.type==='file'?'file':node?.type==='group'?'background':node?.type==='text'?'text':undefined;
      if(!key||typeof node[key]!=='string')continue;
      const value=key==='text'?markdown(node.text,file.path):changes.get(resolve(node[key],file.path,true)??'');
      if(value!==undefined && node[key]!==value){node[key]=value;changed=true;}
    }
    return changed?JSON.stringify(board):file.text;
  };
}

export function organize(v:ExplorerDraft,command:Command,now:Date) {
  const {operation,paths,destination,name,before}=command;
  const copy=operation==='copy',remove=operation==='trash',create=operation==='folder';
  const media=v.media??[],files=v.resources??[];
  const all=[...v.notes.map(n=>n.path),...files.map(f=>f.path),...media.map(mediaPath)];
  const {flat,children}=treeIndex(all,v.folders,v.order);
  const roots=new Set(paths);
  if((!children.has(destination)&&(!valid(destination)||paths.some(p=>pathKey(destination).startsWith(pathKey(p)+'/')))) || roots.size!==paths.length || paths.some(p=>!flat.includes(p)) ||
    (create?paths.length||!name:!paths.length) || (name && (name.includes('/') || paths.length>1 || !valid(name))))
    return 'Check the selection, destination and name.';
  const affected=(p:string)=>paths.some(root=>inside(p,root));
  if(paths.some(p=>paths.some(q=>q!==p&&inside(p,q))) || affected(destination) ||
    (before && (!children.get(destination)?.includes(before)||affected(before))))
    return 'Choose a destination outside the selection.';
  const changes=new Map<string,string>();
  const names=new Set(flat.map(pathKey));
  const additions:string[]=[];
  for(const from of create?['']:flat.filter(p=>roots.has(p))) {
    const to=childOf(destination,name??leaf(from));
    if(!remove && (!valid(to) || (names.has(pathKey(to)) && (copy||create||pathKey(to)!==pathKey(from)))))
      return `Choose an unused, valid path for ${to}.`;
    if(!remove&&!create&&!children.has(from)&&posix.extname(from).toLowerCase()!==posix.extname(to).toLowerCase())
      return 'Keep the original file extension.';
    if(!remove) {
      names.add(pathKey(to));
      additions.push(to);
      if(from && from!==to)for(const p of flat)if(inside(p,from)) {
        const target=to+p.slice(from.length);
        if(target.length>240)return 'A resulting path would exceed 240 characters.';
        changes.set(p,target);
      }
    }
  }
  if((copy||remove)&&media.some(f=>affected(mediaPath(f))))return 'Move attachments out first. Copy or delete media individually.';
  const move=(p:string)=>changes.get(p)??p;
  const keep=(p:string)=>!remove||!affected(p);
  const rewrite=linkEditor(all,changes);
  const locked=new Set((v.canvasDevices??[]).filter(e=>e.expires>now).map(e=>e.path));
  const previous:ExplorerDraft['notes']=[];
  const editedAt={...v.editedAt};
  const trash=[...v.trash??[]];
  const notes:ExplorerDraft['notes']=[];
  const deleted=new Set<string>();
  for(const n of v.notes) {
    if(!keep(n.path)){
      trash.unshift({...n,savedAt:now,revision:v.revision});
      deleted.add(n.id); delete editedAt[n.id];continue;
    }
    if(copy)notes.push(n);
    if(copy&&!affected(n.path))continue;
    const updated={id:copy?crypto.randomUUID():n.id,path:move(n.path),text:rewrite(n)};
    if(updated.text.length>256*1024)return 'An updated note exceeds the note size limit.';
    if(copy||updated.path!==n.path||updated.text!==n.text) {
      if(!copy)previous.push(n);
      editedAt[updated.id]=now;
    }
    notes.push(updated);
  }
  if(trash.length>300||Buffer.byteLength(JSON.stringify(trash))>2*1024*1024)return 'Note trash is full.';
  const updatedFiles:typeof files=[];
  for(const f of files) {
    if(copy)updatedFiles.push(f);
    if(copy&&!affected(f.path))continue;
    const text=rewrite(f);
    if(!copy&&locked.has(f.path)&&(!keep(f.path)||move(f.path)!==f.path||text!==f.text))
      return `Disconnect Obsidian on ${f.path} before changing this board or its references.`;
    if(keep(f.path))updatedFiles.push({path:move(f.path),text});
  }
  const checked=resources.safeParse(updatedFiles);
  if(!checked.success)return 'Check Canvas and Base paths, file counts and sizes.';
  const updatedMedia=media.map(m=>changes.has(mediaPath(m))?{...m,path:move(mediaPath(m)),name:leaf(move(mediaPath(m)))}:m);
  if(updatedMedia.some(m=>m.name.length>150)||new Set(updatedMedia.map(m=>pathKey(m.name))).size!==media.length)
    return 'Use unique attachment names of at most 150 characters.';
  const folders=[...children.keys()].filter(p=>p&&keep(p)).map(p=>copy?p:move(p));
  if(create)folders.push(...additions);
  if(copy)for(const [from,to] of changes)if(children.has(from))folders.push(to);
  const pathsAfter=[...notes,...updatedFiles].map(n=>n.path).concat(updatedMedia.map(mediaPath));
  if(pathsConflict(pathsAfter,folders))return 'A folder and file cannot share a path.';
  const renameOnly=operation==='move'&&paths.length===1&&name&&destination===parentOf(paths[0])&&!before;
  const order=flat.filter(p=>keep(p)&&(copy||renameOnly||!roots.has(p))).map(p=>copy?p:move(p));
  if(copy)order.push(...[...changes].filter(([from])=>!roots.has(from)).map(([,to])=>to));
  const siblings=(children.get(destination)??[]).filter(p=>copy||!roots.has(p));
  const anchor=before??siblings.at(-1);
  if(!renameOnly)order.splice(anchor?order.indexOf(anchor)+(before?0:1):order.length,0,...additions);
  const sorted=treeIndex(pathsAfter,folders,order).flat;
  if(Buffer.byteLength(JSON.stringify([sorted,folders]))>512*1024 || folders.length>1000)return 'Too many folders or long paths.';

  const settings=structuredClone(v.settings);
  const d=settings.design;
  const existing=new Set(files.map(f=>f.path));
  const remap=(p:string)=>copy?p:move(p);
  settings.resourcePaths=settings.resourcePaths?.filter(p=>existing.has(p)).map(remap)??[];
  if(settings.unlistedResources)settings.unlistedResources=settings.unlistedResources.filter(p=>existing.has(p)).map(remap);
  if(settings.visibilityRules)settings.visibilityRules=settings.visibilityRules.map(r=>({...r,path:remap(r.path)}));
  settings.included=settings.included.filter(id=>!deleted.has(id));
  if(settings.unlisted)settings.unlisted=settings.unlisted.filter(id=>!deleted.has(id));
  if(d){
    for(const k of ['homeCanvas','featuredCanvas'] as const)if(d[k])d[k]=remap(d[k]);
    for(const k of ['homeNote','diffNote','featuredNote'] as const)if(d[k]&&deleted.has(d[k]))delete d[k];
    for(const p of d.projects??[]) {
      if(p.board)p.board=remap(p.board);
      if(p.note&&deleted.has(p.note))delete p.note;
    }
    for(const a of d.aliases??[])a.path=remap(a.path);
    for(const b of d.homeBlocks??[])if(b.kind==='folder')b.target=remap(b.target);
    if(d.shortcuts)d.shortcuts=d.shortcuts.filter(s=>!('note' in s)||!deleted.has(s.note));
    for(const s of d.shortcuts??[])if('kind' in s && ['folder','resource'].includes(s.kind))s.target=remap(s.target);
    if(d.boards)d.boards=pruneEvidence(d.boards,id=>deleted.has(id));
    for(const b of d.boards??[]) {
      b.path=remap(b.path);
      for(const step of b.steps??[])if(step.evidence)step.evidence.source=remap(step.evidence.source);
    }
  }
  const prior={...v,settings,resources:files.map(f=>({...f,path:remap(f.path)})),
    fileHistory:v.fileHistory?.map(h=>({...h,path:remap(h.path)}))};
  const fields=fileChanges(prior,checked.data);
  if(!fields)return 'Canvas and Base trash is full.';
  return {previous,update:{...fields,editedAt,trash,notes,media:updatedMedia,folders,order:sorted}};
}
