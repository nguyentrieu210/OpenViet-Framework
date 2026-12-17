import type {GisLayer,GisClient,GisFeature,GisGeometry} from './api';
import {sameSource} from './sourceCatalog';
import {readShape,type XY} from './mapGeometry';
import {strToU8,zipSync} from 'fflate';

export async function checkSource(gis:GisClient,layer:GisLayer,signal:AbortSignal){
  const fresh=await gis.resolveSource(layer,layer.id,signal);
  if(!fresh.canExport)throw Error('Bạn không còn quyền xuất lớp này.');
  if(!sameSource(layer,fresh)||fresh.featureCount!==layer.featureCount||
    JSON.stringify(fresh.fields)!==JSON.stringify(layer.fields))throw Error('Lớp đã thay đổi. Hãy tải lại trước khi xuất.');
}
export async function collectFeatures(gis:GisClient,layer:GisLayer,selection:Set<string>|null,fields:string[],
  signal:AbortSignal,progress:(count:number)=>void){
  const features:GisFeature[]=[],seen=new Set<string>();
  let after:string|undefined,size=0;
  do{
    signal.throwIfAborted();
    const page=await gis.features(layer,layer,after,signal,true);
    for(const f of page.features){
      if(seen.has(f.id))throw Error('Máy chủ trả về mã đối tượng trùng lặp.');
      seen.add(f.id);
      if(seen.size>50000)throw Error('Quá 50.000 đối tượng. Hãy dùng GeoPackage.');
      if(selection&&!selection.has(f.id))continue;
      const properties=Object.fromEntries(fields.map(k=>[k,Object.hasOwn(f.properties,k)?f.properties[k]:null]));
      const feature={...f,properties};
      size+=JSON.stringify(feature).length;
      if(size>12_000_000)throw Error('Tệp quá lớn. Hãy dùng GeoPackage.');
      features.push(feature);
    }
    progress(seen.size);
    after=page.next??undefined;
  }while(after);
  if(layer.featureCount!==null&&seen.size!==layer.featureCount||selection&&selection.size!==features.length)
    throw Error('Số đối tượng không khớp. Hãy tải lại lớp.');
  return features;
}

const str=(v:unknown)=>v==null?'':typeof v==='object'?JSON.stringify(v):String(v);
const xml=(s:unknown)=>str(s).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g,'').replaceAll('&','&amp;')
  .replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');
const csv=(v:unknown)=>{
  const s=str(v);
  const protect=typeof v!=='number'&&/^(?:[\t\r\n]|\s*[=+@\-＝＋＠－])/.test(s);
  return '"'+(protect?"'":'')+s.replaceAll('"','""')+'"';
};
function wkt(g:GisGeometry|null){
  if(!g)return '';
  const coords=(c:unknown):string=>{
    if(!Array.isArray(c)||!c.length)throw Error('Tọa độ không hợp lệ.');
    return typeof c[0]==='number'?c.join(' '):'('+c.map(coords).join(', ')+')';
  };
  if(!readShape(g))throw Error('Không thể chuyển hình học sang WKT.');
  const body=coords(g.coordinates);
  return g.type.toUpperCase()+' '+(g.type==='Point'?'('+body+')':body);
}
function kml(g:GisGeometry|null){
  if(!g)return '';
  const shape=readShape(g);
  if(!shape)throw Error('Hình học không hợp lệ.');
  const element=(tag:string,path:XY[])=>'<'+tag+'><coordinates>'+path.map(p=>p.join(',')).join(' ')+'</coordinates></'+tag+'>';
  const parts=[...shape.points.map(p=>element('Point',[p])),...shape.lines.map(line=>element('LineString',line)),
    ...shape.polygons.map(poly=>'<Polygon>'+poly.map((ring,i)=>{
      const tag=i?'innerBoundaryIs':'outerBoundaryIs';
      return '<'+tag+'>'+element('LinearRing',ring)+'</'+tag+'>';
    }).join('')+'</Polygon>')];
  return parts.length===1?parts[0]:'<MultiGeometry>'+parts.join('')+'</MultiGeometry>';
}
export const formats={geojson:'GeoJSON',gpkg:'GeoPackage',zip:'Shapefile ZIP',fgb:'FlatGeobuf · EPSG gốc',parquet:'GeoParquet · WGS 84',
  csv:'CSV · WKT',kml:'KML',kmz:'KMZ',gpx:'GPX',dxf:'DXF · XY'};
export type Format=keyof typeof formats;
// The server writes GeoParquet in WGS 84 only, so it is offered for 4326 and 3857 layers.
export const offered=(nativeCrs:number)=>(Object.keys(formats) as Format[]).filter(f=>f!=='parquet'||nativeCrs===4326||nativeCrs===3857);
export function encode(format:Format,features:GisFeature[],fields:string[],project?:(p:XY)=>XY){
  const doc='<?xml version="1.0" encoding="UTF-8"?>';
  if(format==='geojson')return new Blob([JSON.stringify({type:'FeatureCollection',features})],{type:'application/geo+json'});
  // Prefix reserved columns until they no longer collide with a layer field.
  const free=(name:string)=>{while(fields.includes(name))name='_'+name;return name};
  if(format==='csv'){
    const rows=[[free('_id'),free('_wkt'),...fields],...features.map(f=>[f.id,wkt(f.geometry),...fields.map(k=>f.properties[k])])];
    return new Blob(['\ufeff',rows.map(row=>row.map(csv).join(',')).join('\r\n')],{type:'text/csv;charset=utf-8'});
  }
  const title=(f:GisFeature)=>'<name>'+xml(f.properties.name??f.id)+'</name>';
  if(format==='kml'||format==='kmz'){
    const id='<Data name="'+xml(free('_id'))+'"><value>';
    const content=features.map(f=>'<Placemark>'+title(f)+'<ExtendedData>'+id+xml(f.id)+'</value></Data>'+fields.map(k=>'<Data name="'+xml(k)+'"><value>'+
      xml(f.properties[k])+'</value></Data>').join('')+'</ExtendedData>'+kml(f.geometry)+'</Placemark>').join('');
    const text=doc+'<kml xmlns="http://www.opengis.net/kml/2.2"><Document>'+content+'</Document></kml>';
    return format==='kml'?new Blob([text],{type:'application/vnd.google-earth.kml+xml'}):
      new Blob([new Uint8Array(zipSync({'doc.kml':strToU8(text)}))],{type:'application/vnd.google-earth.kmz'});
  }
  const shapes=features.map(f=>{
    const shape=readShape(f.geometry);
    if(!shape)throw Error('Đối tượng thiếu hình học. Chọn GeoJSON để giữ dữ liệu.');
    return {shape,f};
  });
  if(format==='gpx'){
    const waypoints:string[]=[],tracks:string[]=[];
    const pos=([x,y]:XY)=>' lat="'+y+'" lon="'+x+'"';
    for(const {shape,f} of shapes){
      if(shape.polygons.length)throw Error('GPX chỉ hỗ trợ điểm và đường.');
      for(const p of shape.points)waypoints.push('<wpt'+pos(p)+'>'+title(f)+'</wpt>');
      for(const line of shape.lines)tracks.push('<trk>'+title(f)+'<trkseg>'+line.map(p=>'<trkpt'+pos(p)+'/>').join('')+'</trkseg></trk>');
    }
    return new Blob([doc,'<gpx version="1.1" creator="OpenVietGIS" xmlns="http://www.topografix.com/GPX/1/1">',...waypoints,...tracks,'</gpx>'],{type:'application/gpx+xml'});
  }
  if(format!=='dxf')throw Error('Định dạng cần xác nhận trên máy chủ.');
  const pairs=project?['0','SECTION','2','HEADER','9','$INSUNITS','70','6','0','ENDSEC','0','SECTION','2','ENTITIES']:['0','SECTION','2','ENTITIES'];
  const vertex=(kind:string,p:XY)=>{
    const [x,y]=project?project(p):p;
    // XY only. A Z group makes readers such as QGIS report every entity as 3D.
    pairs.push('0',kind,'8','0','10',String(x),'20',String(y));
  };
  for(const {shape} of shapes){
    for(const p of shape.points)vertex('POINT',p);
    function poly(path:XY[],closed:boolean){
      pairs.push('0','POLYLINE','8','0','66','1','70',closed?'1':'0');
      for(const p of closed?path.slice(0,-1):path)vertex('VERTEX',p);
      pairs.push('0','SEQEND','8','0');
    }
    for(const path of shape.lines)poly(path,false);
    for(const polygon of shape.polygons)for(const ring of polygon)poly(ring,true);
  }
  return new Blob([[...pairs,'0','ENDSEC','0','EOF',''].join('\r\n')],{type:'application/dxf'});
}
