export const relationLabels={
  prerequisite:'Prerequisite for',
  example:'Example of',
  evidence:'Supported by',
  related:'Related to',
  link:'Links to'
};

export function prerequisiteOrder(records, target) {
  const parents=new Map();
  for(const edge of records) {
    if(edge.type!=='prerequisite') continue;
    if(!parents.has(edge.target)) parents.set(edge.target,[]);
    parents.get(edge.target).push(edge.source);
  }
  const done=new Set(), visiting=new Set(), steps=[];
  const levels=new Map();
  const walk=id=>{
    if(done.has(id)) return levels.get(id);
    if(visiting.has(id)) return -1;
    visiting.add(id);
    let level=0;
    for(const parent of parents.get(id)??[]) level=Math.max(level,walk(parent)+1);
    visiting.delete(id);
    done.add(id);
    levels.set(id,level);
    steps.push(id);
    return level;
  };
  if(target) walk(target);
  return {steps,levels};
}
