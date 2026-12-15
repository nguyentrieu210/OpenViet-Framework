import type {Tool,Result} from '../assistantTools';
import type {useProjectModel} from './projectModel';

type Project=ReturnType<typeof useProjectModel>;
const norm=(value:unknown)=>String(value??'').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g,'').replace(/đ/g,'d').trim();
type Target={layerId:string;featureId:string};
export function mapTools(){
  let pending:{key:string;scope:string;id:string;old:unknown;value:string;expires:number}|undefined;
  const hits=new Map<string,Target>();
  return (m:Project,tool:Tool):Result=>{
    if(m.loading||m.failure)throw Error();
    const layers=m.layers.filter(l=>l.visible&&l.meta.readable);
    const partial=layers.some(l=>l.pending||l.next||l.error);
    const note=partial?' Một số lớp chưa tải hết.':'';
    const count=layers.reduce((n,l)=>n+l.features.length,0);
    switch(tool.name){
      case 'propose_attribute':
      case 'open_draft': {
        const open=tool.name==='open_draft';
        const preview=pending;
        pending=undefined;
        const row=m.layer, f=m.feature;
        if(!row||!f||!row.visible||!row.meta.readable||!row.meta.canAttributes||row.pending||row.error||
            m.busy||m.prefs.get(row.meta.id)?.locked||!m.connected)
          return {message:'Chọn một đối tượng có quyền sửa trên lớp đã tải và hoàn tất thao tác đang dở.'};
        const meta=row.meta;
        const scope=JSON.stringify([m.reviewKey,meta.organizationId,meta.projectId,meta.id,meta.sourceId,meta.schemaRevision,meta.contentRevision,f.id]);
        if(open){
          if(!preview||tool.query!==preview.key||scope!==preview.scope||preview.expires<Date.now()||
             !Object.is(f.properties[preview.id],preview.old))
            return {message:'Đề xuất đã hết hiệu lực. Chọn lại đối tượng và yêu cầu xem trước.'};
          m.prepare('save',f,{[preview.id]:preview.value});
          return {message:'Đã mở bản nháp. Chỉ khi bấm Lưu thay đổi, dữ liệu mới được gửi.'};
        }
        const [name,value]=JSON.parse(tool.query!) as [string,string];
        const matches=meta.fields.filter(r=>[norm(r.name),norm(r.id)].includes(norm(name)));
        if(matches.length!==1)return {message:'Không xác định được một trường duy nhất. Kiểm tra tên hoặc mã trường.'};
        const field=matches[0],old=f.properties[field.id];
        if(['boolean','bool'].includes(field.type)&&!['true','false'].includes(value))
          return {message:'Dùng true hoặc false cho trường logic.'};
        try{
          const next=m.validateAttribute(row,f,field,value);
          if(Object.is(old,next))return {message:'Giá trị mới trùng với giá trị hiện tại.'};
        }catch(e){return {message:e instanceof Error?e.message:'Kiểm tra lại giá trị mới.'}}
        const key=crypto.randomUUID();
        pending={key,scope,id:field.id,old,value,expires:Date.now()+120000};
        return {message:meta.name+' · 1 đối tượng · '+f.id+' · phiên bản '+meta.contentRevision.slice(0,12)+
          '\n'+field.name+' · '+String(old??'—').slice(0,256)+' → '+value+'\nChưa ghi dữ liệu.',
          hits:[{action:'draft',key,label:'Mở bản nháp'}]};
      }
      case 'list_layers':
        return {message:layers.length+' lớp hiển thị · '+count+' đối tượng đã tải.'+note+
          layers.slice(0,20).map(l=>'\n'+l.meta.name.slice(0,80)+' · '+l.features.length+(l.error?' (lỗi tải)':l.next||l.pending?' (còn tiếp)':'')).join('')};
      case 'read_selection': {
        const layer=layers.find(l=>l.meta.id===m.selected?.layerId);
        const f=layer?.features.find(f=>f.id===m.selected?.featureId);
        if(!layer||!f)return {message:'Hãy chọn một đối tượng trên lớp đang hiển thị.'};
        return {message:layer.meta.name.slice(0,100)+' · '+f.id.slice(0,100)+
          layer.meta.fields.slice(0,12).map(field=>'\n'+field.name.slice(0,80)+' · '+String(f.properties[field.id]??'—').slice(0,140)).join('')};
      }
      case 'find_features': {
        const q=norm(tool.query);
        if(!q)throw Error();
        hits.clear();
        const choices=[];
        let total=0;
        for(const {meta,features} of layers)for(const f of features){
          if(![f.id,...Object.values(f.properties)].some(value=>norm(value).includes(q)))continue;
          total++;
          if(choices.length>=6)continue;
          const key=crypto.randomUUID();
          hits.set(key,{layerId:meta.id,featureId:f.id});
          choices.push({key,label:meta.name.slice(0,60)+' · '+String(f.properties.name??f.id).slice(0,80)+(f.properties.name?' · '+f.id.slice(0,20):'')});
        }
        return {message:total+' kết quả trong '+count+' đối tượng đã tải.'+note+(total>6?' Hiện 6 kết quả đầu. Hãy tìm cụ thể hơn.':total?' Chọn để định vị.':''),hits:choices};
      }
      case 'focus_feature': {
        const target=hits.get(tool.query!);
        const f=layers.find(l=>l.meta.id===target?.layerId)?.features.find(f=>f.id===target?.featureId);
        if(!target||!f)return {message:'Kết quả đã hết hiệu lực. Hãy tìm lại trên bản đồ hiện tại.'};
        if(m.busy)return {message:'Hãy hoàn tất chỉnh sửa đang dở trước khi chuyển đối tượng.'};
        if(!f.geometry)return {message:'Đối tượng chưa có hình học để định vị.'};
        m.choose(target,true);
        return {message:'Đã chọn đối tượng trên bản đồ.'};
      }
      default:throw Error();
    }
  };
}
