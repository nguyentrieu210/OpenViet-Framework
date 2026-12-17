import type {Shape,XY} from './mapGeometry';

export type Target={layerId:string;featureId:string};
export type Change='replace'|'add'|'remove'|'toggle';
export const targetKey=({layerId,featureId}:Target)=>JSON.stringify([layerId,featureId]);

export function combineSelection(before:Target[],hits:Target[],mode:Change) {
  const result=new Map((mode==='replace'?[]:before).map(r=>[targetKey(r),r]));
  for(const hit of hits){
    const key=targetKey(hit);
    if(mode==='remove'||(mode==='toggle'&&result.has(key)))result.delete(key);
    else result.set(key,hit);
  }
  return [...result.values()];
}

const side=([a,b]:XY,[c,d]:XY,[x,y]:XY)=>(c-a)*(y-b)-(d-b)*(x-a);
const within=([x,y]:XY,[a,b]:XY,[c,d]:XY)=>x>=Math.min(a,c)&&x<=Math.max(a,c)&&y>=Math.min(b,d)&&y<=Math.max(b,d);
export function touches(a:XY,b:XY,c:XY,d:XY){
  const ac=side(a,b,c),ad=side(a,b,d),ca=side(c,d,a),cb=side(c,d,b);
  if(ac===0&&within(c,a,b)||ad===0&&within(d,a,b)||ca===0&&within(a,c,d)||cb===0&&within(b,c,d))return true;
  return ac*ad<0&&ca*cb<0;
}

// Closed or open rings. Boundary contact is a hit, including a hole's rim.
export function inside(p:XY,ring:XY[]){
  let odd=false;
  for(let i=0,j=ring.length-1;i<ring.length;j=i++){
    const a=ring[j],b=ring[i];
    if(side(a,b,p)===0&&within(p,a,b))return true;
    if((a[1]>p[1])!==(b[1]>p[1]) && p[0]<a[0]+(b[0]-a[0])*(p[1]-a[1])/(b[1]-a[1]))odd=!odd;
  }
  return odd;
}

export function simpleRegion(region:XY[],max=128,epsilon=1e-6){
  const n=region.length;
  if(n<3||n>max)return false;
  let area=0;
  // Compare overlapping edge bounds only. Long parcel boundaries are checked on pointer move.
  const edges=region.map((a,i)=>{
    const b=region[(i+1)%n];
    return {a,b,i,left:Math.min(a[0],b[0]),right:Math.max(a[0],b[0]),bottom:Math.min(a[1],b[1]),top:Math.max(a[1],b[1])};
  });
  for(const {a,b} of edges){
    if(a[0]===b[0]&&a[1]===b[1])return false;
    area+=side(region[0],a,b);
  }
  edges.sort((a,b)=>a.left-b.left);
  for(let i=0;i<n;i++){
    const edge=edges[i];
    for(let j=i+1;j<n&&edges[j].left<=edge.right;j++){
      const other=edges[j],gap=Math.abs(other.i-edge.i);
      if(gap===1||gap===n-1||other.bottom>edge.top||other.top<edge.bottom)continue;
      if(touches(edge.a,edge.b,other.a,other.b))return false;
    }
  }
  return Math.abs(area)>epsilon;
}

// Test in rendered screen space to match straight SVG segments at every map rotation.
export function overlaps(shape:Shape,region:XY[],screen:(p:XY)=>XY){
  if(!region.length)return false;
  function crosses(line:XY[]){
    if(!line.length)return false;
    let prev=screen(line[0]);
    if(inside(prev,region))return true;
    for(let k=1;k<line.length;k++){
      const p=screen(line[k]);
      for(let i=0,j=region.length-1;i<region.length;j=i++){
        if(touches(prev,p,region[j],region[i]))return true;
      }
      prev=p;
    }
    return false;
  }
  return shape.points.some(p=>inside(screen(p),region)) || shape.lines.some(crosses) ||
    shape.polygons.some(rings=>rings.some(crosses) ||
      rings.reduce((odd,ring)=>odd!==inside(region[0],ring.map(screen)),false));
}

export const rectangle=([x,y]:XY,[a,b]:XY):XY[]=>[[x,y],[x,b],[a,b],[a,y]];
export function identify(shape:Shape,p:XY,screen:(p:XY)=>XY,radius=5,width=2){
  const near=(q:XY,dist:number)=>Math.hypot(q[0]-p[0],q[1]-p[1])<=dist;
  if(shape.points.some(q=>near(screen(q),Math.max(6,radius+1))))return true;
  function nearEdge(line:XY[]){
    for(let i=1;i<line.length;i++){
      const [x,y]=screen(line[i-1]),[u,v]=screen(line[i]);
      const dx=u-x,dy=v-y;
      const t=Math.max(0,Math.min(1,((p[0]-x)*dx+(p[1]-y)*dy)/(dx*dx+dy*dy||1)));
      if(near([x+t*dx,y+t*dy],Math.max(5,width/2)))return true;
    }
    return false;
  }
  return shape.lines.some(nearEdge)||shape.polygons.some(rings=>rings.some(nearEdge)||
    rings.reduce((odd,ring)=>odd!==inside(p,ring.map(screen)),false));
}

// WGS 84 query polygon as in 0c49d376 selectionPolygon: 3–256 vertices, closed here, no self-crossing.
export function queryPolygon(text:string,predicate:string){
  const ring=text.trim().split(/\s*[;\n]\s*/).filter(Boolean).map(p=>p.split(/[\s,]+/).map(Number) as XY);
  const first=ring[0],end=ring.at(-1);
  if(ring.length>3&&first[0]===end![0]&&first[1]===end![1])ring.pop();
  if(!ring.every(p=>p.length===2&&Math.abs(p[0])<=180&&Math.abs(p[1])<=85.05112878)||!simpleRegion(ring,256,1e-12))
    throw Error('Nhập 3–256 đỉnh kinh độ, vĩ độ WGS 84, mỗi đỉnh một dòng, không tự cắt.');
  return {predicate,crs_code:4326,geometry:{type:'Polygon',coordinates:[[...ring,ring[0]]]}};
}
