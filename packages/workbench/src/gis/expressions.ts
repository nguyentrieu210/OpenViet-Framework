// Scalar display expressions, bounded to the SPEC 092 backend contract.
// Compile once for a layer. Rows provide data only, never executable source.
type Value=string|number|boolean|null;
type RecordValues=Record<string,unknown>;
type Context={geometry?:RecordValues;now?:string};
export type Formula=(props:RecordValues,context?:Context)=>Value;
type Term=(props:RecordValues,context:Context)=>Value;
function invalid(message:string):never{throw Error(message)}
function finite(v:number){return Number.isFinite(v)?v:invalid('Kết quả vượt miền số.')}
function num(v:Value){return typeof v==='number'?finite(v):invalid('Cần số. Dùng to_real để chuyển văn bản.')}
function bool(v:Value){return v===null||typeof v==='boolean'?v:invalid('Cần điều kiện đúng hoặc sai.')}
function bounded(s:string){return s.length<=4096?s:invalid('Văn bản quá dài.')}
function get(o:RecordValues,k:string):Value{
  const v=Object.hasOwn(o,k)?o[k]:null;
  return typeof v==='number'?finite(v):typeof v==='string'?bounded(v):typeof v==='boolean'?v:null;
}
function whole(v:Value){
  const n=num(v);
  return Number.isSafeInteger(n)?n:invalid('Cần số nguyên.');
}
function compare(a:Value,b:Value,op:string){
  if(a===null||b===null)return null;
  if(typeof a!==typeof b)invalid('Không thể so sánh hai kiểu khác nhau.');
  if(op==='=')return a===b;
  if(op==='!='||op==='<>')return a!==b;
  if(typeof a==='boolean')invalid('Không thể sắp thứ tự đúng sai.');
  return op==='>'?a>b:op==='<'?a<b:op==='>='?a>=b:a<=b;
}
const geometryNames=new Set(['area','length','perimeter','x','y','centroid_x','centroid_y','area_ellipsoid','length_ellipsoid','perimeter_ellipsoid']);
const arity=new Map<string,[number,number]>();
function register(min:number,max:number,keys:string){for(const name of keys.split(' '))arity.set(name,[min,max])}
register(0,0,'now');
register(1,1,'upper lower trim length to_string to_real abs floor ceil sqrt year month day hour minute second');
register(2,2,'power nullif left right strpos format_date days_between add_days');
register(3,3,'if replace');
register(2,3,'substr');
register(1,2,'round');
register(1,12,'min max concat');
register(2,12,'coalesce');
register(1,10,'format');
const decimal=/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i;
const unit=86400000;
function moment(s:string){
  const match=/^(\d{4})-(\d\d)-(\d\d)T([01]\d|2[0-3]):([0-5]\d):([0-5]\d)(?:\.\d+)?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/.exec(s);
  const ms=Date.parse(s);
  if(!match||!Number.isFinite(ms)||new Date(s.slice(0,10)+'T00:00:00Z').toISOString().slice(0,10)!==s.slice(0,10))
    invalid('Thời điểm cần có ngày, giờ và múi giờ hợp lệ.');
  return {ms,parts:match.slice(1)};
}
const stamp=(ms:number)=>new Date(ms).toISOString().replace('.000Z','Z');
function call(name:string,args:Term[]):Term{
  const limits=arity.get(name);
  if(!limits||args.length<limits[0]||args.length>limits[1])invalid('Kiểm tra tên hàm hoặc số đối số của '+name+'.');
  return (row,c)=>{
    if(name==='now')return c.now??stamp(Math.floor(Date.now()/1000)*1000);
    if(name==='if')return args[bool(args[0](row,c))?1:2](row,c);
    if(name==='coalesce'){
      for(const f of args){const value=f(row,c);if(value!==null)return value}
      return null;
    }
    const values=args.map(f=>f(row,c)),[x,y,z]=values;
    if(name==='concat')return bounded(values.join(''));
    if(name==='min'||name==='max'){
      const data=values.filter(v=>v!==null).map(num);
      return data.length?(name==='min'?Math.min(...data):Math.max(...data)):null;
    }
    if(name==='nullif')return compare(x,y,'=')?null:x;
    if(x===null)return null;
    const s=String(x);
    if(name==='format'){
      let length=s.length;
      return s.replace(/%([1-9])/g,(key,k)=>{
        const item=+k>=values.length?key:String(values[+k]??'');
        length+=item.length-2;
        if(length>4096)invalid('Văn bản quá dài.');
        return item;
      });
    }
    if(values.includes(null))return null;
    switch(name){
      case 'upper':return bounded(s.toUpperCase());
      case 'lower':return bounded(s.toLowerCase());
      case 'trim':return s.trim();
      case 'length':return [...s].length;
      case 'to_string':return s;
      case 'to_real':return decimal.test(s.trim())&&Number.isFinite(+s)?+s:null;
      case 'abs':return Math.abs(num(x));
      case 'ceil':return Math.ceil(num(x));
      case 'floor':return Math.floor(num(x));
      case 'sqrt':return finite(Math.sqrt(num(x)));
      case 'power':return finite(num(x)**num(y));
      case 'round':{
        const digits=whole(y??0),v=num(x);
        if(digits<0||digits>6)invalid('Làm tròn từ 0 đến 6 chữ số.');
        const factor=10**digits;
        return finite(Math.sign(v)*Math.round(Math.abs(v)*factor)/factor);
      }
      case 'left':return [...s].slice(0,Math.max(0,whole(y))).join('');
      case 'right':return whole(y)>0?[...s].slice(-whole(y)).join(''):'';
      case 'substr':{
        const start=whole(y);
        const rest=[...s].slice(start<0?start:Math.max(0,start-1));
        return (z===undefined?rest:rest.slice(0,Math.max(0,whole(z)))).join('');
      }
      case 'replace':{
        const find=String(y),withText=String(z);
        if(!find)return s;
        const split=s.split(find);
        if((split.length-1)*withText.length>4096)invalid('Văn bản thay thế quá dài.');
        return bounded(split.join(withText));
      }
      case 'strpos':{
        const at=s.indexOf(String(y));
        return at<0?0:[...s.slice(0,at)].length+1;
      }
    }
    const {ms,parts}=moment(s);
    if(name==='days_between')return (moment(String(y)).ms-ms)/unit;
    if(name==='add_days')return stamp(ms+whole(y)*unit);
    if(name==='format_date'){
      const mask=['yyyy','MM','dd','HH','mm','ss'];
      return bounded(String(y).replace(/yyyy|MM|dd|HH|mm|ss/g,k=>parts[mask.indexOf(k)]));
    }
    return +parts[['year','month','day','hour','minute','second'].indexOf(name)];
  };
}
function join(left:Term,op:string,right:Term):Term{
  return (row,c)=>{
    const a=left(row,c);
    if(op==='AND'||op==='OR'){
      const stop=op==='OR';
      if(bool(a)===stop)return stop;
      const b=bool(right(row,c));
      return b===stop?stop:b===null||a===null?null:!stop;
    }
    const b=right(row,c);
    if(a===null||b===null)return null;
    switch(op){
      case '||':return bounded(String(a)+String(b));
      case '+':return finite(num(a)+num(b));
      case '-':return finite(num(a)-num(b));
      case '*':return finite(num(a)*num(b));
      case '/':return finite(num(a)/num(b));
      case '%':return finite(num(a)%num(b));
      default:return compare(a,b,op);
    }
  };
}
const priority=[['OR'],['AND'],['IS','IN','NOT','=','<>','!=','>','<','>=','<='],['||'],['+','-'],['*','/','%']];
export function formula(source:string,fields?:string[],spatial=true):Formula{
  if(!source.trim()||source.length>500)invalid('Cần biểu thức từ 1 đến 500 ký tự.');
  const parts=source.match(/"(?:[^"]|"")*"|'(?:[^']|'')*'|\$?[a-z_]\w*|(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?|<>|!=|>=|<=|\|\||\S/gi)!;
  if(parts.length>160)invalid('Biểu thức quá dài.');
  let at=0;
  const key=()=>parts[at]?.toUpperCase()??'';
  const take=(v:string)=>{if(key()!==v)return false;at++;return true};
  const need=(v:string)=>{if(!take(v))invalid('Thiếu '+v+' tại vị trí '+(at+1)+'.')};
  function list(depth:number){
    const items:Term[]=[];
    need('(');
    if(!take(')')){
      do{items.push(parse(depth+1))}while(take(','));
      need(')');
    }
    return items;
  }
  function atom(depth:number):Term{
    if(depth>24)invalid('Biểu thức lồng quá sâu.');
    if(take('(')){const v=parse(depth+1);need(')');return v}
    if(take('CASE')){
      const tests:[Term,Term][]=[];
      while(take('WHEN')){
        const cond=parse(depth+1);need('THEN');tests.push([cond,parse(depth+1)]);
      }
      if(!tests.length)invalid('CASE cần WHEN.');
      const other=take('ELSE')?parse(depth+1):()=>null;
      need('END');
      return (r,c)=>{for(const [cond,v] of tests)if(bool(cond(r,c)))return v(r,c);return other(r,c)};
    }
    if(take('NOT')){
      const term=parse(depth+1,2);
      return (r,c)=>{const v=bool(term(r,c));return v===null?null:!v};
    }
    if(take('-')||take('+')){
      const sign=parts[at-1]==='-'?-1:1,term=atom(depth+1);
      return (r,c)=>{const v=term(r,c);return v===null?null:num(v)*sign};
    }
    if(take('NULL'))return ()=>null;
    if(take('TRUE'))return ()=>true;
    if(take('FALSE'))return ()=>false;
    const s=parts[at++];
    if(!s)invalid('Thiếu giá trị.');
    if(decimal.test(s)){const value=finite(Number(s));return ()=>value}
    if(s.length>=2&&s.startsWith("'")){const v=s.slice(1,-1).replaceAll("''","'");return ()=>v}
    if(s.length>=2&&s.startsWith('"')){
      const field=s.slice(1,-1).replaceAll('""','"');
      if(fields&&!fields.includes(field))invalid('Trường không tồn tại trong lớp.');
      return r=>get(r,field);
    }
    if(s.startsWith('$')){
      const variable=s.slice(1).toLowerCase();
      if(!geometryNames.has(variable)||!spatial)invalid('Biến hình học cần dùng trong Tính trường.');
      return (_,c)=>c.geometry?get(c.geometry,variable):invalid('Thiếu ngữ cảnh hình học.');
    }
    if(/^[A-Za-z_]\w*$/.test(s))return call(s.toLowerCase(),list(depth));
    return invalid('Ký tự không hợp lệ tại vị trí '+at+'.');
  }
  function parse(depth:number,min=0):Term{
    let left=atom(depth);
    while(at<parts.length){
      const op=key(),rank=priority.findIndex(level=>level.includes(op));
      if(rank<min)break;
      at++;
      const prev:Term=left;
      if(op==='IS'){
        const negate=take('NOT');need('NULL');
        left=(r,c)=>(prev(r,c)===null)!==negate;
      }else if(op==='IN'||op==='NOT'){
        if(op==='NOT')need('IN');
        const entries=list(depth);
        if(!entries.length)invalid('IN cần giá trị.');
        left=(r,c)=>{
          const value=prev(r,c);
          let absent=false;
          for(const f of entries){
            const equal=compare(value,f(r,c),'=');
            if(equal)return op==='IN';
            if(equal===null)absent=true;
          }
          return absent?null:op==='NOT';
        };
      }else left=join(prev,op,parse(depth+1,rank+1));
    }
    return left;
  }
  const evaluate=parse(0);
  if(at<parts.length)invalid('Thừa thành phần tại vị trí '+(at+1)+'.');
  return (props,context={})=>evaluate(props,context);
}
