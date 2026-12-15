import { useEffect, useMemo, useRef, useState } from 'react';
import { GisToolbar } from './GisToolbar';
import { AttributeTable } from './AttributeTable';
import { applyGeometry, collection, revise, type DrawMode, type EditHistory, type MapTool } from './localEdits';
import { IconClose, IconLocation, IconSearch } from '@arco-design/web-react/icon';
import { downloadBlob, normalizeSearchText } from '@openviet-framework/workbench';
import { GisMap, editableDraft, gisPalette, readGeoJson, type GisSelection, type LocalFeature } from '@openviet-framework/workbench/gis/map';
import './hostedGis.css';

import {overview} from './Overview';
import {LayerDock} from './LayerDock';

export type LocalLayer = ReturnType<typeof readGeoJson> & {
  id: string; name: string; group?:string; visible: boolean; color: string; file: File;
  history?: EditHistory; changed?: boolean;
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

export default function HostedGis({active, onCloud, onFlycam, incoming, consumed}: {onFlycam?:()=>void; active: boolean; onCloud: () => void; incoming?:File; consumed?:()=>void}) {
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
  const [fit, setFit] = useState(0);
  const [fitLayer, setFitLayer] = useState(0);
  const [table, setTable] = useState(false);
  const [mode, setMode] = useState<DrawMode | null>(null);
  const [tool, setTool] = useState<MapTool>('select');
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
    if (mode) return;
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
    if (!active || mode || reading.current || !files.length) return;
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
    if(!active || mode || pending || reading.current || received.current===incoming)return;
    received.current=incoming;
    consumed?.();
    void open([incoming]);
  },[active,mode,pending,incoming,consumed]);

  const [dockOpen,setDockOpen]=useState(true);
  const [width,resize]=useState(304);
  const [terrain,setTerrain]=useState(true);
  const dirty = layers.some(row=>row.changed) || !!mode;
  useEffect(()=>{
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = true; };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);
  const [grid,setGrid]=useState(true);
  const clamp=(w:number)=>Math.max(252, Math.min(540, Math.round(w)));

  const editable = !!(layer?.visible && chosen && editableDraft(chosen.geometry));
  function create() {
    if (pending || mode || layers.length >= 20) {
      setNotice('Đóng bớt lớp trước khi tạo lớp mới.');
      return false;
    }
    const id = ++sequence.current;
    const name = 'Lớp ' + id + '.geojson';
    const file = new File([JSON.stringify(collection([]))], name, {type:'application/geo+json'});
    setLayers(current => [{id:String(id), name, file, visible:true, color:gisPalette[(id-1)%gisPalette.length],
      features:[], vertices:0, parts:0}, ...current]);
    activate(String(id));
    setNotice('');
    return true;
  }

  function start(kind: DrawMode) {
    if (pending || mode || (kind === 'edit' && !editable)) return;
    if (!layer && !create()) return;
    if (layer && !layer.visible) setLayers(layers.map(l => l === layer ? {...l, visible:true} : l));
    setTool('select');
    setNotice('');
    setMode(kind);
  }

  function change(action: 'undo' | 'redo' | NonNullable<LocalFeature['geometry']>) {
    if (!layer || pending || !active || !layer.visible) return;
    try {
      if (typeof action !== 'string' && !mode) return;
      const next = revise(layers, layer, chosen?.id, typeof action === 'string' ? action :
        applyGeometry(layer, mode!, action, chosen?.id));
      setLayers(next.layers);
      setSelected(next.featureId ? {layerId: layer.id, featureId: next.featureId} : null);
      setQuery('');
      setLimit(pageSize);
      setMode(null);
      setNotice('');
    } catch (e) {
      setNotice(e instanceof Error ? e.message : 'Không thể cập nhật lớp.');
    }
  }

  function download() {
    if (!layer || mode) return;
    if (!layer.changed) return downloadBlob(layer.file, layer.file.name);
    try {
      const data = new Blob([JSON.stringify(collection(layer.features))], {type:'application/geo+json'});
      downloadBlob(data, layer.name.replace(/\.(geojson|json)$/i, '') + '.edited.geojson');
    } catch {
      setNotice('Không thể xuất lớp có thuộc tính lồng nhau quá sâu.');
    }
  }

  const canUndo = !!(layer?.visible && layer.history?.past.length);
  const canRedo = !!(layer?.visible && layer.history?.future.length);
  useEffect(() => {
    if (!active) return;
    function shortcuts(e: KeyboardEvent) {
      if (e.defaultPrevented || e.isComposing || e.altKey || e.repeat ||
        (e.target instanceof Element && e.target.closest('input,select,textarea,[contenteditable=true],[role=dialog]'))) return;
      if (e.key === 'F6') {
        e.preventDefault();
        setTable(value => !value);
        return;
      }
      if (mode || pending || tool === 'distance' || tool === 'area' || !(e.metaKey || e.ctrlKey)) return;
      const key = e.key.toLowerCase();
      if (key !== 'z' && key !== 'y') return;
      const undo = key === 'z' && !e.shiftKey;
      if (!(undo ? canUndo : canRedo)) return;
      e.preventDefault();
      change(undo ? 'undo' : 'redo');
    }
    window.addEventListener('keydown', shortcuts);
    return () => window.removeEventListener('keydown', shortcuts);
  });

  return <section className="ov-local-gis" aria-label="OpenViệt GIS" data-over={over}
    onDragOver={e => {e.preventDefault(); setOver(!pending && !mode);}}
    onDragLeave={e => {if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver(false);}}
    onDrop={e => {e.preventDefault(); setOver(false); void open(Array.from(e.dataTransfer.files));}}>
    <input hidden type="file" multiple accept=".geojson,.json,application/geo+json" ref={picker} aria-label="Chọn tệp GeoJSON"
      onChange={e => {void open(Array.from(e.target.files ?? [])); e.target.value = '';}} />
    <GisToolbar dock={dockOpen} toggleDock={() => setDockOpen(!dockOpen)}
      open={() => picker.current?.click()} create={create} download={download} pending={pending}
      full={layers.length >= 20} hasLayer={!!layer} changed={!!layer?.changed} visible={!!layer?.visible}
      tool={tool} setTool={setTool} fit={() => setFit(n => n + 1)} fitLayer={() => setFitLayer(n => n + 1)}
      table={table} toggleTable={() => setTable(!table)} mode={mode} start={start}
      editable={editable} undo={canUndo} redo={canRedo} restore={change} />
    {notice && <div role="alert">{notice}</div>}
    <div className="ov-local-gis-body" style={{gridTemplateColumns:dockOpen?width+'px 4px minmax(0,1fr)':'minmax(0,1fr)'}}>
      <div hidden={!dockOpen} className="ld-host" inert={!!mode}>
        <LayerDock terrain={terrain} changeTerrain={setTerrain} layers={layers} layer={layer} pending={pending} open={()=>picker.current?.click()}
          onCloud={onCloud} onFlycam={onFlycam} close={()=>setDockOpen(false)} grid={grid} changeGrid={setGrid}
          apply={(next,id)=>{
            if (mode) return;
            const removed = layers.find(l => l.changed && !next.some(row => row.id === l.id));
            if (removed && !window.confirm('Đóng ' + removed.name + '? Mọi chỉnh sửa chưa tải xuống sẽ mất.')) return;
            setLayers(next);
            if ((id!==undefined && id!==layer?.id) || !next.length) activate(id ?? '');
            else if (layer && !next.find(l=>l.id===layer.id)?.visible) setSelected(null);
          }}>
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
        </LayerDock>
      </div>
      {dockOpen && <div className="ld-size" tabIndex={0} role="separator" aria-label="Chiều rộng quản lý lớp" aria-orientation="vertical"
        aria-valuemin={252} aria-valuemax={540} aria-valuenow={width}
        onPointerDown={e=>{e.preventDefault();e.currentTarget.setPointerCapture(e.pointerId)}}
        onPointerMove={e=>{if(e.currentTarget.hasPointerCapture(e.pointerId))resize(clamp(e.clientX-e.currentTarget.parentElement!.getBoundingClientRect().left))}}
        onDoubleClick={()=>resize(304)}
        onKeyDown={e=>{if(e.key==='ArrowLeft'||e.key==='ArrowRight'){e.preventDefault();resize(clamp(width+(e.key==='ArrowLeft'?-12:12)))}}}/>}
      <div className="ov-local-map">
        <GisMap background={terrain ? overview : undefined} layers={layers} topLayerFirst grid={{visible:grid,change:setGrid}} selected={selected}
          onSelect={choose} disabled={!active} editMode={mode} onApply={change}
          onCancel={() => {setMode(null); setNotice('');}}
          tool={tool} onToolChange={setTool} activeLayerId={layer?.id} fitLayerKey={fitLayer}
          fitKey={fit + ':' + layers.filter(l => l.visible).map(l => l.id).sort().join(',')} fitSelectionKey={zoom} />
        {table && <AttributeTable layers={layers} layer={layer} selected={selected} choose={choose}
          activate={activate} close={() => setTable(false)} disabled={!active || !!mode || pending} />}
      </div>
    </div>
  </section>;
}
