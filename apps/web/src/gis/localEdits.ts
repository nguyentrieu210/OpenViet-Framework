import { readGeoJson, type LocalFeature } from '@openviet-framework/workbench/gis/map';
import type { LocalLayer } from './HostedGis';

export type DrawMode = 'Point' | 'LineString' | 'Polygon' | 'edit';
export type {MapTool} from '@openviet-framework/workbench/gis/map';
type Snapshot = ReturnType<typeof readGeoJson> & { changed?: boolean; featureId?: string };
export type EditHistory = { past: Snapshot[]; future: Snapshot[] };

// Share feature objects between snapshots. Layer names, visibility, order and
// groups belong to the dock and must never be rolled back with geometry.
function snapshot(layer: LocalLayer, featureId?: string): Snapshot {
  const { features, parts, vertices, changed } = layer;
  return { features, parts, vertices, changed, featureId };
}

export function collection(features: LocalFeature[]) {
  return { type: 'FeatureCollection', features: features.map(({geometry, properties, sourceId}) =>
    ({type: 'Feature', id: sourceId, geometry, properties})) };
}

export function applyGeometry(layer: LocalLayer, mode: DrawMode, geometry: NonNullable<LocalFeature['geometry']>,
  selectedId?: string): Snapshot {
  const features = layer.features.slice();
  const editing = mode === 'edit';
  const index = editing ? features.findIndex(f => f.id === selectedId) : features.length;
  if (index < 0) throw new Error('Chọn lại đối tượng trước khi sửa.');
  const item = features[index];
  const previous = item ? readGeoJson(collection([item])) : {parts: 0, vertices: 0};
  const next = readGeoJson(geometry);
  // Deleting a subset leaves gaps. Never reuse a surviving feature's internal ID.
  const featureId = item?.id ?? String(1+features.reduce((max,f)=>Math.max(max,Number(f.id)),0));
  features[index] = item ? {...item, geometry} : {id: featureId, geometry, properties: {}};
  return {features, parts: layer.parts - previous.parts + next.parts,
    vertices: layer.vertices - previous.vertices + next.vertices, changed: true, featureId};
}

export function revise(layers: LocalLayer[], layer: LocalLayer, selectedId: string | undefined,
  change: Snapshot | 'undo' | 'redo') {
  const {past, future} = layer.history ?? {past: [], future: []};
  const previous = snapshot(layer, selectedId);
  const next = change === 'undo' ? past.at(-1) : change === 'redo' ? future.at(-1) : change;
  if (!next) throw new Error('Không có thay đổi để khôi phục.');
  // Check again on undo and redo because other files may have been opened.
  let {parts, vertices} = next;
  for (const other of layers) if (other.id !== layer.id) {
    parts += other.parts;
    vertices += other.vertices;
  }
  if (parts > 5000 || vertices > 100000) throw new Error('Vượt giới hạn bản đồ. Hãy đóng bớt lớp trước khi áp dụng.');
  if(typeof change!=='string' && new Blob([JSON.stringify(collection(next.features))]).size > 8*1024*1024)
    throw new Error('Lớp sau chỉnh sửa vượt 8 MiB. Hãy giảm dung lượng trước khi lưu.');
  const history: EditHistory = change === 'undo'
    ? {past: past.slice(0, -1), future: [...future, previous]}
    : {past: [...past.slice(-19), previous], future: change === 'redo' ? future.slice(0, -1) : []};
  const {featureId, ...data} = next;
  return {featureId, layers: layers.map(l => l.id === layer.id ? {...l, ...data, history} : l)};
}
