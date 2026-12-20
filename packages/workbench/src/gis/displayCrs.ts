export type Crs={code:number;name:string;meridian?:number;tm3?:boolean;vn?:boolean;areas?:string};
const meridians:[number,number,string][]=[
  [5896,102,'481'],[9205,103,'Điện Biên, Lai Châu'],[9206,104,'Sơn La'],[9207,104.5,'Kiên Giang, Cà Mau'],
  [9208,104.75,'An Giang, Phú Thọ, Lào Cai, Nghệ An, Yên Bái'],
  [5897,105,'482 Hà Nội, Ninh Bình, Thanh Hóa, Hà Nam, Vĩnh Phúc, Bạc Liêu, Hậu Giang, Cần Thơ, Đồng Tháp'],
  [9209,105.5,'Bắc Ninh, Hải Dương, Hà Giang, Vĩnh Long, Hưng Yên, Hà Tĩnh, Tây Ninh, Thái Bình, Trà Vinh, Nam Định'],
  [9210,105.75,'TP Hồ Chí Minh, TPHCM, Hải Phòng, Long An, Bến Tre, Tiền Giang, Cao Bằng, Bình Dương'],
  [9211,106,'Tuyên Quang, Hòa Bình, Quảng Bình'],[9212,106.25,'Bình Phước, Quảng Trị'],
  [9213,106.5,'Thái Nguyên, Bắc Kạn'],[9214,107,'Bắc Giang, Huế'],[9215,107.25,'Lạng Sơn'],[9216,107.5,'Kon Tum'],
  [5899,107.75,'Đồng Nai, Đà Nẵng, Bà Rịa Vũng Tàu, Lâm Đồng, Quảng Ninh, Quảng Nam'],
  [5898,108,'491 Quảng Ngãi'],[9217,108.25,'Khánh Hòa, Bình Định, Ninh Thuận'],
  [9218,108.5,'Đắk Lắk, Gia Lai, Đắk Nông, Phú Yên, Bình Thuận']
];
export const catalog:Crs[]=[
  {code:4326,name:'WGS 84'},{code:3857,name:'Web Mercator'},
  ...[48,49].flatMap(zone=>[false,true].map(vn=>({
    code:vn?3357+zone:32600+zone,meridian:zone*6-183,vn,name:(vn?'VN-2000':'WGS 84')+' / UTM '+zone+'N'
  }))),
  ...meridians.map(([code,meridian,areas])=>({
    code,meridian,areas,vn:true,tm3:true,
    name:'VN-2000 / TM-3 '+Math.floor(meridian)+'°'+String(meridian%1*60).padStart(2,'0')+'′'
  }))
];
// Additional source CRS for UAV scenes only. Keep the server exchange contract unchanged.
export const sceneCatalog:Crs[]=[...catalog,{code:32634,name:"WGS 84 / UTM 34N",meridian:21}];
// The storage service also accepts geographic VN-2000 for exchange.
export const exchange:Crs[]=[...catalog,{code:4756,vn:true,name:'VN-2000 · Kinh độ, vĩ độ'}];
// Layers are not stored in WGS 84 UTM (OpenVietGis SPEC 086 FR-001).
export const storage=exchange.filter(c=>c.code!==32648&&c.code!==32649);
export const crsLabel=(c:Crs)=>'EPSG:'+c.code+' · '+c.name+(c.areas?' · '+c.areas:'');
export function projectCode(layers:{display?:Record<string,unknown>}[]){
  const code=layers.find(r=>catalog.some(c=>c.code===r.display?.projectCrs))?.display?.projectCrs;
  return typeof code==='number'?code:4326;
}
export function searchCrs(query:string){
  const key=(s:string)=>s.toLowerCase().normalize('NFD').replace(/đ/g,'d').replace(/[^a-z0-9]/g,'');
  const terms=query.trim().split(/\s+/).map(key);
  return catalog.filter(c=>{
    const text=key(['EPSG:'+c.code,c.name,c.meridian,c.areas].join(' '));
    return terms.every(t=>text.includes(t));
  });
}
export function outside(c:Crs,[lon,lat]:number[]){
  return c.meridian!==undefined&&(lat<0||lat>84||Math.abs(lon-c.meridian)>(c.tm3?1.5:3)+1e-9);
}
// PROJ uses coordinate-frame rotations for EPSG:6960. The proj4js towgs84
// parameter uses the position-vector convention, so reverse all three signs.
async function transformer(c:Crs){
  const {default:proj4}=await import('proj4');
  const shift=c.vn?' +towgs84=-191.90441429,-39.30318279,-111.45032835,0.00928836,-0.01975479,0.00427372,0.252906278':' +datum=WGS84';
  const dest=c.code===3857?'EPSG:3857':c.code===4756?'+proj=longlat +ellps=WGS84'+shift:'+proj=tmerc +lat_0=0 +lon_0='+c.meridian+
    ' +k='+(c.tm3?0.9999:0.9996)+' +x_0=500000 +y_0=0 +ellps=WGS84 +units=m'+shift;
  return proj4('EPSG:4326',dest);
}
export async function conversion(c:Crs){
  if(c.code===4326)return (p:[number,number]):[number,number]=>[...p];
  const transform=await transformer(c);
  return (point:[number,number])=>transform.forward([...point]);
}
// Inverse of conversion for every code of exchange: source x, y to WGS 84 longitude, latitude.
export async function inversion(c:Crs){
  if(c.code===4326)return (p:[number,number]):[number,number]=>[...p];
  const transform=await transformer(c);
  return (point:[number,number])=>transform.inverse([...point]) as [number,number];
}
