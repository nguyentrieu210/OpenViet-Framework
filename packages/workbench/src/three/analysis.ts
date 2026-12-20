import { profile, volume, type Grid } from '../../../../apps/web/src/flycam/viewer/measure';
import { exchange, inversion, sceneCatalog } from '../gis/displayCrs';
import { measure, type XYZ } from '../gis/pointCloud';
export type Dem = Grid & { x: number; y: number };
export function analyze(p: XYZ[], epsg: number, closed: boolean, grid?: Dem, base?: number) {
  const m = measure(p, epsg, closed);
  const pixels = grid ? p.map(([x, y]) => [(x - grid.x) / grid.gsd, (grid.y - y) / grid.gsd]) : [];
  const section = grid && !closed ? profile(grid, pixels) : [];
  const earth = grid && closed ? volume(grid, pixels, base ?? 'min') : undefined;
  return { ...m, unit:epsg===32634?'m':m.unit, section, earth };
}
export async function geo(p: XYZ[], epsg: number, closed: boolean) {
  const c = sceneCatalog.find(c=>c.code===epsg) ?? exchange.find((c) => c.code === epsg);
  if (!c) throw Error('Chọn hệ tọa độ nguồn trước khi gửi GIS.');
  const inverse = await inversion(c);
  const coords = p.map(([x, y, z]) => [...inverse([x, y]), z]);
  if (coords.some(([x, y]) => !(Math.abs(x) <= 180 && Math.abs(y) <= 90))) throw Error('Ngoài phạm vi tọa độ.');
  const geometry = closed
    ? { type: 'Polygon', coordinates: [[...coords, coords[0]]] }
    : { type: 'LineString', coordinates: coords };
  return new File(
    [
      JSON.stringify({
        type: 'FeatureCollection',
        features: [{ type: 'Feature', properties: { epsg }, geometry }],
      }),
    ],
    '3D.geojson',
    { type: 'application/geo+json' },
  );
}
