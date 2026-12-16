import {hatch,marker,spacing} from './symbolGeometry';
function strokes(glyph:string|undefined,width:number){
  const pattern=spacing(glyph,width);
  return pattern?' stroke-dasharray="'+pattern+'"':'';
}
function casing(shape:string,tone:string|undefined,width:number,area:boolean){
  if(!tone||!/^#[\da-f]{6}$/i.test(tone))return '';
  return '<'+shape+' fill="none" stroke="'+tone+'" stroke-opacity="'+(area?.78:.85)+'" stroke-width="'+
    (width+(area?2:2.5)*.19)+'"/>';
}
function areaPaint(glyph:string|undefined,id:string){
  if(glyph==='none')return ' fill="none"';
  return hatch(glyph)?' fill="url(#'+id+')"':' fill-opacity=".26"';
}
function inkPattern(glyph:string|undefined,id:string,tone:string){
  const line=hatch(glyph);
  return !line?'':'<defs><pattern id="'+id+'" width="2" height="2" patternUnits="userSpaceOnUse" viewBox="0 0 8 8"><path fill="none" stroke="'+tone+'" stroke-width="'+(glyph==='dots'?2.4:1)+'" d="'+line+'" stroke-linecap="round"/></pattern></defs>';
}
import {anchorFor,placeLabel} from './mapLabels';
import {project,unproject,readShape,type XY} from './mapGeometry';
import type {GisFeature} from './api';
import {size,valid,scale,groundScale,world,clamp,type Item,type Ink,type Page} from './printPlan';

const esc=(s:string)=>s.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g,'');
const n=(v:number)=>+v.toFixed(4);
const rad=Math.PI/180;
const turn=([x,y]:XY,a:number):XY=>[x*Math.cos(a)-y*Math.sin(a),x*Math.sin(a)+y*Math.cos(a)];
const point=([x,y]:XY)=>n(x)+','+n(y);
export type PrintOptions={title:string;index:number;total:number;feature?:GisFeature;transparent?:boolean;crs:3857|4326;crop?:Item};
function shape(f:GisFeature){
  const s=readShape(f.geometry);
  if(!s)throw Error('Hình học chưa hỗ trợ trong bản in.');
  return s;
}
export function vertexCount(layers:Ink[]){
  let count=0;
  for(const layer of layers)for(const f of layer.features){
    if(!f.geometry)continue;
    const s=shape(f);
    count+=s.points.length;
    for(const line of s.lines)count+=line.length;
    for(const poly of s.polygons)for(const r of poly)count+=r.length;
    if(count>200000)throw Error('Vượt 200.000 đỉnh cho bản in.');
  }
  return count;
}
export function fitted(item:Item,f:GisFeature){
  const s=shape(f),c=item.camera!;
  let x=Infinity,y=Infinity,right=-Infinity,bottom=-Infinity;
  const a=c.bearing*rad;
  for(const v of [...s.points,...s.lines.flat(),...s.polygons.flat(2)]){
    const [u,w]=turn(project(v),a);
    x=Math.min(x,u);y=Math.min(y,w);right=Math.max(right,u);bottom=Math.max(bottom,w);
  }
  if(!Number.isFinite(x)||Math.max(right-x,bottom-y)>world/2)throw Error('Vùng phủ quá rộng hoặc thiếu hình học.');
  const [lng,lat]=unproject(turn([(x+right)/2,(y+bottom)/2],-a));
  const span=1.3*Math.max(right-x,(bottom-y)*item.w/item.h);
  const zoom=span?clamp(Math.log2(world*c.reference_width/(512*span)),0,22):18;
  return {...item,camera:{...c,lng,lat,zoom}};
}
function atZoom(l:Ink,zoom:number){
  const style=l.view?.style;
  const max=style?.maxZoom??22;
  return zoom>=(style?.minZoom??0)&&(max===22||zoom<=max);
}
function legend(i:Item,layers:Ink[],zoom:number){
  let symbols=0;
  const rows:{title:string;icon?:string;bold?:boolean}[]=[];
  for(const l of layers){
    if(!l.features.length||!atZoom(l,zoom))continue;
    const icon=(tint:string,opacity:number,outline?:string,size=2)=>{
      const fill=/^#[\da-f]{6}$/i.test(tint)?tint:'#157899';
      const stroke=outline&&/^#[\da-f]{6}$/i.test(outline)?outline:fill;
      const attrs=' opacity="'+clamp(opacity,0,1)+'" fill="'+fill+'" stroke="'+stroke+'"';
      const glyph=l.view?.style?.glyph,pointPath=marker(glyph),id='k-'+i.id+'-'+(++symbols);
      if(l.meta.geometryType.endsWith('Point')&&pointPath)return '<path d="'+pointPath+'" transform="translate(4.5 -1.3) scale('+clamp(size*.025,.08,.2)+')" fill-rule="evenodd" stroke-width=".5"'+attrs+'/>';
      if(l.meta.geometryType.endsWith('Point'))return '<circle cx="4.5" cy="-1.3" r="'+clamp(size*.25,.8,2)+'"'+attrs+' stroke-width=".3"/>';
      const width=clamp(size*.19,.2,2);
      const line=l.meta.geometryType.endsWith('LineString');
      const shape=line?'path d="M2 0L7 -3"'+strokes(glyph,width):'rect x="2" y="-3" width="5" height="3"';
      const paint=line?' fill="none"':(glyph==='none'||hatch(glyph)?'':' fill="'+fill+'"')+areaPaint(glyph,id);
      return (line?'':inkPattern(glyph,id,fill))+'<g opacity="'+opacity+'">'+casing(shape,outline,width,!line)+
        '<'+shape+' stroke="'+fill+'" stroke-width="'+width+'"'+paint+'/></g>';
    };
    const entries=l.legend?.entries.filter(e=>e.count)??[];
    const point=l.meta.geometryType.endsWith('Point'),style=l.view?.style;
    rows.push({title:(l.title??l.meta.name)+(l.legend?.variable?' *':''),bold:!!entries.length,
      icon:entries.length?undefined:icon(l.color,style?.opacity??1,style?.outline,point?style?.radius??5:style?.width)});
    for(const e of entries)rows.push({title:e.name,icon:icon(e.color,e.opacity,e.outline,e.size)});
    if(l.legend?.variable)rows.push({title:'* Theo dữ liệu'});
  }
  const step=Math.max(5,i.font_size+2),capacity=Math.floor(i.h/step);
  const overflow=rows.length>capacity;
  let svg='<rect width="100%" height="100%" fill="white" opacity=".88"/>';
  for(const [k,r] of rows.slice(0,Math.max(0,capacity-(overflow?1:0))).entries()){
    const x=r.icon?9:2;
    const limit=Math.max(1,Math.floor((i.w-x-1)/(.61*i.font_size)));
    const chars=Array.from(r.title);
    const title=chars.length>limit?chars.slice(0,limit-1).join('')+'…':r.title;
    svg+='<g transform="translate(0 '+((k+1)*step-1)+')">'+(r.icon??'')+
      '<text x="'+x+'" y="0" font-weight="'+(r.bold?600:400)+'">'+esc(title)+'</text></g>';
  }
  if(overflow)svg+='<text x="2" y="'+(i.h-1)+'" font-size="2.5">… Còn ký hiệu</text>';
  return svg;
}
function frame(i:Item,layers:Ink[],crs:number){
  const c=i.camera!,a=c.bearing*rad;
  const [cx,cy]=project([c.lng,c.lat]),step=world*c.reference_width/(512*2**c.zoom*i.w);
  const xy=(p:XY):XY=>{
    const [x,y]=project(p);
    const [u,v]=turn([x-cx,y-cy],a);
    return [i.w/2+u/step,i.h/2-v/step];
  };
  const path=(line:XY[])=>'M'+line.map(v=>point(xy(v))).join('L');
  let content='',seq=0;
  const candidates:{anchor:XY;origin?:XY;angle:number;priority:number;text:string;color:string;px:number;radius:number;background:boolean}[]=[];
  // The map placement algorithm uses screen pixels. Each frame has its own collision domain.
  const mm=.28;
  const extent={width:i.w/mm,height:i.h/mm};
  const occupied:Parameters<typeof placeLabel>[0]=[];

  for(const l of layers.slice().reverse()){
    if(!atZoom(l,c.zoom))continue;
    const base=/^#[\da-f]{6}$/i.test(l.color)?l.color:'#157899';
    for(const f of l.features){
      if(!f.geometry)continue;
      const s=shape(f);
      const tint=l.view?.colorFor?.(f.properties)??base;
      const styled=l.view?.paintFor?.(f.properties,tint);
      const color=styled?.color??tint;
      const thickness=(styled?.width??l.view?.style?.width??2)*.19;
      const radius=(styled?.radius??l.view?.style?.radius??5)*.25;
      const opacity=styled?.opacity??l.view?.style?.opacity??1;
      const glyph=l.view?.style?.glyph,pointPath=marker(glyph),id='f-'+i.id+'-'+(++seq);
      if(s.polygons.length)content+=inkPattern(glyph,id,color);
      content+='<g stroke="'+color+'" stroke-width="'+thickness+'" opacity="'+opacity+'" fill="'+color+'" stroke-linejoin="round">';
      for(const v of s.points){
        const [x,y]=xy(v);
        if(pointPath)content+='<path d="'+pointPath+'" fill-rule="evenodd" transform="translate('+n(x)+' '+n(y)+') scale('+radius/10+')" stroke-width="1" stroke="'+(styled?.outline??'white')+'"/>';
        else content+='<circle cx="'+n(x)+'" cy="'+n(y)+'" r="'+radius+'" stroke="'+(styled?.outline??'white')+'"/>';
      }
      const outline=styled?.outline??l.view?.style?.outline;
      for(const line of s.lines){
        const mark='path d="'+path(line)+'"'+strokes(glyph,thickness);
        content+=casing(mark,outline,thickness,false)+'<'+mark+' fill="none"/>';
      }
      for(const poly of s.polygons){
        const mark='path d="'+poly.map(r=>path(r)+'Z').join('')+'"';
        content+=casing(mark,outline,thickness,true)+'<'+mark+areaPaint(glyph,id)+' fill-rule="evenodd"/>';
      }
      content+='</g>';
      const key=l.view?.style?.label;
      const fallback=l.view?.textFor?.(f.properties)??(key&&Object.hasOwn(f.properties,key)?f.properties[key]:null);
      const baseText=fallback==null||typeof fallback==='object'?'':String(fallback).slice(0,96);
      const custom=l.view?.labelPlan?.(f.id,f.properties,baseText)(c.zoom);
      const label=l.view?.labelPlan?custom?.text:baseText;
      const labels=l.view?.style?.labels;
      if(label!=null&&label!==''&&typeof label!=='object'&&(!labels?.labelSelectedOnly||l.marked?.has(f.id))){
        const origin=anchorFor(s,xy,{width:i.w,height:i.h},labels?.labelPartial??false);
        const anchor=custom?.position?xy(custom.position):origin;
        if(anchor)candidates.push({
          anchor:[anchor[0]/mm,anchor[1]/mm],priority:labels?.labelPriority??5,
          angle:custom?.rotation??0,origin:custom?.position&&custom.callout?origin:undefined,
          text:label,color:custom?.color??labels?.labelColor??'#142638',px:custom?.size??labels?.labelSize??12,
          radius:!custom?.position&&s.points.length?radius/mm:0,background:!!labels?.labelBackground
        });
      }
    }
  }
  if(i.grid){
    for(let axis=0;axis<2;axis++)for(let j=1;j<=4;j++){
      const u=i.w*j/5,v=i.h*j/5;
      const [x,y]=turn([(axis?0:u)-i.w/2,i.h/2-(axis?v:0)],-a);
      const p:XY=[cx+x*step,cy+y*step];
      const label=crs===4326?unproject(p)[axis].toFixed(5)+'°':Math.round(p[axis])+' m';
      content+='<path d="'+(axis?'M0,'+v+'h'+i.w:'M'+u+',0v'+i.h)+'" stroke="#5b7382" stroke-opacity=".55" stroke-width=".15"/>'+
        '<text x="'+(axis?1:u+1)+'" y="'+(axis?v-1:4)+'" font-size="2.8">'+label+'</text>';
    }
  }
  if(candidates.length){
    const measure=typeof document==='undefined'?null:document.createElement('canvas').getContext('2d');
    candidates.reverse().sort((a,b)=>b.priority-a.priority);
    for(const {text,color,px,anchor,radius,background,origin,angle} of candidates){
      if(measure)measure.font='600 '+px+'px "DejaVu Sans", sans-serif';
      const width=Math.ceil(measure?.measureText(text).width??text.length*px)+10,height=Math.ceil(px*1.3)+4;
      const box=placeLabel(occupied,extent,anchor,radius,width,height,angle);
      if(!box)continue;
      const {x,y}=box;
      if(origin)content+='<line x1="'+n(origin[0])+'" y1="'+n(origin[1])+'" x2="'+n(anchor[0]*mm)+'" y2="'+n(anchor[1]*mm)+'" stroke="'+color+'" stroke-width=".25"/>';
      if(angle)content+='<g transform="rotate('+angle+' '+n((x+width/2)*mm)+' '+n((y+height/2)*mm)+')">';
      if(background)content+='<rect fill="white" fill-opacity=".93" rx=".7" x="'+n((x+1)*mm)+'" y="'+n((y+1)*mm)+
        '" width="'+n((width-2)*mm)+'" height="'+n((height-2)*mm)+'"/>';
      content+='<text x="'+n((x+width/2)*mm)+'" y="'+n((y+height/2+px*.34)*mm)+'" text-anchor="middle" font-weight="600"'+
        ' fill="'+color+'" font-size="'+n(px*mm)+'">'+esc(text)+'</text>';
      if(angle)content+='</g>';
    }
  }
  return content;
}
function ruler(i:Item,denom:number){
  const max=(i.w-3)*denom/1000;
  const pow=10**Math.floor(Math.log10(max));
  const metres=([5,2,1].find(v=>v*pow<=max)??1)*pow;
  const left=1,unit=metres*1000/denom/4;
  return '<g transform="translate('+left+' 0)">'+Array.from({length:4},(_,j)=>
    '<rect x="'+unit*j+'" y="1" width="'+unit+'" height="2" fill="'+(j%2?'white':i.color)+'" stroke="'+i.color+'" stroke-width=".25"/>').join('')+
    '<text y="'+(4+i.font_size)+'">0 · '+(metres>=1000?n(metres/1000)+' km':n(metres)+' m')+'</text></g>';
}
export function picture(p:Page,layers:Ink[],opt:PrintOptions){
  if(!valid(p))throw Error('Khổ giấy hoặc vật phẩm không hợp lệ.');
  const [pw,ph]=size(p);
  const {x,y,w,h}=opt.crop??{x:0,y:0,w:pw,h:ph};
  const primary=p.items.find(i=>i.camera)!;
  const first=opt.feature?fitted(primary,opt.feature):primary;
  const fields:Record<string,string>={title:opt.title,page:String(opt.index+1),pages:String(opt.total),
    crs:'EPSG:3857',grid_crs:'EPSG:'+opt.crs,ground_scale:String(Math.round(groundScale(first))),scale:String(Math.round(scale(first))),date:new Date().toLocaleDateString('vi-VN')};
  let svg='<svg xmlns="http://www.w3.org/2000/svg" width="'+w+'mm" height="'+h+'mm" viewBox="'+[x,y,w,h].join(' ')+'" font-family="DejaVu Sans, sans-serif">';
  if(!opt.transparent)svg+='<rect x="'+x+'" y="'+y+'" width="'+w+'" height="'+h+'" fill="white"/>';
  for(const original of p.items){
    const i=original===primary?first:original;
    const linked=i.map_id===first.id?first:p.items.find(m=>m.id===i.map_id);
    svg+='<svg x="'+i.x+'" y="'+i.y+'" width="'+i.w+'" height="'+i.h+'" overflow="hidden" fill="'+i.color+'" font-size="'+i.font_size+'">';
    if(i.kind==='map')svg+=frame(i,layers,opt.crs);
    if(i.kind==='text')svg+=i.text.split('\n').map((t,j)=>'<text x=".4" y="'+(1.25*j+1)*i.font_size+'">'+esc(t.replace(/\{(title|page|pages|crs|grid_crs|scale|ground_scale|date)\}/g,(_,k)=>fields[k]))+'</text>').join('');
    if(i.kind==='legend')svg+=legend(i,layers,first.camera!.zoom);
    if(i.kind==='north'&&linked)svg+='<g transform="translate('+i.w/2+' '+i.h/2+') rotate('+(-linked.camera!.bearing)+') scale('+Math.min(i.w,i.h)/20+')"><path d="M0,-4L4,7L0,4L-4,7Z"/><text font-size="4" y="-5" text-anchor="middle">N</text></g>';
    if(i.kind==='scale'&&linked)svg+=ruler(i,scale(linked));
    if(i.border||i.kind==='rect')svg+='<rect x=".15" y=".15" width="'+(i.w-.3)+'" height="'+(i.h-.3)+'" fill="none" stroke="'+i.color+'" stroke-width=".3"/>';
    svg+='</svg>';
  }
  return svg+'</svg>';
}
