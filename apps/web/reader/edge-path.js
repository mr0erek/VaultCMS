// Shared by React Flow, the assembled reader and image export. Coordinates
// are in board space; never rewrite an imported file to infer missing sides.
const direction={top:[0,-1],right:[1,0],bottom:[0,1],left:[-1,0]};
const clamp=(n,min,max)=>Math.min(max,Math.max(min,n));
const distance=(a,b)=>Math.hypot(b[0]-a[0],b[1]-a[1]);
const shift=([x,y],[u,v],d)=>[x+u*d,y+v*d];
const mix=(a,b,t)=>[a[0]+(b[0]-a[0])*t,a[1]+(b[1]-a[1])*t];
function port(n,side,offset,lane) {
  const [dx,dy]=direction[side];
  const t=clamp((Number.isFinite(offset)?offset:.5)+lane,.08,.92);
  return [n.x+n.width*(dx?(1+dx)/2:t),n.y+n.height*(dy?(1+dy)/2:t)];
}
function preferred(a,b) {
  const x=b.x+b.width/2-a.x-a.width/2,y=b.y+b.height/2-a.y-a.height/2;
  return Math.abs(x)-(a.width+b.width)/2>Math.abs(y)-(a.height+b.height)/2
    ? x<0?'left':'right' : y<0?'top':'bottom';
}
export function edgeLanes(edges) {
  const groups=new Map(), lanes=new Map();
  for(const e of edges) {
    const key=JSON.stringify([e.fromNode,e.toNode].sort());
    if(!groups.has(key)) groups.set(key,[]);
    groups.get(key).push(e.id);
  }
  for(const group of groups.values()) group.forEach((id,i)=>lanes.set(id,(i-(group.length-1)/2)*Math.min(.2,.7/group.length)));
  return lanes;
}
function crosses(a,b,n) {
  return Math.min(a[0],b[0])<n.x+n.width && Math.max(a[0],b[0])>n.x &&
    Math.min(a[1],b[1])<n.y+n.height && Math.max(a[1],b[1])>n.y;
}
function elbow(a,b,start,end,u,v,gap) {
  const p=shift(start,u,gap),q=shift(end,v,gap);
  const [x,y]=p,[X,Y]=q;
  const left=Math.min(a.x,b.x)-38,right=Math.max(a.x+a.width,b.x+b.width)+38;
  const top=Math.min(a.y,b.y)-38,bottom=Math.max(a.y+a.height,b.y+b.height)+38;
  const paths=[[[x,Y]],[[X,y]]];
  for(const t of [(x+X)/2,left,right]) paths.push([[t,y],[t,Y]]);
  for(const t of [(y+Y)/2,top,bottom]) paths.push([[x,t],[X,t]]);
  for(const i of [left,right]) for(const j of [top,bottom]) {
    paths.push([[i,y],[i,j],[X,j]],[[x,j],[i,j],[i,Y]]);
  }
  let best=Infinity, points=[];
  for(const via of paths) {
    const route=[start,p,...via,q,end].filter((r,i,list)=>!i||distance(r,list[i-1])>.001);
    let cost=0;
    for(let i=1;i<route.length;i++) {
      const prev=route[i-1],curr=route[i],next=route[i+1];
      cost+=distance(prev,curr);
      if(crosses(prev,curr,a)||crosses(prev,curr,b)) cost+=1e8;
      if(next) {
        const dot=(curr[0]-prev[0])*(next[0]-curr[0])+(curr[1]-prev[1])*(next[1]-curr[1]);
        if(dot<0) cost+=1e7;
        else if(!dot) cost+=10;
      }
    }
    if(cost<best){best=cost;points=route;}
  }
  let d=`M ${start}`,longest=0,center=mix(start,end,.5);
  for(let i=1;i<points.length;i++) {
    const p=points[i-1],q=points[i],r=points[i+1],len=distance(p,q);
    if(len>longest){longest=len;center=mix(p,q,.5);}
    if(!r) {d+=` L ${q}`;break;}
    const next=distance(q,r),radius=Math.min(12,len/2,next/2);
    d+=` L ${mix(q,p,radius/len)} Q ${q} ${mix(q,r,radius/next)}`;
  }
  return {d,x:center[0],y:center[1]};
}
export function edgePath(a,b,e,lane=0) {
  const from=Object.hasOwn(direction,e.fromSide)?e.fromSide:a===b?'right':preferred(a,b);
  const to=Object.hasOwn(direction,e.toSide)?e.toSide:a===b?'top':preferred(b,a);
  const u=direction[from],v=direction[to],loop=a===b && from===to;
  const p=port(a,from,e.vaultMeta?.fromOffset,lane-(loop ? .16 : 0));
  const q=port(b,to,e.vaultMeta?.toOffset,lane+(loop ? .16 : 0));
  const len=distance(p,q),pad=Math.min(8,len*.14);
  const start=shift(p,u,pad),end=shift(q,v,pad);
  const forward=(a,b,dir)=>(b[0]-a[0])*dir[0]+(b[1]-a[1])*dir[1];
  const facing=forward(p,q,u)>0 && forward(q,p,v)>0;
  const sides={from,to};
  if(e.vaultRoute==='straight' && facing) return {...sides,d:`M ${start} L ${end}`,x:(start[0]+end[0])/2,y:(start[1]+end[1])/2};
  if(e.vaultRoute==='elbow'||!facing||a===b) {
    return {...sides,...elbow(a,b,start,end,u,v,facing?Math.min(23,len*.15):26)};
  }
  const turn=clamp(len*.42,5,230);
  const c=shift(start,u,Math.min(turn,forward(start,end,u)*.65));
  const f=shift(end,v,Math.min(turn,forward(end,start,v)*.65));
  const [x,y]=mix(mix(start,end,.5),mix(c,f,.5),.75);
  return {...sides,d:`M ${start} C ${c} ${f} ${end}`,x,y};
}
