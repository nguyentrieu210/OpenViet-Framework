import {useContext,useLayoutEffect,useRef} from 'react';
import {DesktopContext} from './desktopContext';
import {normalizeSearchText,type WorkbenchCommand} from '../registries';

export type GisAction={id:string;title:string;run:()=>void;off?:boolean;key?:string};
const aliases:Record<string,string[]>={
  'project.archive':['backup','restore','cloud'],
  'project.new':['new project'], 'project.open':['open','open project'],
  'map.save_configuration':['save','save map'], 'layer.refresh':['reload','refresh'],
  'view.field':['gps','survey','field','route','bookmark','tìm đường','địa chỉ','dấu trang'],
  'workspace.plugins':['plugins','extensions'],
  'layer.sources':['data source manager','dsm','connections'],
  'layer.manage':['newlayer','add layer','new layer'], 'layer.properties':['layer properties'],
  'view.layers':['layers'], 'view.browser':['browser'], 'view.attributes':['attr','attribute table'],
  'view.points3d':['las','laz','copc','point cloud','mesh'],
  'view.scene':['3d','3d map view','terrain','dem'],'view.drawingRef':['cad','dxf','xref'],
  'view.style':['style'], 'view.legend':['legend'], 'map.compare':['mapview'], 'map.temporal':['temporal'], 'edit.history':['edithistory','history'],
  'edit.add_point':['point'], 'edit.add_line':['line'], 'edit.add_polygon':['polygon'],
  'edit.split':['split','cut'], 'edit.merge':['merge'], 'edit.hole':['add ring'],
  'edit.fill':['delete ring'], 'edit.append':['add part'], 'edit.detach':['delete part'],
  'edit.topology':['topology','geometry checker'], 'edit.delete_batch':['bulk delete'],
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
export function matchingActions(actions:GisAction[],query:string):WorkbenchCommand[]{
  const term=normalizeSearchText(query);
  return actions.flatMap(action=>{
    if(action.off)return [];
    const {id,title,key,run}=action;
    const keywords=[id,...(aliases[id]??[]),key??''];
    const text=normalizeSearchText([title,...keywords].join(' '));
    if(!term.split(/\s+/).every(word=>text.includes(word)))return [];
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
