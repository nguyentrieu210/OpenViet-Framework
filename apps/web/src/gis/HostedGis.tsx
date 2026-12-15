import { useEffect, useMemo, useRef, useState } from 'react';
import { Button } from '@arco-design/web-react';
import { IconClose, IconCloud, IconDownload, IconLocation, IconPlus, IconSearch } from '@arco-design/web-react/icon';
import { downloadBlob, normalizeSearchText } from '@openviet-framework/workbench';
import { GisMap, gisPalette, readGeoJson, type GisSelection, type LocalFeature } from '@openviet-framework/workbench/gis/map';
import './hostedGis.css';

type LocalLayer = ReturnType<typeof readGeoJson> & {
  id: string; name: string; visible: boolean; color: string; file: File;
};
const mib = 1024 * 1024;
const pageSize = 60;

function display(value: unknown): string {
  if (value == null) return '—';
  if (typeof value !== 'object') return String(value);
  try { return JSON.stringify(value); } catch { return 'Dữ liệu lồng nhau quá sâu'; }
}

function label(feature: LocalFeature) {
  const { name, title, ten } = feature.properties;
  return display(name ?? ten ?? title ?? feature.sourceId ?? ('Đối tượng ' + feature.id));
}

function Attributes({feature, close}: {feature: LocalFeature; close: () => void}) {
  const entries = Object.entries(feature.properties);
  return <div className="gis-inspect" data-testid="gis-local-properties">
    <div className="gis-section">
      <strong>Thuộc tính</strong>
      <button type="button" aria-label="Bỏ chọn đối tượng" onClick={close}><IconClose /></button>
    </div>
    <strong>{label(feature)}</strong>
    <dl>
      {feature.sourceId !== undefined && <div><dt>ID</dt><dd>{feature.sourceId}</dd></div>}
      <div><dt>Hình học</dt><dd>{feature.geometry?.type ?? 'Không có'}</dd></div>
      {feature.geometry?.type === 'Point' && <div><dt>Tọa độ</dt><dd>{display(feature.geometry.coordinates)}</dd></div>}
      {entries.slice(0, 200).map(([key, value]) => <div key={key}><dt>{key}</dt><dd>{display(value)}</dd></div>)}
    </dl>
    {entries.length > 200 && <p>Đang hiện 200 thuộc tính đầu. Tải GeoJSON để xem đầy đủ.</p>}
  </div>;
}

export default function HostedGis({active, onCloud, incoming, consumed}: {active: boolean; onCloud: () => void; incoming?:File; consumed?:()=>void}) {
  const picker = useRef<HTMLInputElement>(null);
  const sequence = useRef(0);
  const reading = useRef(false);
  const [pending, setPending] = useState(false);
  const [over, setOver] = useState(false);
  const [notice, setNotice] = useState('');
  const [layers, setLayers] = useState<LocalLayer[]>([]);
  const [focus, setFocus] = useState('');
  const [selected, setSelected] = useState<GisSelection | null>(null);
  const [query, setQuery] = useState('');
  const [limit, setLimit] = useState(pageSize);
  const [zoom, setZoom] = useState(0);
  const layer = layers.find(l => l.id === focus) ?? layers[0];
  const chosen = selected?.layerId === layer?.id && layer
    ? layer.features.find(f => f.id === selected?.featureId) : undefined;
  const matches = useMemo(() => {
    const term = normalizeSearchText(query.trim());
    const features = layer?.features ?? [];
    return !term ? features : features.filter(f =>
      normalizeSearchText(label(f) + ' ' + display(f.properties)).includes(term));
  }, [layer, query]);

  function choose(next: GisSelection | null, locate = false) {
    if (next && next.layerId !== layer?.id) {
      setFocus(next.layerId);
      setQuery('');
      setLimit(pageSize);
    }
    setSelected(next);
    if (locate) setZoom(n => n + 1);
  }

  function activate(id: string) {
    setFocus(id);
    setSelected(null);
    setQuery('');
    setLimit(pageSize);
  }

  async function open(files: File[]) {
    if (!active || reading.current || !files.length) return;
    setNotice('');
    if (files.length + layers.length > 20) {
      setNotice('Có thể mở cùng lúc tối đa 20 lớp.');
      return;
    }
    reading.current = true;
    setPending(true);
    const added: LocalLayer[] = [];
    const used = layers.reduce((n, l) => ({
      parts: n.parts + l.parts, vertices: n.vertices + l.vertices, bytes: n.bytes + l.file.size,
    }), {parts: 0, vertices: 0, bytes: 0});
    const errors: string[] = [];
    try {
      for (const file of files) {
        try {
          if (!/\.(geojson|json)$/i.test(file.name)) throw new Error('Chọn tệp .geojson hoặc .json.');
          if (file.size > 8 * mib || used.bytes + file.size > 32 * mib)
            throw new Error('Tối đa 8 MiB mỗi tệp và 32 MiB trên bản đồ.');
          const data = readGeoJson(JSON.parse(await file.text()), used);
          const id = ++sequence.current;
          added.push({...data, id: String(id), name: file.name, file, visible: true,
            color: gisPalette[(id - 1) % gisPalette.length]});
          used.parts += data.parts;
          used.vertices += data.vertices;
          used.bytes += file.size;
        } catch (error) {
          errors.push(file.name + ' · ' + (error instanceof Error && !(error instanceof SyntaxError)
            ? error.message : 'Không đọc được GeoJSON.'));
        }
      }
      if (added.length) {
        setLayers(current => current.concat(added));
        activate(added[0].id);
      }
      setNotice(errors.join(' '));
    } finally {
      reading.current = false;
      setPending(false);
    }
  }

  const received=useRef<File|undefined>(undefined);
  useEffect(()=>{
    if(!incoming){received.current=undefined;return;}
    if(!active || pending || reading.current || received.current===incoming)return;
    received.current=incoming;
    consumed?.();
    void open([incoming]);
  },[active,pending,incoming,consumed]);

  function update(id: string, patch: Partial<Pick<LocalLayer, 'visible' | 'color'>>) {
    setLayers(current => current.map(l => l.id === id ? {...l, ...patch} : l));
    if (patch.visible === true) activate(id);
    if (patch.visible === false && layer?.id === id) activate(layers.find(l => l.id !== id && l.visible)?.id ?? id);
  }

  function remove() {
    const next = layers.filter(l => l !== layer);
    setLayers(next);
    activate(next.find(l => l.visible)?.id ?? '');
    setNotice('');
  }

  return <section className="ov-local-gis" aria-label="OpenViệt GIS" data-over={over}
    onDragOver={e => {e.preventDefault(); setOver(!pending);}}
    onDragLeave={e => {if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver(false);}}
    onDrop={e => {e.preventDefault(); setOver(false); void open(Array.from(e.dataTransfer.files));}}>
    <input hidden type="file" multiple accept=".geojson,.json,application/geo+json" ref={picker} aria-label="Chọn tệp GeoJSON"
      onChange={e => {void open(Array.from(e.target.files ?? [])); e.target.value = '';}} />
    <div className="ov-local-gis-tools">
      <h2>OpenViệt GIS</h2>
      <span role="status">{pending ? 'Đang đọc tệp…' : 'Trên thiết bị · WGS 84'}</span>
      <Button icon={<IconCloud />} aria-label="OpenViệt Cloud" onClick={onCloud}>Tệp ứng dụng</Button>
      {layer && <Button icon={<IconDownload />} title={'Tải tệp gốc ' + layer.name}
        onClick={() => downloadBlob(layer.file, layer.name)}>Tải GeoJSON</Button>}
      <Button type="primary" icon={<IconPlus />} disabled={pending} onClick={() => picker.current?.click()}>Mở GeoJSON</Button>
    </div>
    {notice && <div role="alert">{notice}</div>}
    <div className="ov-local-gis-body">
      <aside className="gis-panel" aria-label="Dữ liệu bản đồ">
        <div className="gis-section"><strong>Lớp bản đồ</strong><span>{layers.length}</span></div>
        {!layer && <p>Kéo thả GeoJSON vào bản đồ để xem điểm, đường và vùng. Có thể mở trực tiếp tệp điểm chụp từ Flycam.</p>}
        {layers.map(l => <div key={l.id} className="gis-layer" data-active={layer === l}>
          <input type="checkbox" aria-label={'Hiển thị ' + l.name} checked={l.visible}
            onChange={e => update(l.id, {visible: e.target.checked})} />
          <input type="color" aria-label={'Màu ' + l.name} value={l.color} onChange={e => update(l.id, {color: e.target.value})} />
          <button type="button" title={l.name} onClick={() => update(l.id, {visible: true})}>
            <strong>{l.name}</strong><small>{l.features.length} đối tượng</small>
          </button>
          {layer === l && <button type="button" className="ov-local-gis-close" disabled={pending}
            title="Đóng lớp" aria-label={'Đóng lớp ' + l.name} onClick={remove}><IconClose /></button>}
        </div>)}
        {layer?.visible && <>
          {chosen && <Attributes feature={chosen} close={() => choose(null)} />}
          <div className="gis-section"><strong>Đối tượng</strong><span>{matches.length}</span></div>
          <div className="gis-search"><IconSearch /><input type="search" placeholder="Tìm trong lớp…" aria-label="Tìm đối tượng"
            value={query} onChange={e => {setQuery(e.target.value); setLimit(pageSize);}} /></div>
          <div className="gis-list">
            {matches.slice(0, limit).map(f => <button key={f.id} type="button" data-testid="gis-local-feature"
              aria-pressed={chosen === f} onClick={() => choose({layerId: layer.id, featureId: f.id}, !!f.geometry)}>
              <IconLocation /><span>{label(f)}</span>
            </button>)}
            {!matches.length && <p>Không có đối tượng phù hợp.</p>}
            {matches.length > limit && <button type="button" onClick={() => setLimit(limit + pageSize)}>Xem thêm</button>}
          </div>
        </>}
        {!layer && <small>Tệp được đọc tại chỗ. Dữ liệu không tự tải lên Cloud.</small>}
      </aside>
      <GisMap layers={layers} selected={selected} onSelect={choose} disabled={!active}
        fitKey={layers.filter(l => l.visible).map(l => l.id).join(',')} fitSelectionKey={zoom} />
    </div>
  </section>;
}
