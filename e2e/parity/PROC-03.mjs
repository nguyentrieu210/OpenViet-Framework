import test from 'node:test';
import assert from 'node:assert/strict';
import {registerHooks} from 'node:module';
const hook=registerHooks({resolve(id,c,next){return next(id==='./processing'?id+'.ts':id,c)}});
const {alias,available,append,prepare,readLog,reserve,resolveLog,validate}=await import('../../packages/workbench/src/gis/processingQueue.ts');
hook.deregister();

test('PROC-03 · old command aliases route only to compatible advertised tools',()=>{
  const map={buffer:'BUFFER',clip:'CLIP',dissolve:'DISSOLVE',difference:'DIFFERENCE',intersection:'INTERSECTION',union:'UNION',
    reproject:'REPROJECT',spatial_join:'SPATIALJOIN',symmetric_difference:'SYMDIFF',merge_layers:'MERGELAYERS',centroids:'CENTROIDS',
    convex_hull:'CONVEXHULL',simplify:'SIMPLIFYLAYER',smooth:'SMOOTH',densify:'DENSIFY',line_intersections:'LINEINTERSECT',
    count_points_in_polygon:'COUNTPOINTS',nearest_neighbour:'NEARESTJOIN',points_along_lines:'POINTSALONG',
    locate_points_on_lines:'LOCATEALONG',dbscan:'DBSCAN',kmeans:'KMEANS',voronoi:'VORONOI',delaunay:'DELAUNAY',
    distance_matrix:'DISTMATRIX',hotspot:'HOTSPOT',kde_heatmap:'HEATMAP',idw:'IDW',kriging:'KRIGING',
    split_by_attribute:'SPLITLAYER',topology_check:'TOPOCHECK'};
  const layers=['Point','Polygon','LineString'].map((geometryType,id)=>({id,geometryType,nativeCrs:4326,featureCount:3,
    readable:true,processable:true,fields:[{id:'v',type:'decimal'}]}));
  for(const [id,code] of Object.entries(map)){
    assert.equal(alias(id),code);assert.ok(available({id,params:[]},layers).length);
    assert.equal(available({id,params:[]},layers.map(l=>({...l,readable:false}))).length,0);
  }
  assert.equal(available({id:'unrecognized',params:[]},layers).length,0);
  assert.equal(available({id:'clip',params:[],pair:true},[layers[0]]).length,0);
});
