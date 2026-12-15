import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { KeyboardEvent, PointerEvent } from 'react';
import type { GisGeometry } from './api';
import {
  editableDraft, finishDraft, fitShapes, fromScreen, isPosition, niceStep, pan, project,
  readShape, scaleBar, toScreen, unproject, zoomAt,
  type DrawKind, type MapSize, type MapView, type Shape, type XY,
} from './mapGeometry';
import { areaText, distanceText, measurePath } from './mapMeasure';
import './gisMap.css';

export type { GisGeometry } from './api';
export type GisEditMode = DrawKind | 'edit' | null;
export type GisSelection = { layerId: string; featureId: string };
export type GisMapLayer = {
  id: string;
  name: string;
  color?: string;
  visible?: boolean;
  features: { id: string; geometry: GisGeometry | null }[];
};
type MapTool = 'select' | 'pan' | 'distance' | 'area';
export interface GisMapProps {
  layers: GisMapLayer[];
  selected?: GisSelection | null;
  onSelect: (target: GisSelection | null) => void;
  editMode?: GisEditMode;
  onCancel?: () => void;
  onApply?: (geometry: GisGeometry) => void;
  fitKey?: string | number;
  fitSelectionKey?: number;
  fitLayerKey?: number;
  activeLayerId?: string;
  tool?: MapTool;
  onToolChange?: (tool: MapTool) => void;
  grid?: {visible:boolean; change:(visible:boolean)=>void};
  background?: (view: MapView, size: MapSize) => React.ReactNode;
  topLayerFirst?: boolean;
  disabled?: boolean;
}

type Drag = {
  id: number;
  start: XY;
  view: MapView;
  target: GisSelection | null;
  index: number;
  moved: boolean;
  before: XY[];
};

export const gisPalette = ['#1264c0', '#087e71', '#b56313', '#8154be', '#ca4360'];
const kindNames = { Point: 'Điểm', LineString: 'Đường', Polygon: 'Vùng' };
const equal = (a?: GisSelection | null, b?: GisSelection | null) =>
  a?.layerId === b?.layerId && a?.featureId === b?.featureId;

function pathData(path: XY[], project: (xy: XY) => XY) {
  return path.map((xy, i) => {
    const [x, y] = project(xy);
    return (i ? 'L' : 'M') + x.toFixed(2) + ' ' + y.toFixed(2);
  }).join('');
}

function MapGrid({ view, size }: { view: MapView; size: MapSize }) {
  const [west, north] = fromScreen([0, 0], view, size);
  const [east, south] = fromScreen([size.width, size.height], view, size);
  const dx = niceStep((east - west) * 162 / size.width);
  const dy = niceStep((north - south) * 144 / size.height);
  const grid = [];
  const format = (value: number, step: number) =>
    Number(value.toFixed(Math.max(0, -Math.floor(Math.log10(step))))).toString() + '°';
  for (let n = Math.ceil(Math.max(west, -180) / dx); n * dx <= Math.min(east, 180); n++) {
    const x = toScreen([n * dx, 0], view, size)[0];
    grid.push(<g key={'x' + n}><line x1={x} y1="0" x2={x} y2={size.height} />
      <text x={x + 5} y={15}>{format(n * dx, dx)}</text></g>);
  }
  for (let n = Math.ceil(Math.max(south, -85) / dy); n * dy <= Math.min(north, 85); n++) {
    const y = toScreen([0, n * dy], view, size)[1];
    grid.push(<g key={'y' + n}><line x1="0" y1={y} x2={size.width} y2={y} />
      {y > 36 && <text x={7} y={y - 5}>{format(n * dy, dy)}</text>}</g>);
  }
  return <g className="ovg-map-grid" aria-hidden>{grid}</g>;
}

function FeatureShape({ shape, color, active, project }: {
  shape: Shape; color: string; active: boolean; project: (xy: XY) => XY;
}) {
  const stroke = active ? '#e6670a' : color;
  return <>
    {shape.polygons.map((rings, i) => {
      const d = rings.map(ring => pathData(ring, project) + 'Z').join('');
      return <path key={i} d={d} fillRule="evenodd" stroke={stroke} strokeWidth={active ? 3.5 : 1.75}
        fill={stroke} fillOpacity={active ? .29 : .16} />;
    })}
    {shape.lines.map((line, i) => {
      const d = pathData(line, project);
      return <g key={i} fill="none">
        <path d={d} stroke="transparent" strokeWidth="14" />
        <path d={d} stroke="white" strokeOpacity={.85} strokeWidth={active ? 7 : 5} />
        <path d={d} stroke={stroke} strokeWidth={active ? 4.5 : 2.5} />
      </g>;
    })}
    {shape.points.map((point, i) => {
      const [cx, cy] = project(point);
      return <g key={i}>
        <circle cx={cx} cy={cy} r={active ? 14 : 10} fill={stroke} fillOpacity={active ? .25 : .13} />
        <circle cx={cx} cy={cy} r={active ? 7 : 5} stroke="white" strokeWidth={2} fill={stroke} />
      </g>;
    })}
  </>;
}

function positionOf(svg: SVGSVGElement, event: { clientX: number; clientY: number }): XY {
  const rect = svg.getBoundingClientRect();
  return [event.clientX - rect.left, event.clientY - rect.top];
}

function replacePoint(path: XY[], index: number, point: XY): XY[] {
  return path.map((p, i) => i === index ? point : p);
}

function CoordinateInput({ initial, drawing, replacing, onAccept, onClose }: {
  initial: XY;
  drawing: boolean;
  replacing: boolean;
  onAccept: (p: XY, draw: boolean) => void;
  onClose: () => void;
}) {
  const [lon, setLon] = useState(initial[0].toFixed(7));
  const [lat, setLat] = useState(initial[1].toFixed(7));
  const decimal = (text: string) => /^[+-]?(?:\d+[.,]?\d*|[.,]\d+)$/.test(text.trim())
    ? Number(text.trim().replace(',', '.')) : NaN;
  const value: XY = [decimal(lon), decimal(lat)];
  const valid = isPosition(value);
  return <div className="ovg-map-locate" role="group" aria-label="Tọa độ WGS 84"
    onKeyDown={event => {
      if (event.key === 'Escape') onClose();
      else if (event.key === 'Enter' && event.target instanceof HTMLInputElement) {
        if (valid) onAccept(value, false);
      } else return;
      event.preventDefault();
      event.stopPropagation();
    }}>
    <strong>WGS 84 · Độ thập phân</strong>
    <label>Kinh độ<input value={lon} inputMode="decimal" autoFocus onFocus={e => e.target.select()} onChange={e => setLon(e.target.value)} /></label>
    <label>Vĩ độ<input value={lat} inputMode="decimal" onFocus={e => e.target.select()} onChange={e => setLat(e.target.value)} /></label>
    {!valid && <span role="status">Kiểm tra kinh độ ±180° và vĩ độ ±85,0511°.</span>}
    <div>
      <button type="button" onClick={onClose}>Đóng</button>
      <button type="button" disabled={!valid} onClick={() => onAccept(value, false)}>Đến</button>
      {drawing && <button type="button" disabled={!valid} onClick={() => onAccept(value, true)}>{replacing ? 'Đổi đỉnh' : 'Dùng điểm'}</button>}
    </div>
  </div>;
}

export function GisMap({
  layers, selected, onSelect, editMode, onApply, onCancel, fitKey, fitSelectionKey, disabled, grid, topLayerFirst,
  tool, onToolChange, fitLayerKey, activeLayerId, background,
}: GisMapProps) {
  const canvas = useRef<SVGSVGElement>(null);
  const drag = useRef<Drag | null>(null);
  const [size, setSize] = useState<MapSize>({ width: 640, height: 400 });
  const [manualView, setManualView] = useState<MapView | null>(null);
  const [cursor, setCursor] = useState<XY | null>(null);
  const [vertices, setVertices] = useState<XY[]>([]);
  const [undo, setUndo] = useState<XY[][]>([]);
  const [focusIndex, setFocusIndex] = useState(-1);
  const [moving, setMoving] = useState(false);
  const [localGrid,setLocalGrid]=useState(true);
  const showGrid=grid?.visible ?? localGrid;
  const setShowGrid=grid?.change ?? setLocalGrid;
  const [locating, setLocating] = useState(false);
  const { features, skipped } = useMemo(() => {
    let skipped = 0;
    const features = (topLayerFirst ? layers.slice().reverse() : layers).flatMap((layer, i) => {
      if (layer.visible === false) return [];
      const color = layer.color && /^#[0-9a-f]{6}$/i.test(layer.color) ? layer.color : gisPalette[i % gisPalette.length];
      return layer.features.flatMap(feature => {
        const shape = readShape(feature.geometry);
        if (!shape) { skipped++; return []; }
        return [{ ref: { layerId: layer.id, featureId: feature.id }, shape, color, label: layer.name, geometry: feature.geometry }];
      });
    });
    // Paint fills before strokes and symbols so a survey point inside a
    // parcel remains reachable even when the API returns its layer first.
    const order = (shape: Shape) => shape.points.length ? 2 : shape.lines.length ? 1 : 0;
    if (!topLayerFirst) features.sort((a, b) => order(a.shape) - order(b.shape));
    return { features, skipped };
  }, [layers,topLayerFirst]);
  const chosen = features.find(f => equal(f.ref, selected));
  const fitted = useMemo(() => fitShapes(features.map(f => f.shape), size), [features, size]);
  const view = manualView ?? fitted;
  const backdrop = background?.(view, size);
  const center: XY = [size.width / 2, size.height / 2];
  const area = scaleBar(view);
  const pointer = cursor ? fromScreen(cursor, view, size) : unproject(view.center);
  const editing = editMode === 'edit';
  const source = useMemo(() => editing && chosen ? editableDraft(chosen.geometry) : null,
    [editing, chosen]);
  const measuring = !editMode && (tool === 'distance' || tool === 'area');
  const panOnly = !editMode && tool === 'pan';
  const kind = measuring ? (tool === 'area' ? 'Polygon' : 'LineString')
    : editMode === 'edit' ? source?.kind : editMode;
  const drawing = !!editMode || measuring;
  const measurement = useMemo(() => measuring ? measurePath(vertices, tool === 'area') : null, [measuring, vertices, tool]);
  const complete = useMemo(() => kind ? finishDraft({ kind, vertices }) : null, [kind, vertices]);
  const chosenId = editing ? JSON.stringify([selected?.layerId, selected?.featureId]) : '';
  const latest = useRef({ size, view, chosen, source });
  useLayoutEffect(() => { latest.current = { size, view, chosen, source }; });

  useLayoutEffect(() => {
    const svg = canvas.current!;
    const observer = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect;
      if (width && height) setSize({ width, height });
    });
    observer.observe(svg);
    return () => observer.disconnect();
  }, []);

  useLayoutEffect(() => {
    // A slower sibling layer can finish while the user is entering coordinates.
    if (editMode || locating || moving) return;
    setManualView(null);
    setCursor(null);
  }, [fitKey]);

  useLayoutEffect(() => {
    if (!fitLayerKey || !activeLayerId) return;
    const shapes = features.filter(f => f.ref.layerId === activeLayerId).map(f => f.shape);
    if (shapes.length) {
      setManualView(fitShapes(shapes, latest.current.size));
      setCursor(null);
    }
  }, [fitLayerKey]);

  useLayoutEffect(() => {
    if (!fitSelectionKey || !latest.current.chosen) return;
    setManualView(fitShapes([latest.current.chosen.shape], latest.current.size));
  }, [fitSelectionKey]);

  useLayoutEffect(() => {
    if (drawing) setManualView(latest.current.view);
    setVertices(latest.current.source?.vertices ?? []);
    setUndo([]);
    setFocusIndex(-1);
    setLocating(false);
    drag.current = null;
    setMoving(false);
    // fitKey changes when background layers finish loading. Do not reset
    // an in-progress edit or its undo history on a viewport refit.
  }, [editMode, chosenId, editMode ? undefined : tool]);

  useEffect(() => {
    const svg = canvas.current!;
    const wheel = (event: WheelEvent) => {
      event.preventDefault();
      if (drag.current || event.deltaY === 0) return;
      const p = positionOf(svg, event);
      const { view: baseline, size: frame } = latest.current;
      setManualView(prev => zoomAt(prev ?? baseline, frame, p, Math.exp(Math.max(-.55, Math.min(.55, event.deltaY * .003)))));
      setCursor(p);
    };
    svg.addEventListener('wheel', wheel, { passive: false });
    return () => svg.removeEventListener('wheel', wheel);
  }, []);

  function commit(next: XY[], before = vertices) {
    setUndo(stack => [...stack.slice(-49), before]);
    setVertices(next);
    setFocusIndex(-1);
  }
  function undoStep() {
    if (disabled || !undo.length) return;
    setVertices(undo[undo.length - 1]);
    setUndo(undo.slice(0, -1));
    setFocusIndex(-1);
  }
  function addVertex(p: XY) {
    if (!kind || disabled || !isPosition(p)) return;
    if (kind === 'Point') commit([p]);
    else if (focusIndex >= 0) commit([...vertices.slice(0, focusIndex + 1), p, ...vertices.slice(focusIndex + 1)]);
    else commit([...vertices, p]);
  }
  function deleteVertex() {
    if (disabled || focusIndex < 0) return;
    commit(vertices.filter((_, i) => i !== focusIndex));
  }
  function stopTool() {
    setVertices([]);
    setUndo([]);
    setFocusIndex(-1);
    onToolChange?.('select');
    closeLocator();
  }
  function closeLocator() {
    setLocating(false);
    canvas.current?.focus({ preventScroll: true });
  }
  function onDown(event: PointerEvent<SVGSVGElement>) {
    if (!event.isPrimary || event.button !== 0 || drag.current) return;
    setLocating(false);
    const svg = event.currentTarget;
    svg.focus({ preventScroll: true });
    const hit = (event.target as Element).closest('[data-feature-id]') as SVGGElement | null;
    const handle = (event.target as Element).getAttribute('data-vertex-index');
    drag.current = {
      id: event.pointerId, view, start: positionOf(svg, event), before: vertices, moved: false,
      target: hit ? { layerId: hit.dataset.layerId!, featureId: hit.dataset.featureId! } : null,
      index: handle !== null && !disabled ? Number(handle) : -1,
    };
    svg.setPointerCapture(event.pointerId);
  }
  function onMove(event: PointerEvent<SVGSVGElement>) {
    const p = positionOf(event.currentTarget, event);
    setCursor(p);
    const current = drag.current;
    if (!current || event.pointerId !== current.id) return;
    const dx = p[0] - current.start[0], dy = p[1] - current.start[1];
    if (!current.moved && Math.hypot(dx, dy) < 3) return;
    current.moved = true;
    if (current.index < 0) {
      setMoving(true);
      setManualView(pan(current.view, dx, dy));
    } else if (!disabled) {
      const point = fromScreen(p, current.view, size);
      if (isPosition(point)) setVertices(replacePoint(current.before, current.index, point));
    }
  }
  function onEnd(event: PointerEvent<SVGSVGElement>) {
    const current = drag.current;
    if (!current || event.pointerId !== current.id) return;
    drag.current = null;
    setMoving(false);
    if (event.type !== 'pointerup' || disabled) {
      if (current.index >= 0) setVertices(current.before);
      return;
    }
    if (current.index >= 0) {
      if (current.moved) {
        const point = fromScreen(positionOf(event.currentTarget, event), current.view, size);
        if (isPosition(point)) commit(replacePoint(current.before, current.index, point), current.before);
        else setVertices(current.before);
      } else {
        setFocusIndex(focusIndex === current.index ? -1 : current.index);
      }
    } else if (!current.moved) {
      if (drawing) addVertex(fromScreen(current.start, view, size));
      else if (!panOnly) onSelect(current.target);
    }
  }
  function onKey(event: KeyboardEvent<SVGSVGElement>) {
    const step = event.shiftKey ? 128 : 32;
    const arrows: Record<string, XY> = { ArrowUp: [0, step], ArrowDown: [0, -step], ArrowLeft: [step, 0], ArrowRight: [-step, 0] };
    if (Object.hasOwn(arrows, event.key)) {
      const [dx, dy] = arrows[event.key];
      setManualView(pan(view, dx, dy));
      setCursor(null);
    } else if (event.key === '+' || event.key === '=') setManualView(zoomAt(view, size, center, .5));
    else if (event.key === '-') setManualView(zoomAt(view, size, center, 2));
    else if (event.key === 'Home') setManualView(null);
    else if (event.key === 'Escape' && !disabled) {
      if (editMode) onCancel?.();
      else if (measuring || panOnly) stopTool();
      else onSelect(null);
    }
    else if (event.key === 'Enter' && drawing) {
      const position = unproject(view.center);
      if (focusIndex >= 0 && !disabled && isPosition(position)) commit(replacePoint(vertices, focusIndex, position));
      else addVertex(position);
    }
    else if ((event.key === 'PageUp' || event.key === 'PageDown') && !disabled && !panOnly) {
      const count = drawing ? vertices.length : features.length;
      if (!count) return;
      const index = drawing ? focusIndex : features.findIndex(f => equal(f.ref, selected));
      const next = event.key === 'PageDown' ? (index + 1) % count : index <= 0 ? count - 1 : index - 1;
      if (drawing) setFocusIndex(next);
      else onSelect(features[next].ref);
    }
    else if (event.key === 'Delete' && drawing) deleteVertex();
    else if (drawing && (event.key === 'Backspace' || ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'z'))) undoStep();
    else return;
    event.preventDefault();
    event.stopPropagation();
  }

  const base = useMemo(() => {
    const project = (point: XY) => toScreen(point, view, size);
    return features.map(f => {
      const active = equal(selected, f.ref);
      if (editing && active && kind) return null;
      return <g key={JSON.stringify(f.ref)} data-feature-id={f.ref.featureId} data-layer-id={f.ref.layerId}
        className="ovg-map-feature">
        <title>{f.label} · {f.ref.featureId}</title>
        <FeatureShape shape={f.shape} project={project} active={active} color={f.color} />
      </g>;
    });
  }, [view, size, features, selected, editing, kind]);
  const draftPath = useMemo(() => pathData(vertices, p => toScreen(p, view, size)), [vertices, view, size]);
  return <div className="ovg-map" data-tool={tool} data-drawing={drawing} data-moving={moving}>
    <svg className="ovg-map-canvas" ref={canvas} data-testid="gis-map-canvas" tabIndex={0}
      aria-label="Bản đồ. Mũi tên để di chuyển, cộng trừ để thu phóng, Page Up và Page Down chọn đối tượng hoặc đỉnh. Enter thêm hoặc dời đỉnh đến tâm."
      onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onEnd}
      onPointerCancel={onEnd} onLostPointerCapture={onEnd} onPointerLeave={() => setCursor(null)} onKeyDown={onKey}>
      {backdrop}
      {showGrid && <MapGrid view={view} size={size} />}
      {base}
      {measurement && vertices.length > 0 && cursor && isPosition(pointer) && !moving && focusIndex < 0 &&
        <path className="ovg-map-guide" d={pathData([vertices[vertices.length - 1], pointer,
          ...(tool === 'area' && vertices.length > 1 ? [vertices[0]] : [])], p => toScreen(p, view, size))} />}
      {kind && <g className="ovg-map-draft">
        {vertices.length > 1 && <path d={draftPath + (kind === 'Polygon' ? 'Z' : '')}
          fill={kind === 'Polygon' ? '#f47e24' : 'none'} fillOpacity=".18" stroke="#c8510e" strokeWidth="2.5" />}
        {vertices.map((point, index) => {
          const [cx, cy] = toScreen(point, view, size);
          return <circle key={index} data-vertex-index={index} cx={cx} cy={cy} r={focusIndex === index ? 7 : 5}
            stroke="#bf4f09" strokeWidth={2} fill={focusIndex === index ? '#ffbd64' : '#fff'} />;
        })}
        <path className="ovg-map-cross" d={`M${center[0] - 9} ${center[1]}h18M${center[0]} ${center[1] - 9}v18`} />
      </g>}
    </svg>
    <div className="ovg-map-tools" role="group" aria-label="Điều khiển bản đồ">
      <button type="button" title="Phóng to" aria-label="Phóng to" onClick={() => setManualView(zoomAt(view, size, center, .5))}>+</button>
      <button type="button" title="Thu nhỏ" aria-label="Thu nhỏ" onClick={() => setManualView(zoomAt(view, size, center, 2))}>−</button>
      <button type="button" title="Vừa bản đồ" aria-label="Vừa bản đồ" onClick={() => setManualView(null)}>
        <svg viewBox="0 0 20 20" aria-hidden><path d="M3 8V3h5m4 0h5v5M3 12v5h5m4 0h5v-5"/></svg>
      </button>
      <button type="button" title="Đến đối tượng" aria-label="Đến đối tượng" disabled={!chosen}
        onClick={() => chosen && setManualView(fitShapes([chosen.shape], size))}>
        <svg viewBox="0 0 20 20" aria-hidden><circle cx="10" cy="10" r="6"/><path d="M10 1v5m0 8v5M1 10h5m8 0h5"/><circle cx="10" cy="10" r="1"/></svg>
      </button>
      <button type="button" title="Lưới tọa độ" aria-label="Lưới tọa độ" aria-pressed={showGrid} onClick={() => setShowGrid(!showGrid)}>
        <svg viewBox="0 0 20 20" aria-hidden><path d="M6 2v16m8-16v16M2 6h16M2 14h16"/></svg>
      </button>
      <button type="button" title="Nhập tọa độ" aria-label="Nhập tọa độ" aria-expanded={locating} onClick={() => setLocating(!locating)}>
        <svg viewBox="0 0 20 20" aria-hidden><path d="M16 8c0 4-6 10-6 10S4 12 4 8a6 6 0 1 1 12 0Z"/><circle cx="10" cy="8" r="2"/></svg>
      </button>
    </div>
    {locating && <CoordinateInput initial={vertices[focusIndex] ?? unproject(view.center)} drawing={!!kind && !disabled} replacing={focusIndex >= 0}
      onClose={closeLocator} onAccept={(p, draw) => {
        if (draw && focusIndex >= 0) commit(replacePoint(vertices, focusIndex, p));
        else if (draw) addVertex(p);
        setManualView({ center: project(p), resolution: Math.min(view.resolution, 1) });
        setCursor(null);
        closeLocator();
      }} />}
    <div className="ovg-map-north" aria-hidden>N<svg viewBox="0 0 18 24"><path d="M9 1 17 22 9 17 1 22Z" fill="currentColor"/><path d="M9 5V16L3 20Z" fill="white"/></svg></div>
    {!features.length && !drawing && !backdrop && <div className="ovg-map-empty">Chưa có hình học hiển thị</div>}
    {measurement && <div className="ovg-map-editor ovg-map-measure" role="group" aria-label="Đo trên bản đồ">
      <span aria-live="polite" data-testid="gis-measurement" title="Ước tính trên mặt cầu, bỏ qua độ cao">
        <strong>{tool === 'area' ? 'Diện tích' : 'Khoảng cách'}</strong>
        {vertices.length < (tool === 'area' ? 3 : 2)
          ? 'Chọn thêm ' + ((tool === 'area' ? 3 : 2) - vertices.length) + ' điểm'
          : tool === 'area' ? complete
            ? '≈ ' + areaText(measurement.squareMetres) + ' · Chu vi ≈ ' + distanceText(measurement.metres)
            : 'Kiểm tra lại các đỉnh của vùng'
          : '≈ ' + distanceText(measurement.metres)}
      </span>
      <button type="button" disabled={disabled || !undo.length} onClick={undoStep} title="Ctrl+Z">Hoàn tác</button>
      <button type="button" disabled={disabled || !vertices.length} onClick={() => commit([])}>Đo lại</button>
      <button type="button" disabled={disabled} onClick={stopTool} title="Esc">Kết thúc</button>
    </div>}
    {editMode && <div className="ovg-map-editor" role="group" aria-label="Chỉnh sửa hình học">
      <span aria-live="polite">{kind
        ? <><strong>{kindNames[kind]} · {vertices.length} đỉnh</strong> {kind === 'Point' ? 'Chọn vị trí' : focusIndex >= 0 ? 'Chèn sau đỉnh đã chọn' : 'Nhấn để thêm, kéo để dời đỉnh'}</>
        : 'Chỉ sửa trực tiếp điểm, đường và vùng đơn 2D không có lỗ.'}</span>
      {kind && <button type="button" disabled={disabled || !undo.length} onClick={undoStep}>Hoàn tác</button>}
      {focusIndex >= 0 && <button type="button" disabled={disabled} onClick={deleteVertex}>Xóa đỉnh</button>}
      <button type="button" disabled={disabled} onClick={onCancel}>Hủy</button>
      {kind && <button type="button" className="ovg-map-primary" disabled={disabled || !complete || !onApply}
        onClick={() => complete && onApply?.(complete)}>Áp dụng</button>}
    </div>}
    <div className="ovg-map-status">
      <span className="ovg-map-scale" style={{ width: area.pixels }}>{area.text}</span>
      {backdrop && <span>Nền tổng quan · Natural Earth</span>}
      {skipped > 0 && <span role="status">{skipped} không hiển thị</span>}
      <span className="ovg-map-position">{isPosition(pointer) ? pointer.map(v => v.toFixed(6)).join(', ') : '—'}</span>
      <span>WGS 84</span>
    </div>
  </div>;
}
