import {lazy,Suspense,useState,useEffect} from 'react';
import {useGis} from './projectModel';
import {describe} from './useProject';
import type {GisClient} from './api';
import {pluginPlan,type Registry} from './pluginPlan';
import {normalizeSearchText} from '../registries';
import './services.css';
const ServiceQR=lazy(()=>import('./ServiceQR'));
type Addresses=Awaited<ReturnType<GisClient['addresses']>>;
type Providers=Awaited<ReturnType<GisClient['providers']>>;
export const sections=['Chính thức','Nhà cung cấp','Đối tác','Số nhà'] as const;
type Tab=typeof sections[number];
const state:Record<string,string>={approved:'Đã duyệt',submitted:'Chờ duyệt',proposed:'Đề xuất',certificate:'Giấy chứng nhận',survey:'Khảo sát',cad:'CAD'};
function active(r:Registry){
  return pluginPlan(r).some(p=>p.o.key==='house_numbering'&&p.active?.status==='active'&&
    !p.active.incompatible&&p.current?.enabled&&p.current.version===p.active.version&&p.current.version===p.o.version);
}
export function Capabilities({tab,data}:{tab:Tab;data:Registry}){
  const {gis,scope}=useGis();
  const [providers,list]=useState<Providers>(),[addresses,load]=useState<Addresses>();
  const [error,warn]=useState(''),[q,find]=useState(''),[limit,more]=useState(50);
  const ready=active(data);
  useEffect(()=>{
    const ctl=new AbortController(),signal=ctl.signal;
    const fail=(e:unknown)=>{if(!signal.aborted)warn(describe(e))};
    if(tab==='Nhà cung cấp')gis.providers(scope,signal).then(rows=>{if(!signal.aborted)list(rows)},fail);
    if(tab==='Số nhà'&&ready)gis.addresses(scope,signal).then(rows=>{if(!signal.aborted)load(rows)},fail);
    return ()=>ctl.abort();
  },[gis,scope.organizationId,scope.projectId,tab,ready]);
  const matches=(s:string)=>normalizeSearchText(s).includes(normalizeSearchText(q));
  const partners=data.manifests.filter(m=>!data.official.some(o=>o.key===m.key)&&matches(m.name+' '+m.key));
  const records=addresses?.buildings.filter(r=>matches((r.route??'')+' '+r.number));
  const algos=providers?.filter(a=>matches([a.provider,a.label,a.id,a.name].join(' ')));
  if(tab==='Số nhà'&&!ready)return <p>Chưa bật phiên bản Số nhà tương thích cho dự án.</p>;
  return <div className="ovg-service-list">
    <input type="search" aria-label={'Tìm trong '+tab} placeholder={tab==='Số nhà'?'Tên đường hoặc số nhà…':'Tìm tên hoặc mã…'}
      value={q} onChange={e=>{find(e.target.value);more(50)}}/>
    {error?<p role="alert">{error}</p>:tab==='Đối tác'?<>
      <small>Chỉ kiểm tra khai báo đã đăng ký. Không chạy mã hay tự cấp quyền.</small>
      {!partners.length&&<p>Không có gói phù hợp.</p>}
      {partners.map(p=><details key={p.id}><summary>{p.name} · {p.version} · {p.enabled?'Đã đăng ký':'Đã khóa'}</summary>
        <p>{p.key} · API {p.api}</p><p>Quyền yêu cầu · {p.permissions.join(', ')||'Không có'}</p>
        <pre>{JSON.stringify(p.requirements??[],null,2)}</pre>
      </details>)}
    </>:providers&&algos?<>
      <strong>{algos.length} thuật toán</strong>
      {['GDAL','GRASS'].filter(key=>!providers.some(a=>a.provider.toUpperCase().startsWith(key))).map(k=>
        <small key={k}>{k} · Dự án chưa công bố thuật toán.</small>)}
      {algos.slice(0,limit).map((a,i)=><details key={a.provider+':'+a.id+':'+i}><summary>{a.label} · {a.name}{a.disabled?' · Chưa khả dụng':''}</summary>
        <p>{a.provider}:{a.id} · {a.category} · {a.version??'Chưa công bố phiên bản'}</p>
        <pre>{JSON.stringify({'Đầu vào':a.inputs??null,'Tham số':a.params??null,'Đầu ra':a.outputs??null},null,2)}</pre>
      </details>)}
      {limit<algos.length&&<button onClick={()=>more(limit+50)}>Xem thêm</button>}
    </>:addresses&&records?<>
      <strong>{records.length} công trình · {addresses.routes.length} tuyến · {addresses.areas.length} khu vực · {addresses.rules} quy tắc</strong>
      <details><summary>Tuyến và khu vực</summary><p>{addresses.routes.join(', ')}</p><p>{addresses.areas.join(', ')}</p></details>
      <Suspense fallback={<small>Đang tạo QR…</small>}><ServiceQR scope={scope}/></Suspense>
      <ol>{records.slice(0,limit).map(r=><li key={r.id}>{r.number||'Chưa có số'} · {r.route??'Chưa gắn tuyến'} <small>{state[r.kind]??r.kind}</small></li>)}</ol>
      {limit<records.length&&<button onClick={()=>more(limit+50)}>Xem thêm</button>}
    </>:<p role="status">Đang đọc dữ liệu…</p>}
  </div>;
}
