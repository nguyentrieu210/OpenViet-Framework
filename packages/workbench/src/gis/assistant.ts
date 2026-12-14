import type {Tool,Result} from '../assistantTools';
import type {useProjectModel} from './projectModel';

type Project=ReturnType<typeof useProjectModel>;
const norm=(value:unknown)=>String(value??'').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g,'').replace(/đ/g,'d').trim();
type Target={layerId:string;featureId:string};
export function mapTools(){
  const hits=new Map<string,Target>();
  return (m:Project,tool:Tool):Result=>{
    if(m.loading||m.failure)throw Error();
    const layers=m.layers.filter(l=>l.visible&&l.meta.readable);
    const partial=layers.some(l=>l.pending||l.next||l.error);
    const note=partial?' Một số lớp chưa tải hết.':'';
    const count=layers.reduce((n,l)=>n+l.features.length,0);
    switch(tool.name){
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
