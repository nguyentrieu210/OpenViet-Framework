import {IconLocation,IconStorage,IconBranch,IconInfoCircle,IconPalette,IconFolder,IconList,IconSettings} from '@arco-design/web-react/icon';
import type {DockviewApi} from 'dockview-react';
import type {BusinessWorkspace,WorkspacePanel} from '../WorkspaceDock';
import {fitSides,dockTitle,sideSlot,browserHeight,restHeight} from './DockTool';
import {SnapPanel} from './SnapPanel';
import {CadPanel,ScenePanel,FieldPanel,PointsPanel} from './SpatialReview';
import {ComparePanel,TemporalPanel} from './ReviewPanels';
import {ProjectOptions} from './MapDocumentPanel';
import {StylePanel} from './LayerProperties';
import {DigitizingPanel} from './DigitizingPanel';
import {panelKey} from '../registries';
import {MapPanel, ObjectsPanel, LayersPanel, DetailsPanel, TablePanel} from './Panels';
import {BrowserPanel,Legend} from './LayerDock';
import type {Panel} from './projectModel';

// Placement is shared by first launch, layout reset and reopening a closed tool.
export const tabs = [
  {id:'map',title:'Bản đồ',component:MapPanel,icon:IconLocation},
  {id:'layers',title:'Lớp dữ liệu',component:LayersPanel,icon:IconBranch,dockTitle:dockTitle('layers'),placement:{relativeTo:'map',direction:'left',size:300}},
  {id:'browser',title:'Trình duyệt',component:BrowserPanel,icon:IconFolder,dockTitle:dockTitle('browser'),placement:{relativeTo:'layers',direction:'above',size:browserHeight}},
  {id:'digitizing',title:'Số hóa nâng cao',component:DigitizingPanel,initiallyClosed:true,icon:IconLocation,dockTitle:dockTitle('digitizing'),minimumHeight:restHeight,placement:{relativeTo:'layers',direction:'below',size:restHeight}},
  {id:'details',title:'Thuộc tính',component:DetailsPanel,icon:IconInfoCircle,placement:{relativeTo:'map',direction:'right',size:288}},
  {id:'style',title:'Kiểu lớp',component:StylePanel,icon:IconPalette,initiallyClosed:true,placement:{relativeTo:'map',direction:'right',size:300}},
  {id:'legend',title:'Chú giải',component:Legend,icon:IconPalette,initiallyClosed:true,placement:{relativeTo:'layers',direction:'below',size:180}},
  {id:'table',title:'Bảng dữ liệu',component:TablePanel,icon:IconStorage,initiallyClosed:true,placement:{relativeTo:'map',direction:'below',size:246}},
  {id:'objects',title:'Đối tượng',component:ObjectsPanel,icon:IconList,initiallyClosed:true,placement:{relativeTo:'layers',direction:'within'}},
  {id:'project',title:'Cấu hình dự án',component:ProjectOptions,icon:IconSettings,initiallyClosed:true,placement:{relativeTo:'map',direction:'right',size:310}},
  {id:'snapping',title:'Thiết lập bắt dính',component:SnapPanel,icon:IconSettings,initiallyClosed:true,placement:{relativeTo:'map',direction:'right',size:300}},
  {id:'field',title:'Khảo sát và dẫn đường',component:FieldPanel,icon:IconLocation,initiallyClosed:true,placement:{relativeTo:'map',direction:'right',size:330}},
  {id:'scene',title:'Cảnh 3D',component:ScenePanel,icon:IconLocation,initiallyClosed:true,placement:{relativeTo:'map',direction:'right',size:490}},
  {id:'points3d',title:'Đám mây điểm và lưới',component:PointsPanel,icon:IconLocation,initiallyClosed:true,placement:{relativeTo:'map',direction:'right',size:490}},
  {id:'drawingRef',title:'Tham chiếu CAD',component:CadPanel,icon:IconFolder,initiallyClosed:true,placement:{relativeTo:'map',direction:'right',size:490}},
  {id:'compare',title:'Bản đồ so sánh',component:ComparePanel,icon:IconLocation,initiallyClosed:true,placement:{relativeTo:'map',direction:'right',size:470}},
  {id:'temporal',title:'Bản đồ theo thời gian',component:TemporalPanel,icon:IconLocation,initiallyClosed:true,placement:{relativeTo:'map',direction:'right',size:470}},
] as const satisfies readonly WorkspacePanel[];
export const definition:BusinessWorkspace={id:'openviet_gis',title:'OpenViet GIS',panels:tabs,desktopSplit:true,canvasPanel:'map'};
export const gisSurface=(org:string,project:string)=>'gis:desktop-3:'+org+':'+project;

// Transient inspector only. Do not dismantle a user's tab group or floating window.
export function closeEmptyInspector(dock:DockviewApi|undefined){
  const panel=dock?.getPanel(panelKey(definition.id,'details'));
  if(!dock||!panel||panel.api.location.type!=='grid'||panel.group.panels.length!==1||dock.panels.length<2)return;
  panel.api.close();
}

export function openDigitizing(dock:DockviewApi){showPanel(dock,'digitizing',false,true)}

export function showPanel(dock:DockviewApi|null|undefined,id:Panel,compact=false,temporary=false){
  if(!dock)return;
  if(id!=='map'&&dock.hasMaximizedGroup())dock.exitMaximizedGroup();
  const key=(p:string)=>panelKey(definition.id,p);
  const find=(p:string)=>dock.getPanel(key(p));
  const panel=find(id);
  if(panel){
    if(id==='digitizing'&&!temporary)panel.api.updateParameters({digitizingMode:'manual'});
    panel.api.setActive();return;
  }
  const item:WorkspacePanel=tabs.find(t=>t.id===id)!;
  let placement=item.placement;
  // Only anchor new splits to attached groups. A floating layer tree or a
  // closed sibling must not turn digitizing into a tab over the main map.
  const attached=(...ids:string[])=>ids.find(p=>find(p)?.api.location.type==='grid');
  const tree=attached('layers','browser','objects');
  const lower=attached('legend','digitizing');
  const right=attached('details','style','project','snapping','field');
  const review=attached('compare','temporal','scene','drawingRef','points3d');
  if(id==='layers'||id==='browser'||id==='objects'||id==='digitizing'||id==='legend'){
    placement=sideSlot(dock,id);
  }else if((id==='details'||id==='style'||id==='snapping'||id==='field'||id==='project')&&right)placement={relativeTo:right,direction:'within'};
  else if((id==='compare'||id==='temporal'||id==='scene'||id==='drawingRef'||id==='points3d')&&review)placement={relativeTo:review,direction:'within'};
  else if(id==='map'){
    if(attached('table'))placement={relativeTo:'table',direction:'above'};
    else if(right||review)placement={relativeTo:(right||review)!,direction:'left'};
    else if(tree||lower)placement={relativeTo:(tree||lower)!,direction:'right'};
  }
  const anchor=placement&&find(placement.relativeTo);
  const direction=compact||window.innerWidth<=768?'within':placement?.direction??'within';
  const created=dock.addPanel({id:key(id),component:key(id),title:item.title,
    minimumHeight:item.minimumHeight,
    params:id==='digitizing'?{digitizingMode:temporary?'auto':'manual'}:undefined,
    position:anchor?{referencePanel:anchor,direction}:undefined,
    initialHeight:direction==='above'||direction==='below'?placement?.size:undefined,
    initialWidth:direction==='left'||direction==='right'?placement?.size:undefined});
  if(!compact&&direction!=='within'&&['browser','layers','digitizing','legend'].includes(id))fitSides(dock);
  if(item.tabEdge&&!compact)created.group.api.setHeaderPosition(item.tabEdge);
}
