import type {MapSize,Shape,XY} from './mapGeometry';
import type {LayerState} from './useProject';

export type LabelStyle={
  labelSize:number;labelColor:string;labelPriority:number;labelBackground:boolean;
  labelSelectedOnly:boolean;labelPartial:boolean;
};
// Display is an extensible server document. Only these scalar properties may enter SVG.
export function labelStyle(display:Record<string,unknown>={}):LabelStyle{
  const {labelSize:size,labelColor:color,labelPriority:priority}=display;
  return {
    labelSize:typeof size==='number'&&Number.isInteger(size)&&size>=8&&size<=32?size:12,
    labelPriority:typeof priority==='number'&&Number.isInteger(priority)&&priority>=0&&priority<=10?priority:5,
    labelColor:typeof color==='string'&&/^#[\da-f]{6}$/i.test(color)?color:'#142638',
    labelBackground:display.labelBackground===true,labelSelectedOnly:display.labelSelectedOnly===true,
    labelPartial:display.labelPartial===true
  };
}
export function hasLabels(row:LayerState){
  const d=row.ref?.display;
  return !!(labelField(row)||d?.labelExpression||d?.labelRules||d?.labelOverrides);
}
export function labelField(row:LayerState){
  return row.meta.fields.find(f=>f.id===row.ref?.display?.labelField)?.id;
}

export type DisplayRules={
  filterField:string;filterOp:'equals'|'contains'|'not_equals'|'not_empty';filterValue:string;
  minZoom:number;maxZoom:number;
};
export function rulesFor(row:LayerState):DisplayRules{
  const {filterField,filterOp,filterValue,minZoom,maxZoom}=row.ref?.display??{};
  return {
    filterField:row.meta.fields.find(f=>f.id===filterField)?.id??'',
    filterOp:filterOp==='contains'||filterOp==='not_equals'||filterOp==='not_empty'?filterOp:'equals',
    filterValue:typeof filterValue==='string'?filterValue:'',
    minZoom:typeof minZoom==='number'&&minZoom>=0&&minZoom<=21?minZoom:0,
    maxZoom:typeof maxZoom==='number'&&maxZoom>=1&&maxZoom<=22?maxZoom:22
  };
}
export function matchesRule(properties:Record<string,unknown>,rule:DisplayRules){
  const key=rule.filterField;
  if(!key)return true;
  const actual=Object.hasOwn(properties,key)?properties[key]:null;
  const value=String(actual??'').toLocaleLowerCase('vi');
  const expected=rule.filterValue.toLocaleLowerCase('vi');
  switch(rule.filterOp){
    case 'contains':return value.includes(expected);
    case 'not_equals':return value!==expected;
    case 'not_empty':return !!value.trim();
    default:return value===expected;
  }
}
const markers={circle:'Tròn',square:'Vuông',diamond:'Thoi',triangle:'Tam giác',star:'Sao',cross:'Chữ thập',x:'Chữ X',
  benchmark:'Mốc độ cao',gnss:'Điểm GNSS',traverse:'Điểm đường chuyền',well:'Giếng',tree:'Cây độc lập'};
const strokes={solid:'Liền',dash:'Gạch',dot:'Chấm','dash-dot':'Gạch chấm','dash-dot-dot':'Gạch hai chấm','long-dash':'Gạch dài'};
const hatches={solid:'Tô đặc',none:'Chỉ viền',horizontal:'Gạch ngang',vertical:'Gạch đứng','diagonal-up':'Chéo lên',
  'diagonal-down':'Chéo xuống',cross:'Lưới ô vuông','diagonal-cross':'Lưới chéo',dots:'Chấm'};
export function glyphOptions(kind:string){
  const point=kind.endsWith('Point'),line=kind.endsWith('LineString');
  return {label:point?'Mẫu điểm':line?'Kiểu nét':'Kiểu tô',base:point?'circle':'solid',options:point?markers:line?strokes:hatches};
}
export function validGlyph(kind:string,value:unknown){
  return typeof value==='string'&&Object.hasOwn(glyphOptions(kind).options,value);
}
export function glyph(row:LayerState){
  const v=row.ref?.display?.glyph,kind=row.meta.geometryType;
  return typeof v==='string'&&validGlyph(kind,v)&&v!==glyphOptions(kind).base?v:undefined;
}

export type StylePatch={
  labelRules?:import('./labelPlan').Band[];
  labelOverrides?:import('./labelPlan').RevisionLabels|null;
  density?:import('./density').Density|null;
  glyph?:string|null;
  profile?:import('./layerProfiles').Profile;
  symbols?:import('./styleRules').Renderer|null;labelExpression?:string;
  classes?:import('./classification').Classes|null;
  rules?:Partial<DisplayRules>;
  field?:string;group?:string;labels?:Partial<LabelStyle>;hidden?:boolean;color?:string;opacity?:number;radius?:number;width?:number;
};
export function patchStyle(row:LayerState,change:StylePatch):LayerState{
  if(!row.meta.readable)return row;
  const old=row.ref;
  const style={opacity:1,width:2,radius:5,...old?.style,color:row.color};
  const point=row.meta.geometryType.endsWith('Point');
  let changed=false;
  for(const key of ['opacity','radius','width','color'] as const){
    const next=change[key];
    if(next===undefined||next===style[key]||key==='width'&&point||key==='radius'&&!point)continue;
    if(key==='color')style.color=change.color!;
    else style[key]=change[key]!;
    changed=true;
  }
  const display={...old?.display};
  if(change.density!==undefined){
    if(change.density)display.density=change.density;else delete display.density;
    changed=true;
  }
  if(change.glyph!==undefined){
    const v=change.glyph;
    if(v!==null&&!validGlyph(row.meta.geometryType,v))return row;
    if(v&&v!==glyphOptions(row.meta.geometryType).base)display.glyph=v;
    else delete display.glyph;
    changed=true;
  }
  if(change.profile){display.profile=change.profile;changed=true}
  if(change.symbols!==undefined){
    if(change.symbols)display.symbols=change.symbols;else delete display.symbols;
    changed=true;
  }
  if(change.labelExpression!==undefined){
    if(change.labelExpression){display.labelExpression=change.labelExpression;display.labelHidden=false}
    else delete display.labelExpression;
    changed=true;
  }
  if(change.classes!==undefined&&display.classes!==change.classes){
    if(change.classes)display.classes=change.classes;
    else delete display.classes;
    changed=true;
  }
  if(change.field!==undefined&&(!change.field||row.meta.fields.some(f=>f.id===change.field))&&
      (display.labelField!==change.field||display.labelHidden!==!change.field)){
    display.labelField=change.field;display.labelHidden=!change.field&&!display.labelExpression;changed=true;
  }
  if(change.rules)for(const [key,val] of Object.entries(change.rules)){
    if(display[key]!==val){display[key]=val;changed=true}
  }
  const labels={...change.labels};
  if(change.labelRules!==undefined){
    if(change.labelRules.length){display.labelRules=change.labelRules;display.labelHidden=false}
    else delete display.labelRules;
    changed=true;
  }
  if(change.labelOverrides!==undefined){
    if(change.labelOverrides){display.labelOverrides=change.labelOverrides;display.labelHidden=false}
    else delete display.labelOverrides;
    changed=true;
  }
  if(change.hidden!==undefined&&(labelField(row)||display.labelExpression||display.labelRules||display.labelOverrides)&&change.hidden!==(display.labelHidden===true)){
    display.labelHidden=change.hidden;changed=true;
  }
  if(Object.keys(labels).length){
    const before=labelStyle(display),after=labelStyle({...before,...labels});
    for(const key of Object.keys(after) as (keyof LabelStyle)[]){
      if(before[key]!==after[key]){display[key]=after[key];changed=true}
    }
  }
  const regroup=change.group!==undefined&&(old?.group??'')!==change.group;
  if(!changed&&!regroup)return row;
  const ref={layer_id:row.meta.id,visible:row.visible,...old,style};
  if(regroup){if(change.group)ref.group=change.group;else delete ref.group}
  if(Object.keys(display).length)ref.display=display;else delete ref.display;
  return {...row,ref,color:style.color};
}

// Pick an interior span of the polygon in screen space. Even-odd crossings
// exclude holes. Sample around the centre first, then the outside bands.
function polygonAnchor(rings:XY[][],size:MapSize,partial:boolean){
  let lo=Infinity,hi=-Infinity;
  for(const [,y] of rings[0]??[]){lo=Math.min(y,lo);hi=Math.max(y,hi)}
  if(partial){lo=Math.max(lo,0);hi=Math.min(hi,size.height)}
  if(!(hi>lo))return;
  let best:{point:XY;score:number}|undefined;
  for(const t of [.5,.35,.65,.2,.8,.05,.95]){
    const y=lo+(hi-lo)*t;
    const xs:number[]=[];
    for(const ring of rings){
      for(let i=0,j=ring.length-1;i<ring.length;j=i++){
        const [x1,y1]=ring[j],[x2,y2]=ring[i];
        if((y1>y)!==(y2>y))xs.push(x1+(x2-x1)*(y-y1)/(y2-y1));
      }
    }
    xs.sort((a,b)=>a-b);
    for(let i=1;i<xs.length;i+=2){
      const a=partial?Math.max(xs[i-1],0):xs[i-1],b=partial?Math.min(xs[i],size.width):xs[i];
      const score=(b-a)*(1-Math.abs(t-.5));
      if(score>0&&score>(best?.score??0))best={point:[(a+b)/2,y],score};
    }
  }
  return best;
}

function lineAnchor(line:XY[],size:MapSize,partial:boolean){
  let length=0;
  const segments:{x:number;y:number;dx:number;dy:number;len:number}[]=[];
  for(let i=1;i<line.length;i++){
    const [x,y]=line[i-1],dx=line[i][0]-x,dy=line[i][1]-y;
    let start=0,end=1;
    if(partial){
      for(const [v,d,max] of [[x,dx,size.width],[y,dy,size.height]]){
        if(d===0){if(v<0||v>max)end=0;continue}
        const a=-v/d,b=(max-v)/d;
        start=Math.max(start,Math.min(a,b));end=Math.min(end,Math.max(a,b));
      }
    }
    const len=Math.hypot(dx,dy)*(end-start);
    if(len>0){
      segments.push({x:x+dx*start,y:y+dy*start,dx:dx*(end-start),dy:dy*(end-start),len});
      length+=len;
    }
  }
  let offset=length/2;
  for(const s of segments){
    if(offset<=s.len)return {point:[s.x+offset*s.dx/s.len,s.y+offset*s.dy/s.len] as XY,score:length};
    offset-=s.len;
  }
}

export function anchorFor(shape:Shape,screen:(p:XY)=>XY,size:MapSize,partial:boolean):XY|undefined{
  const inside=([x,y]:XY)=>x>=0&&x<=size.width&&y>=0&&y<=size.height;
  for(const p of shape.points){const xy=screen(p);if(inside(xy))return xy}
  let best:{point:XY;score:number}|undefined;
  function consider(next:typeof best){
    if(next&&inside(next.point)&&next.score>(best?.score??0))best=next;
  }
  for(const line of shape.lines)consider(lineAnchor(line.map(screen),size,partial));
  for(const rings of shape.polygons)consider(polygonAnchor(rings.map(r=>r.map(screen)),size,partial));
  return best?.point;
}

type Box={x:number;y:number;width:number;height:number};
export function placeLabel(occupied:Box[],size:MapSize,[x,y]:XY,radius:number,width:number,height:number,angle=0){
  const rad=angle*Math.PI/180,s=Math.abs(Math.sin(rad)),c=Math.abs(Math.cos(rad));
  const w=width*c+height*s,h=height*c+width*s;
  const candidates=radius>0?
    [[x+radius+4,y-h/2],[x-radius-4-w,y-h/2],[x-w/2,y-radius-4-h],[x-w/2,y+radius+4]]:
    [[x-w/2,y-h/2]];
  for(const [left,top] of candidates){
    if(left<0||top<0||left+w>size.width||top+h>size.height)continue;
    if(occupied.some(b=>left+w>b.x&&left<b.x+b.width&&top+h>b.y&&top<b.y+b.height))continue;
    occupied.push({x:left,y:top,width:w,height:h});
    return {x:left+(w-width)/2,y:top+(h-height)/2,width,height};
  }
}
