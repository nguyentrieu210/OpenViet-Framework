import type {GisFeature} from './api';

export type Stats={valid:number;nodata:number;min:number;max:number;mean:number;std:number};
export type Raster={id:string;name:string;method:string;width:number;height:number;epsg:number;bands:number;
  output_bands?:number;channels?:Stats[];pixel_size?:[number,number];stats:Stats;bounds:[number,number,number,number];
  legend:[number,number];maxzoom:number;tile_count:number;byte_size:number;inputs?:{a?:string;b?:string;c?:string}};
export const methods={
  band:'Trích băng',rgb:'Tổ hợp RGB',ndvi:'NDVI · Thực vật',ndwi:'NDWI · Mặt nước',ndbi:'NDBI · Xây dựng',
  calculator:'Máy tính raster',change:'Biến động',mosaic:'Ghép ảnh',clip:'Cắt theo vùng chọn',resample:'Đổi độ phân giải',
  hillshade:'Bóng địa hình',slope:'Độ dốc',aspect:'Hướng dốc',curvature:'Độ cong',flow_direction:'Hướng dòng chảy',
  flow_accumulation:'Tích lũy dòng chảy',watershed:'Lưu vực',cut_fill:'Đào đắp',reproject:'Chuyển hệ tọa độ',
  reclassify:'Phân loại lại',viewshed:'Vùng nhìn thấy',interpolate:'DEM từ điểm (IDW, TIN)',rasterize:'Raster hóa vector'
};
export type Method=keyof typeof methods;
// These two read a project vector layer instead of a source raster.
export const fromVector=(v:Method)=>v==='interpolate'||v==='rasterize';
export const vectorLimit={interpolate:50_000,rasterize:10_000};
export const dual=(v:Method)=>['ndvi','ndwi','ndbi','rgb','calculator','change','mosaic','cut_fill'].includes(v);
export const limit=8*1024*1024-65536;
const count=(n:number)=>Number.isSafeInteger(n)&&n>=0;
export function metadata(raw:unknown):Raster{
  const r=raw as Raster;
  const valid=(a:Stats)=>a&&count(a.valid)&&count(a.nodata)&&a.valid+a.nodata===r.width*r.height&&
    [a.min,a.max,a.mean,a.std].every(Number.isFinite)&&a.min<=a.max&&a.std>=0;
  if(!r||typeof r.id!=='string'||!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(r.id)||
    typeof r.name!=='string'||!r.name.trim()||typeof r.method!=='string'||
    ![r.width,r.height,r.epsg,r.bands,r.output_bands??1].every(n=>count(n)&&n>0)||r.width*r.height>20_000_000||
    (r.output_bands??1)>16||!count(r.maxzoom)||r.maxzoom>20||!count(r.tile_count)||!count(r.byte_size)||
    !Array.isArray(r.bounds)||r.bounds.length!==4||!r.bounds.every(Number.isFinite)||
    !Array.isArray(r.legend)||r.legend.length!==2||!r.legend.every(Number.isFinite)||r.legend[0]>r.legend[1]||
    !valid(r.stats)||r.channels!=null&&(!Array.isArray(r.channels)||!r.channels.every(valid))||
    r.pixel_size!=null&&(!Array.isArray(r.pixel_size)||r.pixel_size.length!==2||!r.pixel_size.every(Number.isFinite)))
    throw Error('Thiếu thông tin hoặc thống kê raster không khớp.');
  const [w,s,e,n]=r.bounds;
  if(w>=e||s>=n||w< -180||e>180||s< -90||n>90)throw Error('Phạm vi raster không hợp lệ.');
  return r;
}
export type Paint={opacity:number;palette:'native'|'gray'|'elevation'|'vegetation';low:number;high:number};
export const native=(r:Raster):Paint=>({opacity:90,palette:'native',low:r.legend[0],high:r.legend[1]});
export type Surface={item:Raster;paint:Paint};
export const canStretch=(r:Raster)=>!['rgb','ndvi','ndwi','ndbi','change','cut_fill','curvature'].includes(r.method)&&(r.output_bands??1)===1;
export function colorize(bytes:Uint8ClampedArray,r:Raster,p:Paint){
  if(p.palette==='native'||!canStretch(r))return;
  if(!(p.high>p.low))throw Error('Cận trên phải lớn hơn cận dưới.');
  const colors=p.palette==='elevation'?[[20,79,115],[74,151,108],[227,192,127],[248,246,235]]:
    p.palette==='vegetation'?[[148,58,28],[250,231,153],[119,193,109],[0,85,48]]:[[0,0,0],[255,255,255]];
  for(let i=0;i<bytes.length;i+=4){
    if(!bytes[i+3])continue;
    const v=r.legend[0]+(r.legend[1]-r.legend[0])*bytes[i]/255;
    const t=Math.max(0,Math.min(1,(v-p.low)/(p.high-p.low)))*(colors.length-1);
    const j=Math.min(colors.length-2,Math.floor(t));
    for(let k=0;k<3;k++)bytes[i+k]=colors[j][k]+(colors[j+1][k]-colors[j][k])*(t-j);
  }
}
export function rasterForm(values:FormData,source:File|undefined,clip:unknown,items:Raster[],vector?:{features:GisFeature[];crs:number[]}){
  const value=(k:string)=>String(values.get(k)??'').trim();
  const method=value('method') as Method;
  const number=(k:string)=>{
    const n=Number(value(k));
    if(!value(k)||!Number.isFinite(n))throw Error('Nhập đủ tham số số.');
    return n;
  };
  const result=new FormData();
  const set=(k:string,v:unknown)=>result.set(k,String(v));
  if(!Object.hasOwn(methods,method)||!value('name')||value('name').length>160)throw Error('Chọn phép tính và đặt tên lớp.');
  set('method',method);set('name',value('name'));
  const params=(v:unknown)=>set('params',JSON.stringify(v));
  if(fromVector(method)){
    // The worker's bounds, checked before the upload.
    const pixel=number('pixel_size'),epsg=number('epsg'),field=value('field');
    if(!(pixel>=.01&&pixel<=100_000))throw Error('Cỡ điểm ảnh từ 0,01 đến 100 000 m.');
    if(!vector?.crs.includes(epsg))throw Error('Chọn hệ tọa độ phẳng theo mét.');
    const numeric=(f:GisFeature)=>{
      const v=f.properties[field];
      if(typeof v!=='number'||!Number.isFinite(v))throw Error('Trường '+field+' phải có giá trị số ở mọi đối tượng.');
      return v;
    };
    const rows=vector.features.filter(f=>f.geometry);
    if(method==='interpolate'){
      const algorithm=value('algorithm');
      if(rows.length<3||rows.length>vectorLimit.interpolate)throw Error('Nội suy cần 3–50 000 điểm.');
      if(!field||algorithm!=='idw'&&algorithm!=='tin')throw Error('Chọn trường cao độ và thuật toán IDW hoặc TIN.');
      params({algorithm,pixel_size:pixel,epsg,points:rows.map(f=>{
        const c=f.geometry!.coordinates;
        if(f.geometry!.type!=='Point'||!Array.isArray(c)||!Number.isFinite(c[0])||!Number.isFinite(c[1]))throw Error('Nội suy cần lớp điểm.');
        return [c[0],c[1],numeric(f)];
      })});
    }else{
      if(rows.length<1||rows.length>vectorLimit.rasterize)throw Error('Raster hóa cần 1–10 000 đối tượng có hình.');
      params({pixel_size:pixel,epsg,all_touched:values.get('all_touched')==='on',...(field?{field}:{}),
        features:rows.map(f=>({type:'Feature',geometry:f.geometry,properties:field?{[field]:numeric(f)}:{}}))});
    }
    return result;
  }
  const primary=value('source_id');
  if(!primary){
    if(!source?.size||source.size>limit||!/[.]tiff?$/i.test(source.name))throw Error('Chọn GeoTIFF nhỏ hơn 8 MiB hoặc lớp dự án.');
    result.set('file',source,'raster.tif');
  }
  for(const [i,k] of ['source_id','second_id','third_id'].entries()){
    if(i===1&&!dual(method)||i===2&&method!=='rgb')continue;
    if(i===1&&method==='cut_fill'&&!value(k))continue;
    const band=['band_a','band_b','band_c'][i],id=value(k)||primary;
    const existing=items.find(row=>row.id===id);
    if(id&&!existing)throw Error('Nguồn không còn trong dự án.');
    const index=number(band);
    if(index<1||!Number.isInteger(index)||index>(existing?existing.output_bands??1:16))throw Error('Số băng ngoài phạm vi nguồn.');
    if(value(k))set(k,id);
    set(band,index);
  }
  if(method==='mosaic'&&!value('second_id'))throw Error('Ghép ảnh cần lớp thứ hai.');
  if(method==='calculator'){
    if(!value('formula')||value('formula').length>200)throw Error('Nhập biểu thức raster.');
    set('formula',value('formula'));
  }
  if(method==='clip'){
    if(!clip||JSON.stringify(clip).length>150000)throw Error('Chọn một vùng cắt trên bản đồ.');
    set('clip_geojson',JSON.stringify(clip));
  }
  if(method==='resample'){
    const f=number('factor');
    if(f<.1||f>10)throw Error('Hệ số từ 0,1 đến 10.');
    set('factor',f);set('resampling',value('resampling'));
  }
  if(method==='hillshade')params({azimuth:number('azimuth'),altitude:number('altitude')});
  if(method==='reproject')params({epsg:number('epsg'),resampling:value('resampling')});
  if(method==='viewshed')params({observer:[number('x'),number('y')],observer_height:number('observer'),target_height:number('target'),max_distance:number('distance')});
  if(method==='watershed'&&(value('x')||value('y')))params({pour_point:[number('x'),number('y')],snap_cells:number('snap')});
  if(method==='cut_fill')params({level:value('second_id')?undefined:number('level'),deadband_m:number('deadband')});
  if(method==='reclassify'){
    const classes=value('classes').split(/\r?\n/).map(s=>s.trim().split(/\s+/).map(Number));
    if(classes.length>64||classes.some(a=>a.length!==3||!a.every(Number.isFinite)||a[0]>=a[1]))throw Error('Mỗi dòng cần cận dưới, cận trên và giá trị.');
    params({classes});
  }
  return result;
}
