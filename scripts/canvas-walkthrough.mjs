import { headingKey, markdownStructure } from '../dist/markdown.js';
import { fileHref, noteUrl, vaultPath } from '../dist/obsidian-paths.js';

const stepId=/^[a-z0-9][a-z0-9-]{0,79}$/;
const cleanText=(value,limit)=>typeof value==='string'&&value.trim().length<=limit?value.trim():'';
const object=value=>value&&typeof value==='object'&&!Array.isArray(value);

export function publishWalkthroughs(state, settings, reportError=message=>{throw Error(message);}) {
  const notes=new Map(state.notes.map(note=>[note.path,note]));
  const assets=new Set([...state.assets,...state.bases].map(file=>file.path));

  for(const board of state.boards) {
    const info=Object.hasOwn(settings,board.path)?settings[board.path]:null;
    const steps=info?.walkthrough;
    if(steps===undefined) continue;
    const error=(message,step='')=>new Error(board.path+' walkthrough'+(step?' ('+step+')':'')+': '+message);
    try {
      if(!Array.isArray(steps)||steps.length<1||steps.length>60) throw error('Enter between 1 and 60 steps.');
      const nodes=new Map(board.nodes.map(node=>[node.id,node]));
      const edges=new Map(board.edges.map(edge=>[edge.id,edge]));
      const used=new Set();
      const walkthrough=steps.map((step,index)=>{
        const name='step '+(index+1);
        if(!object(step)||typeof step.id!=='string'||!stepId.test(step.id)||used.has(step.id))
          throw error('Use a unique lowercase ID with letters, numbers, or hyphens.',name);
        used.add(step.id);
        if(typeof step.node!=='string'||!nodes.has(step.node)) throw error('Card ID is missing from the canvas.',step.id);
        const title=typeof step.title==='string'?step.title.trim():'';
        const description=typeof step.description==='string'?step.description.trim():'';
        if(!title||title.length>100||!description||description.length>1500)
          throw error('Enter a title of up to 100 characters and a description of up to 1,500 characters.',step.id);
        const refs=step.evidence??[];
        if(!Array.isArray(refs)||refs.length>12) throw error('Enter a list of up to 12 evidence references.',step.id);
        const evidence=refs.map(ref=>{
          const label=typeof ref?.label==='string'?ref.label.trim():'';
          const file=vaultPath(ref?.file);
          if(!object(ref)||!label||label.length>140||!file||(!notes.has(file)&&!assets.has(file)))
            throw error('Evidence needs a label and the path to a published vault file.',step.id);
          const note=notes.get(file);
          if(note) {
            if(ref.page!==undefined) throw error('Page numbers apply to PDFs.',step.id);
            if(ref.heading===undefined) return {label,href:noteUrl(note),detail:'Note'};
            if(typeof ref.heading!=='string'||!ref.heading.trim()) throw error('Enter a note heading or anchor ID.',step.id);
            const key=headingKey(ref.heading);
            if(!markdownStructure(note.body).anchors.has(key)) throw error('The heading “'+ref.heading+'” is missing from '+file+'.',step.id);
            return {label,href:noteUrl(note,key),detail:'Note section'};
          }
          if(ref.heading!==undefined) throw error('Headings apply to notes.',step.id);
          const pdf=/\.pdf$/i.test(file);
          const page=ref.page;
          if(page!==undefined&&(!pdf||!Number.isInteger(page)||page<1||page>999999))
            throw error('Enter a positive PDF page number as an integer.',step.id);
          return {label,href:fileHref(file,page===undefined?'':'page='+page),detail:page!==undefined?'PDF · Page '+page:pdf?'PDF':'Vault file'};
        });
        const trace=step.trace;
        const check=step.check;
        if(trace!==undefined) {
          const edge=edges.get(trace?.edge);
          if(!edge||![edge.fromNode,edge.toNode].includes(step.node)||!cleanText(trace?.caption,360))
            throw error('The trace needs a caption and a connection touching the step card.',step.id);
        }
        if(check!==undefined&&(!cleanText(check?.question,300)||!cleanText(check?.answer,650)))
          throw error('A knowledge check needs a question and an answer.',step.id);
        return {id:step.id,node:step.node,title,description,evidence,
          ...(trace?{trace:{edge:trace.edge,caption:trace.caption.trim()}}:{}),
          ...(check?{check:{question:check.question.trim(),answer:check.answer.trim()}}:{})};
      });
      const stepById=new Map(walkthrough.map(step=>[step.id,step]));
      const branchTargets=new Set();
      for(const {id,branches} of steps) {
        if(branches===undefined) continue;
        if(!Array.isArray(branches)||!branches.length||branches.length>12)
          throw error('Enter between 1 and 12 branch choices.',id);
        const source=stepById.get(id);
        source.branches=branches.map(choice=>{
          const target=stepById.get(choice?.step);
          const label=cleanText(choice?.label,100);
          if(!target||target===source||!label||branchTargets.has(target.id))
            throw error('Each branch needs a label and its own destination step.',id);
          const edge=edges.get(target.trace?.edge);
          if(!edge||edge.fromNode!==source.node||edge.toNode!==target.node)
            throw error('The branch trace must point from the junction card to the destination card.',id);
          branchTargets.add(target.id);
          return {step:target.id,label,edge:edge.id};
        });
      }
      if(branchTargets.has(walkthrough[0].id)) throw error('Start the walkthrough with a step on the main path.');
      if(walkthrough.some(step=>branchTargets.has(step.id)&&step.branches))
        throw error('Add branch choices to steps on the main path.');
      if(info.lesson!==undefined) {
        if(!object(info.lesson)) throw error('Lesson settings must be a map.');
        const readCards=(key,test)=>{
          const list=info.lesson[key]??[];
          if(!Array.isArray(list)||list.length>50||list.some(id=>!nodes.has(id)||!test(nodes.get(id))))
            throw error('Invalid card ID in '+key+'.');
          return [...new Set(list)];
        };
        const boundaries=readCards('boundaries',node=>node.type==='group');
        const evidenceCards=readCards('evidenceCards',node=>node.type==='file'||node.type==='link');
        const scenarios=info.lesson.scenarios??[];
        if(!Array.isArray(scenarios)||scenarios.length>12) throw error('Enter up to 12 scenarios.');
        const seen=new Set();
        const compiled=scenarios.map(item=>{
          const step=walkthrough.find(step=>step.id===item?.step);
          const edge=edges.get(item?.edge);
          if(typeof item?.id!=='string'||!stepId.test(item.id)||item.id==='normal'||seen.has(item.id)||!step||!edge||
            ![edge.fromNode,edge.toNode].includes(step.node)||
            !cleanText(item.title,100)||!cleanText(item.description,650))
            throw error('A scenario needs a unique ID, a title, a description, a step, and a connection touching that step.');
          seen.add(item.id);
          return {id:item.id,title:item.title.trim(),description:item.description.trim(),step:step.id,edge:edge.id};
        });
        board.lesson={boundaries,evidenceCards,scenarios:compiled};
      }
      board.walkthrough=walkthrough;
    } catch(error) { reportError(error.message); }
  }
}
