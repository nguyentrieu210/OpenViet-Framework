import { IconLocation, IconStorage, IconMenu, IconInfoCircle } from '@arco-design/web-react/icon';
import type { BusinessWorkspace } from '../WorkspaceDock';
import { MapPanel, LayersPanel, DetailsPanel, TablePanel } from './Panels';

export const tabs = [
  {id:'map',title:'Bản đồ',component:MapPanel,icon:IconLocation},
  {id:'layers',title:'Lớp dữ liệu',component:LayersPanel,icon:IconMenu,placement:{relativeTo:'map',direction:'left',size:256}},
  {id:'details',title:'Thuộc tính',component:DetailsPanel,icon:IconInfoCircle,placement:{relativeTo:'map',direction:'right',size:288}},
  {id:'table',title:'Bảng dữ liệu',component:TablePanel,icon:IconStorage,initiallyClosed:true},
] as const;
export const definition:BusinessWorkspace={id:'openviet_gis',title:'OpenViet GIS',panels:tabs};
