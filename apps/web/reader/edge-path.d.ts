import type {Card,Link,Side} from '../src/canvasModel';
export function edgeLanes(edges:Link[]):Map<string,number>;
export function edgePath(a:Card,b:Card,e:Link,lane?:number):{from:Side;to:Side;d:string;x:number;y:number};
