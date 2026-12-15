import type {GisField,GisLayer,GisClient,GisScope} from './api';

export type Item={id:string;properties:Record<string,unknown>};
export type Column={id:string;width:number;hidden:boolean};
export function columns(raw:string|null,fields:GisField[]):Column[]{
  const ids=new Set(fields.map(f=>f.id)),result:Column[]=[];
  try{
    const data:unknown=JSON.parse(raw??'[]');
    if(Array.isArray(data))for(const entry of data){
      if(!entry||!ids.delete(entry.id))continue;
      const width=Number.isFinite(entry.width)?Math.max(70,Math.min(600,Math.round(entry.width))):150;
      result.push({id:entry.id,width,hidden:entry.hidden===true});
    }
  }catch{/* defaults below */}
  for(const id of ids)result.push({id,width:150,hidden:false});
  return result;
}

function scalar(field:GisField,value:string|null){
  if(value===null){
    if(!field.nullable)throw Error('Trường bắt buộc.');
    return null;
  }
  if(value.length>4096||/[\0-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(value))throw Error('Văn bản không hợp lệ.');
  if(field.type==='text')return value;
  const s=value.trim();
  if(field.type==='boolean'&&['true','false'].includes(s))return s==='true';
  if(field.type==='integer'&&/^-?\d+$/.test(s)&&Number.isSafeInteger(Number(s)))return Number(s);
  if(field.type==='decimal'){
    const parts=/^(-?)(\d+)(?:[.,](\d+))?$/.exec(s);
    if(parts){
      const whole=parts[2].replace(/^0+/,'')||'0',frac=(parts[3]??'').replace(/0+$/,'');
      if(frac.length<=18&&whole.replace(/^0/,'').length+frac.length<=38)
        return (parts[1]&&(whole!=='0'||frac)?'-':'')+whole+(frac?'.'+frac:'');
    }
  }
  if(field.type==='timestamp'&&/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d+)?(Z|[+-]\d\d:\d\d)$/.test(s)
     &&Number.isFinite(Date.parse(s))&&new Date(s.slice(0,10)).toISOString().slice(0,10)===s.slice(0,10))return s;
  throw Error('Giá trị không hợp lệ cho '+field.name+' ('+field.type+').');
}

export type DraftRow=Item&{before:unknown;after:unknown};
export function planEdit(layer:GisLayer,rows:Item[],id:string,raw:string,mode:'value'|'paste'|'null'){
  if(!layer.readable||!layer.canAttributes)throw Error('Không được sửa lớp.');
  if(!rows.length||rows.length>2000)throw Error('Chọn từ 1 đến 2.000 dòng cho một giao dịch.');
  const field=layer.fields.find(f=>f.id===id);
  if(!field)throw Error('Trường không còn tồn tại.');
  const keys=new Set(rows.map(r=>r.id));
  if(keys.size!==rows.length)throw Error('Lặp mã đối tượng.');
  const paste=new Map<string,string>();
  if(mode==='paste'){
    for(const [i,s] of raw.replace(/\r\n?/g,'\n').replace(/\n$/,'').split('\n').entries()){
      const [fid,value,...rest]=s.split('\t');
      if(!keys.has(fid)||value===undefined||rest.length||paste.has(fid))
        throw Error('Dòng '+(i+1)+' · '+fid.slice(0,80)+' cần mã đã chọn và một giá trị, không lặp mã.');
      paste.set(fid,value);
    }
  }
  const changes:DraftRow[]=[],errors:string[]=[];
  for(const row of rows){
    try{
      if(layer.fields.some(f=>!Object.hasOwn(row.properties,f.id))||Object.keys(row.properties).length!==layer.fields.length)
        throw Error('Dữ liệu không đủ hoặc không đúng schema.');
      if(mode==='paste'&&!paste.has(row.id))throw Error('Thiếu giá trị dán.');
      const before=row.properties[id];
      const after=scalar(field,mode==='null'?null:mode==='paste'?paste.get(row.id)!:raw);
      if(before!==after)changes.push({id:row.id,before,after,properties:{...row.properties,[id]:after}});
    }catch(e){errors.push('#'+row.id+' · '+(e instanceof Error?e.message:'Không hợp lệ'))}
  }
  if(errors.length)throw Error(errors.slice(0,8).join('\n')+(errors.length>8?'\n… '+errors.length+' dòng lỗi':''));
  if(!changes.length)throw Error('Không có thay đổi.');
  return changes;
}

function cell(value:unknown,field?:GisField){
  const clean=String(value??'').replace(/[\t\r\n]/g,' ');
  if(field&&['integer','decimal'].includes(field.type)&&/^-?\d+(\.\d+)?$/.test(clean))return clean;
  return /^[\s\u0000-\u001f]*[=+\-@]/.test(clean)?"'"+clean:clean;
}

export function delimited(layer:GisLayer,layout:Column[],items:Item[],csv:boolean){
  if(!layer.readable||!layer.canExport||!items.length)throw Error('Chưa có lựa chọn được phép xuất.');
  const fields=layout.flatMap(c=>!c.hidden?layer.fields.filter(f=>f.id===c.id):[]);
  const line=(values:string[])=>csv?values.map(v=>'"'+v.replaceAll('"','""')+'"').join(','):values.join('\t');
  const lines=[line(['FID',...fields.map(f=>cell(f.name))])];
  for(const row of items){
    if(fields.some(f=>!Object.hasOwn(row.properties,f.id)))throw Error('Thiếu cột được phép xuất.');
    lines.push(line([cell(row.id),...fields.map(f=>cell(row.properties[f.id],f))]));
  }
  return lines.join('\r\n');
}

// Read one pinned snapshot for statistics, leaving map pages and cursors untouched.
export async function readAll(gis:GisClient,scope:GisScope,layer:GisLayer,signal:AbortSignal,update:(n:number,total:number)=>void){
  const rows:Item[]=[],seen=new Set<string>();
  let total:number|undefined,fingerprint:string|undefined;
  do{
    signal.throwIfAborted();
    const page=await gis.attributePage(scope,layer,{offset:rows.length,fingerprint},signal);
    signal.throwIfAborted();
    if(total!==undefined&&(page.total!==total||page.fingerprint!==fingerprint))throw Error('Nguồn đã thay đổi.');
    total=page.total;fingerprint=page.fingerprint;
    if(!page.rows.length&&page.more)throw Error('Thiếu trang.');
    for(const row of page.rows){
      if(seen.has(row.id))throw Error('Lặp mã giữa các trang.');
      seen.add(row.id);rows.push(row);
    }
    update(rows.length,total);
    if(!page.more)break;
  }while(rows.length<50000);
  if(rows.length!==total)throw Error('Thiếu kết quả toàn lớp.');
  return rows;
}
