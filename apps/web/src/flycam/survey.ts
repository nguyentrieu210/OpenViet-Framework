import type {Photo} from './photos';
export type Mark={id:string;role:'control'|'check';x:number;y:number;lon:number;lat:number};
type Solver=(rows:[number,number,number,number][])=>{apply:(x:number,y:number)=>number[]};
export function assess(marks:Mark[],solve:Solver){
  const controls=marks.filter(m=>m.role==='control'),checks=marks.filter(m=>m.role==='check');
  if(controls.length<3||!checks.length)throw Error('Cần ít nhất 3 điểm khống chế và 1 điểm kiểm độc lập.');
  if(new Set(marks.map(m=>m.id)).size!==marks.length||new Set(marks.map(m=>[m.x,m.y].join())).size!==marks.length||
    new Set(marks.map(m=>[m.lon,m.lat].join())).size!==marks.length)throw Error('Điểm kiểm và điểm khống chế phải khác nhau.');
  const model=solve(controls.map(m=>[m.x,m.y,m.lon,m.lat]));
  function residual(m:Mark){
    const [u,v]=model.apply(m.x,m.y),rad=Math.PI/180;
    const h=Math.sin((v-m.lat)*rad/2)**2+Math.cos(m.lat*rad)*Math.cos(v*rad)*Math.sin((u-m.lon)*rad/2)**2;
    return {...m,meters:12742017.6*Math.asin(Math.sqrt(Math.min(1,h)))};
  }
  const error=(rows:Mark[])=>Math.sqrt(rows.reduce((s,m)=>s+residual(m).meters**2,0)/rows.length);
  return {controlRms:error(controls),checkRms:error(checks),marks:marks.map(residual)};
}
export async function audit(photos:Photo[],hash:(b:Blob)=>Promise<string>,signal:AbortSignal){
  const seen=new Map<string,number>(),names=new Set<string>();
  const rows=[];
  for(const [i,p] of photos.entries()){
    signal.throwIfAborted();
    const key=p.file.size<=48*1024*1024?await hash(p.file):null;
    signal.throwIfAborted();
    rows.push({index:i,name:p.file.name,size:p.file.size,position:p.position??null,issue:p.error??null,
      sha256:key,duplicate:key?seen.get(key)??null:null,sameName:names.has(p.file.name)});
    names.add(p.file.name);
    if(key&&!seen.has(key))seen.set(key,i);
  }
  return rows;
}
