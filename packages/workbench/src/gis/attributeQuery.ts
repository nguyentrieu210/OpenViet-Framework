import type {AttributeCondition,AttributeFilter,GisClient,GisFeature,GisField,GisLayer,GisScope} from './api';

export type Result=Awaited<ReturnType<GisClient['attributePage']>>;
export type QueryMode='replace'|'add'|'remove'|'intersect'|'invert';
export const modes:Record<QueryMode,string>={replace:'Chọn kết quả',add:'Thêm vào lựa chọn',remove:'Trừ khỏi lựa chọn',intersect:'Giao với lựa chọn',invert:'Đảo chọn cả lớp'};
const valid=(ok:unknown,message:string)=>{if(!ok)throw Error(message)};

export function formatAttribute(value:unknown){
  if(value==null)return 'NULL';
  if(value==='')return '""';
  if(typeof value==='boolean')return value?'Có':'Không';
  return String(value);
}

export function condition(field:GisField,op:string,raw:string):AttributeCondition{
  const id=field.id;
  if(op==='null'||op==='present'){
    valid(field.nullable,'Trường không nhận NULL.');
    return {field:id,op:'is_null',value:op==='null'};
  }
  let value:string|number|boolean=raw;
  if(field.type==='integer'){
    valid(/^-?\d+$/.test(raw)&&Number.isSafeInteger(Number(raw)),'Nhập số nguyên hợp lệ.');
    value=Number(raw);
  }else if(field.type==='decimal'){
    value=raw.replace(',','.');
    valid(/^-?\d+(\.\d{1,18})?$/.test(value)&&value.replace(/\D/g,'').length<=38,'Nhập số thập phân hợp lệ.');
  }else if(field.type==='boolean'){
    valid(raw==='true'||raw==='false','Chọn Có hoặc Không.');
    value=raw==='true';
  }else if(field.type==='timestamp'){
    valid(/T\d\d:\d\d:\d\d(\.\d+)?(Z|[+-]\d\d:\d\d)$/.test(raw)&&Number.isFinite(Date.parse(raw)),'Nhập ngày giờ ISO có múi giờ.');
  }
  valid(op!=='contains'||(field.type==='text'&&!!raw),'Cần chuỗi để tìm.');
  return {field:id,op,value};
}

export type Clause={field:string;op:string;raw:string;negate:boolean};
// Rows of 0c49d376 query-filters: one node or an AND/OR group, NOT per row. Rows without a field are skipped.
export function expression(fields:GisField[],clauses:Clause[],join:'and'|'or'):AttributeFilter|undefined{
  const nodes=clauses.filter(c=>c.field).map(c=>{
    const field=fields.find(f=>f.id===c.field);
    if(!field)throw Error('Trường lọc không còn trong schema.');
    const node=condition(field,c.op,c.raw);
    return c.negate?{op:'not' as const,condition:node}:node;
  });
  valid(nodes.length<=6,'Tối đa 6 điều kiện.');
  return nodes.length>1?{op:join,conditions:nodes}:nodes[0];
}

export function rectangle(text:string,predicate:string){
  const values=text.trim().split(/[\s,;]+/).map(Number);
  const [w,s,e,n]=values;
  valid(values.length===4&&values.every(Number.isFinite)&&w>=-180&&e<=180&&s>=-85.05112878&&n<=85.05112878&&w<e&&s<n&&e-w<=180,
    'Nhập Tây, Nam, Đông, Bắc theo WGS 84, cách nhau bằng dấu cách.');
  return {predicate,crs_code:4326,geometry:{type:'Polygon',coordinates:[[[w,s],[e,s],[e,n],[w,n],[w,s]]]}};
}

export function combineIds(current:Set<string>,hits:Set<string>,mode:QueryMode){
  const next=new Set(mode==='add'||mode==='remove'?current:[]);
  for(const id of hits){
    if(mode==='remove')next.delete(id);
    else if(mode==='intersect'?current.has(id):mode==='invert'?!current.has(id):true)next.add(id);
  }
  return next;
}

// Collect IDs before changing selection. A different count, fingerprint or duplicate cancels the whole operation.
export async function collectIds(first:Result,read:(offset:number)=>Promise<Result>,signal:AbortSignal){
  valid(first.total<=5000,'Tối đa 5.000 đối tượng. Hãy thu hẹp điều kiện.');
  const ids=new Set<string>();
  for(let offset=0;offset<first.total;offset+=100){
    signal.throwIfAborted();
    const page=offset===first.offset?first:await read(offset);
    signal.throwIfAborted();
    valid(page.offset===offset&&page.total===first.total&&page.fingerprint===first.fingerprint,'Kết quả đã thay đổi. Hãy truy vấn lại.');
    for(const row of page.rows)ids.add(row.id);
  }
  valid(ids.size===first.total,'Kết quả trùng mã hoặc thiếu dòng.');
  return ids;
}

// Use full features from the canonical endpoint. Never put raw query geometry into the document.
export async function originals(client:GisClient,scope:GisScope,layer:GisLayer,loaded:GisFeature[],ids:Set<string>,signal:AbortSignal){
  const missing=new Set(ids);
  for(const f of loaded)missing.delete(f.id);
  const rows:GisFeature[]=[];
  if(missing.size<=6){
    for(const id of missing){
      signal.throwIfAborted();
      rows.push(await client.original(scope,layer,id,signal));
    }
  }else{
    const seen=new Set<string>();
    let after:string|undefined;
    do{
      signal.throwIfAborted();
      const page=await client.features(scope,layer,after,signal);
      for(const row of page.features)if(missing.delete(row.id))rows.push(row);
      after=page.next||undefined;
      if(after)valid(!seen.has(after)&&seen.size<500,'Con trỏ dữ liệu không hợp lệ.');
      if(after)seen.add(after);
    }while(missing.size&&after);
    valid(!missing.size,'Không còn đủ dữ liệu gốc. Hãy tải lại lớp.');
  }
  signal.throwIfAborted();
  return rows;
}
