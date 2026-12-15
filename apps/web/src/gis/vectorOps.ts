import buffer from '@turf/buffer';
import centroid from '@turf/centroid';
import intersect from '@turf/intersect';
import union from '@turf/union';
import type {Feature, FeatureCollection, Geometry, MultiPolygon, Polygon, Position} from 'geojson';
import type {LocalFeature} from '@openviet-framework/workbench/gis/map';

export type Operation = 'buffer' | 'intersect' | 'clip' | 'union' | 'centroid';
export type Request = {operation:Operation; source:LocalFeature[]; overlay?:LocalFeature[]; radius?:number};
type Area = Polygon | MultiPolygon;
type Shape = Exclude<Geometry, {type:'GeometryCollection'}>;
type Row = Feature<Shape, Record<string,unknown>>;
type Region = Feature<Area>;

export class VectorError extends Error {}

const limit = 'Mỗi lần xử lý tối đa 500 đối tượng và 20.000 đỉnh trên các lớp đã chọn.';
const areaOnly = (g:Shape): g is Area => g.type === 'Polygon' || g.type === 'MultiPolygon';
const bytes = (value:unknown) => new TextEncoder().encode(JSON.stringify(value)).length;
const maxLatitude = Math.atan(Math.sinh(Math.PI)) * 180 / Math.PI;

// All inputs originate from readGeoJson. Check limits again in the worker and
// reject ambiguous antimeridian operations rather than drawing across the map.
function validate(g:Shape, label:string) {
  const paths = g.type === 'Point' ? [[g.coordinates]] :
    g.type === 'MultiPoint' || g.type === 'LineString' ? [g.coordinates] :
    g.type === 'MultiPolygon' ? g.coordinates.flat() : g.coordinates;
  let west = Infinity, east = -Infinity, count = 0;
  for (const path of paths) {
    if (path.length < (areaOnly(g) ? 4 : g.type.includes('Line') ? 2 : 1))
      throw new VectorError(label + ' thiếu đỉnh.');
    const [x,y] = path[0];
    let twice = 0, moved = false;
    for (const [i, [lon,lat]] of path.entries()) {
      if (!Number.isFinite(lon) || Math.abs(lon)>180 || !Number.isFinite(lat) || Math.abs(lat)>maxLatitude)
        throw new VectorError(label + ' nằm ngoài phạm vi bản đồ WGS 84.');
      west = Math.min(west,lon); east = Math.max(east,lon); count++;
      moved ||= x !== lon || y !== lat;
      if (i) twice += (path[i-1][0]-x)*(lat-y) - (lon-x)*(path[i-1][1]-y);
    }
    if (areaOnly(g) && (!twice || x !== path.at(-1)![0] || y !== path.at(-1)![1]))
      throw new VectorError(label + ' có vòng chưa khép kín hoặc diện tích bằng 0.');
    if (g.type.includes('Line') && !moved) throw new VectorError(label + ' có đường dài bằng 0.');
  }
  if (!count) throw new VectorError(label + ' thiếu tọa độ.');
  if (east-west > 180) throw new VectorError(label + ' vượt 180° kinh độ. Hãy tách dữ liệu trước khi xử lý.');
  return count;
}

// Planar WGS84 centroid: length-weighted segments, area-weighted polygon rings
// (holes subtract regardless of winding). A vertex mean is only correct for points.
function center(g: Shape) {
  if (g.type === 'Point' || g.type === 'MultiPoint') return centroid(g).geometry;
  let weight = 0, x = 0, y = 0;
  if (g.type === 'LineString' || g.type === 'MultiLineString') {
    for (const line of g.type === 'LineString' ? [g.coordinates] : g.coordinates) {
      for (let i=1; i<line.length; i++) {
        const [u,v] = line[i-1], [s,t] = line[i];
        const length = Math.hypot(s-u,t-v);
        x += length*(u+s)/2; y += length*(v+t)/2; weight += length;
      }
    }
  } else {
    for (const polygon of g.type === 'Polygon' ? [g.coordinates] : g.coordinates) {
      polygon.forEach((ring:Position[], index:number) => {
        const [ox,oy] = ring[0];
        let area = 0, cx = 0, cy = 0;
        for (let i=1; i<ring.length; i++) {
          const [u,v] = ring[i-1], [s,t] = ring[i];
          const cross = (u-ox)*(t-oy) - (s-ox)*(v-oy);
          area += cross; cx += cross*(u+s-2*ox); cy += cross*(v+t-2*oy);
        }
        const w = Math.abs(area) * (index ? -1 : 1);
        x += (ox + cx/(3*area))*w; y += (oy + cy/(3*area))*w; weight += w;
      });
    }
  }
  if (!(weight>0)) throw new VectorError('Không tính được tâm. Kiểm tra lại các vòng trong vùng.');
  return {type:'Point' as const, coordinates:[x/weight,y/weight]};
}

function flattenXY(g:Shape):Shape {
  const xy = ([x,y]:Position) => [x,y];
  const path = (line:Position[]) => line.map(xy);
  const rings = (polygon:Position[][]) => polygon.map(path);
  switch (g.type) {
    case 'Point': return {...g,coordinates:xy(g.coordinates)};
    case 'MultiPoint':
    case 'LineString': return {...g,coordinates:path(g.coordinates)};
    case 'MultiLineString':
    case 'Polygon': return {...g,coordinates:rings(g.coordinates)};
    case 'MultiPolygon': return {...g,coordinates:g.coordinates.map(rings)};
  }
}

function dissolve(rows:Region[]) {
  if (rows.length === 1) return rows[0];
  const merged = union({type:'FeatureCollection',features:rows});
  if (!merged) throw new VectorError('Không thể hợp nhất vùng. Kiểm tra lại các vòng đa giác.');
  return merged;
}

export function processVector({operation, source, overlay = [], radius}:Request): FeatureCollection {
  if (!['buffer','intersect','clip','union','centroid'].includes(operation)) throw new VectorError('Công cụ không hợp lệ.');
  const pair = operation === 'intersect' || operation === 'clip';
  if (!source.length || (pair && !overlay.length)) throw new VectorError('Lớp đã chọn không có đối tượng.');
  if (source.length + overlay.length > 500) throw new VectorError(limit);
  if (operation === 'intersect' && source.length*overlay.length > 10000)
    throw new VectorError('Giao cắt tối đa 10.000 cặp đối tượng. Hãy tách lớp nhỏ hơn.');
  if (operation === 'buffer' && !(radius && radius > 0 && radius <= 100000))
    throw new VectorError('Bán kính phải lớn hơn 0 và không vượt 100.000 m.');
  let vertices = 0;
  function rows(features:LocalFeature[], title:string):Row[] {
    return features.map(({geometry,properties},i) => {
      const label = title + ' · Đối tượng ' + (i+1);
      if (!geometry) throw new VectorError(label + ' thiếu hình học.');
      if (!/^(Multi)?(Point|LineString|Polygon)$/.test(geometry.type))
        throw new VectorError(label + ' có kiểu hình học chưa hỗ trợ.');
      const g = geometry as Shape;
      if ((pair || operation === 'union') && !areaOnly(g))
        throw new VectorError(label + ' cần là vùng (Polygon hoặc MultiPolygon).');
      vertices += validate(g,label);
      if (vertices > 20000) throw new VectorError(limit);
      return {type:'Feature',geometry:flattenXY(g),properties};
    });
  }
  const data = rows(source,'Lớp đầu vào');
  const mask = pair ? rows(overlay,'Lớp phủ') as Region[] : [];
  const result:FeatureCollection = {type:'FeatureCollection', features:[]};
  let count=0, size=50;
  function push(geometry:Shape | undefined, properties:Record<string,unknown>) {
    if (!geometry) throw new VectorError('Không tạo được hình học. Kiểm tra dữ liệu và thông số.');
    count += validate(geometry,'Kết quả');
    const item = {type:'Feature' as const,geometry,properties};
    if (count>100000 || result.features.length>=5000 || (size += bytes(item)+1)>8*1024**2)
      throw new VectorError('Lớp kết quả vượt 8 MiB, 5.000 đối tượng hoặc 100.000 đỉnh. Hãy tách nhỏ lớp.');
    result.features.push(item);
  }
  if (operation === 'union') {
    push(dissolve(data as Region[]).geometry,{source_count:data.length});
  } else if (pair) {
    const masks = operation === 'clip' ? [dissolve(mask)] : mask;
    for (const row of data) for (const item of masks) {
      const piece = intersect({type:'FeatureCollection',features:[row as Region,item]});
      if (!piece) continue;
      const props = {...row.properties};
      if (operation === 'intersect') {
        for (const [name,value] of Object.entries(item.properties ?? {})) {
          let key = 'overlay_' + name;
          while (Object.hasOwn(props,key)) key = '_' + key;
          props[key] = value;
        }
      }
      push(piece.geometry, props);
    }
  } else {
    for (const row of data) {
      const geometry = operation === 'buffer'
        ? buffer(row.geometry,radius,{units:'meters',steps:8})?.geometry
        : center(row.geometry);
      push(geometry,row.properties);
    }
  }
  if (!result.features.length) throw new VectorError('Không có phần diện tích chung giữa hai lớp đã chọn.');
  return result;
}
