import type { Algorithm, GisLayer, Parameter } from './api';

const names:Record<string,string>={
  buffer:'Tạo vùng đệm',clip:'Cắt lớp',dissolve:'Hòa tan ranh giới',difference:'Trừ lớp',intersection:'Lấy phần giao',
  union:'Hợp vùng',reproject:'Chuyển hệ tọa độ',spatial_join:'Nối thuộc tính theo vị trí',
  symmetric_difference:'Loại phần giao',merge_layers:'Gộp lớp',centroids:'Tạo trọng tâm',convex_hull:'Bao lồi',
  simplify:'Đơn giản hóa',smooth:'Làm mượt',densify:'Thêm đỉnh',line_intersections:'Giao điểm đường',
  count_points_in_polygon:'Đếm điểm trong vùng',nearest_neighbour:'Láng giềng gần nhất',points_along_lines:'Rải điểm theo đường',
  locate_points_on_lines:'Định vị điểm trên đường',dbscan:'Phân cụm DBSCAN',kmeans:'Phân cụm K-means',
  voronoi:'Đa giác Voronoi',delaunay:'Tam giác Delaunay',distance_matrix:'Ma trận khoảng cách',
  hotspot:'Điểm nóng Gi*',kde_heatmap:'Bản đồ mật độ',idw:'Nội suy IDW',kriging:'Nội suy Kriging',
  split_by_attribute:'Tách theo thuộc tính',topology_check:'Kiểm tra tô pô',
};
export function title(id:string,fallback=id){return Object.hasOwn(names,id)?names[id]:fallback}
const params:Record<string,string>={
  group_by_field:'Gộp theo trường',distance_meters:'Bán kính (m)',quad_segs:'Số đoạn mỗi góc phần tư',
  target_srid:'Hệ tọa độ đích',predicate:'Quan hệ không gian',join_type:'Kiểu nối',match_mode:'Kết quả khớp',
  tolerance:'Dung sai',iterations:'Số lần lặp',max_segment_length:'Độ dài đoạn tối đa',distance:'Khoảng cách',
  eps:'Bán kính lân cận',min_points:'Số điểm tối thiểu',clusters:'Số cụm',buffer_percent:'Mở rộng (%)',
  max_targets:'Số điểm đích tối đa',field:'Trường thuộc tính',weights:'Cách tính trọng số',neighbours:'Số láng giềng',
  radius:'Bán kính',cell_size:'Kích thước ô',power:'Số mũ',value:'Giá trị cần tách',
};
export function caption(p:Parameter,layer:GisLayer){
  const length=['tolerance','max_segment_length','distance','eps','radius','cell_size'].includes(p.key);
  return (params[p.key]??p.key)+(length?(layer.nativeCrs===4326?' (độ)':' (đơn vị lớp)'):'');
}
export function compatible(id:string,layer:GisLayer,input?:GisLayer){
  if(!layer.processable||!layer.readable||layer.featureCount===null)return false;
  const crs=layer.nativeCrs;
  const extended=crs===3405||crs===3406||crs>=5896&&crs<=5898||crs>=9205&&crs<=9218;
  if(layer.featureCount>50000||!Number.isSafeInteger(layer.featureCount)||layer.featureCount<0||
     (extended?id!=='reproject':![4326,3857,4756,5899].includes(crs)))return false;
  const kind=layer.geometryType;
  if(input){
    if(input.id===layer.id||input.nativeCrs!==layer.nativeCrs)return false;
    if(['clip','difference','intersection','union','symmetric_difference'].includes(id))return kind==='Polygon';
    if(['line_intersections','locate_points_on_lines'].includes(id))return kind==='LineString';
    if(['count_points_in_polygon','distance_matrix'].includes(id))return kind==='Point';
    if(id==='merge_layers')return kind===input.geometryType;
    return true;
  }
  if(['union','symmetric_difference','count_points_in_polygon'].includes(id))return kind==='Polygon';
  if(['convex_hull','simplify','smooth','densify'].includes(id))return ['Polygon','LineString'].includes(kind);
  if(['line_intersections','points_along_lines'].includes(id))return kind==='LineString';
  if(['dbscan','kmeans','voronoi','delaunay','kde_heatmap','idw','kriging','locate_points_on_lines','distance_matrix'].includes(id))return kind==='Point';
  return true;
}
export function fields(layer:GisLayer,a:Algorithm){
  return layer.fields.filter(f=>!['hotspot','idw','kriging'].includes(a.id)||['integer','int','int64','float','real','double','decimal','number'].includes(f.type));
}
export function parameters(a:Algorithm,data:FormData){
  const values:Record<string,unknown>={};
  for(const {key,type,nullable} of a.params){
    const value=String(data.get('param-'+key)??'');
    if(!value&&nullable)values[key]=null;
    else if(type==='string')values[key]=value;
    else if(value)values[key]=Number(value);
  }
  return values;
}
