import {useEffect,useLayoutEffect,useMemo,useRef,useState} from 'react';
import {IconClose,IconRefresh,IconStorage,IconPublic} from '@arco-design/web-react/icon';
import {GisError,type ProviderSample,type ProviderSource,type GisFeature} from './api';
import {GisMap} from './GisMap';
import {useGis} from './projectModel';
import {describe} from './useProject';
import {normalizeSearchText} from '../registries';
import {catalog,conversion,outside} from './displayCrs';
import {sameSource} from './sourceCatalog';
import {sampleRows} from './sourcePreview';
import {Swatch} from './LayerDock';
import {ProjectServices} from './ProjectServices';
import './sourceManager.css';

const geometryNames=new Map([['Point','Điểm'],['Polygon','Vùng'],['LineString','Đường'],
  ['MultiPoint','Đa điểm'],['MultiPolygon','Đa vùng'],['MultiLineString','Đa đường']]);
const geometryName=(type:string)=>geometryNames.get(type)??type;

function Sample({features,code}:{features:GisFeature[];code:number}){
  const crs=catalog.find(c=>c.code===code)!;
  const [projected,set]=useState<{code:number;transform?:Awaited<ReturnType<typeof conversion>>}>();
  useEffect(()=>{
    if(code===4326)return;
    let live=true;
    conversion(crs).then(transform=>{if(live)set({code,transform})},()=>{if(live)set({code})});
    return ()=>{live=false};
  },[crs]);
  const rows=useMemo(()=>sampleRows(features),[features]);
  const layers=useMemo(()=>[{id:'sample',name:'Mẫu',features}], [features]);
  if(!features.length)return <p>Lớp chưa có đối tượng.</p>;
  return <>
    <div className="ovg-source-map"><GisMap review="source" layers={layers} tool="pan" grid={{visible:false,change:()=>{}}} onSelect={()=>{}}/></div>
    <div className="ovg-source-table"><table>
      <thead><tr><th>Đối tượng</th><th>Hình học</th><th>Đỉnh đầu · EPSG:{code}</th></tr></thead>
      <tbody>{rows.map(({id,name,type,xy})=>{
        let coords='—';
        if(xy){
          if(outside(crs,xy))coords='Ngoài múi chiếu';
          else if(code===4326)coords=xy.map(x=>x.toFixed(6)).join(', ');
          else if(projected?.code!==code)coords='Đang đổi hệ…';
          else try{
            const pair=projected.transform?.(xy);
            coords=pair?.every(Number.isFinite)?pair.map(x=>x.toFixed(2)).join(', ')+' m':'Lỗi đổi hệ';
          }catch{coords='Lỗi đổi hệ'}
        }
        return <tr key={id}><td title={name}>{name}</td><td>{geometryName(type)}</td><td>{coords}</td></tr>;
      })}</tbody>
    </table></div>
  </>;
}

export function SourceManager({close}:{close:()=>void}){
  const m=useGis();
  const ref=useRef<HTMLDialogElement>(null);
  const [external,switchSource]=useState(false);
  const [connections,list]=useState<ProviderSource[]>([]);
  const [target,manage]=useState<Parameters<typeof ProjectServices>[0]['target']>();
  const [query,search]=useState('');
  const [id,choose]=useState('');
  const [code,change]=useState(4326);
  const [sample,show]=useState<ProviderSample>();
  const [busy,wait]=useState('');
  const [error,warn]=useState('');
  const op=useRef<AbortController|null>(null);
  const layer=!external?m.catalogLayers.find(r=>r.meta.id===id&&r.meta.readable):undefined;
  const remote=external?connections.find(r=>r.id===id):undefined;
  const key=normalizeSearchText(query);
  const rows=external?connections.map(c=>({id:c.id,name:c.name,detail:c.protocol.toUpperCase()+' · '+c.layer})):
    m.catalogLayers.filter(r=>r.meta.readable).map(r=>({id:r.meta.id,name:r.meta.name,
      detail:geometryName(r.meta.geometryType)+' · EPSG:'+r.meta.nativeCrs+' · '+(r.meta.featureCount??'—')}));
  const matches=rows.filter(r=>normalizeSearchText(r.name+' '+r.detail).includes(key));
  function cancel(){
    op.current?.abort();op.current=null;
    wait('');
  }
  function reset(){
    manage(undefined);cancel();choose('');show(undefined);warn('');m.stopSource();
  }
  useLayoutEffect(()=>{
    ref.current!.showModal();
    return ()=>{op.current?.abort();ref.current?.close()};
  },[]);
  async function request(label:string,run:(signal:AbortSignal)=>Promise<void>,provider=external){
    cancel();warn('');wait(label);
    const ctrl=new AbortController();op.current=ctrl;
    try{await run(ctrl.signal)}
    catch(e){
      if(ctrl.signal.aborted)return;
      if(e instanceof GisError&&e.status===401){m.expire();return}
      if(e instanceof GisError&&e.code==='LAYER_READ_REVOKED'){close();m.choose(null);m.refresh();return}
      if(e instanceof GisError&&e.status===403&&!provider){m.expire();return}
      warn(e instanceof GisError&&e.code==='PROVIDER_DISABLED'?'Máy chủ chưa cho phép xem trước kết nối này.':describe(e));
    }finally{if(op.current===ctrl){op.current=null;wait('')}}
  }
  function connect(useRemote:boolean){
    reset();switchSource(useRemote);search('');list([]);
    if(useRemote)void request('Đang đọc kết nối…',async signal=>{
      const sources=await m.gis.connections(m.scope,signal);
      if(!signal.aborted)list(sources);
    },true);
  }
  function preview(){
    show(undefined);
    void request('Đang lấy mẫu…',async signal=>{
      if(remote){
        const value=await m.gis.previewConnection(m.scope,remote,signal);
        if(!signal.aborted)show(value);
      }else if(layer){
        const fresh=await m.gis.resolveSource(m.scope,id,signal);
        if(signal.aborted)return;
        if(!sameSource(layer.meta,fresh))throw new GisError(409,'Nguồn đã thay đổi. Đóng cửa sổ và làm mới dự án.');
        const page=await m.gis.features(m.scope,fresh,undefined,signal);
        if(!signal.aborted)show({crs:4326,features:page.features,attribution:'',license:''});
      }
    });
  }
  const dismiss=()=>{cancel();m.stopSource();close()};
  return <dialog ref={ref} aria-label="Quản lý nguồn dữ liệu" className="gis-panel ovg-layer-dialog ovg-source-manager"
      onCancel={e=>{e.preventDefault();dismiss()}}>
    <header><IconStorage/><h2>Quản lý nguồn dữ liệu</h2>
      <button type="button" aria-label="Đóng quản lý nguồn" onClick={dismiss}><IconClose/></button>
    </header>
    <div className="ovg-source-main">
      <aside>
        <div className="ovg-source-tabs">
          <button disabled={!!m.progress} aria-pressed={!external} onClick={()=>connect(false)}><IconStorage/>PostGIS</button>
          <button disabled={!!m.progress} aria-pressed={external} onClick={()=>connect(true)}><IconPublic/>Kết nối ngoài</button>
        </div>
        <input type="search" value={query} aria-label="Tìm lớp nguồn" placeholder="Tìm tên lớp hoặc EPSG…" disabled={!!busy} onChange={e=>{search(e.target.value);reset()}}/>
        <div className="ovg-source-list">
          {matches.map(r=><button disabled={!!m.progress} key={r.id} aria-pressed={r.id===id} onClick={()=>{reset();choose(r.id)}}>
            <strong>{r.name}</strong><small>{r.detail}</small>
          </button>)}
          {!matches.length&&!busy&&!error&&<p>{query?'Không có kết quả.':external?'Chưa có kết nối được cấp cho dự án.':'Không có lớp được phép đọc.'}</p>}
        </div>
      </aside>
      {target?<ProjectServices target={target} done={()=>external?connect(true):manage(undefined)}/>:<section aria-label="Mẫu dữ liệu">
        {layer||remote?<>
          <div className="ovg-source-title">
            {layer?<Swatch row={layer}/>:<IconPublic/>}
            <strong>{layer?.meta.name??remote?.name}</strong>
            <small>{remote?'Chỉ đọc':!layer?.meta.processable?'Chưa sẵn sàng':layer.meta.editable?'Có thể sửa':'Chỉ đọc'}</small>
          </div>
          {layer?<label>Hệ tọa độ hiển thị
            <select disabled={!!m.progress} value={code} onChange={e=>change(Number(e.target.value))}>
              {catalog.map(c=><option key={c.code} value={c.code}>EPSG:{c.code} · {c.name}</option>)}
            </select></label>:<p>{remote?.layer} · {remote?.codes.map(c=>'EPSG:'+c).join(', ')}</p>}
          {sample?<div className="ovg-sample">
            {sample.image?<img src={sample.image} alt="Ảnh mẫu của kết nối"/>:<Sample features={sample.features} code={remote?sample.crs:code}/>}
            <small>{remote?'Mẫu do máy chủ phê duyệt · EPSG:'+sample.crs:
              'Đã tải '+sample.features.length+' / '+(layer?.meta.featureCount??'—')+' đối tượng · Hệ gốc EPSG:'+layer?.meta.nativeCrs}</small>
            {remote&&<small>{sample.attribution} · {sample.license}</small>}
          </div>:<p>{remote?'Xem mẫu trong phạm vi được cấp trên máy chủ.':'Xem trước tối đa 500 đối tượng. Hệ tọa độ lưu trữ được giữ nguyên.'}</p>}
        </>:<p>{external?'Chọn kết nối đã được cấp cho dự án.':'Chọn một lớp PostGIS để kiểm tra trước khi mở.'}</p>}
      </section>}
    </div>
    <footer>
      {error||m.sourceError?<small role="alert">{error||m.sourceError}</small>:
        <small role="status">{m.progress||busy||(external?'Nguồn ngoài · Chỉ xem trước':matches.length+' lớp')}</small>}
      {target?null:busy?<button onClick={cancel}>Hủy tải</button>:<>
        {external&&<button onClick={()=>manage({mode:'add'})}>Thêm kết nối</button>}
        {remote&&<button onClick={()=>manage({mode:'manage',source:remote})}>Quản lý kết nối</button>}
        {layer&&<button onClick={()=>manage({mode:'publish',id:layer.meta.id,name:layer.meta.name})}>Công bố OGC</button>}
        {external&&<button onClick={()=>connect(true)}><IconRefresh/>Kết nối lại</button>}
        <button disabled={!remote&&!layer?.meta.processable} onClick={preview}>Xem trước</button>
        {!external&&<button className="gis-primary" disabled={!layer?.meta.processable||!!layer.pending||!sample||m.busy}
          onClick={()=>void request('Đang mở lớp…',async signal=>{
            if(await m.openSource(id,signal)&&!signal.aborted){m.setDisplayCrs({code});close()}
          })}>Mở trên bản đồ</button>}
      </>}
    </footer>
  </dialog>;
}
