import type {ProjectMap} from './api';
import type {LayerState} from './useProject';
import {catalog} from './displayCrs';
import {encode,decode} from './styleExchange';
import {patchStyle} from './mapLabels';
import {cleanPath,invalidPath} from './layerTree';

const esc=(s:string)=>s.replaceAll('&','&amp;').replaceAll('"','&quot;').replaceAll('<','&lt;').replaceAll('>','&gt;');
const max=2*1024*1024;
const bad=(message:string):never=>{throw Error(message)};
// QGIS 3.44.16 uses its internal spatial reference key alongside the EPSG identifier.
const srsId:Record<number,number>={
  3405:1363,3406:1364,3857:3857,4326:3452,4756:3599,
  5896:60148,5897:60149,5898:60150,5899:60151,9205:63264,9206:63265,
  9207:63266,9208:63267,9209:63268,9210:63269,9211:63270,9212:63271,
  9213:63272,9214:63273,9215:63274,9216:63275,9217:63276,9218:63277,32648:3132,32649:3133
};
const crs=(code:number)=>'<spatialrefsys><srsid>'+(srsId[code]??bad('Mã hệ chưa hỗ trợ.'))+'</srsid><authid>EPSG:'+code+'</authid></spatialrefsys>';
const unique=(base:ProjectMap)=>[base.organizationId,base.projectId,base.id,base.revision].join(':');
const read=(el:Element,k:string)=>el.getAttribute(k)??'';
const checked=(on:boolean)=>on?'Qt::Checked':'Qt::Unchecked';
const prop=(key:string,value:string)=>'<Option name="ovf/'+key+'" type="QString" value="'+esc(value)+'"/>';
const label=(r:LayerState)=>r.meta.name;
const verify=(rows:LayerState[])=>{
  if(!rows.length||rows.length>32||rows.some(r=>!r.meta.readable||!r.meta.canExport))
    bad('Cần từ 1 đến 32 lớp có quyền đọc và xuất.');
};
export function toProject(rows:LayerState[],base:ProjectMap,code:number){
  verify(rows);
  const warnings=new Set<string>(['Tệp chỉ chứa cấu hình. QGIS sẽ mở các lớp trống, không có dữ liệu hay kết nối máy chủ.',
    'Giữ tên, thứ tự, trạng thái, hệ dự án và ký hiệu cơ bản. Không đồng bộ hình học, bảng, nhãn hoặc bố cục in.']);
  const layers:string[]=[],tree:string[]=[];
  const groups:string[]=[];
  if(!catalog.some(c=>c.code===code))bad('Mã hệ chưa hỗ trợ.');
  for(const r of rows){
    const m=r.meta,id='ovf_'+m.id.replaceAll('-','_');
    if(!['Point','LineString','Polygon','MultiPoint','MultiLineString','MultiPolygon'].includes(m.geometryType))bad('Lớp không thuộc nhóm vector được hỗ trợ.');
    const name=esc(label(r));
    const group=(r.ref?.group??'').split('/').filter(Boolean);
    let i=0;
    while(i<groups.length&&groups[i]===group[i])i++;
    while(groups.length>i){groups.pop();tree.push('</layer-tree-group>')}
    for(const part of group.slice(i)){
      groups.push(part);tree.push('<layer-tree-group checked="Qt::Checked" name="'+esc(part)+'" expanded="1">');
    }
    tree.push('<layer-tree-layer expanded="1" checked="'+checked(r.visible)+'" id="'+id+'" name="'+name+'"/>');
    const fields=m.fields.filter(f=>/^[a-zA-Z_][a-zA-Z0-9_]{0,63}$/.test(f.id));
    if(fields.length!==m.fields.length)warnings.add('Một số mã trường không dùng được trong lớp trống.');
    const type=(t:string)=>t==='integer'?'integer':['float','double','decimal'].includes(t)?'double':'string';
    const uri=m.geometryType+'?crs=EPSG:'+m.nativeCrs+fields.map(f=>'&field='+f.id+':'+type(f.type)).join('');
    const properties=prop('map',unique(base))+prop('layer',m.id)+prop('schema',m.schemaRevision)+prop('source',m.sourceId)+prop('revision',m.contentRevision);
    const q=encode(r,'qml');
    q.warnings.forEach(s=>warnings.add(s));
    layers.push('<maplayer type="vector" geometry="'+m.geometryType.replace(/^Multi/,'').replace('LineString','Line')+'" autoRefreshEnabled="0"><id>'+id+'</id>'+
      '<datasource>'+esc(uri)+'</datasource><layername>'+name+'</layername><srs>'+crs(m.nativeCrs)+'</srs><provider encoding="UTF-8">memory</provider>'+
      '<customproperties><Option type="Map">'+properties+'<Option name="skipMemoryLayersCheck" type="int" value="1"/></Option></customproperties>'+
      q.text.slice(q.text.indexOf('<renderer-v2'),q.text.indexOf('</qgis>'))+'</maplayer>');
  }
  const xml='<?xml version="1.0" encoding="UTF-8"?>\n<qgis projectname="OpenViet" version="3.44.16"><title>OpenViệt GIS</title><projectCrs>'+crs(code)+'</projectCrs>'+
    '<layer-tree-group name="" checked="Qt::Checked" expanded="1">'+tree.join('')+'</layer-tree-group>'.repeat(groups.length+1)+
    '<projectlayers>'+layers.join('')+'</projectlayers><properties><SpatialRefSys><ProjectionsEnabled type="int">1</ProjectionsEnabled></SpatialRefSys></properties></qgis>';
  if(new TextEncoder().encode(xml).length>max)bad('Tệp cấu hình vượt 2 MiB.');
  return {xml,warnings:[...warnings]};
}
export async function pack(xml:string,zip:boolean){
  const bytes=new TextEncoder().encode(xml);
  if(!zip)return new Blob([bytes],{type:'application/xml'});
  const {zipSync}=await import('fflate');
  return new Blob([new Uint8Array(zipSync({'openviet.qgs':bytes}))],{type:'application/zip'});
}
async function extract(file:File){
  if(!file.size||file.size>max)bad('Giới hạn 2 MiB cho cấu hình dự án.');
  let bytes:Uint8Array=new Uint8Array(await file.arrayBuffer());
  if(/\.qgz$/i.test(file.name)){
    const {unzipSync}=await import('fflate');
    let projects=0,entries=0;
    const archive=unzipSync(bytes,{filter:({name,originalSize,compression})=>{
      if(++entries>32||name.includes('..')||/[\\/]/.test(name))bad('Đường dẫn QGZ không hợp lệ.');
      if(!/\.qgs$/i.test(name))return false;
      if(++projects>1||!originalSize||originalSize>max||![0,8].includes(compression))bad('Chỉ nhận một dự án QGS tối đa 2 MiB.');
      return true;
    }});
    if(projects!==1)bad('Không tìm thấy dự án QGS.');
    bytes=Object.values(archive)[0];
  }
  if(!bytes||bytes.length>max)bad('Dung lượng không hợp lệ.');
  return new TextDecoder('utf-8',{fatal:true}).decode(bytes);
}
export async function fromProject(file:File,rows:LayerState[],base:ProjectMap){
  verify(rows);
  const xml=(await extract(file)).replace(/<!DOCTYPE\s+qgis\s+PUBLIC\s+['"][^'"]*['"]\s+['"][^'"]*['"]\s*>/i,'');
  if(/<!ENTITY|<!DOCTYPE|<\?(?!xml\s)|<(?:script|pythonCode|macros|actionsetting)\b/i.test(xml))bad('Không cho phép mã, macro hoặc thực thể XML.');
  const root=new DOMParser().parseFromString(xml,'application/xml').documentElement;
  if(root.localName!=='qgis'||root.querySelector('parsererror')||root.getElementsByTagName('*').length>24000)bad('Dự án không hợp lệ.');
  const code=Number(root.querySelector('projectCrs authid')?.textContent?.replace(/^EPSG:/,''));
  if(!catalog.some(c=>c.code===code))bad('Không hỗ trợ hệ dự án này.');
  const nodes=Array.from(root.querySelectorAll('projectlayers > maplayer'));
  const order=Array.from(root.querySelectorAll('layer-tree-group layer-tree-layer'));
  if(!nodes.length||order.length!==rows.length||nodes.length!==rows.length)bad('Danh sách lớp đã thay đổi. Xuất lại cấu hình hiện hành.');
  const changes:LayerState[]=[],used=new Set<string>(),warnings=new Set<string>();
  warnings.add('Chỉ áp dụng thứ tự, nhóm, ẩn hiện, hệ dự án và ký hiệu. Giữ nguyên dữ liệu, trường, quyền, nhãn, cấu hình liên kết và tên gốc.');
  for(const entry of order){
    const node=nodes.find(n=>n.querySelector('id')?.textContent===read(entry,'id'))??bad('Không xác định được lớp.');
    if(node.querySelector('provider')?.textContent!=='memory')bad('Không mở kết nối ngoài dự án.');
    const options=new Map(Array.from(node.querySelectorAll('customproperties > Option > Option')).map(el=>[read(el,'name'),read(el,'value')]));
    const id=options.get('ovf/layer');
    if(options.get('ovf/map')!==unique(base))bad('Khác dự án hoặc phiên bản. Xuất lại cấu hình để đối chiếu.');
    const row=rows.find(r=>r.meta.id===id)??bad('Lớp không tồn tại.');
    const m=row.meta;
    if(used.has(m.id)||options.get('ovf/schema')!==m.schemaRevision||options.get('ovf/source')!==m.sourceId||options.get('ovf/revision')!==m.contentRevision)
      bad('Lớp trùng hoặc nguồn đã thay đổi. Cần đối chiếu lại.');
    used.add(m.id);
    const renderer=node.querySelector('renderer-v2')??bad('Thiếu ký hiệu.');
    const result=decode('<qgis>'+new XMLSerializer().serializeToString(renderer)+'</qgis>',row);
    result.warnings.forEach(s=>warnings.add(s));
    const path:string[]=[];
    let visible=read(entry,'checked')!=='Qt::Unchecked';
    for(let parent=entry.parentElement;parent?.localName==='layer-tree-group';parent=parent.parentElement){
      const name=read(parent,'name');
      if(name){
        if(name.includes('/')||path.length>=4)bad('Nhóm không hợp lệ hoặc vượt 4 cấp.');
        path.unshift(name);
      }
      if(read(parent,'checked')==='Qt::Unchecked')visible=false;
    }
    const group=cleanPath(path.join('/'));
    if(group&&invalidPath(group))bad('Tên nhóm không hợp lệ.');
    const updated=patchStyle(row,{...result.patch,group});
    changes.push({...updated,visible,ref:{...updated.ref!,visible}});
  }
  return {changes,code,warnings:[...warnings]};
}
