import { findNote, headingKey, markdownStructure } from '../dist/markdown.js';
import { noteUrl } from '../dist/obsidian-paths.js';
import { relationLabels, prerequisiteOrder } from '../dist/graph-learning.js';

const key=value=>typeof value==='string'?value.trim().replace(/^\[\[|\]\]$/g,'').split(/[|#]/,1)[0].trim():'';

export function publishGraphRelations(state,reportError=message=>{throw Error(message);}) {
  const records=[];
  const seen=new Set();
  for(const note of state.notes) {
    const props=note.properties??{};
    const error=message=>reportError(note.path+' graph: '+message);
    const entries=[];
    for(const [field,type] of [['prerequisites','prerequisite'],['relationships',null]]) {
      const value=props[field]??[];
      if(!Array.isArray(value)||value.length>45) {
        error(field+' must be a list of up to 45 entries.');
        continue;
      }
      for(const item of value) {
        const reference=typeof item==='string'?{note:item}:item;
        const kind=type??reference?.type;
        if(type||['example','evidence','related'].includes(kind)) entries.push({reference,kind});
        else error('Relationships need a type of example, evidence, or related.');
      }
    }

    for(const {reference,kind} of entries) {
      const name=key(reference?.note);
      const other=findNote(state.notes,name,note);
      if(!other||other.id===note.id) {
        error('Choose a different published note for '+(name||'the relationship')+'.');
        continue;
      }
      const from=kind==='prerequisite'?other:note;
      const to=kind==='prerequisite'?note:other;
      const id=JSON.stringify([from.id,to.id,kind]);
      if(seen.has(id)) continue;
      const heading=reference.heading;
      const anchor=heading?headingKey(heading):'';
      if(heading&&!markdownStructure(note.body).anchors.has(anchor)) {
        error('Relationship heading is unavailable: '+heading+'.');
        continue;
      }
      const why=typeof reference.why==='string'?reference.why.trim().slice(0,650):'';
      records.push({source:from.id,target:to.id,type:kind,why,
        href:noteUrl(note,anchor),label:relationLabels[kind]});
      seen.add(id);
    }
  }

  for(const relation of records) {
    if(relation.type!=='prerequisite') continue;
    if(prerequisiteOrder(records,relation.source).steps.includes(relation.target)) {
      reportError('Prerequisites form a cycle between '+relation.source+' and '+relation.target+'.');
      break;
    }
  }
  if(records.length) state.graphRelations=records;
}
