import { useState } from 'react';
import { Folder, FolderTree, Hash, FileText, Link2, Plus } from 'lucide-react';
import type { Design, HomeBlock } from './api';
import type { Entry } from './Studio';

export const blockLabels={folders:'Browse folders',folder:'Folder collection',tag:'Tag collection',pdf:'PDF viewer',button:'Link button'};
const icons={folders:FolderTree,folder:Folder,tag:Hash,pdf:FileText,button:Link2};
type Kind=HomeBlock['kind'];

export function blockTargets(files:Entry[]) {
  const folders=new Set<string>(),tags=new Set<string>();
  const pdfs=new Map<string,string>();
  for(const file of files) {
    let path=file.path;
    while(path.includes('/')) {path=path.slice(0,path.lastIndexOf('/'));folders.add(path);}
    for(const tag of file.tags ?? []) if(tag && tag.length<=240) tags.add(tag);
    if(file.pdf) pdfs.set(file.id,file.path);
  }
  return {folders,tags,pdfs};
}

export function available(block:HomeBlock,targets:ReturnType<typeof blockTargets>) {
  switch(block.kind) {
    case 'folders': return targets.folders.size>0;
    case 'folder': return targets.folders.has(block.target);
    case 'tag': return targets.tags.has(block.target);
    case 'pdf': return targets.pdfs.has(block.target);
    case 'button': {
      const url=URL.parse(block.target);
      return !!url && /^https?:$/.test(url.protocol) && !url.username && !url.password;
    }
  }
}

function BlockForm({initial,targets,save,cancel}:{initial?:HomeBlock;targets:ReturnType<typeof blockTargets>;
  save:(block:HomeBlock)=>void;cancel:()=>void}) {
  const [kind,choose]=useState<Kind>(initial?.kind ?? 'folder');
  const [target,pick]=useState(initial?.target ?? '');
  const [label,name]=useState(initial?.label ?? '');
  const options=kind==='pdf'?[...targets.pdfs]:[...(kind==='folder'?targets.folders:targets.tags)].sort().map(t=>[t,t]);
  const block={kind,target:target.trim(),label:label.trim(),key:initial?.key ?? ''};
  const valid=available(block,targets);
  return <div className="studio-address">
    <label>Block type<select value={kind} onChange={e=>{choose(e.target.value as Kind);pick('');}}>
      {Object.entries(blockLabels).map(([key,label])=><option key={key} value={key}>{label}</option>)}
    </select></label>
    {kind==='button'?<label>Button URL<input type="url" maxLength={1000} placeholder="https://example.org" value={target} onChange={e=>pick(e.target.value)}/></label>:
      kind!=='folders' && <label>Block destination<select value={target} onChange={e=>pick(e.target.value)}>
        <option value="">Choose {kind==='pdf'?'a PDF':`a ${kind}`}</option>
        {options.map(([value,text])=><option key={value} value={value}>{kind==='tag'?'#':''}{text}</option>)}
      </select></label>}
    {kind==='button' && target && !valid && <small role="alert">Enter an HTTP or HTTPS URL without credentials.</small>}
    {kind!=='button' && !(kind==='folders'?targets.folders.size:options.length) &&
      <small>Choose listed content first. Frontmatter tags also require “Publish reader metadata”.</small>}
    <label>Block label<input maxLength={90} value={label} placeholder={blockLabels[kind]} onChange={e=>name(e.target.value)}/></label>
    <button disabled={!valid} onClick={()=>save(block)}>{initial?'Save block':'Add to homepage'}</button>
    <button className="plain" onClick={cancel}>Cancel</button>
  </div>;
}

export function BlockEditor({listed,blocks,sections,change}:{listed:Entry[];blocks:HomeBlock[];sections:string[];change:(patch:Design)=>void}) {
  const [editing,edit]=useState('');
  const targets=blockTargets(listed);
  const current=blocks.find(b=>b.key===editing);
  function save(block:HomeBlock) {
    if(current) change({homeBlocks:blocks.map(b=>b.key===current.key?block:b)});
    else {
      const key=Array.from({length:8},(_,i)=>`block${i+1}`).find(k=>!blocks.some(b=>b.key===k));
      if(!key) return;
      change({homeBlocks:[...blocks,{...block,key}],sections:[...sections.filter(s=>s!==key),key]});
    }
    edit('');
  }
  return <>
    <strong>Collections, documents and links</strong>
    <small>Use up to eight blocks. Drag them in the section list above. Hidden or unavailable destinations are skipped.</small>
    {blocks.map(b=>{
      const Icon=icons[b.kind];
      const shown=sections.includes(b.key);
      return <div key={b.key} className="studio-home-item">
        <strong><Icon size={16}/>{b.label || blockLabels[b.kind]}</strong>
        <small>{!shown?'Hidden':!available(b,targets)?'Unavailable':b.kind==='pdf'?targets.pdfs.get(b.target):b.target || 'Top-level folders'}</small>
        <div className="studio-presets">
          <button className="plain" onClick={()=>edit(b.key)}>Edit block</button>
          <button className="plain danger" disabled={shown && sections.length===1} onClick={()=>{
            change({homeBlocks:blocks.filter(item=>item!==b),sections:sections.filter(s=>s!==b.key)});edit('');
          }}>Remove block</button>
        </div>
        {editing===b.key && <BlockForm initial={b} targets={targets} save={save} cancel={()=>edit('')}/>}
      </div>;
    })}
    {editing==='new'?<BlockForm targets={targets} save={save} cancel={()=>edit('')}/>:
      <button className="secondary" disabled={blocks.length>=8} onClick={()=>edit('new')}><Plus/>Add homepage block</button>}
  </>;
}
