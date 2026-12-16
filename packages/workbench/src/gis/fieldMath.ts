// Compile once to postfix instructions. Only field references and arithmetic are accepted.
import type {LocalFeature} from './mapGeometry';
type Fraction=[bigint,bigint];
type Scalar=string|number|boolean|null;
type Values=Pick<LocalFeature,'properties'>;
const own=(row:Values,key:string)=>Object.hasOwn(row.properties,key)?row.properties[key]:undefined;
const absolute=(x:bigint)=>x<0n?-x:x;
const max=10n**160n;
function bounded(n:bigint,d:bigint):Fraction{
  if(!d)throw Error('Không thể chia cho 0.');
  if(absolute(n)>=max||absolute(d)>=max)throw Error('Phép tính quá lớn.');
  if(d<0n)return [-n,-d];
  return [n,d];
}
function numberOf(value:unknown):Fraction{
  if(typeof value==='number'&&Math.abs(value)>Number.MAX_SAFE_INTEGER)throw Error('Số vượt độ chính xác.');
  if(typeof value!=='number'&&typeof value!=='string')throw Error('Thiếu giá trị số.');
  const s=String(value).trim();
  if(s.length>48||!/^[-+]?(?:\d+(?:\.\d*)?|\.\d+)$/.test(s))throw Error('Cần số thập phân dùng dấu chấm.');
  const decimals=s.includes('.')?s.length-s.indexOf('.')-1:0;
  return [BigInt(s.replace('.','')),10n**BigInt(decimals)];
}
function format([n,d]:Fraction,places:number){
  const scale=10n**BigInt(places);
  const rounded=(absolute(n)*scale*2n+d)/(2n*d);
  const decimal=(rounded%scale).toString().padStart(places,'0').replace(/0+$/,'');
  return (n<0n&&rounded?'-':'')+String(rounded/scale)+(decimal?'.'+decimal:'');
}
const ranks=new Map([['+',1],['-',1],['*',2],['/',2],['neg',3]]);
export function compile(formula:string){
  const tokens=formula.replaceAll('−','-').match(/\[[^\[\]\r\n]+\]|\d+(?:\.\d*)?|\.\d+|\S/g)??[];
  if(!tokens.length||tokens.length>100||formula.length>512)throw Error('Cần công thức tối đa 100 thành phần.');
  const ops:string[]=[],out:string[]=[];
  let needValue=true;
  for(const t of tokens){
    if(needValue){
      if(t==='-'){ops.push('neg');continue}
      if(t==='+')continue;
      if(t==='('){ops.push(t);continue}
      if(!/^(?:\[[^\]]+\]|[\d.]+)$/.test(t))throw Error('Cần số, [Tên trường] hoặc dấu ngoặc.');
      out.push(t);needValue=false;
    }else if(t===')'){
      while(ops.length&&ops.at(-1)!=='(')out.push(ops.pop()!);
      if(ops.pop()!=='(')throw Error('Thừa ngoặc đóng.');
    }else{
      const rank=ranks.get(t);
      if(!rank)throw Error('Chỉ hỗ trợ phép tính + − * /.');
      while((ranks.get(ops.at(-1)!)??0)>=rank)out.push(ops.pop()!);
      ops.push(t);needValue=true;
    }
  }
  if(needValue||ops.includes('('))throw Error('Công thức chưa hoàn chỉnh.');
  out.push(...ops.reverse());
  return (row:Values,places:number)=>{
    if(!Number.isInteger(places)||places<0||places>18)throw Error('Số chữ số thập phân phải từ 0 đến 18.');
    const stack:Fraction[]=[];
    for(const token of out){
      if(!ranks.has(token)){
        stack.push(numberOf(token.startsWith('[')?own(row,token.slice(1,-1)):token));continue;
      }
      const [b,y]=stack.pop()!;
      if(token==='neg'){stack.push([-b,y]);continue}
      const [a,x]=stack.pop()!;
      stack.push(token==='*'?bounded(a*b,x*y):token==='/'?bounded(a*y,x*b):bounded(a*y+(token==='+'?b:-b)*x,x*y));
    }
    return format(stack[0],places);
  };
}

export function summarize(rows:Values[],field:string,group:string){
  type Group={name:string;count:number;valid:number;total:Fraction;low?:Fraction;high?:Fraction};
  const groups=new Map<string,Group>();
  for(const row of rows){
    const value=group?own(row,group):'Tất cả';
    if(value!=null&&typeof value==='object')throw Error('Không thể nhóm theo đối tượng lồng nhau.');
    const name=value===null?'(null)':value===undefined?'(thiếu)':value===''?'(rỗng)':String(value);
    const key=JSON.stringify([typeof value,value]);
    let g=groups.get(key);
    if(!g){g={name,count:0,valid:0,total:[0n,1n]};groups.set(key,g)}
    g.count++;
    if(!field)continue;
    const raw=own(row,field);
    if(raw==null||raw==='')continue;
    const v=numberOf(raw);
    g.valid++;
    if(!g.low||g.low[0]*v[1]>v[0]*g.low[1])g.low=v;
    if(!g.high||g.high[0]*v[1]<v[0]*g.high[1])g.high=v;
    // Each input denominator is a power of ten. Align decimals before adding.
    const scale=g.total[1]>v[1]?g.total[1]:v[1];
    g.total=bounded(g.total[0]*(scale/g.total[1])+v[0]*(scale/v[1]),scale);
  }
  return [...groups.values()].map(g=>({
    name:g.name,count:g.count,missing:field?g.count-g.valid:0,
    sum:g.low?format(g.total,48):'',min:g.low?format(g.low,48):'',max:g.high?format(g.high,48):'',
    mean:g.low?format([g.total[0],g.total[1]*BigInt(g.valid)],18):''
  }));
}
export type Patch=Map<string,Scalar>;
export function plan(rows:LocalFeature[],field:string,make:(row:LocalFeature)=>Scalar){
  if(!rows.length||rows.length>5000)throw Error('Chọn từ 1 đến 5.000 đối tượng.');
  const patch:Patch=new Map();
  for(const row of rows){
    try{
      const value=make(row),old=own(row,field);
      if(old!=null&&typeof old==='object')throw Error('Trường đích có dữ liệu lồng nhau.');
      if(typeof value==='number'&&(!Number.isFinite(value)||Math.abs(value)>Number.MAX_SAFE_INTEGER))
        throw Error('Giá trị vượt độ chính xác.');
      if(typeof value==='string'&&(value.length>4096||/[\u0000-\u001f\u007f]/.test(value)))throw Error('Văn bản không hợp lệ.');
      if(old!==value)patch.set(row.id,value);
    }catch(e){throw Error('#'+row.id+' · '+(e instanceof Error?e.message:'Không thể tính.'))}
  }
  return patch;
}
