import {dash} from './symbolGeometry';

type Names=Record<string,string>;
const point:Names={circle:'circle',square:'square',diamond:'diamond',star:'star',triangle:'triangle',cross:'cross',x:'cross2'};
const pen:Names={solid:'solid',dot:'dot',dash:'dash','dash-dot':'dash dot','dash-dot-dot':'dash dot dot','long-dash':'dash'};
const brush:Names={solid:'solid',none:'no',horizontal:'horizontal',vertical:'vertical',cross:'cross',
  'diagonal-up':'b_diagonal','diagonal-down':'f_diagonal','diagonal-cross':'diagonal_x'};
const hatching:Names={horizontal:'shape://horline',vertical:'shape://vertline',cross:'shape://plus',
  'diagonal-up':'shape://slash','diagonal-down':'shape://backslash','diagonal-cross':'shape://times'};
const name=(map:Names,key:string)=>Object.hasOwn(map,key)?map[key]:undefined;
const find=(map:Names,v:string)=>Object.keys(map).find(k=>map[k]===v);
const identifiers=(type:string)=>type==='line'?pen:type==='marker'?point:brush;
export function compatible(type:string,key?:string){
  return !key||!!name(identifiers(type),key);
}
export function qgisName(type:string,key=''){
  return name(identifiers(type),key)??(type==='marker'?'circle':'solid');
}
export function markName(key=''){
  return key==='x'?'x':key==='diamond'?'square':qgisName('marker',key);
}
// QGIS 3.44 imports shape:// hatch names as circles. Prefer marks it
// actually reads and accept both its brush names and legacy SLD aliases.
const strokes:Record<string,number>={horizontal:90,vertical:0,'diagonal-up':45,'diagonal-down':135};
export function fillName(key=''){
  if(Object.hasOwn(strokes,key))return {mark:'line',angle:strokes[key]};
  if(key==='cross'||key==='diagonal-cross')return {mark:key==='cross'?'cross':'x',angle:0};
}
function brushName(mark:string,rotation:number){
  if(mark==='line')return Object.keys(strokes).find(k=>strokes[k]===(rotation%180+180)%180);
  if(rotation)return;
  return find(hatching,mark)??find(hatching,'shape://'+mark)??(mark==='cross'?'cross':mark==='x'?'diagonal-cross':undefined);
}
function pattern(text:string,width:number){
  const parts=text.trim().split(/[,;\s]+/).map(Number);
  return Object.keys(pen).find(key=>{
    const values=dash(key);
    return values&&values.length===parts.length&&values.every((v,i)=>Math.abs(v*width-parts[i])<.01);
  });
}
function resolve(id:string|undefined,warnings:Set<string>){
  if(!id)warnings.add('Mẫu ký hiệu chưa hỗ trợ. Sẽ dùng hình mặc định.');
  return id==='circle'||id==='solid'?null:id??null;
}
export function qgisGlyph(type:string,opts:Map<string,string>,width:number,warnings:Set<string>){
  if(type==='line'&&opts.get('use_custom_dash')==='1'){
    const unit=opts.get('customdash_unit')??'MM';
    return resolve(['MM','Pixel','Pixels'].includes(unit)?pattern(opts.get('customdash')??'',width*(unit==='MM'?25.4/96:1)):undefined,warnings);
  }
  const key=type==='marker'?'name':type==='line'?'line_style':'style';
  return resolve(find(identifiers(type),opts.get(key)||qgisName(type)),warnings);
}
export function sldGlyph(type:string,mark:string,rotation:number,fill:boolean,graphic:boolean,dashes:string,width:number,warnings:Set<string>){
  if(type==='line')return resolve(dashes&&dashes!=='none'?pattern(dashes,width):'solid',warnings);
  if(type==='fill')return resolve(!fill?'none':graphic?brushName(mark,rotation):'solid',warnings);
  if(rotation===45&&mark==='square')return 'diamond';
  if(rotation)warnings.add('Không kèm góc quay của điểm.');
  return resolve(mark==='x'?'x':find(point,mark||'circle'),warnings);
}
