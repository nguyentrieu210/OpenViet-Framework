import type {MapView,MapSize,Terrain} from '@openviet-framework/workbench/gis/map';
import {overview} from './Overview';
import {GoogleTiles} from './GoogleTiles';

export default function ProjectBackground({view,size,bearing,source,failed}:{
  view:MapView;size:MapSize;bearing:number;source:Terrain;failed:()=>void;
}){
  if(source==='off')return null;
  if(source==='local')return overview(view,size,bearing);
  return <GoogleTiles view={view} size={size} source={source} failed={failed}/>;
}
