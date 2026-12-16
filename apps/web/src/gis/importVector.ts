import type {Feature, Geometry} from 'geojson';

const mib = 1024 * 1024;
const utf8 = new TextDecoder('utf-8', {fatal:true});
const maxRows = 5000;
const maxFields = 256;

function check(ok: unknown, message: string): asserts ok {
  if (!ok) throw new Error(message);
}

function number(raw: string, message: string) {
  const value = raw.trim();
  check(/^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(value) && Number.isFinite(Number(value)), message);
  return Number(value);
}

function position(x:string, y:string, message:string) {
  const lon = number(x,message), lat = number(y,message);
  check(Math.abs(lon)<=180 && Math.abs(lat)<=85.05112878, message);
  return [lon,lat];
}

function safeName(key:string) {
  return !!key && key.length<=128 && !/[\u0000-\u001f\u007f]|^(?:__proto__|constructor|prototype)$/i.test(key);
}

async function csv(text:string) {
  const {default: Papa} = await import('papaparse');
  const rows: string[][] = [];
  const problem = 'Kiểm tra dòng tiêu đề, dấu phân cách và số cột của CSV.';
  let width = 0;
  Papa.parse<string[]>(text, {
    skipEmptyLines: 'greedy', delimitersToGuess: [',',';','\t'],
    step({data,errors}) {
      if (!width) width = data.length;
      check(width>=2 && width<=maxFields && data.length===width && !errors.length, problem);
      check(rows.length<=maxRows, 'Chỉ hỗ trợ tối đa 5.000 dòng CSV.');
      rows.push(data);
    },
  });
  const keys = rows.shift()?.map(s=>s.trim());
  check(keys && rows.length && keys.every(safeName), problem);
  const names = keys.map(k=>k.normalize('NFD').replace(/\p{M}/gu,'').toLowerCase().replace(/đ/g,'d').replace(/[\s_-]/g,''));
  check(new Set(names).size===names.length, 'Tên cột CSV bị trùng.');
  const index = (options:string[]) => {
    const found = names.filter(name=>options.includes(name));
    check(found.length===1,'CSV cần một cột kinh độ (lon, lng, longitude) và một cột vĩ độ (lat, latitude) WGS 84.');
    return names.indexOf(found[0]);
  };
  const x = index(['lon','lng','longitude','kinhdo']), y = index(['lat','latitude','vido']);
  const crs = names.indexOf('crs');
  const features = rows.map((row,i)=>{
    if (crs>=0) check(/^(?:EPSG:4326|WGS ?84|CRS84)$/i.test(row[crs].trim()),'Chuyển CSV sang WGS 84 trước khi mở.');
    const coordinates = position(row[x].replace(',','.'), row[y].replace(',','.'), 'Tọa độ CSV không hợp lệ tại dòng dữ liệu '+(i+1)+'.');
    const properties = Object.fromEntries(keys.flatMap((key,j)=>j===x || j===y ? [] : [[key,row[j]]]));
    return {type:'Feature',geometry:{type:'Point',coordinates},properties};
  });
  return {type:'FeatureCollection',features};
}

// KML descriptions may contain HTML inside CDATA. Keep plain attribute data only.
function plainData(input:unknown): unknown {
  if (typeof input==='string' && /<[^>]*>|(?:https?|javascript|data|file|mailto):|^\/\//i.test(input)) return null;
  if (Array.isArray(input)) return input.map(plainData);
  if (input && typeof input==='object') {
    return Object.fromEntries(Object.entries(input).filter(([key])=>
      safeName(key) && !/^(?:links?|href|url|icon|styleUrl|html|script)$/i.test(key)
    ).map(([key,v])=>[key,plainData(v)]));
  }
  return input;
}

async function xml(text:string, format:'kml'|'gpx') {
  const issue='Tệp '+format.toUpperCase()+' không hợp lệ.';
  check(!/<!\s*(?:DOCTYPE|ENTITY)|<\?(?!xml\s)|http:\/\/www\.w3\.org\/1999\/xhtml/i.test(text),
    'Không nhận DTD, thực thể ngoài, chỉ thị xử lý hoặc XHTML.');
  const doc = new DOMParser().parseFromString(text,'application/xml');
  const root = doc.documentElement;
  check(root.localName===format && !doc.querySelector('parsererror'),issue);
  const tree = doc.createTreeWalker(root,NodeFilter.SHOW_ELEMENT);
  let count = 0, points = 0;
  const discard: Element[] = [];
  const badCoord='Tọa độ '+format.toUpperCase()+' không hợp lệ.';
  for (let node=tree.nextNode(); node; node=tree.nextNode()) {
    const element=node as Element;
    check(++count<=250000, 'Tệp XML quá nhiều phần tử.');
    let depth=0;
    for(let parent=element.parentElement;parent;parent=parent.parentElement) check(++depth<=64,issue);
    const tag=element.localName.toLowerCase();
    if (/^(?:networklink|link|href|url|styleurl|icon|script|style|iframe|object|img|overlay|groundoverlay|screenoverlay|a|html|model)$/.test(tag)) {
      discard.push(element);
    } else if (tag==='data' || tag==='simpledata') {
      check(safeName(element.getAttribute('name')??''),issue);
    } else if (format==='gpx' && /^(wpt|rtept|trkpt)$/.test(tag)) {
      position(element.getAttribute('lon')??'',element.getAttribute('lat')??'',badCoord);
      points++;
    } else if (format==='kml' && (tag==='coordinates' || tag==='coord')) {
      const content=element.textContent?.trim()??'';
      for (const tuple of tag==='coordinates'?content.split(/\s+/):[content]) {
        const parts=tuple.split(tag==='coordinates'?',':/\s+/);
        check(parts.length===2 || parts.length===3, badCoord);
        position(parts[0],parts[1],badCoord);
        if (parts.length===3) number(parts[2],badCoord);
        points++;
      }
    }
    check(points<=100000,'Tệp XML vượt 100.000 đỉnh.');
  }
  for (const element of discard) element.remove();
  const {gpxGen,kmlGen}=await import('@tmcw/togeojson');
  const features: Feature[]=[];
  function add(feature:Feature<Geometry|null>, geometry: Geometry|null) {
    if (!geometry) return;
    if (geometry.type==='GeometryCollection') {
      for (const part of geometry.geometries) add(feature,part);
      return;
    }
    check(features.length<maxRows,'Tệp XML vượt 5.000 đối tượng.');
    features.push({type:'Feature',id:feature.id,geometry,properties:plainData(feature.properties) as Feature['properties']});
  }
  for (const feature of format==='kml'?kmlGen(doc):gpxGen(doc)) add(feature,feature.geometry);
  check(features.length,'Không có hình học phù hợp trong tệp '+format.toUpperCase()+'.');
  return {type:'FeatureCollection',features};
}

const badZip = 'ZIP Shapefile bị hỏng hoặc dùng định dạng nén không hỗ trợ.';
const largeZip = 'Shapefile vượt giới hạn giải nén (8 MiB mỗi tệp, tổng 12 MiB).';

// Read the directory first. Never pass an arbitrary archive to shpjs or allocate
// from unchecked ZIP metadata. Inflate at most 1 KiB of input per push and
// enforce real output lengths even when the directory understates them.
async function unpack(buffer:ArrayBuffer) {
  const {Inflate}=await import('fflate');
  const view=new DataView(buffer), bytes=new Uint8Array(buffer);
  const u16=(n:number)=>view.getUint16(n,true), u32=(n:number)=>view.getUint32(n,true);
  let end=bytes.length-22;
  while (end>=0 && bytes.length-end<=65557 && u32(end)!==0x06054b50) end--;
  check(end>=0 && u32(end)===0x06054b50 && end+22+u16(end+20)===bytes.length && !u32(end+4),badZip);
  const count=u16(end+10);
  let offset=u32(end+16);
  check(count>0 && count<=64 && count===u16(end+8) && offset+u32(end+12)===end,badZip);
  const directory=offset;
  const files=new Map<string,ArrayBuffer>();
  let stem='', total=0;
  for(let i=0;i<count;i++){
    check(offset+46<=end && u32(offset)===0x02014b50,badZip);
    const start=offset+46, nameLength=u16(offset+28);
    const next=start+nameLength+u16(offset+30)+u16(offset+32);
    check(next<=end && nameLength>0 && nameLength<=512,badZip);
    const name=utf8.decode(bytes.subarray(start,start+nameLength)).toLowerCase();
    const method=u16(offset+10), packed=u32(offset+20), size=u32(offset+24), local=u32(offset+42);
    const crc=u32(offset+16), flags=u16(offset+8);
    offset=next;
    if (!/\.(shp|dbf|cpg|prj)$/.test(name) || name.startsWith('__macosx/')) continue;
    check(!name.includes('\\') && !name.startsWith('/') && !name.split('/').includes('..') && !name.includes('\0'),badZip);
    const key=name.slice(-3), path=name.slice(0,-4);
    if (!stem) stem=path;
    check(path && stem===path && !files.has(key),'Mỗi tệp ZIP chỉ chứa một lớp Shapefile cùng tên.');
    total+=size;
    check(total<=12*mib && size<=(key==='prj'?16384:key==='cpg'?128:8*mib),largeZip);
    check(!(flags&1) && (method===0||method===8) && local+30<=directory && u32(local)===0x04034b50,badZip);
    const data=local+30+u16(local+26)+u16(local+28);
    check(data+packed<=directory && u16(local+6)===flags && u16(local+8)===method && u16(local+26)===nameLength &&
      utf8.decode(bytes.subarray(local+30,local+30+nameLength)).toLowerCase()===name,badZip);
    const content=new Uint8Array(size);
    if (method===0) {
      check(packed===size,badZip);
      content.set(bytes.subarray(data,data+size));
    } else {
      let written=0;
      const stream=new Inflate(chunk=>{
        check(written+chunk.length<=size,largeZip);
        content.set(chunk,written);
        written+=chunk.length;
      });
      for(let n=0;n<packed;n+=1024) stream.push(bytes.subarray(data+n,data+Math.min(n+1024,packed)),n+1024>=packed);
      check(written===size,badZip);
    }
    let hash=-1;
    for (const octet of content) {
      hash^=octet;
      for(let bit=0;bit<8;bit++) hash=(hash>>>1)^((hash&1)?0xedb88320:0);
    }
    check((~hash>>>0)===crc,badZip);
    files.set(key,content.buffer);
  }
  check(offset===end,badZip);
  return files;
}

const badShape='Cấu trúc hình học Shapefile bị lỗi hoặc vượt giới hạn.';

// Validate record lengths and iteration counts before the third-party parsers
// traverse variable-length records. Null shapes retain their DBF row index.
function validateShape(buffer:ArrayBuffer) {
  const data=new DataView(buffer);
  const int=(offset:number)=>data.getUint32(offset,true);
  check(buffer.byteLength>=100 && data.getUint32(0)===9994 &&
    data.getUint32(24)*2===buffer.byteLength && int(28)===1000,badShape);
  const type=int(32);
  check([1,3,5,8].includes(type),'Chỉ hỗ trợ Shapefile điểm, đường hoặc vùng 2D.');
  let count=0, points=0, parts=0;
  for(let pos=100;pos<buffer.byteLength;){
    check(pos+12<=buffer.byteLength && ++count<=maxRows,badShape);
    const length=data.getUint32(pos+4)*2;
    pos+=8;
    check(length>=4 && pos+length<=buffer.byteLength,badShape);
    const kind=int(pos);
    check(kind===type || kind===0,badShape);
    if (kind===0 || kind===1) {
      check(length===(kind===1?20:4),badShape);
      points+=kind;
      parts++;
    } else {
      check(length>=40,badShape);
      const lines=kind===8?0:int(pos+36), n=int(pos+(kind===8?36:40));
      check(n>0 && (kind===8||lines>0) && lines<=n && (kind===8?40:44+4*lines)+16*n===length,badShape);
      let last=-1;
      for (let i=0;i<lines;i++) {
        const first=int(pos+44+4*i);
        check((i>0||!first) && first>last && first<n,badShape);
        last=first;
      }
      parts+=lines || n;
      points+=n;
    }
    check(points<=100000 && parts<=5000,badShape);
    pos+=length;
  }
  check(count>0,badShape);
  return count;
}

function validateDbf(dbf:ArrayBuffer, count:number, encoding:string) {
  const view=new DataView(dbf);
  const bad='Bảng DBF không khớp với lớp hình học hoặc chứa trường không hợp lệ.';
  check(dbf.byteLength>=33 && view.getUint32(4,true)===count,bad);
  const head=view.getUint16(8,true), width=view.getUint16(10,true);
  const cols=(head-33)/32;
  check(Number.isInteger(cols) && cols>0 && cols<=maxFields && head+count*width<=dbf.byteLength &&
    view.getUint8(head-1)===13,bad);
  const names=new Set<string>();
  const decoder=new TextDecoder(encoding,{fatal:true});
  let actual=1;
  for(let i=32;i<head-1;i+=32) {
    const name=decoder.decode(new Uint8Array(dbf,i,11)).replace(/\0/g,'').trim();
    const length=view.getUint8(i+16);
    check(safeName(name) && length && !names.has(name),bad);
    actual+=length;
    names.add(name);
  }
  check(actual===width,bad);
  for(let i=0;i<count;i++) check(view.getUint8(head+i*width)===32,'DBF chứa bản ghi đã xóa. Hãy xuất lại lớp.');
}

async function shapefile(buffer:ArrayBuffer) {
  const files=await unpack(buffer);
  const shp=files.get('shp'), prj=files.get('prj'), dbf=files.get('dbf');
  check(shp,'ZIP thiếu tệp .shp.');
  check(prj,'ZIP thiếu .prj. Hãy xuất lại Shapefile ở WGS 84 kèm tệp .prj.');
  // shpjs silently drops unknown projections. Never let a projected file fall
  // back to untransformed coordinates, even if its extent looks geographic.
  const crs=utf8.decode(prj).trim();
  check(/^EPSG:4326$/i.test(crs) || (
    /^(?:GEOGCS|GEOGCRS)\s*\[\s*"(?:GCS[ _])?WGS[ _]?(?:19)?84"/i.test(crs)
    && /\b(?:DATUM|ENSEMBLE)\s*\[\s*"(?:D[ _])?(?:WGS[ _]?(?:19)?84|World Geodetic System 1984)(?: ensemble)?"/i.test(crs)
    && /\b(?:ANGLE)?UNIT\s*\[\s*"degree"/i.test(crs)
    && !/(?:PROJCS|PROJCRS|PROJECTION|TOWGS84|EXTENSION)\s*\[/i.test(crs)
  ),'Chuyển Shapefile sang hệ tọa độ địa lý WGS 84 (EPSG:4326) trước khi mở.');
  const count=validateShape(shp);
  const {parseShp,parseDbf,combine}=await import('shpjs');
  const geometry=parseShp(shp);
  check(geometry.length===count,badShape);
  if (!dbf) return combine([geometry,[]]);
  const cpg=files.get('cpg');
  const encoding=(cpg?utf8.decode(cpg).trim():'UTF-8').replace(/^65001$/,'UTF-8').replace(/^(?:ANSI\s*)?(\d{4})$/i,'windows-$1');
  validateDbf(dbf,count,encoding);
  const attributes=parseDbf(dbf,new TextEncoder().encode(encoding).buffer);
  for(const record of attributes) {
    if (!record) continue;
    for(const [key,value] of Object.entries(record)) {
      if (typeof value==='number' && !Number.isFinite(value)) record[key]=null;
      if (value instanceof Date) record[key]=Number.isFinite(value.getTime())
        ? [value.getFullYear(),String(value.getMonth()+1).padStart(2,'0'),String(value.getDate()).padStart(2,'0')].join('-')
        : null;
    }
  }
  return combine([geometry,attributes]);
}

// The caller applies readGeoJson with the shared geometry budget across layers.
export async function importVector(file:File):Promise<unknown> {
  check(file.size>0 && file.size<=8*mib,'Tệp trống hoặc vượt quá 8 MiB.');
  const format=file.name.split('.').pop()?.toLowerCase();
  const bytes=await file.arrayBuffer();
  if (format==='zip') {
    try { return await shapefile(bytes); }
    catch(error) {
      if (error instanceof RangeError || error instanceof TypeError) throw new Error(badZip);
      throw error;
    }
  }
  let text:string;
  try {text=utf8.decode(bytes);}
  catch {throw new Error('Lưu lại tệp bằng mã hóa UTF-8.');}
  switch (format) {
    case 'geojson': case 'json': return JSON.parse(text);
    case 'csv': return csv(text);
    case 'gpx': case 'kml': return xml(text,format);
    default: throw new Error('Chọn GeoJSON, KML, GPX, CSV tọa độ hoặc Shapefile ZIP.');
  }
}
