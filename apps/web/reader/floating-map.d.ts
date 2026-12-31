export function mountMap(root:HTMLElement,notes:{id:string;path:string;title:string;targets:string[]}[],current:string,
  open:(id:string)=>void|false,state:object,options?:{gaps?:boolean;boards?:string[];scroll?:()=>number[];restore?:(position:number[])=>void}):(()=>void)|undefined;
