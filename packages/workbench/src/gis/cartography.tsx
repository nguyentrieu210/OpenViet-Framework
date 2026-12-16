import type {ComponentType} from 'react';
import type {GisSelection,GisMapLayer} from './GisMap';
import type {MapView,MapSize,XY} from './mapGeometry';

export type Terrain='local'|'google-hybrid'|'google-satellite'|'off';
export type GlobeLayer=GisMapLayer & {color:string;visible:boolean};
export type GlobeProps={
  active:boolean; layers:GlobeLayer[]; selected:GisSelection|null; choose:(s:GisSelection|null)=>void;
  grid:boolean; focusKey:number; center:XY;
  toggleGrid?:()=>void;
  marked?:ReadonlySet<string>;
  pick?:(hits:GisSelection[],mode:'replace'|'add'|'remove')=>void;
  resume?:{current:{center:XY;zoom:number;spinning:boolean}|null};
};
export type Cartography={
  globe:ComponentType<GlobeProps>;
  background:ComponentType<{view:MapView;size:MapSize;bearing:number;source:Terrain;progress?:(value:string)=>void;failed:()=>void}>;
};
export function BasemapPicker({label='Bản đồ nền 2D',value,change}:{label?:string;value:Terrain;change:(v:Terrain)=>void}){
  return <select aria-label={label} title="Chọn Google để tải ảnh vùng đang xem từ Google."
    value={value} onChange={e=>change(e.target.value as Terrain)}>
    <option value="local">Sông và bờ biển</option>
    <option value="google-hybrid">Google Hybrid</option>
    <option value="google-satellite">Google Satellite</option>
    <option value="off">Không nền</option>
  </select>;
}
