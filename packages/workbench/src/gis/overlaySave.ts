import type {GisClient,GisField,GisGeometry,GisLayer,GisManualLayer,GisScope} from './api';
import type {Column} from './overlayFields';
import {verifyLayers} from './overlayPages';

type Writer=Pick<GisClient,'rights'|'resolveSource'|'createLayer'|'createOverlayBatch'|'layers'>;
type Row={id:string;properties:Record<string,unknown>;geometry:GisGeometry};
type Journal={operation:string;layerId?:string;sourceId?:string;revision?:string;schema?:string;
  sent?:string;committed:number;complete?:boolean};
type Save={client:Writer;scope:GisScope;layers:GisLayer[];blob:Blob;columns:Column[];name:string;key:string;
  signal:AbortSignal;storage:Storage;report:(s:string)=>void};
const enc=new TextEncoder();
const supported=['text','integer','boolean','timestamp','decimal'];
export function fieldType(t:string){
  if(supported.includes(t))return t;
  return ['float','real','double','number','int64'].includes(t)?'decimal':'text';
}
function convert(field:GisField,v:unknown){
  if(v==null)return null;
  const invalid=()=>{throw Error('Không thể lưu nguyên giá trị cột '+field.name+'. Hãy tải GeoJSON.')};
  if(field.type==='text'){
    const text=typeof v==='string'?v:JSON.stringify(v);
    if([...text].length>4096||text.includes('\0'))invalid();
    return text;
  }
  if(field.type==='integer'&&(!Number.isInteger(v)||Number(v)<-2147483648||Number(v)>2147483647))invalid();
  if(field.type==='boolean'&&typeof v!=='boolean')invalid();
  if(field.type==='timestamp'&&(typeof v!=='string'||!Number.isFinite(Date.parse(v))))invalid();
  if(field.type==='decimal'){
    if(typeof v!=='string'&&typeof v!=='number')invalid();
    const parts=String(v).match(/^-?(\d+)(?:\.(\d+))?$/);
    if(!parts)return invalid();
    const fraction=(parts[2]??'').replace(/0+$/,'');
    if(fraction.length>18||parts[1].replace(/^0+/,'').length+fraction.length>38)invalid();
  }
  return v;
}
// The worker writes one compact GeoJSON feature per line. Keep only one batch
// in JS memory, even if a single MultiPolygon becomes many PostGIS rows.
async function* batches(blob:Blob,layer:GisManualLayer,signal:AbortSignal){
  const reader=blob.stream().pipeThrough(new TextDecoderStream()).getReader();
  let text='',index=0,bytes=0;
  let rows:Row[]=[];
  try{
    for(;;){
      signal.throwIfAborted();
      const {done,value}=await reader.read();
      if(done)break;
      text+=value;
      const lines=text.split('\n');text=lines.pop()!;
      for(const line of lines){
        if(line==='{"type":"FeatureCollection","features":[')continue;
        const feature=JSON.parse(line.endsWith(',')?line.slice(0,-1):line);
        const g=feature.geometry;
        if(g.type.replace(/^Multi/,'')!==layer.geometryType)throw Error('Loại hình học không khớp lớp.');
        const properties=Object.fromEntries(layer.fields.map(f=>[f.id,convert(f,f.id==='ov_part'?null:feature.properties[f.id])]));
        for(const coordinates of g.type.startsWith('Multi')?g.coordinates:[g.coordinates]){
          index++;
          const row={id:'ov_'+index,properties:layer.fields[0].id==='ov_part'?{ov_part:index}:properties,geometry:{type:layer.geometryType,coordinates}};
          const size=enc.encode(JSON.stringify(row)).length+96;
          if(size>4000000)throw Error('Một hình vượt dung lượng ghi.');
          if(rows.length===1000||bytes+size>4000000){yield rows;rows=[];bytes=0}
          rows.push(row);bytes+=size;
        }
      }
    }
    if(text!==']}'||!index)throw Error('Không có dữ liệu hoàn chỉnh để lưu.');
    if(rows.length)yield rows;
  }finally{await reader.cancel()}
}
async function digest(bytes:ArrayBuffer){
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),x=>x.toString(16).padStart(2,'0')).join('');
}
export async function saveOverlay({client,scope,layers,blob,columns,name,key,signal,storage,report}:Save){
  if(!name.trim()||name.trim().length>120||!key)throw Error('Nhập tên lớp mới và kiểm tra phiên đăng nhập.');
  if(columns.length>100)throw Error('PostGIS hỗ trợ tối đa 100 trường cho lớp mới. Hãy tải GeoJSON để giữ đủ cột.');
  const fields:GisField[]=columns.length?columns.map(({id,name,type})=>({id,name,type:fieldType(type),nullable:true})):
    [{id:'ov_part',name:'STT',type:'integer',nullable:false}];
  const input:GisManualLayer={name:name.trim(),geometryType:layers[0].geometryType.replace(/^Multi/,'') as GisManualLayer['geometryType'],fields};
  let total=0;
  report('Kiểm tra hình học và thuộc tính…');
  for await(const batch of batches(blob,input,signal))total+=batch.length;
  const hashes=[];
  for(let i=0;i<blob.size;i+=1048576){
    signal.throwIfAborted();hashes.push(await digest(await blob.slice(i,i+1048576).arrayBuffer()));
  }
  const fingerprint=JSON.stringify([scope,layers.map(l=>[l.id,l.sourceId,l.contentRevision,l.schemaRevision]),input,hashes]);
  const journalKey=key+':overlay-v1:'+await digest(enc.encode(fingerprint).buffer);
  const cached=storage.getItem(journalKey);
  const state:Journal=cached?JSON.parse(cached):{operation:crypto.randomUUID(),committed:0};
  function record(){storage.setItem(journalKey,JSON.stringify(state))}
  async function rights(){
    await verifyLayers(client,scope,layers,signal);
    if(!(await client.rights(scope,signal)).edit)throw Error('Bạn không có quyền tạo lớp.');
    signal.throwIfAborted();
  }
  await rights();
  if(!cached&&(await client.layers(scope,signal)).some(l=>l.name.trim().toLowerCase()===input.name.toLowerCase()))
    throw Error('Tên lớp đã có. Hãy chọn tên mới.');
  signal.throwIfAborted();
  record();
  try{
    // Re-resolve through the actor-scoped idempotent creation request. Never
    // choose a write target from a sessionStorage value alone.
    const created=await client.createLayer(scope,input,state.operation,signal);
    if(layers.some(l=>l.id===created.layerId||l.sourceId===created.sourceId)||
      state.layerId&&state.layerId!==created.layerId||state.sourceId&&state.sourceId!==created.sourceId)
      throw Error('Mã lớp đích không khớp.');
    Object.assign(state,created);record();
    const target=await client.resolveSource(scope,created.layerId,signal);
    if(!target.canCreate||target.nativeCrs!==4326||target.sourceId!==created.sourceId||target.geometryType!==input.geometryType||
      target.fields.length!==fields.length||!fields.every(f=>target.fields.some(g=>g.id===f.id&&g.type===f.type))||
      state.schema&&state.schema!==target.schemaRevision)throw Error('Cấu trúc hoặc quyền ghi của lớp đích đã đổi.');
    if(!state.sent&&(target.featureCount!==state.committed||state.revision&&state.revision!==target.contentRevision))
      throw Error('Lớp đích đã được chỉnh sửa. Không ghi tiếp.');
    state.revision??=target.contentRevision;state.schema=target.schemaRevision;record();
    let offset=0;
    for await(const batch of batches(blob,input,signal)){
      offset+=batch.length;
      if(offset<=state.committed)continue;
      if(offset-batch.length!==state.committed)throw Error('Mốc ghi không khớp.');
      await rights();
      state.sent??=crypto.randomUUID();record();
      report('Đã ghi '+state.committed+' / '+total+' · '+input.name);
      const revision=await client.createOverlayBatch({...target,contentRevision:state.revision!},state.sent,batch,signal);
      state.revision=revision;state.committed=offset;delete state.sent;record();
    }
    const final=await client.resolveSource(scope,created.layerId,signal);
    if(final.sourceId!==created.sourceId||final.contentRevision!==state.revision||final.featureCount!==total||
      final.schemaRevision!==state.schema)throw Error('Chưa xác minh được tổng số hình đã lưu.');
    state.complete=true;record();
    return {name:final.name,count:total,id:final.id};
  }catch(e){
    const reason=e instanceof Error?e.message:'Không nhận được biên nhận.';
    throw Error(reason+' · '+input.name+' · Đã xác nhận '+state.committed+'/'+total+' hình. Kiểm tra lớp và thử lại cùng tên trong phiên này.');
  }
}
