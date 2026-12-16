import type {GisClient,GisScope,GisLayer,GisFeature} from './api';
import type {Camera} from './useMapDocument';

export const papers={A4:[210,297],A3:[297,420],A2:[420,594],A1:[594,841],A0:[841,1189]};
export const kinds={map:'Bản đồ',text:'Văn bản',north:'Hướng Bắc',legend:'Chú giải',scale:'Thước tỷ lệ',rect:'Hình chữ nhật'};
export type Kind=keyof typeof kinds;
export type Lens={lng:number;lat:number;zoom:number;bearing:number;reference_width:number};
export type Item={id:string;kind:Kind;x:number;y:number;w:number;h:number;text:string;font_size:number;
  color:string;border:boolean;grid:boolean;locked?:boolean;camera:Lens|null;map_id:string|null};
export type Page={version:1;paper:keyof typeof papers;landscape:boolean;dpi:150|300;items:Item[]};
export type Sheet={id:string;revision:number;name:string;document:Page};
export type Ink={title?:string;marked?:Set<string>;legend?:ReturnType<typeof import('./symbolLegend').symbolLegend>;meta:GisLayer;color:string;view?:import('./GisMap').GisMapLayer;features:GisFeature[]};
export const world=Math.PI*2*6378137;
export const clamp=(n:number,min:number,max:number)=>Math.min(max,Math.max(min,n));
export function size(p:Page){
  const [w,h]=papers[p.paper];
  return p.landscape?[h,w]:[w,h];
}
export function scale(i:Item){
  const c=i.camera!;
  return world*c.reference_width*1000/(512*2**c.zoom*i.w);
}
// QGIS layout scale uses projected units. Ground scale is a local spherical approximation.
export function groundScale(i:Item){
  return scale(i)*Math.cos(i.camera!.lat*Math.PI/180);
}
export function lens(c:Camera|null):Lens{
  return {lng:clamp(c?.center[0]??106,-180,180),lat:clamp(c?.center[1]??12,-85,85),
    zoom:clamp(Math.log2(world/512/(c?.resolution??1000)),0,24),
    bearing:((c?.bearing??0)+540)%360-180,reference_width:1024};
}
export function element(kind:Kind,cam:Lens,target?:string):Item{
  return {id:crypto.randomUUID(),kind,x:12,y:15,w:kind==='north'?15:kind==='map'?120:60,h:kind==='map'?85:kind==='legend'?40:15,
    locked:false,color:'#183443',text:kind==='text'?'{title}':'',border:kind==='map'||kind==='rect',font_size:4,grid:false,
    camera:kind==='map'?cam:null,map_id:kind==='scale'||kind==='north'?target??null:null};
}
export function initial(cam:Lens):Sheet{
  const map={...element('map',cam),x:10,y:23,w:277,h:161};
  return {name:'Bản đồ dự án',id:'',revision:0,document:{version:1,paper:'A4',landscape:true,dpi:150,items:[
    map,{...element('text',cam),x:10,y:8,w:277,h:12,font_size:6,text:'{title}  ·  {page}/{pages}'},
    {...element('north',cam,map.id),x:265,y:29,h:21},
    {...element('legend',cam),x:16,y:140,h:38},
    {...element('scale',cam,map.id),x:10,y:187,w:80},
    {...element('text',cam),x:140,y:190,h:10,w:147,font_size:3.5,text:'EPSG:3857    1 : {scale}    {date}'}
  ]}};
}
export function valid(p:Page){
  if(!p||p.version!==1||!Object.hasOwn(papers,p.paper)||typeof p.landscape!=='boolean'||!Array.isArray(p.items)||
    p.items.length>40||!(p.dpi===150||p.dpi===300&&['A4','A3'].includes(p.paper)))return false;
  const [w,h]=size(p);
  const maps=p.items.filter(i=>i?.kind==='map');
  return maps.length>0&&maps.length<=4&&new Set(p.items.map(i=>i?.id)).size===p.items.length&&p.items.every(i=>{
    if(!i||typeof i.id!=='string'||!/^([a-f\d]{8})(-[a-f\d]{4}){3}-[a-f\d]{12}$/i.test(i.id)||
      typeof i.kind!=='string'||!Object.hasOwn(kinds,i.kind)||typeof i.color!=='string'||!/^#[a-f\d]{6}$/i.test(i.color)||
      typeof i.text!=='string'||[...i.text].length>500||![i.x,i.y,i.w,i.h,i.font_size].every(Number.isFinite)||
      i.x<0||i.y<0||i.w<5||i.h<5||i.x+i.w>w+.0001||i.y+i.h>h+.0001||i.font_size<2||i.font_size>40)return false;
    if(i.kind==='north'||i.kind==='scale')return !i.camera&&maps.some(m=>m.id===i.map_id);
    const c=i.camera;
    return !i.map_id&&(i.kind!=='map'?!c:!!c&&[c.lng,c.lat,c.bearing,c.zoom,c.reference_width].every(Number.isFinite)&&
      Math.abs(c.lng)<=180&&Math.abs(c.lat)<=85&&Math.abs(c.bearing)<=180&&c.zoom>=0&&c.zoom<=24&&
      c.reference_width>=1&&c.reference_width<=100000);
  });
}
export function position(p:Page,i:Item,patch:Partial<Item>,fixed=false):Item{
  const [w,h]=size(p);
  const next={...i,...patch};
  next.w=clamp(next.w,5,w);next.h=clamp(next.h,5,h);
  next.x=clamp(next.x,0,w-next.w);next.y=clamp(next.y,0,h-next.h);
  if(fixed&&i.camera&&next.camera){
    next.camera={...next.camera,zoom:next.camera.zoom+Math.log2(scale(next)/scale(i))};
  }
  return next;
}
export function arrange(items:Item[],axis:'x'|'y',spread:boolean){
  const extent=axis==='x'?'w':'h';
  const ordered=items.slice().sort((a,b)=>a[axis]-b[axis]);
  if(items.length<(spread?3:2)||items.some(i=>i.locked))return items;
  const first=ordered[0][axis],last=ordered.at(-1)!;
  const gap=(last[axis]+last[extent]-first-items.reduce((n,i)=>n+i[extent],0))/(items.length-1);
  let offset=first;
  return ordered.map(i=>{
    const next={...i,[axis]:offset};
    if(spread)offset+=i[extent]+gap;
    return next;
  });
}
export function atlas(rows:GisFeature[],field:string,filter:string,reverse:boolean){
  const entries=rows.filter(f=>f.geometry).map(f=>({f,title:String(f.properties[field]??f.id)}))
    .filter(e=>e.title.toLocaleLowerCase('vi').includes(filter.trim().toLocaleLowerCase('vi')));
  if(entries.length>50)throw Error('Lọc vùng phủ xuống tối đa 50 trang.');
  const compare=new Intl.Collator('vi',{numeric:true}).compare;
  return entries.sort((a,b)=>(compare(a.title,b.title)||compare(a.f.id,b.f.id))*(reverse?-1:1));
}
export async function confirmPins(api:GisClient,scope:GisScope,ink:Ink[],signal:AbortSignal){
  const layers=await api.layers(scope,signal);
  for(const {meta:m} of ink){
    const row=layers.find(l=>l.id===m.id);
    if(!row?.canExport||!row.readable||m.sourceId!==row.sourceId||m.schemaRevision!==row.schemaRevision||
      m.contentRevision!==row.contentRevision||m.featureCount!==row.featureCount)
      throw Error('Quyền xuất hoặc dữ liệu đã đổi. Hãy làm mới dự án.');
  }
}
export async function loadInk(api:GisClient,scope:GisScope,selected:Omit<Ink,'features'>[],signal:AbortSignal){
  const result:Ink[]=[];
  let room=5000;
  for(const layer of selected){
    const m=layer.meta,features:GisFeature[]=[],seen=new Set<string>();
    if(!m.canExport||m.featureCount==null||m.featureCount>room)throw Error('Cần quyền xuất và tối đa 5.000 đối tượng đã xác định.');
    let cursor:string|undefined;
    do{
      const page=await api.features(scope,m,cursor,signal,true);
      for(const f of page.features){
        if(seen.has(f.id)||features.length>=m.featureCount)throw Error('Dữ liệu lớp bị lặp.');
        seen.add(f.id);features.push(f);
      }
      cursor=page.next??undefined;
    }while(cursor);
    if(features.length!==m.featureCount)throw Error('Thiếu đối tượng. Hãy tải lại dự án.');
    room-=features.length;result.push({...layer,features});
  }
  return result;
}
