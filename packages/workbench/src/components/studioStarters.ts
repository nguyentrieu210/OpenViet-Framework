import type {DocTypeMetadata, FieldMetadata, FieldType} from '../types';

export function identifier(label:string, pascal=false) {
  const words=label.normalize('NFD').replace(/\p{M}/gu,'').toLowerCase().replaceAll('đ','d').match(/[a-z0-9]+/g);
  if(!words) return '';
  const name=pascal ? words.map(w=>w[0].toUpperCase()+w.slice(1)).join('') : words.join('_');
  return (/^\d/.test(name) ? (pascal?'Doc':'field_') : '') + name.slice(0,48);
}

function field(name:string,label:string,field_type:FieldType='text',options?:string[]):FieldMetadata {
  return {name,label,field_type,required:name==='title',read_only:false,
    in_list_view:field_type!=='textarea' && field_type!=='image',unique:false,options};
}
function starter(name:string,label:string,title:string,fields:FieldMetadata[]):DocTypeMetadata {
  return {name,label,version:1,is_child:false,is_submittable:false,title_field:'title',
    fields:[field('title',title),...fields,field('notes','Ghi chú','textarea')]};
}

// Plain metadata only. The Builder publishes through the same versioned API as a manual schema.
export const starterDocs=[
  starter('WorkPlan','Kế hoạch công việc','Công việc',[
    field('stage','Tiến độ','select',['Chưa làm','Đang làm','Hoàn thành']),
    field('start_date','Ngày bắt đầu','date'),field('end_date','Ngày kết thúc','date')]),
  starter('FieldVisit','Phiếu khảo sát','Điểm khảo sát',[
    field('date','Ngày khảo sát','date'),field('location','Vị trí','geolocation'),field('photo','Ảnh hiện trường','image')]),
  starter('DrawingRegister','Hồ sơ bản vẽ','Tên bản vẽ',[
    field('drawing_code','Mã bản vẽ'),field('stage','Trạng thái','select',['Đang vẽ','Chờ duyệt','Đã duyệt']),
    field('revision','Lần sửa','integer'),field('drawing','Tệp bản vẽ','attach')]),
];
