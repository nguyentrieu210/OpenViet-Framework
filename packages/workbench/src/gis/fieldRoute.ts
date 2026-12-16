import type {GisFeature} from './api';
import type {XY} from './mapGeometry';

export type Trail={layer:string;revision:string;points:XY[];meters:number};
type Edge={to:number;meters:number;feature:string};
type Node={point:XY;edges:Edge[];label:string};
const radians=Math.PI/180;
export function validPoint(p:unknown):p is XY{
  return Array.isArray(p)&&Number.isFinite(p[0])&&Math.abs(p[0])<=180&&Number.isFinite(p[1])&&Math.abs(p[1])<=85.05112878;
}
export function readFix(fix:GeolocationPosition){
  const {longitude:x,latitude:y,accuracy}=fix.coords;
  const point:XY=[x,y];
  if(!validPoint(point)||!Number.isFinite(accuracy)||accuracy<0||!Number.isFinite(fix.timestamp)
    ||Math.abs(Date.now()-fix.timestamp)>60000)throw Error('Vị trí ngoài miền bản đồ hoặc đã quá một phút.');
  return {point,accuracy,at:fix.timestamp};
}
function distance(a:XY,b:XY){
  const h=Math.sin((a[1]-b[1])*radians/2)**2+Math.cos(a[1]*radians)*Math.cos(b[1]*radians)*Math.sin((a[0]-b[0])*radians/2)**2;
  return 12742017.6*Math.asin(Math.sqrt(Math.min(1,h)));
}
export function network(features:GisFeature[],direction:string){
  const index=new Map<string,number>(),nodes:Node[]=[];
  let total=0;
  function node(p:unknown,label:string){
    if(!validPoint(p))throw Error('Đường có đỉnh không hợp lệ.');
    const key=p[0]+','+p[1],i=index.get(key);
    if(i!==undefined)return i;
    if(nodes.length>=12000)throw Error('Chọn mạng nhỏ hơn 12.000 nút.');
    index.set(key,nodes.length);
    return nodes.push({point:[p[0],p[1]],edges:[],label:label.slice(0,48)})-1;
  }
  for(const f of features){
    const g=f.geometry,lines=g?.type==='LineString'?[g.coordinates]:g?.type==='MultiLineString'?g.coordinates:null;
    if(!Array.isArray(lines)||!lines.length)throw Error('Mạng cần có hình học đường.');
    const value=direction?String(f.properties[direction]??'').trim().toLowerCase():'0';
    const way=['1','true','yes','forward'].includes(value)?1:value==='-1'||value==='reverse'?-1:['0','false','no','both'].includes(value)?0:null;
    if(way===null)throw Error('Không rõ chiều của đường '+f.id+'. Kiểm tra trường chỉ hướng.');
    for(const line of lines){
      if(!Array.isArray(line)||line.length<2)throw Error('Đường thiếu đỉnh.');
      let prev=-1;
      for(const position of line){
        if(++total>40000)throw Error('Mạng có quá nhiều đoạn. Chọn lớp nhỏ hơn.');
        const curr=node(position,String(f.properties.name||f.id));
        if(prev>=0&&prev!==curr){
          const meters=distance(nodes[prev].point,nodes[curr].point);
          if(way!==-1)nodes[prev].edges.push({to:curr,meters,feature:f.id});
          if(way!==1)nodes[curr].edges.push({to:prev,meters,feature:f.id});
        }
        prev=curr;
      }
    }
  }
  return nodes;
}

// Positive edge weights. Only vertices shared exactly by the source are junctions.
export function shortest(nodes:Node[],start:number,end:number){
  if(!nodes[start]||!nodes[end]||start===end)throw Error('Chọn hai nút khác nhau.');
  const d=nodes.map(()=>Infinity),parent=nodes.map(()=>-1);
  const heap:{cost:number;id:number}[]=[{cost:0,id:start}];
  d[start]=0;
  while(heap.length){
    const {id,cost}=heap[0],last=heap.pop()!;
    if(heap.length){
      let i=0;
      while(i*2+1<heap.length){
        let j=i*2+1;
        if(j+1<heap.length&&heap[j+1].cost<heap[j].cost)j++;
        if(heap[j].cost>=last.cost)break;
        heap[i]=heap[j];i=j;
      }
      heap[i]=last;
    }
    if(cost!==d[id])continue;
    if(id===end)break;
    for(const {to,meters} of nodes[id].edges){
      const sum=cost+meters;
      if(sum>=d[to])continue;
      d[to]=sum;parent[to]=id;
      let j=heap.length;
      while(j>0){
        const p=(j-1)>>1;
        if(heap[p].cost<=sum)break;
        heap[j]=heap[p];j=p;
      }
      heap[j]={cost:sum,id:to};
    }
  }
  if(!Number.isFinite(d[end]))throw Error('Không có đường đi theo chiều đã chọn.');
  const points:XY[]=[];
  for(let i=end;i>=0;i=parent[i])points.push(nodes[i].point);
  return {points:points.reverse(),meters:d[end]};
}
