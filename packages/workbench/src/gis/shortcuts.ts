// Stable command ids only. A profile cannot inject executable commands.
export const titles:Record<string,string>={
  'map.navigation':'Di chuyển ↔ Chọn', 'map.save_configuration':'Lưu bản đồ',
  'view.attributes':'Bảng thuộc tính','view.toggle_panels':'Ẩn hoặc hiện các khung',
  'view.canvas':'Chỉ bản đồ','view.fullscreen':'Toàn màn hình GIS',
  'layer.export_geojson':'Xuất đối tượng…','workspace.modeler':'Thiết kế mô hình',
  'workspace.survey':'Khảo sát và dẫn đường','workspace.plugins':'Tiện ích GIS',
  'project.print':'Bố cục in','workspace.raster':'Raster và nắn tọa độ',
  'layer.sources':'Quản lý nguồn dữ liệu','layer.manage':'Lớp mới','layer.properties':'Thông tin lớp hiện tại',
  'view.layers':'Lớp dữ liệu','view.browser':'Trình duyệt','view.style':'Kiểu lớp',
  'view.legend':'Chú giải','view.objects':'Danh sách đối tượng','view.details':'Thuộc tính đối tượng',
  'map.zoom_in':'Phóng to','map.zoom_out':'Thu nhỏ','map.zoom_extent':'Toàn bản đồ',
  'map.zoom_box':'Phóng theo khung','map.zoom_layer':'Vừa lớp hiện tại','map.zoom_selection':'Đến đối tượng',
  'map.previous':'Góc nhìn trước','map.next':'Góc nhìn sau','map.grid':'Lưới tọa độ','map.locate':'Nhập tọa độ',
  'map.select':'Chọn đối tượng','map.rect':'Chọn hình chữ nhật','map.poly':'Chọn đa giác',
  'map.identify':'Nhận diện tất cả lớp','map.clear_selection':'Bỏ chọn đối tượng',
  'map.measure_distance':'Đo khoảng cách','map.measure_area':'Đo diện tích',
  'edit.add':'Vẽ đối tượng','edit.vertex':'Sửa đỉnh đối tượng','edit.delete':'Xóa đối tượng đang chọn',
  'edit.ortho':'Khóa trục ORTHO','workspace.cogo':'Tính tọa độ COGO',
  'edit.history':'Lịch sử chỉnh sửa lớp','edit.snap':'Thiết lập bắt dính',
  'map.compare':'Bản đồ so sánh','map.temporal':'Bản đồ theo thời gian',
  'workspace.processing':'Công cụ PostGIS','workspace.layout':'Bố cục làm việc',
  'workspace.preferences':'Phím tắt và giao diện','help.gis':'Hướng dẫn GIS'
};
export const defaults:Record<string,string>={
  'map.navigation':'A','map.save_configuration':'Ctrl+S','view.attributes':'F6',
  'view.toggle_panels':'F7','view.canvas':'F8','view.fullscreen':'Shift+F11'
};
export const selectionDefault='#e6670a';
export type Settings={keys:Record<string,string>;color:string};
export const initial=():Settings=>({keys:{...defaults},color:selectionDefault});
export const bindingId=(id:string)=>/^edit\.add_(point|line|polygon)$/.test(id)?'edit.add':id;
export const owner=(keys:Settings['keys'],combo:string)=>combo?Object.keys(titles).find(k=>keys[k]===combo):undefined;
export function combo(e:Pick<KeyboardEvent,'key'|'ctrlKey'|'altKey'|'metaKey'|'shiftKey'>){
  const key=e.key.length===1?e.key.toUpperCase():e.key;
  return [e.ctrlKey||e.metaKey?'Ctrl':'',e.altKey?'Alt':'',e.shiftKey?'Shift':'',key].filter(Boolean).join('+');
}
function reserved(value:string){
  if(!value)return false;
  // F2, Shift+F10, punctuation, arrows, Space and editing keys stay contextual.
  if(!/^(Ctrl\+)?(Alt\+)?(Shift\+)?([A-Z]|F[1-9]|F1[012])$/.test(value))return true;
  const base=value.split('+').at(-1)!;
  if(/^F(1|2|3|4|5|10|12)$/.test(base)||base==='F11'&&value!=='Shift+F11')return true;
  if(value.includes('Ctrl+')&&(value.includes('Alt+')||base.startsWith('F')&&base.length>1))return true;
  if(value.includes('Ctrl+')&&'KZXYCVABLNOPQTRWUJHFDEGM'.includes(base))return true;
  if(value.includes('Alt+')&&['F4','F','E','D','H'].includes(base))return true;
  if(['N','S'].includes(base)&&value!=='Ctrl+S')return true;
  return false;
}
export function problem(keys:Settings['keys'],id:string,value:string){
  if(!Object.hasOwn(titles,id)||reserved(value))return 'Phím dành cho hệ thống, bản đồ hoặc Framework. Chọn tổ hợp khác.';
  const other=owner(keys,value);
  if(other&&other!==id)return 'Đã gán cho “'+titles[other]+'”. Hãy gỡ phím ở lệnh đó trước.';
  if(value==='F7'&&id!=='view.toggle_panels'&&id!=='view.style')return 'F7 ưu tiên Kiểu lớp khi đang chọn dòng lớp.';
  return '';
}
export function parseSettings(raw:string|null):Settings{
  if(!raw||raw.length>8000)return initial();
  try{
    const input=JSON.parse(raw);
    if(input.version!==1||!input.keys||typeof input.keys!=='object'||Array.isArray(input.keys))return initial();
    const result=initial();
    if(typeof input.color==='string'&&/^#[0-9a-f]{6}$/i.test(input.color))result.color=input.color;
    for(const id of Object.keys(titles)){
      const key=input.keys[id];
      if(typeof key==='string')result.keys[id]=key;
    }
    if(Object.keys(titles).some(id=>problem(result.keys,id,result.keys[id]??'')))result.keys=initial().keys;
    return result;
  }catch{return initial()}
}
