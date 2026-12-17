import {useContext,useLayoutEffect,useRef} from 'react';
import {DesktopContext} from './desktopContext';
import {normalizeSearchText,type WorkbenchCommand} from '../registries';

export type GisAction={id:string;title:string;run:()=>void;off?:boolean;key?:string};
const aliases:Record<string,string[]>={
  'layer.import':['import','nhập dữ liệu','geopackage','shapefile'],
  'project.locate':['locator','search project','tìm toàn dự án'],
  'layer.export_geojson':['export','export layer','geojson','save features as','xuất lớp'],
  'workspace.modeler':['modeler','graphical modeler','model designer','sơ đồ xử lý'],
  'edit.undo':['undo'],'edit.redo':['redo'],'edit.delete':['erase','delete feature'],
  'project.print':['plot','print','print layout','atlas'],'workspace.raster':['raster','georeference'],
  'project.archive':['backup','restore','cloud'],
  'project.new':['new project'], 'project.open':['open','open project'],
  'map.save_configuration':['save','save map'], 'layer.refresh':['reload','refresh'],
  'workspace.survey':['gps','survey','field','route','bookmark','tìm đường','địa chỉ','dấu trang'],
  'workspace.plugins':['plugin','plugins','extensions'],
  'layer.sources':['data source manager','dsm','connections'],
  'layer.manage':['newlayer','la','add layer','new layer'], 'layer.properties':['layer properties'],
  'view.layers':['layers'], 'layer.up':['up'], 'layer.down':['down'], 'layer.hide':['hide'], 'layer.show_all':['show'], 'view.browser':['browser'], 'view.attributes':['attr','attribute table'],
  'view.points3d':['las','laz','copc','point cloud','mesh'],
  'view.scene':['3d','3d map view','terrain','dem'],'view.drawingRef':['cad','dxf','xref'],
  'view.style':['style'], 'view.legend':['legend'], 'map.compare':['mapview'], 'map.temporal':['temporal'], 'edit.history':['edithistory','history'],
  'edit.add_point':['point'], 'edit.add_line':['line'], 'edit.add_polygon':['polygon'],
  'edit.split':['split','cut'], 'edit.merge':['merge'], 'edit.hole':['add ring'],
  'edit.fill':['delete ring'], 'edit.append':['add part'], 'edit.detach':['delete part'],
  'edit.topology':['topology','geometry checker'], 'edit.delete_batch':['bulk delete'],
  'edit.ortho':['ortho','vẽ vuông góc','khóa trục'],'workspace.cogo':['cogo','trắc địa','giao điểm','dịch song song'],
  'edit.vertex':['vertex'], 'edit.snap':['snap','osnap'],
  'map.measure_distance':['di','dist','distance','measure distance'],
  'map.measure_area':['area','measure area'], 'map.navigation':['pan','mappan'],
  'map.zoom_in':['zi','zoom in'], 'map.zoom_out':['zo','zoom out'],
  'map.zoom_extent':['ze','zoom extent'], 'map.zoom_layer':['zl','zoom layer'],
  'map.zoom_selection':['zs','zoom selection'], 'map.zoom_box':['zoom box'],
  'map.grid':['grid'], 'map.locate':['coordinates'], 'map.identify':['identify','identifyall'],
  'map.select':['select','mapselect'], 'map.rect':['rectangle'], 'map.poly':['polygon selection'],
  'workspace.processing':['processing','postgis','toolbox'], 'workspace.layout':['layout'], 'view.fullscreen':['fullscreen','full screen'],
};
export function exportLayer(m:ReturnType<typeof import('./projectModel').useGis>,row=m.layer):GisAction{
  const layer=row?.meta;
  const off=m.busy||m.loading||!!m.failure||m.doc.working||!!m.doc.pending||
    !layer?.readable||!layer.canExport||layer.projectId!==m.scope.projectId||layer.organizationId!==m.scope.organizationId;
  return {id:'layer.export_geojson',title:'Xuất đối tượng…',off,run:()=>{if(!off&&layer)m.showExport(layer.id)}};
}
export function matchingActions(actions:GisAction[],query:string):WorkbenchCommand[]{
  const terms=normalizeSearchText(query).split(/\s+/);
  return actions.flatMap(action=>{
    if(action.off)return [];
    const {id,title,key,run}=action;
    const keywords=[id,...(aliases[id]??[]),key??''];
    // Match all words in one title or alias. Never synthesize "vẽ đối tượng"
    // from "saVE features as" plus "Xuất đối tượng".
    if(![title,...keywords].some(label=>{
      const text=normalizeSearchText(label);
      return terms.every(word=>text.includes(word));
    }))return [];
    return [{id:'gis:'+id,title,shortcut:key,group:'GIS',keywords,run}];
  });
}

// The camera changes every frame. Only availability, not motion, invalidates
// the palette. Resolve the current handler when a command actually runs.
export function useMapCommands(group:string,actions:GisAction[]){
  const desktop=useContext(DesktopContext);
  const registry=desktop?.commands;
  const keys=desktop?.keys;
  const current=useRef(actions);
  useLayoutEffect(()=>{current.current=actions});
  const signature=actions.map(a=>a.id+':'+!!a.off).join('|');
  useLayoutEffect(()=>registry?.mount(group,q=>matchingActions(current.current.map(a=>({...a,key:keys?.[a.id]||a.key})),q).map(cmd=>({
    ...cmd,run:()=>current.current.find(a=>'gis:'+a.id===cmd.id&&!a.off)?.run(),
  }))),[registry,group,signature,keys]);
  return keys;
}
