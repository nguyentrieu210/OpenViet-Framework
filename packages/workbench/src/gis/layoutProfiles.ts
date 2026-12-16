import type {SerializedDockview} from 'dockview-react';

type Tool={id:string;title:string;hideSingleTab?:boolean;tabEdge?:string};
export type Band='file'|'view'|'map'|'layers'|'edit'|'table'|'tools'|'history';
export const defaultBands:Band[][]=[['file','view','map'],['layers','edit','table','tools','history']];
function validBands(value:unknown):value is Band[][]{
  if(!Array.isArray(value)||value.length!==2||!value.every(v=>Array.isArray(v)&&v.length<=8))return false;
  const ids=value.flat();
  return ids.length===8&&new Set(ids).size===8&&ids.every(id=>defaultBands.flat().includes(id));
}
export type Palette={ids:Band[];x:number;y:number;width?:number;height?:number};
function palettes(value:unknown):{palettes?:Palette[]}{
  if(!Array.isArray(value)||!value.length||value.length>8)return {};
  const seen=new Set<Band>(),result:Palette[]=[];
  for(const item of value){
    if(!item||!Number.isFinite(item.x)||!Number.isFinite(item.y)||
      !Array.isArray(item.ids)||!item.ids.length||item.ids.length>8)return {};
    const ids:Band[]=[];
    for(const id of item.ids){
      if(!defaultBands.flat().includes(id)||seen.has(id))return {};
      ids.push(id);seen.add(id);
    }
    const ratio=(n:number)=>Math.max(0,Math.min(1,n));
    result.push({ids,x:ratio(item.x),y:ratio(item.y),
      ...(Number.isFinite(item.width)?{width:Math.max(136,Math.min(1600,item.width))}:{}),
      ...(Number.isFinite(item.height)?{height:Math.max(68,Math.min(600,item.height))}:{}),
    });
  }
  return {palettes:result};
}
export type Chrome={palettes?:Palette[];bands?:Band[][];project:boolean;layers:boolean;icons:'small'|'medium'|'large'};
export type Profile={version:1;layout:SerializedDockview;chrome:Chrome};
export type Named={name:string;profile:Profile};
export const chromeOptions=(value?:Partial<Chrome>):Chrome=>({
  ...palettes(value?.palettes),
  ...(validBands(value?.bands)?{bands:value.bands}:{}),
  project:value?.project!==false,layers:value?.layers!==false,
  icons:value?.icons==='small'||value?.icons==='large'?value.icons:'medium'
});
const invalid='Bố cục không hợp lệ hoặc có khung chưa được hỗ trợ.';
function check(ok:unknown):asserts ok {if(!ok)throw Error(invalid)}
function obj(value:unknown):Record<string,unknown>{
  check(value&&typeof value==='object'&&!Array.isArray(value));
  return value as Record<string,unknown>;
}
function size(value:unknown){
  check(typeof value==='number'&&Number.isFinite(value)&&value>0&&value<=100000);
  return value;
}
const legacy=new Map(Object.entries({map:'map',layers:'layers',inspector:'details',attributes:'table',comparison:'compare',temporal:'temporal'}));
type Box={width:number;height:number};
function position(input:unknown,box:Box){
  const p=obj(input);
  function axis(start:unknown,end:unknown,length:number,available:number){
    const offset=typeof start==='number'?start:typeof end==='number'?available-end-length:0;
    check(Number.isFinite(offset));
    return Math.max(0,Math.min(available-length,offset));
  }
  const width=Math.min(size(box.width),Math.max(140,size(p.width)));
  const height=Math.min(size(box.height),Math.max(72,size(p.height)));
  return {width,height,left:axis(p.left,p.right,width,box.width),top:axis(p.top,p.bottom,height,box.height)};
}

// Only reconstruct split geometry and tab references. Never deserialize supplied
// DOM options, renderers, params, custom components or external window URLs.
export function profile(input:unknown,tools:readonly Tool[],box?:Box):Profile{
  const envelope=obj(input);
  check(envelope.version===1);
  const layout=obj(envelope.layout),grid=obj(layout.grid),source=obj(layout.panels);
  check(!layout.popoutGroups&&!layout.edgeGroups);
  const prefix='domain:openviet_gis:';
  const catalogue=new Map(tools.map(t=>[prefix+t.id,t]));
  const panels:SerializedDockview['panels']={};
  const seen=new Set<string>(),groups=new Set<string>();
  function name(value:unknown){
    check(typeof value==='string'&&Object.hasOwn(source,value));
    const state=obj(source[value]);
    check(state.id===value&&state.contentComponent===value);
    const id=legacy.has(value)?prefix+legacy.get(value):value;
    check(catalogue.has(id));
    return id;
  }
  function group(raw:unknown,floating=false){
    const g=obj(raw);
    check(typeof g.id==='string'&&/^[a-zA-Z0-9_:-]{1,80}$/.test(g.id)&&!groups.has(g.id));
    groups.add(g.id);
    check(Array.isArray(g.views)&&g.views.length&&g.views.length<=tools.length);
    const views=g.views.map(key=>{
      const id=name(key);
      check(!seen.has(id)&&(!floating||id!==prefix+'map'));
      seen.add(id);
      panels[id]={id,contentComponent:id,tabComponent:'props.defaultTabComponent',title:catalogue.get(id)!.title};
      return id;
    });
    const activeView=g.activeView===undefined?views[0]:name(g.activeView);
    check(views.includes(activeView));
    return {id:g.id,views,activeView,
      ...(views.length===1&&catalogue.get(activeView)!.hideSingleTab?{hideHeader:true}:{}),
      ...(g.headerPosition==='bottom'||views.some(id=>catalogue.get(id)!.tabEdge==='bottom')?{headerPosition:'bottom'}:{})};
  }
  let count=0;
  function node(value:unknown,depth:number):unknown{
    check(++count<=96&&depth<=16);
    const n=obj(value),extent=size(n.size);
    if(n.type==='leaf'&&depth>0)return {type:'leaf',size:extent,data:group(n.data)};
    check(n.type==='branch'&&Array.isArray(n.data)&&n.data.length&&n.data.length<=tools.length);
    return {type:'branch',size:extent,data:n.data.map(child=>node(child,depth+1))};
  }
  const width=size(grid.width),height=size(grid.height);
  const orientation=grid.orientation;
  check(orientation==='HORIZONTAL'||orientation==='VERTICAL');
  const root=node(grid.root,0);
  const floats=layout.floatingGroups??[];
  check(Array.isArray(floats)&&floats.length<=tools.length);
  const floatingGroups=floats.map(value=>{
    const f=obj(value);
    return {data:group(f.data,true),position:position(f.position,box??{width,height})};
  });
  check(seen.has(prefix+'map')&&seen.size===Object.keys(source).length);
  const activeGroup=layout.activeGroup;
  check(activeGroup===undefined||typeof activeGroup==='string'&&groups.has(activeGroup));
  return {version:1,chrome:chromeOptions(envelope.chrome as Chrome),layout:{
    grid:{root,width,height,orientation},panels,activeGroup,...(floatingGroups.length?{floatingGroups}:{})
  } as SerializedDockview};
}
export function readLibrary(raw:string|null,tools:readonly Tool[]):Named[]{
  if(raw===null)return [];
  const list:unknown=JSON.parse(raw);
  check(Array.isArray(list)&&list.length<=32);
  return list.map(entry=>{
    const {name,profile:item}=obj(entry);
    check(typeof name==='string'&&name.trim()&&name.length<=64);
    return {name,profile:profile(item,tools)};
  });
}

export type DockPreset='qgis'|'map'|'analysis';

// Built-in choices and imported layouts pass through the same panel whitelist.
// Reuse the live map panel so changing the layout retains the user's camera.
export function preset(id:DockPreset,tools:readonly Tool[],box:Box){
  const width=Math.round(box.width),height=Math.round(box.height);
  const panels:Record<string,{id:string;contentComponent:string}>={};
  const column=id==='analysis'?Math.min(420,Math.max(190,Math.floor(width*.29)))
    :Math.min(300,Math.max(170,Math.floor(width*.23)));
  const inspector=Math.min(288,Math.max(170,Math.floor(width*.21)));
  const source=Math.min(174,Math.max(100,Math.round(height*.3)));
  const table=Math.min(246,Math.max(100,Math.round(height*.34)));
  function leaf(size:number,title:string,...tabs:string[]){
    const views=[title,...tabs].map(name=>{
      const tag='domain:openviet_gis:'+name;
      panels[tag]={id:tag,contentComponent:tag};
      return tag;
    });
    return {type:'leaf',size,data:{id:'preset-'+title,views,activeView:views[0]}};
  }
  const stack=(size:number,...data:ReturnType<typeof leaf>[])=>({type:'branch',size,data});
  const data=id==='map'
    ?[leaf(column,'layers'),leaf(width-column,'map')]
    :id==='analysis'
      ?[leaf(inspector,'details','browser'),leaf(width-column-inspector,'map'),
        stack(column,leaf(height-table,'layers','legend'),leaf(table,'table'))]
      :[stack(column,leaf(source,'browser'),leaf(height-source,'layers','legend')),
        stack(width-column,leaf(height-table,'map'),leaf(table,'table'))];
  const grid={width,height,orientation:'HORIZONTAL',root:{type:'branch',size:height,data}};
  return profile({version:1,chrome:{icons:id==='map'?'small':'medium'},
    layout:{grid,panels,activeGroup:'preset-map'}},tools,box);
}
