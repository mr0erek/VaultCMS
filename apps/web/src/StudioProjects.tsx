import { useState } from 'react';
import { ArrowDown, ArrowUp, Plus, Trash2 } from 'lucide-react';
import type { StudioProject, StudioSettings } from './api';
import type { Entry } from './Studio';
import { visibility } from './StudioVisibility';

function move<T>(items:T[],index:number,by:number) {
  const next=items.slice();
  next.splice(index+by,0,...next.splice(index,1));
  return next;
}

export default function Projects({settings,files,update}:{
  settings:StudioSettings;files:Entry[];update:(next:StudioSettings)=>void;
}) {
  const [current,pick]=useState('');
  const [label,name]=useState(''),[url,address]=useState('');
  const projects=settings.design?.projects ?? [];
  const project=projects.find(p=>p.id===current) ?? projects[0];
  const index=projects.indexOf(project);
  const listed=files.filter(f=>!f.locked && visibility(settings,f)==='published');
  const parsed=URL.parse(url);
  const valid=parsed && ['http:','https:'].includes(parsed.protocol) && !parsed.username && !parsed.password;
  function save(projects:StudioProject[]) {
    update({...settings,design:{...settings.design,projects}});
  }
  function change(patch:Partial<StudioProject>) {
    save(projects.map(p=>p===project?{...p,...patch}:p));
  }
  function select(id:string) {
    pick(id);name('');address('');
  }
  function add() {
    const id=`project-${crypto.randomUUID()}`;
    save([...projects,{id,enabled:false,title:'',summary:'',status:'',type:'',tags:[],sections:[],links:[]}]);
    select(id);
  }
  function order(title:string,i:number,count:number,reorder:(by:number)=>void,remove:()=>void) {
    return <div className="studio-link">
      <strong>{title} {i+1} of {count}</strong>
      <div className="actions">
        <button className="icon" aria-label={`Move ${title} up`} disabled={!i} onClick={()=>reorder(-1)}><ArrowUp/></button>
        <button className="icon" aria-label={`Move ${title} down`} disabled={i===count-1} onClick={()=>reorder(1)}><ArrowDown/></button>
        <button className="icon danger" aria-label={`Remove ${title}`} onClick={remove}><Trash2/></button>
      </div>
    </div>;
  }
  return <>
    <small>Build a portfolio of up to ten projects. Include each finished project, then review the website before publishing. Add Projects to the Homepage for a gallery.</small>
    <button className="secondary" disabled={projects.length>=10} onClick={add}><Plus/>Add project</button>
    {project && <>
      <label>Choose project<select value={project.id} onChange={e=>select(e.target.value)}>
        {projects.map((p,i)=><option key={p.id} value={p.id}>{p.title || `Project ${i+1}`} · {p.enabled?'Included':'Private'}</option>)}
      </select></label>
      {order('project',index,projects.length,by=>{select(project.id);save(move(projects,index,by));},()=>{
        select('');save(projects.filter(p=>p!==project));
      })}
      <label>Project name<input maxLength={150} value={project.title}
        onChange={e=>change({title:e.target.value,enabled:project.enabled && !!e.target.value.trim()})}/></label>
      <div className="studio-address">
        <label className="check"><input type="checkbox" checked={project.enabled} disabled={!project.title.trim()}
          onChange={e=>change({enabled:e.target.checked})}/>Include project in website</label>
        <small>{project.enabled?'Public after publishing, even if the gallery is hidden.':project.title.trim()?'Private draft. Enable this project to include it in your next review.':'Private draft. Enter a name to enable publication.'}</small>
      </div>
      <label>Summary<textarea rows={4} maxLength={550} value={project.summary} onChange={e=>change({summary:e.target.value})}/></label>
      <label>Project cover<select value={project.imageId ?? ''} onChange={e=>change({imageId:e.target.value||undefined})}>
        <option value="">No cover</option>
        {listed.filter(f=>f.image).map(f=><option key={f.id} value={f.id}>{f.path}</option>)}
      </select></label>
      {!listed.some(f=>f.image) && <small>Select an image in Content to use it as a cover.</small>}
      <label>Project type<input maxLength={85} value={project.type} onChange={e=>change({type:e.target.value})}/></label>
      <label>Status<input maxLength={70} value={project.status} onChange={e=>change({status:e.target.value})}/></label>
      <label>Tags, separated by commas<input value={project.tags.join(',')} onChange={e=>{
        const tags=e.target.value.split(',');
        if(tags.length<=16 && tags.every(t=>t.length<=70)) change({tags});
      }}/></label>
      <label>Related note<select value={project.note ?? ''} onChange={e=>change({note:e.target.value||undefined})}>
        <option value="">None</option>
        {listed.filter(f=>f.group==='included').map(f=><option key={f.id} value={f.id}>{f.path}</option>)}
      </select></label>
      <label>Related Canvas<select value={project.board ?? ''} onChange={e=>change({board:e.target.value||undefined})}>
        <option value="">None</option>
        {listed.filter(f=>f.group==='resourcePaths' && /\.canvas$/i.test(f.path)).map(f=><option key={f.id}>{f.path}</option>)}
      </select></label>
      <strong>Case study</strong>
      <small>Sections without a heading stay private.</small>
      {project.sections.map(([title,body],i)=><div className="studio-address" key={i}>
        {order('section',i,project.sections.length,by=>change({sections:move(project.sections,i,by)}),
          ()=>change({sections:project.sections.filter((_,j)=>i!==j)}))}
        <label>Section heading<input maxLength={90} value={title} onChange={e=>change({
          sections:project.sections.map((pair,j)=>i===j?[e.target.value,body]:pair)})}/></label>
        <label>Section text<textarea rows={5} maxLength={2000} value={body} onChange={e=>change({
          sections:project.sections.map((pair,j)=>i===j?[title,e.target.value]:pair)})}/></label>
      </div>)}
      <button className="secondary" disabled={project.sections.length>=4}
        onClick={()=>change({sections:[...project.sections,['','']]})}><Plus/>Add section</button>
      <strong>Project links</strong>
      {project.links.map((link,i)=><div key={i} className="studio-link">
        <div><strong>{link.label}</strong><small>{link.url}</small></div>
        <button className="icon danger" aria-label={`Remove ${link.label}`}
          onClick={()=>change({links:project.links.filter((_,j)=>i!==j)})}><Trash2/></button>
      </div>)}
      <label>Link label<input value={label} maxLength={55} onChange={e=>name(e.target.value)}/></label>
      <label>Project URL<input type="url" placeholder="https://example.org" value={url} maxLength={1000} onChange={e=>address(e.target.value)}/></label>
      <button className="secondary" disabled={!label.trim() || !valid || project.links.length>=6}
        onClick={()=>{change({links:[...project.links,{label:label.trim(),url:url.trim()}]});name('');address('');}}>Add project link</button>
    </>}
  </>;
}
