import type { ReactNode } from 'react';
import {
  IconDownload, IconDragArrow, IconEdit, IconFolder, IconFullscreen, IconLocation, IconMenuUnfold,
  IconPlus, IconRedo, IconScan, IconStorage, IconUndo,
} from '@arco-design/web-react/icon';
import type {DrawMode, MapTool} from './localEdits';

type Props = {
  status:string; menu:ReactNode; exportProject:()=>void; tools:()=>void; cloud:()=>void;
  globe:boolean; switchMode:(value:boolean)=>void;
  dock: boolean; toggleDock: () => void; open: () => void; create: () => void; download: () => void;
  pending: boolean; full: boolean; hasLayer: boolean; changed: boolean; visible: boolean;
  tool: MapTool; setTool: (tool: MapTool) => void; fit: () => void; fitLayer: () => void;
  table: boolean; toggleTable: () => void; mode: DrawMode | null; start: (mode: DrawMode) => void;
  editable: boolean; undo: boolean; redo: boolean; restore: (change: 'undo' | 'redo') => void;
};

function Action({name, hint, pressed, disabled, run, children}: {
  name: string; hint?: string; pressed?: boolean; disabled?: boolean; run: () => void; children: ReactNode;
}) {
  return <button type="button" aria-label={name} title={hint ?? name} aria-pressed={pressed}
    disabled={disabled} onClick={run}>{children}</button>;
}

function Shape({path, filled = false}: {path: string; filled?: boolean}) {
  return <svg width="18" height="18" viewBox="0 0 20 20" aria-hidden>
    <path d={path} stroke="currentColor" strokeWidth="1.65" strokeLinejoin="round" strokeLinecap="round"
      fill={filled ? 'currentColor' : 'none'} fillOpacity=".2" />
  </svg>;
}

export function GisToolbar(p: Props) {
  const busy = !!p.mode || p.pending;
  const measuring = p.tool === 'distance' || p.tool === 'area';
  return <div className="ov-local-gis-tools" role="toolbar" aria-label="Công cụ bản đồ">
    <div role="group" aria-label="Dữ liệu">
      <Action name={p.dock ? 'Quản lý lớp' : 'Mở quản lý lớp'} pressed={p.dock} run={p.toggleDock}><IconMenuUnfold /></Action>
      <Action name="Mở dữ liệu" hint="GeoJSON, KML, GPX, CSV, Shapefile ZIP hoặc dự án .ovgis" run={p.open} disabled={busy}><IconFolder /> Mở</Action>
      <Action name="Tạo lớp mới" run={p.create} disabled={busy || p.full}><IconPlus /></Action>
    </div>
    {p.menu}
    <div role="group" aria-label="Chế độ bản đồ">
      <Action name="Bản đồ 2D" pressed={!p.globe} run={()=>p.switchMode(false)}>2D</Action>
      <Action name="Địa cầu" disabled={busy} pressed={p.globe} run={()=>p.switchMode(true)}>
        <Shape path="M10 2a8 8 0 1 1 0 16a8 8 0 1 1 0-16M2 10h16M10 2Q2 10 10 18Q18 10 10 2Z"/>Địa cầu
      </Action>
    </div>
    {!p.globe && <div role="group" aria-label="Điều hướng">
      <Action name="Di chuyển bản đồ" disabled={busy} pressed={!p.mode && p.tool==='pan'} run={()=>p.setTool('pan')}><IconDragArrow /></Action>
      <Action name="Chọn đối tượng" disabled={busy} pressed={!p.mode && p.tool==='select'} run={()=>p.setTool('select')}>
        <Shape path="M4 2L16 11H10L14 17L11 18L8 12L4 16Z" filled />
      </Action>
      <Action name="Chọn hình chữ nhật" hint="Quét trên lớp hiện tại · Shift để thêm, Alt để loại" disabled={busy||!p.visible}
        pressed={p.tool==='rect'} run={()=>p.setTool(p.tool==='rect'?'select':'rect')}>
        <Shape path="M3 7V4H6M9 4H11M14 4H17V7M17 10V12M17 14V16H14M11 16H9M6 16H3V14M3 12V10"/>
      </Action>
      <Action name="Chọn đa giác" hint="Khoanh trên lớp hiện tại · Enter để chọn" disabled={busy||!p.visible}
        pressed={p.tool==='poly'} run={()=>p.setTool(p.tool==='poly'?'select':'poly')}>
        <Shape path="M2 9L10 2L18 9L14 17H6ZM7 10L9 12L13 8"/>
      </Action>
      <Action name="Nhận diện tất cả lớp" disabled={busy||!p.hasLayer}
        pressed={p.tool==='identify'} run={()=>p.setTool(p.tool==='identify'?'select':'identify')}>
        <Shape path="M10 2a8 8 0 1 1 0 16a8 8 0 1 1 0-16M9 6h1M8 9h2v5M8 14h4"/>
      </Action>
      <Action name="Toàn bản đồ" run={p.fit} disabled={busy}><IconFullscreen /></Action>
      <Action name="Vừa lớp hiện tại" run={p.fitLayer} disabled={busy || !p.visible}><IconScan /></Action>
    </div>}
    <div role="group" aria-label="Tra cứu và đo">
      <Action name="Bảng thuộc tính" hint="Bảng thuộc tính (F6)" pressed={p.table} run={p.toggleTable}><IconStorage /></Action>
      {!p.globe && <><Action name="Đo khoảng cách" pressed={p.tool==='distance'} disabled={busy}
        run={()=>p.setTool(p.tool==='distance'?'select':'distance')}>
        <Shape path="M2 14L14 2L18 6L6 18ZM5 11L7 13M8 8L9 9M11 5L13 7" filled />
      </Action>
      <Action name="Đo diện tích" pressed={p.tool==='area'} disabled={busy} run={()=>p.setTool(p.tool==='area'?'select':'area')}>
        <Shape path="M2 8L12 2L18 8L15 17H4ZM4 13L13 4M7 16L16 7M12 16L16 12" filled />
      </Action>
      </>}
    </div>
    <div role="group" aria-label="Số hóa">
      {!p.globe && <Action name="Sửa đỉnh" hint={p.editable?'Sửa đỉnh':'Chọn một điểm, đường hoặc vùng đơn 2D không có lỗ để sửa'}
        pressed={p.mode==='edit'} disabled={busy || !p.editable} run={()=>p.start('edit')}><IconEdit /></Action>}
      <Action name="Hoàn tác" hint="Hoàn tác thay đổi lớp (Ctrl+Z)" disabled={busy || measuring || !p.undo} run={()=>p.restore('undo')}><IconUndo /></Action>
      <Action name="Làm lại" hint="Làm lại thay đổi lớp (Ctrl+Y)" disabled={busy || measuring || !p.redo} run={()=>p.restore('redo')}><IconRedo /></Action>
      {!p.globe && <><Action name="Vẽ điểm" pressed={p.mode==='Point'} disabled={busy} run={()=>p.start('Point')}><IconLocation /></Action>
      <Action name="Vẽ đường" pressed={p.mode==='LineString'} disabled={busy} run={()=>p.start('LineString')}>
        <Shape path="M3 15L8 6L13 12L17 4M2 14H4V16H2ZM7 5H9V7H7ZM12 11H14V13H12ZM16 3H18V5H16Z" />
      </Action>
      <Action name="Vẽ vùng" pressed={p.mode==='Polygon'} disabled={busy} run={()=>p.start('Polygon')}>
        <Shape path="M3 14L6 3L17 6L15 17ZM2 13H4V15H2ZM5 2H7V4H5ZM16 5H18V7H16ZM14 16H16V18H14Z" filled />
      </Action>
      </>}
    </div>
    <div role="group" aria-label="Xuất dữ liệu">
      <Action name="Công cụ và plugin" run={p.tools}>Công cụ</Action>
      <Action name="Xuất dự án" run={p.exportProject} disabled={busy||!p.hasLayer}><IconDownload /> Dự án</Action>
      <Action name="Tải GeoJSON" hint={p.changed?'Tải GeoJSON đã chỉnh sửa':'Tải GeoJSON gốc'} run={p.download}
        disabled={!p.hasLayer || busy}><IconDownload /> Tải GeoJSON{p.changed?' *':''}</Action>
    </div>
    <span role="status"><Action name="Dự án Cloud" hint="Mở hoặc lưu dự án trên Cloud (Ctrl+S)" run={p.cloud} disabled={busy}>
      <Shape path="M6 15a4 4 0 0 1-1-8 5 5 0 0 1 10 1 3.5 3.5 0 0 1 0 7Z"/>
      {p.pending?'Đang đọc tệp…':p.status}
    </Action></span>
  </div>;
}
