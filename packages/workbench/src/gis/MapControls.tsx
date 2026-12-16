import {useMapCommands,type GisAction} from './commands';
import type {ReactNode} from 'react';
import {IconDragArrow,IconFullscreen,IconScan,IconStorage} from '@arco-design/web-react/icon';
import {ToolIcon,type Glyph} from './ToolIcon';
import type {MapTool} from './GisMap';
import './controls.css';

export function MapAction({command,name, hint, pressed, disabled, run, children}: {
  command?:string; name: string; hint?: string; pressed?: boolean; disabled?: boolean; run: () => void; children: ReactNode;
}) {
  return <button type="button" data-command={command} aria-label={name} title={hint ?? name} aria-pressed={pressed}
    disabled={disabled} onClick={run}>{children}</button>;
}

export function MapShape({path, filled = false}: {path: string; filled?: boolean}) {
  return <svg width="18" height="18" viewBox="0 0 20 20" aria-hidden>
    <path d={path} stroke="currentColor" strokeWidth="1.65" strokeLinejoin="round" strokeLinecap="round"
      fill={filled ? 'currentColor' : 'none'} fillOpacity=".2" />
  </svg>;
}

type Props = {
  desktop?:boolean;
  tool:MapTool;setTool:(tool:MapTool)=>void;fit:()=>void;fitLayer:()=>void;
  globe?:boolean;mode?:unknown;hasLayer:boolean;visible:boolean;
  table?:boolean;tableHint?:string;toggleTable:()=>void;busy:boolean;
};
type DesktopTool=GisAction & {glyph:Glyph;pressed?:boolean;hint?:string};
export const measureTools=[
  {id:'measure_distance',title:'Đo khoảng cách',glyph:'distance'},
  {id:'measure_area',title:'Đo diện tích',glyph:'area'},
] as const;
function DesktopMapTools(p:Props){
  const {busy}=p;
  const tool=(title:string,glyph:Glyph,mode:MapTool,id:string,off=false,hint=title):DesktopTool=>({
    id:'map.'+id,title,glyph,hint,pressed:!busy&&p.tool===mode,off:busy||off,
    run:()=>p.setTool(p.tool===mode?'select':mode),
  });
  const groups:Record<string,DesktopTool[]>={
    'Điều hướng':[
      tool('Di chuyển bản đồ','pan','pan','navigation'),
      tool('Phóng theo khung','box','zoomBox','zoom_box',false,'Kéo khung để phóng hoặc nhấn vào vị trí muốn phóng'),
      {id:'map.zoom_extent',title:'Toàn bản đồ',glyph:'fit',run:p.fit,off:busy},
      {id:'map.zoom_layer',title:'Vừa lớp hiện tại',glyph:'layerFit',run:p.fitLayer,off:busy||!p.visible},
    ],
    'Chọn và nhận diện':[
      tool('Chọn đối tượng','select','select','select'),
      tool('Chọn hình chữ nhật','rect','rect','rect',!p.visible,'Quét chọn · Shift thêm, Alt loại'),
      tool('Chọn đa giác','poly','poly','poly',!p.visible,'Khoanh vùng · Enter để chọn'),
      tool('Nhận diện tất cả lớp','identify','identify','identify',!p.hasLayer),
    ],
    'Đo':measureTools.map(({title,glyph,id})=>tool(title,glyph,glyph,id)),
  };
  const keys=useMapCommands('gis.tools',Object.values(groups).flat());
  return <>{Object.entries(groups).map(([label,actions])=>
    <div key={label} role="group" aria-label={label}>
      {actions.map(({id,title,hint,pressed,off,run,glyph})=>
        <MapAction key={id} command={'gis:'+id} name={title} hint={keys?.[id]?(hint??title)+' · '+keys[id]:hint} pressed={pressed} disabled={off}
          run={run}><ToolIcon name={glyph}/></MapAction>)}
    </div>)}</>;
}
export function MapControls(p:Props){
  const busy=p.busy;
  if(p.desktop)return <DesktopMapTools {...p}/>;
  return <>
    {!p.globe && <div role="group" aria-label="Điều hướng">
      <MapAction name="Di chuyển bản đồ" disabled={busy} pressed={!p.mode && p.tool==='pan'} run={()=>p.setTool('pan')}><IconDragArrow /></MapAction>
      <MapAction name="Chọn đối tượng" disabled={busy} pressed={!p.mode && p.tool==='select'} run={()=>p.setTool('select')}>
        <MapShape path="M4 2L16 11H10L14 17L11 18L8 12L4 16Z" filled />
      </MapAction>
      <MapAction name="Chọn hình chữ nhật" hint="Quét trên lớp hiện tại · Shift để thêm, Alt để loại" disabled={busy||!p.visible}
        pressed={p.tool==='rect'} run={()=>p.setTool(p.tool==='rect'?'select':'rect')}>
        <MapShape path="M3 7V4H6M9 4H11M14 4H17V7M17 10V12M17 14V16H14M11 16H9M6 16H3V14M3 12V10"/>
      </MapAction>
      <MapAction name="Chọn đa giác" hint="Khoanh trên lớp hiện tại · Enter để chọn" disabled={busy||!p.visible}
        pressed={p.tool==='poly'} run={()=>p.setTool(p.tool==='poly'?'select':'poly')}>
        <MapShape path="M2 9L10 2L18 9L14 17H6ZM7 10L9 12L13 8"/>
      </MapAction>
      <MapAction name="Nhận diện tất cả lớp" disabled={busy||!p.hasLayer}
        pressed={p.tool==='identify'} run={()=>p.setTool(p.tool==='identify'?'select':'identify')}>
        <MapShape path="M10 2a8 8 0 1 1 0 16a8 8 0 1 1 0-16M9 6h1M8 9h2v5M8 14h4"/>
      </MapAction>
      <MapAction name="Toàn bản đồ" run={p.fit} disabled={busy}><IconFullscreen /></MapAction>
      <MapAction name="Vừa lớp hiện tại" run={p.fitLayer} disabled={busy || !p.visible}><IconScan /></MapAction>
    </div>}
    <div role="group" aria-label="Tra cứu và đo">
      <MapAction name="Bảng thuộc tính" hint={p.tableHint} pressed={p.table} run={p.toggleTable}><IconStorage /></MapAction>
      {!p.globe && <><MapAction name="Đo khoảng cách" pressed={p.tool==='distance'} disabled={busy}
        run={()=>p.setTool(p.tool==='distance'?'select':'distance')}>
        <MapShape path="M2 14L14 2L18 6L6 18ZM5 11L7 13M8 8L9 9M11 5L13 7" filled />
      </MapAction>
      <MapAction name="Đo diện tích" pressed={p.tool==='area'} disabled={busy} run={()=>p.setTool(p.tool==='area'?'select':'area')}>
        <MapShape path="M2 8L12 2L18 8L15 17H4ZM4 13L13 4M7 16L16 7M12 16L16 12" filled />
      </MapAction>
      </>}
    </div>
  </>;
}
