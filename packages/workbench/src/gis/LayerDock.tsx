import {SymbolKey} from './SymbolKey';
import {glyph} from './mapLabels';
import {ThemeControls} from './ThemeControls';
import {IconPalette} from '@arco-design/web-react/icon';
import {renderer} from './styleRules';
import {classesFor} from './classification';
import {ClassLegend} from './ClassificationEditor';
import {Fragment} from 'react';
import {collectSources,sourceMime} from './sourceCatalog';
import {indicators} from './LayerRowTools';
import {DesktopContext} from './desktopContext';
import {BasemapPicker} from './cartography';
import {SpatialTools} from '../SpatialTools';
import {useContext,useEffect,useRef,useState} from 'react';
import {createPortal} from 'react-dom';
import {IconInfoCircle,IconSearch,IconBranch,IconStorage,IconFolder,IconDown,IconRight,IconLocation,IconRefresh,IconPlus,IconFolderAdd,IconEye,IconEyeInvisible,IconExpand,IconShrink} from '@arco-design/web-react/icon';
import {GisError,type GisClient} from './api';
import {treeRows} from './layerTree';
import {outsideScale} from './symbolLegend';
import {useFrameFilter,useGis} from './projectModel';
import {describe,type LayerState} from './useProject';
import {CreateDialog} from './ProjectTools';
import {normalizeSearchText} from '../registries';
import {useMapCommands} from './commands';

export function Swatch({row}:{row:LayerState}){
  const kind=row.meta.geometryType,custom=glyph(row);
  const rules=renderer(row)?.rules;
  const colors=rules?.length?rules.slice(0,3).map(r=>r.color):classesFor(row)?.colors.slice(0,3);
  return <svg className="ovg-layer-key" width="19" height="18" viewBox="0 0 20 18" aria-hidden="true"
    style={{color:row.color,opacity:row.ref?.style?.opacity??1}}>
    {custom?<SymbolKey kind={kind} glyph={custom} size={kind.endsWith("Point")?row.ref?.style?.radius:row.ref?.style?.width}/>:colors?colors.map((fill,i)=><rect key={i} fill={fill} x={1+i*18/colors.length} y="3" width={18/colors.length} height="12" rx="1"/>):kind.endsWith('Point')?<circle cx="10" cy="9" r={Math.min(7,row.ref?.style?.radius??5)} fill="currentColor"/>:
      kind.endsWith('LineString')?<path d="M1 13L7 5L12 10L19 3" fill="none" stroke="currentColor" strokeWidth={Math.min(5,row.ref?.style?.width??2)}/>:
      <path d="M2 14L4 4L13 2L18 8L15 15Z" stroke="currentColor" fill="currentColor" fillOpacity=".3" strokeWidth="1.6"/>}
  </svg>;
}
export function Legend(){
  const m=useGis();
  const [frame,limit]=useState(false),[tree,follow]=useState(false);
  const scoped=frame&&!m.alternate;
  const inFrame=useFrameFilter(scoped);
  const ordered=tree&&m.themes.custom?treeRows(m.layers):m.themes.ordered;
  const rows=ordered.filter(r=>r.visible&&r.meta.readable&&(!scoped||inFrame?.has(r.meta.id)));
  return <div className="gis-panel ovg-catalog ovg-legend" aria-label="Ký hiệu các lớp">
    {m.desktop&&<div className="ovg-legend-options">
      {!m.alternate&&<label title="Chỉ lớp có hình đã tải trong vùng nhìn"><input type="checkbox" checked={frame} onChange={e=>limit(e.target.checked)}/>Trong khung 2D</label>}
      {m.themes.custom&&<select aria-label="Thứ tự chú giải" value={tree?'tree':'draw'} onChange={e=>follow(e.target.value==='tree')}>
        <option value="draw">Thứ tự vẽ</option><option value="tree">Cây lớp</option>
      </select>}
    </div>}
    {!rows.length&&<p>{scoped?inFrame?'Không có hình đã tải trong khung.':'Đang xác định vùng nhìn…':'Chưa có lớp đang hiển thị.'}</p>}
    {rows.map(row=><Fragment key={row.meta.id}><button disabled={m.busy||m.doc.working||!!m.doc.pending} onClick={()=>{
      m.activate(row.meta.id,false);m.open('style');
    }}><Swatch row={row}/><span>{row.ref?.group&&<small>{row.ref.group.split('/').join(' › ')}</small>}{m.layerTitles.get(row.meta.id)}{outsideScale(row,m.coverage?.zoom)&&<small>Ngoài tỷ lệ</small>}{indicators(row)&&<small>{indicators(row)}</small>}</span></button><ClassLegend row={row} items={m.filteredLayerId===row.meta.id?m.rows:undefined}/></Fragment>)}
  </div>;
}

type Sources=Awaited<ReturnType<GisClient['projectSources']>>['sources'];
export function BrowserPanel(){
  const m=useGis();
  const [expanded,expand]=useState(true);
  const [filter,search]=useState('');
  const desktop=useContext(DesktopContext);
  const maps=useContext(SpatialTools)?.cartography;
  const [list,setList]=useState(!m.scope.projectId);
  const [xyz,setXYZ]=useState(false);

  const query=normalizeSearchText(filter);

  return <section className="gis-panel ovg-catalog ovg-browser" aria-label="Trình duyệt dữ liệu">
    {!m.scope.projectId&&desktop&&<>
      <div className="ovg-browser-head">
        <input type="search" placeholder="Lọc dự án…" aria-label="Tìm trong dự án GIS" value={filter}
          onChange={e=>search(e.target.value)} onKeyDown={e=>{if(e.key==='Escape')search('');}}/>
      </div>
      <button className="ovg-browser-root" aria-expanded={list||!!query} onClick={()=>setList(!list)}>
        {list||query?<IconDown/>:<IconRight/>}<IconFolder/>Dự án trong tổ chức</button>
      {(list||query)&&<div className="ovg-browser-branch">
        {desktop.projects.filter(p=>normalizeSearchText(p.name).includes(query)).map(p=>
          <button key={p.id} aria-label={'Mở dự án '+p.name} disabled={desktop.locked} onClick={()=>p.id===m.scope.projectId?m.open('map'):desktop.select(p.id)}>
          <IconLocation/><span>{p.name}</span></button>)}
        {!query&&<button disabled={desktop.locked||m.doc.dirty} onClick={desktop.create}><IconPlus/>Thêm dự án</button>}
      </div>}
    </>}
    {!!m.scope.projectId&&<>
    <button className="ovg-browser-root" title="Nguồn dữ liệu dự án" aria-expanded={expanded} onClick={()=>expand(!expanded)}>
      {expanded?<IconDown/>:<IconRight/>}<IconStorage/>PostGIS</button>
    {expanded&&<SourceBrowser back={()=>m.open('layers')}/>}
    {maps&&<>
      <button className="ovg-browser-root" aria-expanded={xyz} onClick={()=>setXYZ(!xyz)}>
        {xyz?<IconDown/>:<IconRight/>}<IconBranch/>XYZ Tiles</button>
      {xyz&&<div className="ovg-browser-branch"><BasemapPicker label="Nền từ trình duyệt" value={m.terrain}
        change={v=>{m.change(v);m.failed(false);m.switchView(false);m.open('map')}}/></div>}
    </>}
    </>}
  </section>;
}

function SourceBrowser({back}:{back:()=>void}){
  const m=useGis();
  const [rows,setRows]=useState<Sources>([]);
  const [next,cursor]=useState<string|null>(null);
  const [filter,search]=useState('');
  const [busy,wait]=useState(false);
  const [error,warn]=useState('');
  const task=useRef<AbortController|null>(null);
  const collect=useRef(collectSources());
  const query=normalizeSearchText(filter);
  async function load(after:string|null){
    task.current?.abort();
    const controller=new AbortController();
    task.current=controller;wait(true);warn('');
    if(!after){collect.current=collectSources();setRows([]);cursor(null);}
    try{
      const page=await m.gis.projectSources(m.scope,after,controller.signal);
      if(controller.signal.aborted)return;
      const ready=collect.current(page);
      setRows(prior=>after?[...prior,...ready]:ready);
      cursor(page.next);
    }catch(e){
      if(controller.signal.aborted)return;
      if(e instanceof GisError&&e.status===401){m.expire();return;}
      if(e instanceof GisError&&e.status===403){setRows([]);cursor(null);}
      warn(e instanceof Error?e.message:describe(e));
    }finally{if(!controller.signal.aborted)wait(false);}
  }
  useEffect(()=>{void load(null);return ()=>task.current?.abort();},[m.scope.organizationId,m.scope.projectId,m.revision]);
  const readable=m.catalogLayers.filter(row=>row.meta.readable);
  const bySource=new Map<string,LayerState[]>();
  for(const row of readable){
    const id=row.meta.sourceId;
    if(!bySource.has(id))bySource.set(id,[]);
    bySource.get(id)!.push(row);
  }
  const layersFor=(id:string)=>bySource.get(id)??[];
  const matching=rows.filter(s=>!query||normalizeSearchText([s.name,s.geometry,'EPSG:'+s.crs,
    ...s.fields.map(f=>f.name),...layersFor(s.id).flatMap(r=>[r.meta.name,m.prefs.get(r.meta.id)?.alias])].join(' ')).includes(query));
  const locked=m.busy||m.loading||m.doc.working||!!m.doc.pending;
  useEffect(()=>()=>{m.transfer.current=null},[m.transfer]);
  return <div className="ovg-catalog">
    <div className="ovg-browser-head">
      <input type="search" aria-label="Tìm nguồn" placeholder="Lọc nguồn PostGIS…" value={filter}
        onKeyDown={e=>{if(e.key==='Escape')search('')}} onChange={e=>search(e.target.value)}/>
      <button aria-label="Làm mới nguồn" title="Làm mới nguồn" disabled={busy} onClick={()=>void load(null)}><IconRefresh/></button>
    </div>
    {busy&&<p role="status">Đang đọc danh mục…</p>}
    {error&&<p role="alert">{error}</p>}
    {!busy&&!error&&!matching.length&&<p>{query?'Không tìm thấy nguồn phù hợp.':'Dự án chưa có nguồn dữ liệu.'}</p>}
    {matching.map(s=><details key={s.id} open={query?true:undefined}>
      <summary aria-label={s.name}>{s.name}</summary>
      <small>{[s.geometry,s.crs?'EPSG:'+s.crs:'',s.count!==null?s.count+' đối tượng':''].filter(Boolean).join(' · ')}</small>
      {s.state!=='ready'&&<p>Nguồn chưa sẵn sàng.</p>}
      {layersFor(s.id).map(r=>{
        const id=r.meta.id;
        const disabled=locked||s.state!=='ready'||!r.meta.processable||r.pending;
        return <div className="ovg-source-entry" key={id}>
          <button type="button" disabled={disabled} draggable={!disabled}
            title="Kéo lên bản đồ hoặc nhấp để mở lớp"
            onDragStart={e=>{
              if(disabled){e.preventDefault();return}
              const nonce=crypto.randomUUID();
              m.transfer.current={id,nonce};
              e.dataTransfer.effectAllowed='copy';
              e.dataTransfer.setData(sourceMime,nonce);
            }}
            onDragEnd={()=>{m.transfer.current=null}}
            onClick={async()=>{if(await m.openSource(id))back()}}>
            <Swatch row={r}/><span>{r.outside?'Thêm lại lớp ':'Mở lớp '}{r.meta.name}</span>
          </button>
          <button type="button" title="Xem thông tin lớp" aria-label={'Thông tin nguồn '+r.meta.name}
            disabled={locked||r.outside} onClick={()=>m.showProperties(id)}><IconInfoCircle/></button>
        </div>;
      })}
      {s.fields.map(f=><div key={f.id} className="ovg-src-field">{f.name}<small>{f.type}</small></div>)}
    </details>)}
    {next&&<button disabled={busy} onClick={()=>void load(next)}>Tải thêm nguồn</button>}
  </div>;
}

export function LayerTools({locked,groups,toggle,filter,toggleFilter,selected,group}:{selected:number;group:()=>void;filter:boolean;toggleFilter:()=>void;locked:boolean;groups:string[];toggle:(s:Set<string>)=>void}){
  const m=useGis();
  const [create,setCreate]=useState(false);
  const [themes,toggleThemes]=useState(false);
  const readable=m.layers.filter(r=>r.meta.readable);
  const addBlocked=locked||m.doc.dirty||!m.doc.allowed;
  const row=m.layer,index=row?m.layers.indexOf(row):-1;
  // Legacy command line UP, DOWN, HIDE and SHOW (LiveApp 0c49d376) act on the active layer.
  useMapCommands('gis.layer_tree',[
    {id:'layer.up',title:'Đưa lớp lên',off:locked||index<=0,run:()=>m.reorder(row!.meta.id,-1)},
    {id:'layer.down',title:'Đưa lớp xuống',off:locked||index<0||index>=m.layers.length-1,run:()=>m.reorder(row!.meta.id,1)},
    {id:'layer.hide',title:'Ẩn lớp đang chọn',off:locked||!row?.meta.readable||!row.visible,run:()=>{m.show(row!,false);m.choose(null)}},
    {id:'layer.show_all',title:'Hiện tất cả lớp',off:locked||!readable.some(r=>!r.visible),run:()=>m.showGroup(readable,true)},
  ]);
  const commands=[
    [IconPlus,'Thêm lớp',addBlocked,()=>setCreate(true)],
    [IconFolderAdd,selected>1?'Gộp '+selected+' lớp đã chọn':'Thêm nhóm cho lớp đang chọn',locked||!selected||!m.doc.allowed,group],
    [IconEye,'Hiện tất cả lớp',locked||!readable.some(r=>!r.visible),()=>m.showGroup(readable,true)],
    [IconEyeInvisible,'Ẩn tất cả lớp',locked||!readable.some(r=>r.visible),()=>{m.choose(null);m.showGroup(readable,false);}],
    [IconExpand,'Mở rộng cây lớp',!groups.length,()=>toggle(new Set())],
    [IconShrink,'Thu gọn cây lớp',!groups.length,()=>toggle(new Set(groups))],
  ] as const;
  return <>
    <div role="toolbar" aria-label="Công cụ lớp" className="ovg-layer-tools">
      {commands.map(([Icon,name,disabled,run])=><button type="button" key={name} title={name} aria-label={name} disabled={disabled} onClick={run}><Icon/></button>)}
      {m.desktop&&<button type="button" title="Lọc cây lớp" aria-label="Lọc cây lớp" aria-pressed={filter} disabled={!m.layers.length} onClick={toggleFilter}><IconSearch/></button>}
      {m.desktop&&<button type="button" title="Chủ đề bản đồ và thứ tự vẽ" aria-label="Chủ đề bản đồ" aria-expanded={themes} disabled={!readable.length}
        onClick={()=>{toggleThemes(!themes);m.themes.report('')}}><IconPalette/></button>}
      <small title={selected>1?'Số lớp đã chọn / tổng số lớp':'Số lớp'}>{selected>1?selected+'/':''}{m.layers.length}</small>
    </div>
    {themes&&!!readable.length&&<ThemeControls close={()=>toggleThemes(false)}/>}
    {!m.layers.length&&<div className="ovg-no-layers">
      <IconBranch/><strong>{m.loading?'Đang tải lớp…':m.failure||(m.catalogLayers.length?'Bản đồ chưa có lớp':'Chưa có lớp dữ liệu')}</strong>
      {!m.loading&&!m.failure&&(m.catalogLayers.length>0?
        <button type="button" disabled={locked} onClick={()=>m.open('browser')}><IconStorage/>Chọn lớp từ PostGIS</button>:
        m.doc.allowed&&<button type="button" disabled={addBlocked} onClick={()=>setCreate(true)}><IconPlus/>Tạo lớp đầu tiên</button>)}
    </div>}
    {create&&createPortal(<CreateDialog client={m.gis} {...m.scope} mode="layer" disabled={addBlocked}
      onCreated={()=>m.refresh()} onExpired={m.expire} close={()=>setCreate(false)}/>,document.body)}
  </>;
}
