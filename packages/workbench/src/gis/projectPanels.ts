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
  if(id!=='map'&&dock.hasMaximizedGroup())dock.exitMaximizedGroup();
  const key=(p:string)=>panelKey(definition.id,p);
  const find=(p:string)=>dock.getPanel(key(p));
  const panel=find(id);
  if(panel){panel.api.setActive();return;}
  const item:WorkspacePanel=tabs.find(t=>t.id===id)!;
  let placement=item.placement;
  // Only anchor new splits to attached groups. A floating layer tree or a
  // closed sibling must not turn digitizing into a tab over the main map.
  const attached=(...ids:string[])=>ids.find(p=>find(p)?.api.location.type==='grid');
  const tree=attached('layers','browser','objects');
  const lower=attached('legend','digitizing');
  const right=attached('details','project','snapping');
  const review=attached('compare','temporal');
  const leftSide={relativeTo:'map',direction:'left' as const,size:300};
  if(id==='layers'||id==='browser'||id==='objects'){
    if(tree)placement={relativeTo:tree,direction:'within'};
    else if(lower)placement={relativeTo:lower,direction:'above',
      size:Math.max(110,find(lower)!.api.height-(lower==='digitizing'?176:180))};
    else placement=leftSide;
  }else if(id==='digitizing'||id==='legend'){
    if(id==='legend'&&attached('digitizing'))placement={relativeTo:'digitizing',direction:'above',size:180};
    else if(lower||tree)placement={relativeTo:(lower||tree)!,direction:'below',size:id==='digitizing'?176:180};
    else placement=leftSide;
  }else if((id==='details'||id==='snapping'||id==='project')&&right)placement={relativeTo:right,direction:'within'};
  else if((id==='compare'||id==='temporal')&&review)placement={relativeTo:review,direction:'within'};
  else if(id==='map'){
    if(attached('table'))placement={relativeTo:'table',direction:'above'};
    else if(right||review)placement={relativeTo:(right||review)!,direction:'left'};
    else if(tree||lower)placement={relativeTo:(tree||lower)!,direction:'right'};
  }
  const anchor=placement&&find(placement.relativeTo);
  const direction=compact||window.innerWidth<=768?'within':placement?.direction??'within';
  const created=dock.addPanel({id:key(id),component:key(id),title:item.title,
    position:anchor?{referencePanel:anchor,direction}:undefined,
    initialHeight:direction==='above'||direction==='below'?placement?.size:undefined,
    initialWidth:direction==='left'||direction==='right'?placement?.size:undefined});
  if(item.tabEdge&&!compact)created.group.api.setHeaderPosition(item.tabEdge);
}
