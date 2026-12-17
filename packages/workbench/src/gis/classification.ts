import type {LayerState} from './useProject';

type Mode='category'|'equal'|'quantile'|'jenks'|'stddev'|'pretty';
const ranged=(m:unknown):m is Mode=>['equal','quantile','jenks','stddev','pretty'].includes(m as string);
export type Classes={mode:Mode;field:string;keys:string[];edges:number[];colors:string[]};
type Bucket={name:string;color:string;count:number};
const palette=['#1475ca','#dc7230','#199665','#9956cc','#c13962','#188d9e','#aa8410','#574ac9'];
export const numericField=(f:{type:string})=>['integer','float','number','decimal','double','real','numeric'].includes(f.type);
const valid=(color:unknown):color is string=>typeof color==='string'&&/^#[0-9a-f]{6}$/i.test(color);
const finite=(v:unknown):v is number=>typeof v==='number'&&Number.isFinite(v);
const get=(props:Record<string,unknown>,id:string)=>Object.hasOwn(props,id)?props[id]:null;
const number=(v:unknown)=>finite(v)?v:typeof v==='string'&&/^[-+]?\d+(?:[.,]\d+)?$/.test(v.trim())?Number(v.replace(',','.')):NaN;
// Use type-aware stable keys. Do not copy feature strings into shared style documents.
export function categoryId(v:unknown){
  if(v==null)return 'null';
  if(typeof v!=='string'&&typeof v!=='boolean'&&!finite(v))return '';
  const s=JSON.stringify(v);
  let a=2166136261,b=5381;
  for(let i=0;i<s.length;i++){
    a=Math.imul(a^s.charCodeAt(i),16777619);
    b=Math.imul(b,33)^s.charCodeAt(i);
  }
  return (a>>>0).toString(16).padStart(8,'0')+(b>>>0).toString(16).padStart(8,'0');
}
export function classesFor(row:LayerState):Classes|undefined{
  const raw=row.ref?.display?.classes as Partial<Classes>|undefined;
  if(!row.meta.readable||!raw)return;
  const {mode,field,keys,edges,colors}=raw;
  const f=row.meta.fields.find(f=>f.id===field);
  if(!f||typeof field!=='string'||!Array.isArray(colors)||colors.length>33||!colors.every(valid)||
    !Array.isArray(keys)||!Array.isArray(edges))return;
  if(mode==='category'){
    if(edges.length||!keys.length||keys.length>32||colors.length!==keys.length+1||
      new Set(keys).size!==keys.length||!keys.every(k=>typeof k==='string'&&/^(null|[a-f0-9]{16})$/.test(k)))return;
  }else if(!ranged(mode)||!numericField(f)||keys.length||edges.length<2||
    edges.length>10||colors.length!==edges.length||!edges.every((n,i)=>finite(n)&&(!i||n>edges[i-1]||i===1&&n===edges[0])))return;
  return {mode,field,keys,edges,colors};
}
// Jenks, standard deviation and pretty breaks from OpenVietGis 0c49d376 symbology/graduated.ts.
// Jenks keeps a lowest class that holds only the minimum, as QgsClassificationJenks does.
function jenks(sorted:number[],k:number){
  // O(k·n²): QGIS 3.44 classifies up to 3000 values exactly. Larger layers use an even sample with both ends.
  const data=sorted.length>3000?Array.from({length:3000},(_,i)=>sorted[Math.round(i*(sorted.length-1)/2999)]):sorted;
  const n=data.length;
  if(n<=k)return [data[0],...data];
  const lower=Array.from({length:n+1},()=>new Array<number>(k+1).fill(0));
  const cost=Array.from({length:n+1},(_,i)=>new Array<number>(k+1).fill(i>1?Infinity:0));
  for(let j=1;j<=k;j++)lower[1][j]=1;
  for(let l=2;l<=n;l++){
    let s1=0,s2=0,variance=0;
    for(let m=1;m<=l;m++){
      const i3=l-m+1,x=data[i3-1],i4=i3-1;
      s1+=x;s2+=x*x;variance=s2-s1*s1/m;
      if(i4)for(let j=2;j<=k;j++)if(cost[l][j]>=variance+cost[i4][j-1]){lower[l][j]=i3;cost[l][j]=variance+cost[i4][j-1]}
    }
    lower[l][1]=1;cost[l][1]=variance;
  }
  const out=new Array<number>(k+1);
  out[0]=data[0];out[k]=data[n-1];
  for(let j=k,at=n;j>=2;j--){out[j-1]=data[Math.max(0,lower[at][j]-2)];at=lower[at][j]-1}
  return out;
}
// Mean ± s·σ with the smallest s on a fixed ladder that gives at most k classes.
function deviation(v:number[],k:number){
  const lo=v[0],hi=v[v.length-1],mean=v.reduce((a,b)=>a+b,0)/v.length;
  const sd=Math.sqrt(v.reduce((a,b)=>a+(b-mean)**2,0)/v.length);
  for(const s of [.25,.5,1,2,3,5,10]){
    const step=sd*s,first=Math.floor((lo-mean)/step)+1,last=Math.ceil((hi-mean)/step)-1;
    if(last-first+2<=k)return [lo,...Array.from({length:Math.max(0,last-first+1)},(_,i)=>mean+(first+i)*step),hi];
  }
  return [lo,hi];
}
// A 1, 2 or 5 × 10ⁿ step covering [lo, hi] in at most k classes.
function pretty(lo:number,hi:number,k:number){
  const unit=10**Math.floor(Math.log10((hi-lo)/k));
  for(let i=0;i<12;i++){
    const step=[1,2,5][i%3]*unit*10**Math.floor(i/3),a=Math.floor(lo/step),b=Math.ceil(hi/step);
    if(b-a>k)continue;
    const digits=Math.min(15,Math.max(0,-Math.floor(Math.log10(step))+1));
    return Array.from({length:b-a+1},(_,j)=>Number(((a+j)*step).toFixed(digits)));
  }
  return [lo,hi];
}
function ramp(i:number,n:number){
  const t=i/Math.max(1,n-1);
  return '#'+[97,191,172].map((c,j)=>Math.round(c+([49,46,129][j]-c)*t).toString(16).padStart(2,'0')).join('');
}
export function generate(row:LayerState,mode:Mode,field:string,steps=5):Classes|undefined{
  if(!row.meta.readable||!row.meta.fields.some(f=>f.id===field&&(mode==='category'||numericField(f))))return;
  const values=row.features.map(f=>get(f.properties,field));
  const keys:string[]=[],edges:number[]=[],colors:string[]=[];
  if(mode==='category'){
    const entries=new Map<string,string>();
    for(const value of values){
      const k=categoryId(value);
      if(k&&!entries.has(k))entries.set(k,String(value??''));
      if(entries.size>32)return;
    }
    if(!entries.size)return;
    keys.push(...[...entries.keys()].sort((a,b)=>a==='null'?1:b==='null'?-1:
      entries.get(a)!.localeCompare(entries.get(b)!,'vi',{numeric:true})||a.localeCompare(b)));
    keys.forEach((k,i)=>colors.push(k==='null'?'#88929e':palette[i]??ramp(i-8,keys.length-8)));
  }else{
    const data=values.map(number).filter(finite).sort((a,b)=>a-b);
    if(!data.length||!Number.isInteger(steps)||steps<2||steps>9)return;
    const lo=data[0],hi=data[data.length-1];
    const cuts=lo===hi||mode==='equal'||mode==='quantile'?undefined:
      mode==='jenks'?jenks(data,steps):mode==='stddev'?deviation(data,steps):pretty(lo,hi,steps);
    if(cuts)edges.push(...cuts.filter((x,i)=>!i||x>cuts[i-1]||i===1&&x===cuts[0]));
    else{
      edges.push(lo);
      for(let i=1;i<steps;i++){
        const x=mode==='equal'?lo+(hi-lo)*i/steps:data[Math.round((data.length-1)*i/steps)];
        if(finite(x)&&x>edges[edges.length-1]&&x<hi)edges.push(x);
      }
      edges.push(hi);
    }
    for(let i=0;i<edges.length-1;i++)colors.push(ramp(i,edges.length-1));
  }
  colors.push('#788493');
  return {field,keys,edges,mode,colors};
}
function bucket(c:Classes,v:unknown){
  if(c.mode==='category')return c.keys.indexOf(categoryId(v));
  const n=number(v);
  if(n>=c.edges[0])for(let i=1;i<c.edges.length;i++)if(n<=c.edges[i])return i-1;
  return -1;
}
export function featureColor(c:Classes,props:Record<string,unknown>){
  return c.colors.at(bucket(c,get(props,c.field)))!;
}
export function distribution(row:LayerState,c:Classes,source=row):Bucket[]{
  const result=c.colors.map((color,i)=>({color,count:0,name:i===c.colors.length-1?'Giá trị khác':
    c.mode==='category'?c.keys[i]==='null'?'NULL':'Chưa có dữ liệu':
      (i?'(':'[')+c.edges[i]+' – '+c.edges[i+1]+']'}));
  for(const f of row.features){
    const value=get(f.properties,c.field),i=bucket(c,value);
    const entry=result.at(i)!;
    if(c.mode==='category'&&i>=0&&!entry.count&&value!=null)entry.name=value===''?'Chuỗi rỗng':String(value);
    entry.count++;
  }
  // A display filter can hide the last visible instance of a known category.
  if(c.mode==='category'&&source.features!==row.features&&source.meta.readable&&source.meta.id===row.meta.id){
    const missing=new Set(c.keys.flatMap((key,i)=>!result[i].count&&key!=='null'?[i]:[]));
    for(const f of source.features){
      if(!missing.size)break;
      const value=get(f.properties,c.field),i=bucket(c,value);
      if(missing.delete(i))result[i].name=value===''?'Chuỗi rỗng':String(value);
    }
  }
  return result;
}
