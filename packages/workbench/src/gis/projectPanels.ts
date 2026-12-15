import {IconLocation,IconStorage,IconBranch,IconInfoCircle,IconPalette,IconFolder,IconList,IconSettings} from '@arco-design/web-react/icon';
import type {DockviewApi} from 'dockview-react';
import type {BusinessWorkspace,WorkspacePanel} from '../WorkspaceDock';
import {SnapPanel} from './SnapPanel';
import {ComparePanel,TemporalPanel} from './ReviewPanels';
import {ProjectOptions} from './MapDocumentPanel';
import {DigitizingPanel} from './DigitizingPanel';
import {panelKey} from '../registries';
import {MapPanel, ObjectsPanel, LayersPanel, DetailsPanel, TablePanel} from './Panels';
import {BrowserPanel,Legend} from './LayerDock';
import type {Panel} from './projectModel';

// Placement is shared by first launch, layout reset and reopening a closed tool.
export const tabs = [
  {id:'map',title:'Bản đồ',component:MapPanel,icon:IconLocation},
  {id:'layers',title:'Lớp dữ liệu',component:LayersPanel,icon:IconBranch,tabEdge:'bottom',placement:{relativeTo:'map',direction:'left',size:300}},
  {id:'browser',title:'Trình duyệt',component:BrowserPanel,icon:IconFolder,tabEdge:'bottom',placement:{relativeTo:'layers',direction:'within'}},
  {id:'digitizing',title:'Số hóa nâng cao',component:DigitizingPanel,icon:IconLocation,placement:{relativeTo:'layers',direction:'below',size:176}},
  {id:'details',title:'Thuộc tính',component:DetailsPanel,icon:IconInfoCircle,placement:{relativeTo:'map',direction:'right',size:288}},
  {id:'legend',title:'Chú giải',component:Legend,icon:IconPalette,initiallyClosed:true,placement:{relativeTo:'layers',direction:'below',size:180}},
  {id:'table',title:'Bảng dữ liệu',component:TablePanel,icon:IconStorage,initiallyClosed:true,placement:{relativeTo:'map',direction:'below',size:246}},
  {id:'objects',title:'Đối tượng',component:ObjectsPanel,icon:IconList,initiallyClosed:true,placement:{relativeTo:'layers',direction:'within'}},
  {id:'project',title:'Cấu hình dự án',component:ProjectOptions,icon:IconSettings,initiallyClosed:true,placement:{relativeTo:'map',direction:'right',size:310}},
  {id:'snapping',title:'Thiết lập bắt dính',component:SnapPanel,icon:IconSettings,initiallyClosed:true,placement:{relativeTo:'map',direction:'right',size:300}},
  {id:'compare',title:'Bản đồ so sánh',component:ComparePanel,icon:IconLocation,initiallyClosed:true,placement:{relativeTo:'map',direction:'right',size:470}},
  {id:'temporal',title:'Bản đồ theo thời gian',component:TemporalPanel,icon:IconLocation,initiallyClosed:true,placement:{relativeTo:'map',direction:'right',size:470}},
] as const satisfies readonly WorkspacePanel[];
export const definition:BusinessWorkspace={id:'openviet_gis',title:'OpenViet GIS',panels:tabs,desktopSplit:true};
export const gisSurface=(org:string,project:string)=>'gis:desktop-3:'+org+':'+project;

export function showPanel(dock:DockviewApi|null|undefined,id:Panel,compact=false){
  if(!dock)return;
  const key=(p:string)=>panelKey(definition.id,p);
  const find=(p:string)=>dock.getPanel(key(p));
  const panel=find(id);
  if(panel){panel.api.setActive();return;}
  const item:WorkspacePanel=tabs.find(t=>t.id===id)!;
  let placement=item.placement;
  if(id==='snapping'&&find('details'))placement={relativeTo:'details',direction:'within'};
  else if(id==='details'&&find('snapping'))placement={relativeTo:'snapping',direction:'within'};
  else if(id==='compare'&&find('temporal'))placement={relativeTo:'temporal',direction:'within'};
  else if(id==='temporal'&&find('compare'))placement={relativeTo:'compare',direction:'within'};
  else if(id==='objects'&&!find('layers'))placement=find('browser')?{relativeTo:'browser',direction:'within'}:{relativeTo:'map',direction:'left',size:300};
  else if(id==='project'&&find('details'))placement={relativeTo:'details',direction:'within'};
  else if(id==='details'&&find('project'))placement={relativeTo:'project',direction:'within'};
  else if(id==='layers'&&find('browser'))placement={relativeTo:'browser',direction:'within'};
  else if(id==='digitizing'&&!find('layers')&&find('browser'))placement={relativeTo:'browser',direction:'below',size:176};
  else if((id==='layers'||id==='browser'&&!find('layers'))&&find('digitizing'))placement={relativeTo:'digitizing',direction:'above'};
  else if(id==='layers'&&find('legend'))placement={relativeTo:'legend',direction:'above',size:330};
  else if((id==='browser'||id==='legend')&&!find('layers'))placement={relativeTo:'map',direction:'left',size:264};
  else if(id==='map'){
    const left=['layers','browser','legend'].find(p=>find(p));
    if(find('table'))placement={relativeTo:'table',direction:'above'};
    else if(find('details'))placement={relativeTo:'details',direction:'left'};
    else if(left)placement={relativeTo:left,direction:'right'};
  }
  const anchor=placement&&find(placement.relativeTo);
  const direction=compact||window.innerWidth<=768?'within':placement?.direction??'within';
  const created=dock.addPanel({id:key(id),component:key(id),title:item.title,
    position:anchor?{referencePanel:anchor,direction}:undefined,
    initialHeight:direction==='above'||direction==='below'?placement?.size:undefined,
    initialWidth:direction==='left'||direction==='right'?placement?.size:undefined});
  if(item.tabEdge&&!compact)created.group.api.setHeaderPosition(item.tabEdge);
}
