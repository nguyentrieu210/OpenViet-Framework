import type {MapView,MapSize,Terrain} from '@openviet-framework/workbench/gis/map';
import {overview} from './Overview';
import {GoogleTiles} from './GoogleTiles';

export default function ProjectBackground({view,size,bearing,source,progress,failed}:{
  view:MapView;size:MapSize;bearing:number;source:Terrain;progress?:(value:string)=>void;failed:()=>void;
}){
  if(source==='off')return null;
  if(source==='local')return overview(view,size,bearing);
  return <GoogleTiles progress={progress} view={view} size={size} source={source} failed={failed}/>;
}
