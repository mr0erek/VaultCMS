type Attachment={path?:string;name:string};
export function mediaPath(file:Attachment):string;
export function parentOf(path:string):string;
export function leaf(path:string):string;
export function pathKey(path:string):string;
export function pathsConflict(paths:string[],folders?:string[]):boolean;
export function childOf(folder:string,name:string):string;
export function attachment<T extends Attachment>(files:T[],ref?:string):T|undefined;
export function treeIndex(paths:string[],folders?:string[],order?:string[]):{children:Map<string,string[]>;flat:string[]};
