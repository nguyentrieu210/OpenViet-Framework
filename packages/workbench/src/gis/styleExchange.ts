import type {LayerState} from './useProject';
import type {StylePatch} from './mapLabels';
import {spacing,dash} from './symbolGeometry';
import {qgisName,markName,fillName,compatible,qgisGlyph,sldGlyph} from './exchangeGlyph';
import {density} from './density';
import {glyph,validGlyph,labelField,labelStyle} from './mapLabels';
import {categoryId,classesFor,numericField,type Classes} from './classification';
import {renderer,rulePlan,swatch} from './styleRules';
import {bands} from './labelPlan';
import {formula} from './expressions';

export type Format='qml'|'sld'|'ovstyle';
export type Snapshot={color:string;opacity:number;radius:number;width:number};
type Preview={style:Snapshot;patch:StylePatch;warnings:string[]};
const fail=(s:string):never=>{throw Error(s)};
const range=(v:number,a:number,b:number)=>Number.isFinite(v)&&v>=a&&v<=b?v:fail('Kích thước hoặc độ đậm ngoài phạm vi.');
const shape=(r:LayerState)=>r.meta.geometryType.replace(/^Multi/,'');
const group=(r:LayerState)=>shape(r)==='Point'?'marker':shape(r)==='Polygon'?'fill':'line';
const clean=(v:unknown)=>swatch(v)?v.toLowerCase():fail('Màu ký hiệu chưa hợp lệ.');
function base(row:LayerState):Snapshot{
  const s=row.ref?.style;
  return {color:clean(row.color),opacity:range(s?.opacity??1,0,1),radius:range(s?.radius??5,2,20),width:range(s?.width??2,1,12)};
}
function limit(raw:string){
  if(!raw.trim()||raw.length>524288||/[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(raw))fail('Tệp kiểu trống, quá lớn hoặc có ký tự lạ.');
  return raw;
}
const escape=(s:unknown)=>String(s).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');
const rgba=(c:string)=>[1,3,5].map(i=>parseInt(c.slice(i,i+2),16)).join(',')+',255';
const mm=(n:number)=>Number((n*25.4/96).toFixed(7));
const all=(e:Element,n:string)=>Array.from(e.getElementsByTagNameNS('*',n));
const one=(e:Element,n:string)=>e.getElementsByTagNameNS('*',n).item(0);
const attr=(e:Element|null,k:string)=>e?.getAttribute(k)??'';
function qmlSymbol(type:string,style:Snapshot,i:number,key?:string){
  const {color,width,radius,opacity}=style;
  const fields:Record<string,string|number>=type==='marker'?{name:qgisName(type,key),color:rgba(color),size:mm(radius*2),size_unit:'MM',outline_color:'255,255,255,255',outline_width:mm(1)}:
    type==='fill'?{color:rgba(color),outline_color:rgba(color),style:qgisName(type,key),outline_width:mm(width),outline_width_unit:'MM'}:
    {line_color:rgba(color),line_width:mm(width),line_width_unit:'MM',line_style:qgisName(type,key)};
  if(type==='line'&&key==='long-dash')Object.assign(fields,{use_custom_dash:1,customdash_unit:'MM',customdash:dash(key)!.map(n=>mm(n*width)).join(';')});
  const cls=type==='marker'?'SimpleMarker':type==='fill'?'SimpleFill':'SimpleLine';
  return '<symbol type="'+type+'" name="'+i+'" alpha="'+opacity+'"><layer class="'+cls+'" enabled="1" pass="0"><Option type="Map">'+
    Object.entries(fields).map(([k,v])=>'<Option type="QString" name="'+k+'" value="'+v+'"/>').join('')+'</Option></layer></symbol>';
}
function sldSymbol(type:string,{color,opacity,width,radius}:Snapshot,key?:string){
  const param=(k:string,v:string|number)=>'<CssParameter name="'+k+'">'+v+'</CssParameter>';
  const line=(width:number,pattern='')=>'<Stroke>'+param('stroke',color)+param('stroke-opacity',opacity)+
    param('stroke-width',width)+(pattern?param('stroke-dasharray',pattern):'')+'</Stroke>';
  if(type==='line')return '<LineSymbolizer>'+line(width,spacing(key,width))+'</LineSymbolizer>';
  const fill='<Fill>'+param('fill',color)+param('fill-opacity',opacity)+'</Fill>';
  const graphic=(name:string,content:string,size:number,angle=0)=>
    '<Graphic><Mark><WellKnownName>'+name+'</WellKnownName>'+content+'</Mark><Size>'+size+'</Size>'+
    (angle?'<Rotation>'+angle+'</Rotation>':'')+'</Graphic>';
  if(type==='fill'){
    const pattern=fillName(key);
    const background=key==='none'?'':pattern?'<Fill><GraphicFill>'+graphic(pattern.mark,line(1),8,pattern.angle)+'</GraphicFill></Fill>':fill;
    return '<PolygonSymbolizer>'+background+line(width)+'</PolygonSymbolizer>';
  }
  const content=key==='x'||key==='cross'?fill+line(Math.max(1,radius/3)):fill;
  return '<PointSymbolizer>'+graphic(markName(key),content,radius*2,key==='diamond'?45:0)+'</PointSymbolizer>';
}
function model(row:LayerState){
  const style=base(row),classes=classesFor(row),symbols=renderer(row);
  const source=row.ref?.display;
  return {version:1,geometry:shape(row),style,classes,symbols,density:density(row),glyph:glyph(row),label:labelField(row)??'',labels:labelStyle(source),
    labelRules:bands(source?.labelRules,row.meta.fields.map(f=>f.id),formula),
    hidden:source?.labelHidden===true,expression:typeof source?.labelExpression==='string'?source.labelExpression:''};
}
export function encode(row:LayerState,format:Format){
  if(!row.meta.readable)fail('Không thể đọc lớp.');
  const m=model(row),{style,classes:c}=m,type=group(row),warnings:string[]=[];
  if(row.ref?.display?.labelOverrides)warnings.push('Không kèm nhãn riêng gắn với đối tượng.');
  if(format==='ovstyle')return {text:limit(JSON.stringify(m)),warnings};
  if(m.density)warnings.push('QML và SLD hiển thị từng điểm gốc. Dùng mẫu OpenViệt để giữ mật độ.');
  if(!compatible(type,m.glyph))warnings.push('Dùng ký hiệu mặc định khi xuất QML hoặc SLD. Mẫu OpenViệt giữ kiểu đã chọn.');
  if(m.symbols)warnings.push('Không kèm quy tắc, nét phụ hoặc biểu thức ghi đè.');
  if(m.label||m.expression||m.labelRules.length)warnings.push('Không kèm nhãn. Dùng mẫu OpenViệt để giữ nhãn.');
  if(type==='fill')warnings.push('Màu tô và viền dùng chung độ đậm. Lớp nền trong suốt và viền phụ có thể khác.');
  if(type==='fill'&&format==='sld'&&fillName(m.glyph))warnings.push('SLD lặp ký hiệu theo ô. Khoảng cách có thể khác QML.');
  if(type==='marker')warnings.push('Viền và quầng sáng của điểm có thể khác.');
  const field=escape(c?.field??'');
  const category=c?.mode==='category';
  const labels:string[]=[];
  if(c&&category){
    if(!row.meta.canExport)fail('Cần quyền xuất giá trị phân loại.');
    warnings.push('Tệp sẽ chứa giá trị trường phân loại. Không dùng khi cần giấu giá trị này.');
    const values=new Map<string,string>();
    for(const f of row.features){
      const value=Object.hasOwn(f.properties,c.field)?f.properties[c.field]:null;
      if(value!=null)values.set(categoryId(value),String(value));
    }
    for(const k of c.keys){
      if(k==='null'||!values.get(k))fail('Phân loại có giá trị NULL, rỗng hoặc chưa tải. Dùng mẫu OpenViệt.');
      labels.push(escape(values.get(k)));
    }
  }
  if(c&&!category)warnings.push('Giữ các mốc phân khoảng. Giá trị ngoài khoảng có thể bị ẩn trong QGIS.');
  const colors=c?c.colors.slice(0,-1):[style.color];
  let text='';
  if(format==='qml'){
    const renderer=!c?'singleSymbol':category?'categorizedSymbol':'graduatedSymbol';
    const groups=!c?'':category?'<categories>'+labels.map((v,i)=>'<category value="'+v+'" label="'+v+'" symbol="'+i+'" render="true" type="string"/>').join('')+'</categories>':
      '<ranges>'+colors.map((_,i)=>'<range lower="'+c.edges[i]+'" upper="'+c.edges[i+1]+'" symbol="'+i+'" render="true" label="'+c.edges[i]+' – '+c.edges[i+1]+'"/>').join('')+'</ranges>';
    text='<qgis version="3.44.16" styleCategories="Symbology"><renderer-v2 type="'+renderer+'" attr="'+field+'">'+groups+
      '<symbols>'+colors.map((color,i)=>qmlSymbol(type,{...style,color},i,m.glyph)).join('')+'</symbols></renderer-v2></qgis>';
  }else{
    const compare=(op:string,v:unknown)=>'<ogc:PropertyIs'+op+'><ogc:PropertyName>'+field+'</ogc:PropertyName><ogc:Literal>'+v+'</ogc:Literal></ogc:PropertyIs'+op+'>';
    const rules=colors.map((color,i)=>{
      const condition=!c?'':category?compare('EqualTo',labels[i]):'<ogc:And>'+compare(i?'GreaterThan':'GreaterThanOrEqualTo',c.edges[i])+compare('LessThanOrEqualTo',c.edges[i+1])+'</ogc:And>';
      return '<Rule><Name>ov-'+i+'</Name>'+(condition?'<ogc:Filter>'+condition+'</ogc:Filter>':'')+sldSymbol(type,{...style,color},m.glyph)+'</Rule>';
    });
    text='<StyledLayerDescriptor version="1.0.0" xmlns="http://www.opengis.net/sld" xmlns:ogc="http://www.opengis.net/ogc"><NamedLayer><Name>OpenViet</Name><UserStyle><FeatureTypeStyle>'+rules.join('')+'</FeatureTypeStyle></UserStyle></NamedLayer></StyledLayerDescriptor>';
  }
  if(c)warnings.push('Màu ngoài nhóm và kiểu lớp nền không kèm theo.');
  return {text:limit('<?xml version="1.0" encoding="UTF-8"?>\n'+text),warnings};
}
function readTemplate(raw:string,row:LayerState):Preview{
  const o=JSON.parse(raw);
  if(o?.version!==1||o.geometry!==shape(row)||!o.style)fail('Mẫu khác loại hình học hoặc phiên bản.');
  const mode=o.density===undefined?null:density(row,o.density);
  if(mode===undefined)fail('Chế độ hiển thị điểm hoặc trường trọng số không hợp lệ.');
  if(o.glyph!==undefined&&!validGlyph(row.meta.geometryType,o.glyph))fail('Ký hiệu không phù hợp với kiểu hình học.');
  const s=o.style,style={color:clean(s.color),radius:range(s.radius,2,20),width:range(s.width,1,12),opacity:range(s.opacity,0,1)};
  const current={...row,ref:{layer_id:row.meta.id,visible:true,style,display:{classes:o.classes,symbols:o.symbols}}};
  const classes=classesFor(current),symbols=renderer(current);
  if(o.classes&&!classes||o.symbols&&!symbols)fail('Cấu hình hoặc trường không khớp.');
  if(symbols){
    rulePlan(row,symbols);
    for(const r of symbols.rules)if(Object.keys(r).some(k=>!['title','when','color','outline','size','opacity'].includes(k)))fail('Quy tắc lạ.');
    if(Object.keys(symbols).some(k=>k!=='rules'&&k!=='data')||Array.isArray(symbols.data))fail('Cấu hình lạ.');
  }
  const fields=row.meta.fields.map(f=>f.id);
  if(typeof o.label!=='string'||o.label&&!fields.includes(o.label)||typeof o.expression!=='string')fail('Trường nhãn không khớp.');
  if(o.expression)formula(o.expression,fields,false);
  return {style,patch:{...style,density:mode,glyph:o.glyph??null,classes:classes??null,symbols:symbols??null,labels:labelStyle(o.labels??{}),
    field:o.label,labelRules:bands(o.labelRules,fields,formula),labelExpression:o.expression,hidden:o.hidden===true},warnings:['Thay cả ký hiệu và nhãn của lớp.']};
}
// ArcGIS Pro .lyrx is CIM JSON. Read the one feature layer's simple, unique-value or class-break renderer.
// Nothing is fetched: picture symbols (files, links, embedded images) are refused.
type Cim=Record<string,any>;
function lyrx(raw:string):Cim|null{
  const o=JSON.parse(raw);
  if(o?.type!=='CIMLayerDocument')return null;
  const nested=(v:unknown,depth:number):void=>{
    if(depth>40)fail('Tệp LYRX lồng quá sâu.');
    if(v&&typeof v==='object')for(const x of Object.values(v))nested(x,depth+1);
  };
  nested(o,0);
  const layers=o.layerDefinitions;
  if(!Array.isArray(layers)||layers.length!==1||layers[0]?.type!=='CIMFeatureLayer')fail('Cần đúng một lớp đối tượng ArcGIS.');
  const r=layers[0].renderer;
  if(!['CIMSimpleRenderer','CIMUniqueValueRenderer','CIMClassBreaksRenderer'].includes(r?.type))fail('Chưa hỗ trợ bộ vẽ ArcGIS này.');
  if(/"type":"CIMPicture/.test(JSON.stringify(r)))fail('Không nhận ảnh hoặc liên kết trong ký hiệu ArcGIS.');
  return r;
}
const px=(pt:unknown)=>Number(pt)*4/3;
function cimColor(c:Cim|undefined){
  const v=c?.values;
  if(c?.type!=='CIMRGBColor'||!Array.isArray(v)||v.length<3||v.length>4)fail('Chỉ nhận màu RGB của ArcGIS.');
  return {color:clean('#'+v.slice(0,3).map((n:unknown)=>Math.round(range(Number(n),0,255)).toString(16).padStart(2,'0')).join('')),
    opacity:range(Number(v[3]??100)/100,0,1)};
}
function cimMarker(g:Cim|undefined,warnings:Set<string>){
  if(g?.curveRings)return null;
  const ring:number[][]|undefined=Array.isArray(g?.rings)&&g.rings.length===1?g.rings[0]:undefined;
  const closed=ring&&ring.length>1&&ring[0][0]===ring.at(-1)![0]&&ring[0][1]===ring.at(-1)![1];
  const p=closed?ring.slice(0,-1):[];
  if(p.length===3)return 'triangle';
  if(p.length===10)return 'star';
  if(p.length===4)return p.every((a,i)=>a[0]===p[(i+1)%4][0]||a[1]===p[(i+1)%4][1])?'square':'diamond';
  const lines:number[][][]|undefined=g?.paths;
  if(Array.isArray(lines)&&lines.length===2&&lines.every(l=>l.length===2))
    return lines.every(([a,b])=>a[0]===b[0]||a[1]===b[1])?'cross':'x';
  warnings.add('Hình điểm ArcGIS chưa hỗ trợ. Sẽ dùng hình tròn.');
  return null;
}
function cimSymbol(ref:Cim,kind:string,initial:Snapshot,warnings:Set<string>){
  const s=ref?.type==='CIMSymbolReference'?ref.symbol:fail('Thiếu ký hiệu ArcGIS.');
  if(s?.type!==({marker:'CIMPointSymbol',line:'CIMLineSymbol',fill:'CIMPolygonSymbol'} as Cim)[kind])fail('Kiểu không cùng loại hình học.');
  const layers:Cim[]=(Array.isArray(s.symbolLayers)?s.symbolLayers:fail('Thiếu lớp ký hiệu.')).filter((l:Cim)=>l?.enable!==false);
  const style={...initial},stroke=layers.find(l=>l?.type==='CIMSolidStroke'),used=new Set([stroke]);
  const width=(w:unknown)=>{
    const n=px(w);
    if(n>=1)return range(n,1,12);
    range(n,0,1);warnings.add('Nét dưới 1 px được nâng lên 1 px.');
    return 1;
  };
  let symbol:string|null=null;
  if(kind==='marker'){
    const m=layers[0],g=m?.markerGraphics?.[0];
    if(m?.type!=='CIMVectorMarker')fail('Chỉ nhận ký hiệu điểm dạng vector của ArcGIS.');
    used.add(m);
    style.radius=range(px(m.size)/2,2,20);
    const parts:Cim[]=(g?.symbol?.symbolLayers??[]).filter((l:Cim)=>l?.enable!==false);
    // ArcGIS lists the outline stroke before the fill: the marker colour is the fill's, the stroke's only without a fill.
    Object.assign(style,cimColor((parts.find(l=>l?.type==='CIMSolidFill')??parts.find(l=>l?.type==='CIMSolidStroke'))?.color));
    symbol=cimMarker(g?.geometry,warnings);
  }else if(kind==='line'){
    Object.assign(style,cimColor((stroke??fail('Thiếu nét ArcGIS.')).color));
    style.width=width(stroke!.width);
    const dashes=(stroke!.effects??[]).find((e:Cim)=>e?.type==='CIMGeometricEffectDashes')?.dashTemplate;
    symbol=sldGlyph('line','',0,false,false,Array.isArray(dashes)?dashes.map(px).join(' '):'',style.width,warnings);
  }else{
    const solid=layers.find(l=>l?.type==='CIMSolidFill'),hatches=layers.filter(l=>l?.type==='CIMHatchFill');
    if(stroke)style.width=width(stroke.width);
    if(hatches.length){
      hatches.forEach(h=>used.add(h));
      const angles=hatches.map(h=>(Math.round(Number(h.rotation)||0)%180+180)%180).sort((a,b)=>a-b).join(',');
      const names:Record<string,string>={'0':'horizontal','90':'vertical','45':'diagonal-up','135':'diagonal-down','0,90':'cross','45,135':'diagonal-cross'};
      symbol=Object.hasOwn(names,angles)?names[angles]:'solid';
      if(symbol==='solid')warnings.add('Mẫu ký hiệu chưa hỗ trợ. Sẽ dùng hình mặc định.');
      Object.assign(style,cimColor((hatches[0].lineSymbol?.symbolLayers??[]).find((l:Cim)=>l?.type==='CIMSolidStroke')?.color));
    }else if(solid){used.add(solid);Object.assign(style,cimColor(solid.color))}
    else{symbol='none';Object.assign(style,cimColor((stroke??fail('Thiếu nét hoặc màu tô ArcGIS.')).color))}
  }
  if(layers.some(l=>!used.has(l)))warnings.add('Chỉ lấy lớp ký hiệu chính.');
  return {style,symbol:symbol==='solid'?null:symbol};
}
function parseSymbol(node:Element,qgis:boolean,kind:string,initial:Snapshot,warnings:Set<string>){
  const style={...initial};
  let symbol:string|null=null;
  if(qgis){
    if(attr(node,'type')!==kind)fail('Kiểu không cùng loại hình học.');
    const layer=one(node,'layer')??fail('Thiếu ký hiệu.');
    if(all(node,'layer').length>1)warnings.add('Chỉ lấy lớp ký hiệu đầu tiên.');
    if(attr(layer,'class')!==(kind==='marker'?'SimpleMarker':kind==='line'?'SimpleLine':'SimpleFill'))fail('Chưa hỗ trợ loại ký hiệu QGIS này.');
    const opts=new Map([...all(layer,'Option'),...all(layer,'prop')].map(el=>[attr(el,'name')||attr(el,'k'),attr(el,'value')||attr(el,'v')]));
    const rgba=opts.get(kind==='line'?'line_color':'color')??'';
    const parts=rgba.split(',').slice(0,4).map(Number);
    style.color=swatch(rgba)?clean(rgba):clean('#'+parts.slice(0,3).map(n=>range(n,0,255).toString(16).padStart(2,'0')).join(''));
    style.opacity=range(Number(attr(node,'alpha')||1),0,1)*range((parts[3]??255)/255,0,1);
    const key=kind==='marker'?'size':kind==='line'?'line_width':'outline_width';
    const unit=opts.get(key+'_unit')||'MM';
    if(!['MM','Pixel','Pixels'].includes(unit))fail('Cần kích thước theo mm hoặc pixel.');
    if(opts.has(key)){
      const amount=Math.round(Number(opts.get(key))*(unit==='MM'?96/25.4:1)*1000)/1000;
      if(kind==='marker')style.radius=range(amount/2,2,20);
      else if(kind==='line'||amount>=1)style.width=range(amount,1,12);
      else{range(amount,0,1);style.width=1;warnings.add('Viền dưới 1 px được nâng lên 1 px.')}
    }
    symbol=qgisGlyph(kind,opts,style.width,warnings);
    warnings.add('Quy đổi mm ở 96 dpi. Bỏ hiệu ứng và ràng buộc dữ liệu.');
  }else{
    const which=kind==='marker'?'Point':kind==='line'?'Line':'Polygon';
    const part=one(node,which+'Symbolizer')??fail('Không có ký hiệu phù hợp với hình học.');
    const props=new Map([...all(part,'CssParameter'),...all(part,'SvgParameter')].map(el=>[attr(el,'name'),el.textContent?.trim()]));
    const graphic=!!one(part,'GraphicFill');
    const fill=!!one(part,'Fill');
    const key=kind==='line'||!fill||graphic?'stroke':'fill';
    style.color=clean(props.get(key));
    style.opacity=range(Number(props.get(key+'-opacity')??1),0,1);
    if(kind==='marker')style.radius=range(Number(one(part,'Size')?.textContent??10)/2,2,20);
    else if(props.get('stroke-width'))style.width=range(Number(props.get('stroke-width')),1,12);
    symbol=sldGlyph(kind,one(part,'WellKnownName')?.textContent?.trim().toLowerCase()??'',
      Number(one(part,'Rotation')?.textContent??0),fill,graphic,props.get('stroke-dasharray')??'',style.width,warnings);
    warnings.add('Đơn vị pixel. Bỏ hiệu ứng, mức tỷ lệ và nhãn.');
  }
  return {style,symbol};
}
export function decode(text:string,row:LayerState):Preview{
  if(!row.meta.readable)fail('Không có quyền đọc.');
  const raw=limit(text).trim();
  const cim=raw.startsWith('{')?lyrx(raw):undefined;
  if(cim===null)return readTemplate(raw,row);
  let root:Element|undefined;
  if(!cim){
    if(/<!ENTITY|<!DOCTYPE[^>]*(?:\[|SYSTEM)|<\?(?!xml\s)/i.test(raw))fail('Không cho phép thực thể hoặc tài nguyên ngoài.');
    const stripped=raw.replace(/<!DOCTYPE\s+qgis\s+PUBLIC\s+['"][^'"]*['"]\s+['"][^'"]*['"]\s*>/i,'');
    if(/<!DOCTYPE/i.test(stripped))fail('Khai báo XML không được hỗ trợ.');
    root=new DOMParser().parseFromString(stripped,'application/xml').documentElement;
    if(root.getElementsByTagName('*').length>12000||one(root,'parsererror')||!['qgis','StyledLayerDescriptor'].includes(root.localName))fail('Cần QML hoặc SLD hợp lệ.');
    if(['ExternalGraphic','OnlineResource','Include','script','ResourceLocator'].some(k=>one(root!,k)))fail('Không nhận liên kết hoặc mã từ tệp kiểu.');
  }
  const q=root?.localName==='qgis',kind=group(row),initial=base(row),warnings=new Set<string>();
  const glyphs=new Set<string|null>();
  const read=(e:Element|Cim)=>{
    const parsed=cim?cimSymbol(e as Cim,kind,initial,warnings):parseSymbol(e as Element,q,kind,initial,warnings);
    glyphs.add(parsed.symbol);
    return parsed.style;
  };
  let field='',category=false;
  const styles:Snapshot[]=[],labels:string[]=[],edges:number[]=[];
  function interval(a:string,b:string){
    const lo=Number(a),hi=Number(b);
    if(!a||!b||!Number.isFinite(lo)||!Number.isFinite(hi)||hi<lo||hi===lo&&edges.length||edges.length&&edges.at(-1)!==lo)fail('Khoảng phân lớp không liên tục.');
    if(!edges.length)edges.push(lo);
    edges.push(hi);
  }
  if(cim){
    if(cim.type==='CIMSimpleRenderer')styles.push(read(cim.symbol));
    else if(cim.type==='CIMUniqueValueRenderer'){
      category=true;
      if(!Array.isArray(cim.fields)||cim.fields.length!==1)fail('Chỉ nhận phân loại theo một trường.');
      field=String(cim.fields[0]);
      for(const c of (Array.isArray(cim.groups)?cim.groups:[]).flatMap((g:Cim)=>Array.isArray(g?.classes)?g.classes:[])){
        const v=c?.values?.[0]?.fieldValues;
        if(styles.length>=32)fail('Quá nhiều lớp màu.');
        if(!Array.isArray(c?.values)||c.values.length!==1||!Array.isArray(v)||v.length!==1)fail('Mỗi nhóm ArcGIS cần đúng một giá trị.');
        if(v[0]==='<Null>')fail('Chưa hỗ trợ nhóm <Null> của ArcGIS.');
        labels.push(String(v[0]));styles.push(read(c.symbol));
      }
    }else{
      field=String(cim.field??'');
      let lower=String(cim.minimumBreak??'');
      for(const b of Array.isArray(cim.breaks)?cim.breaks:[]){
        const upper=String(b?.upperBound??'');
        interval(lower,upper);lower=upper;styles.push(read(b.symbol));
      }
    }
    warnings.add('Quy đổi điểm (pt) sang pixel ở 96 dpi. Bỏ hiệu ứng, nhãn và mức tỷ lệ.');
  }else if(q){
    const r=one(root!,'renderer-v2')??fail('Thiếu renderer-v2.');
    const type=attr(r,'type');
    const symbols=one(r,'symbols')??fail('Thiếu danh sách ký hiệu.');
    const list=Array.from(symbols.children).filter(e=>e.localName==='symbol');
    if(type==='singleSymbol')styles.push(read(list[0]??fail('Thiếu ký hiệu.')));
    else{
      category=type==='categorizedSymbol';
      if(!category&&type!=='graduatedSymbol')fail('Chưa hỗ trợ bộ vẽ này.');
      field=attr(r,'attr');
      for(const entry of all(r,category?'category':'range')){
        if(styles.length>=32)fail('Quá nhiều lớp màu.');
        if(attr(entry,'render')==='false')warnings.add('Nhóm đã tắt sẽ hiện trở lại.');
        if(category)labels.push(attr(entry,'value'));else interval(attr(entry,'lower'),attr(entry,'upper'));
        styles.push(read(list.find(el=>attr(el,'name')===attr(entry,'symbol'))??fail('Sai mã ký hiệu.')));
      }
    }
    if(one(root!,'labeling'))warnings.add('Giữ nhãn đang có của lớp.');
  }else{
    const rules=all(root!,'Rule');
    if(rules.length>32||all(root!,'NamedLayer').length!==1)fail('Chỉ nhận một lớp và tối đa 32 nhóm.');
    for(const r of rules){
      const f=one(r,'Filter');
      if(f){
        const keys=all(f,'PropertyName').map(e=>e.textContent??''),values=all(f,'Literal').map(e=>e.textContent??'');
        if(!field)field=keys[0]??'';
        if(!field||keys.some(k=>k!==field)||values.length!==keys.length)fail('Điều kiện không cùng trường.');
        if(values.length===1&&one(f,'PropertyIsEqualTo')&&!edges.length){
          category=true;labels.push(values[0]);
        }else if(!category&&values.length===2&&one(f,'And')&&
          (one(f,'PropertyIsGreaterThan')||one(f,'PropertyIsGreaterThanOrEqualTo'))&&one(f,'PropertyIsLessThanOrEqualTo'))interval(values[0],values[1]);
        else fail('Chưa hỗ trợ điều kiện SLD này.');
      }else if(rules.length!==1||one(r,'ElseFilter'))fail('SLD trộn nhiều kiểu điều kiện.');
      styles.push(read(r));
    }
  }
  const style=styles[0]??fail('Chưa có ký hiệu.');
  let classes:Classes|null=null;
  if(field||labels.length||edges.length){
    const f=row.meta.fields.find(k=>k.id===field)??fail('Trường phân loại không tồn tại.');
    if(!category&&(!numericField(f)||edges.length>10))fail('Cần trường số và tối đa 9 khoảng.');
    const keys=labels.map(v=>{
      if(!v.trim())fail('Không tự suy diễn nhóm rỗng.');
      if(numericField(f)){
        if(!Number.isFinite(Number(v)))fail('Giá trị phân loại không phải số.');
        return categoryId(f.type==='decimal'?v:Number(v));
      }
      if(f.type==='boolean'&&!['true','false'].includes(v))fail('Giá trị logic không hợp lệ.');
      return categoryId(f.type==='boolean'?v==='true':v);
    });
    if(new Set(keys).size!==keys.length)fail('Nhóm phân loại trùng.');
    classes={mode:category?'category':'equal',field,keys,edges,colors:styles.map(s=>s.color).concat(initial.color)};
    warnings.add('Giữ màu gốc cho giá trị khác. Nhãn nhóm lấy theo dữ liệu.');
    if(styles.some(s=>s.width!==style.width||s.radius!==style.radius||s.opacity!==style.opacity))
      warnings.add('Mọi nhóm dùng kích thước và độ đậm của nhóm đầu.');
  }
  if(renderer(row))warnings.add('Bỏ quy tắc cũ của lớp.');
  if(glyphs.size>1)warnings.add('Các nhóm có ký hiệu khác nhau. Sẽ dùng ký hiệu của nhóm đầu.');
  if(density(row))warnings.add('Thay chế độ mật độ bằng điểm đơn.');
  return {style,patch:{...style,density:null,glyph:[...glyphs][0],classes,symbols:null},warnings:[...warnings]};
}
