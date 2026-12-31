export const mediaPath=file=>file.path??`Media/${file.name}`;
export const parentOf=path=>path.slice(0,Math.max(0,path.lastIndexOf('/')));
export const leaf=path=>path.split('/').at(-1);
export const pathKey=path=>path.normalize().toLowerCase();
export const childOf=(folder,name)=>folder?`${folder}/${name}`:name;

export function pathsConflict(paths,folders=[]) {
  const files=new Set(paths.map(pathKey));
  if(files.size!==paths.length)return true;
  for(const folder of folders)if(files.has(pathKey(folder)))return true;
  for(const path of [...paths,...folders]){
    for(let p=parentOf(path);p;p=parentOf(p))if(files.has(pathKey(p)))return true;
  }
  return false;
}

// A bare Obsidian attachment name can only resolve to a unique vault file.
// Never substitute another folder's file for an explicit path.
export function attachment(files,ref) {
  if(typeof ref!=='string'||!ref)return;
  const key=pathKey(ref);
  const candidates=files.filter(f=>pathKey(mediaPath(f))===key ||
    (!ref.includes('/') && pathKey(f.name)===key));
  if(candidates.length===1)return candidates[0];
}

// Order is parent-local. Old vaults need no migration. Keep the full tree
// independent of any search filter or collapsed branches.
export function treeIndex(paths,folders=[],order=[]) {
  const rank=new Map(order.map((p,i)=>[p,i]));
  const children=new Map([['',[]]]);
  function add(path) {
    if(children.has(path))return;
    const parent=parentOf(path);
    add(parent);
    children.get(parent).push(path);
    children.set(path,[]);
  }
  for(const folder of folders)add(folder);
  for(const path of new Set(paths)){
    const parent=parentOf(path);
    add(parent);
    children.get(parent).push(path);
  }
  const compare=(a,b)=>(rank.get(a)??Infinity)-(rank.get(b)??Infinity) ||
    Number(children.has(b))-Number(children.has(a)) || leaf(a).localeCompare(leaf(b),'en',{numeric:true}) || a.localeCompare(b,'en');
  for(const list of children.values())list.sort(compare);
  const flat=[];
  function walk(path){
    for(const item of children.get(path)??[]){
      flat.push(item);
      if(children.has(item))walk(item);
    }
  }
  walk('');
  return {children,flat};
}
