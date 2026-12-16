import type {GisClient,GisFeature,GisScope} from './api';
export async function flightPoints(file:File){
  if(!file.size||file.size>4*1024*1024)throw Error('Tệp điểm vượt 4 MiB.');
  const data=JSON.parse(await file.text());
  if(data?.type!=='FeatureCollection'||!Array.isArray(data.features)||!data.features.length||data.features.length>2000)
    throw Error('Cần từ 1 đến 2.000 điểm GPS.');
  const rows:GisFeature[]=data.features.map((r:Record<string,any>)=>{
    const g=r?.geometry,p=r?.properties,c=g?.coordinates;
    if(g?.type!=='Point'||!Array.isArray(c)||c.length!==2||!c.every(Number.isFinite)||Math.abs(c[0])>180||Math.abs(c[1])>85.05112878||
       typeof p?.name!=='string'||!p.name.trim()||p.name.length>255||
       p.altitude_m!=null&&!Number.isFinite(p.altitude_m))throw Error('Kiểm tra tên ảnh, tọa độ và độ cao.');
    const value=(v:unknown)=>typeof v==='string'?v.slice(0,256):null;
    return {type:'Feature',id:crypto.randomUUID(),geometry:{type:'Point',coordinates:c},
      properties:{name:p.name,camera:value(p.camera),captured:value(p.captured),altitude_m:p.altitude_m??null}};
  });
  return rows;
}
export async function addFlight(client:GisClient,scope:GisScope,name:string,rows:GisFeature[],signal:AbortSignal){
  if(!name.trim()||name.length>200||!(await client.rights(scope,signal)).edit)throw Error('Kiểm tra tên và quyền sửa dự án.');
  const created=await client.createLayer(scope,{name,geometryType:'Point',fields:[
    {id:'name',name:'Tên ảnh',type:'text',nullable:false},{id:'camera',name:'Máy ảnh',type:'text',nullable:true},
    {id:'captured',name:'Thời gian chụp',type:'text',nullable:true},{id:'altitude_m',name:'Độ cao EXIF (m)',type:'decimal',nullable:true}
  ]},crypto.randomUUID(),signal);
  try{
    const m=(await client.catalog(scope,signal)).layers.find(r=>r.id===created.layerId);
    if(!m||m.sourceId!==created.sourceId||m.geometryType!=='Point')throw Error();
    await client.restoreRows(scope,m,rows,signal);
    return m.id;
  }catch{throw Error('Lớp đã tạo. Hãy kiểm tra số điểm trước khi nhập lại.')}
}
