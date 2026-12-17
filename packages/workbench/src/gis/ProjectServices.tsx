import {useEffect,useRef,useState} from 'react';
import {useGis} from './projectModel';
import {describe} from './useProject';
import {GisError,ogcUrls,type GisClient,type ProviderSource} from './api';
import './services.css';

type Host=Awaited<ReturnType<GisClient['approvedHosts']>>[number];
type Target={mode:'add'}|{mode:'manage';source:ProviderSource}|{mode:'publish';id:string;name:string};
export function ProjectServices({target,done}:{target:Target;done:()=>void}){
  const {gis,scope}=useGis();
  const [hosts,setHosts]=useState<Host[]>([]),[allow,grant]=useState<boolean>();
  const [error,warn]=useState(''),[busy,wait]=useState(false),[published,set]=useState(false);
  const [reload,refresh]=useState(0);
  const current=useRef<AbortController|null>(null);
  useEffect(()=>{
    const ctl=new AbortController(),signal=ctl.signal;
    current.current=ctl;warn('');grant(undefined);setHosts([]);
    async function init(){
      const rights=await gis.rights(scope,signal);
      if(signal.aborted)return;
      if(target.mode==='publish'){
        const list=await gis.publications(scope,signal);
        if(signal.aborted)return;
        set(list.includes(target.id));grant(rights.manage);
      }else{
        if(rights.edit&&target.mode==='add'){
          const list=await gis.approvedHosts(scope,signal);
          if(signal.aborted)return;
          setHosts(list);
        }
        grant(rights.edit);
      }
    }
    init().catch(e=>{if(!signal.aborted)warn(describe(e))});
    return ()=>ctl.abort();
  },[scope.projectId,scope.organizationId,gis,reload,target]);
  async function submit(label:string,run:(signal:AbortSignal)=>Promise<void>){
    const signal=current.current?.signal;
    if(!signal||signal.aborted||!allow||busy||!confirm(label))return;
    wait(true);warn('');
    try{await run(signal)}
    catch(e){if(!signal.aborted){grant(undefined);warn(describe(e)+' Hãy kiểm tra trạng thái trước khi thử lại.')}}
    finally{if(!signal.aborted)wait(false)}
  }
  return <section aria-label="Dịch vụ dự án">
    <div className="ovg-source-title"><strong>{target.mode==='publish'?'Công bố OGC · '+target.name:target.mode==='add'?'Thêm kết nối chỉ đọc':target.source.name}</strong>
      <button disabled={busy} onClick={done}>Trở lại</button></div>
    {error?<p role="alert">{error} <button onClick={()=>refresh(n=>n+1)}>Làm mới</button></p>:
    allow===undefined?<p role="status">Đang kiểm tra quyền…</p>:<>
      {!allow&&<p role="status">Không có quyền thay đổi cấu hình này.</p>}
      {target.mode==='publish'?<>
        <p role="status">{published?'Đang công bố':'Chưa công bố'}</p>
        <p>Các ứng dụng ngoài có thông tin xác thực và quyền đọc dự án có thể truy cập lớp được công bố.</p>
        <div><button disabled={!allow||busy} onClick={()=>void submit((published?'Ngừng công bố ':'Cho phép đọc qua OGC · ')+target.name+'?',async signal=>{
          const list=await gis.publish(scope,target.id,!published,signal);
          if(!signal.aborted)set(list.includes(target.id));
        })}>{published?'Ngừng công bố':'Công bố lớp'}</button></div>
        <OgcAccess/>
      </>:target.mode==='manage'?<>
        <p>{target.source.protocol.toUpperCase()} · {target.source.layer} · Phiên bản bộ nhớ đệm {target.source.generation}</p>
        <div className="ovg-service-actions">{(['invalidate-cache','revoke'] as const).map(action=>{
          const label=action==='revoke'?'Thu hồi kết nối':'Xóa bộ nhớ đệm';
          return <button key={action} disabled={!allow||busy} onClick={()=>void submit(label+' · '+target.source.name+'?',async signal=>{
            await gis.lifecycle(scope,target.source,action,signal);
            if(!signal.aborted)done();
          })}>{label}</button>;
        })}</div>
      </>:allow&&!hosts.length?<p>Tổ chức chưa cấp máy chủ HTTPS cho dự án.</p>:allow&&
      <form className="ovg-service-form" onSubmit={e=>{
        e.preventDefault();
        const values=new FormData(e.currentTarget),field=(name:string)=>String(values.get(name)??'').trim();
        void submit('Thêm nguồn chỉ đọc '+field('name')+' vào dự án?',async signal=>{
          await gis.connectSource(scope,{host:field('host'),url:field('url'),protocol:field('protocol'),layer:field('layer'),
            name:field('name'),code:Number(field('code')),attribution:field('attribution'),license:field('license')},signal);
          if(!signal.aborted)done();
        });
      }}>
        <label>Máy chủ đã cấp<select name="host">{hosts.map(h=><option key={h.id} value={h.id}>{h.host} · {h.ports.join(', ')}</option>)}</select></label>
        <label>Giao thức<select name="protocol"><option value="wms">WMS</option><option value="wmts_xyz">WMTS / XYZ</option>
          <option value="wfs_ogc_features">WFS / OGC Features</option><option value="cog_geotiff">COG GeoTIFF</option></select></label>
        <label>URL HTTPS<input required type="url" name="url" autoComplete="off" placeholder="Không nhập khóa hoặc tham số" maxLength={1000}/></label>
        <label>Hệ tọa độ nguồn<select name="code">{[4326,3857,4756,5899].map(n=><option key={n} value={n}>EPSG:{n}</option>)}</select></label>
        {Object.entries({name:'Tên kết nối',layer:'Mã lớp dịch vụ',attribution:'Ghi nguồn',license:'Giấy phép'}).map(([key,label])=>
          <label key={key}>{label}<input required name={key} maxLength={250}/></label>)}
        <button className="gis-primary" type="submit" disabled={busy}>Thêm nguồn</button>
      </form>}
    </>}
  </section>;
}

type OgcToken=Awaited<ReturnType<GisClient['ogcTokens']>>[number];
const services={features:'OGC API Features',wfs:'WFS 2.0',wms:'WMS 1.3.0'};
function OgcAccess(){
  const {gis,scope}=useGis();
  // shortcut: assumes the OpenVietGis API is same-origin at /api/v1 (project GIS mode); a Framework-hosted session behind /gis needs the public API origin from config.
  const urls=ogcUrls(scope,location.origin);
  // undefined while loading, null when hidden (organization admins only), text when loading failed.
  const [tokens,load]=useState<OgcToken[]|null|string>(),[reload,refresh]=useState(0);
  const [name,rename]=useState(''),[secret,reveal]=useState<string>();
  const [busy,wait]=useState(false),[error,warn]=useState('');
  const life=useRef<AbortController|null>(null);
  useEffect(()=>{
    const ctl=new AbortController();life.current=ctl;load(undefined);
    gis.ogcTokens(scope,ctl.signal).then(load,e=>{
      if(ctl.signal.aborted)return;
      load(e instanceof GisError&&(e.status===403||e.status===404)?null:describe(e));
    });
    return ()=>ctl.abort();
  },[gis,scope.organizationId,scope.projectId,reload]);
  async function act(label:string,run:(signal:AbortSignal)=>Promise<void>){
    const signal=life.current?.signal;
    if(!signal||signal.aborted||busy||!confirm(label))return;
    wait(true);warn('');
    try{await run(signal)}catch(e){if(!signal.aborted)warn(describe(e))}
    finally{if(!signal.aborted){wait(false);refresh(n=>n+1)}}
  }
  const copy=(text:string)=>void navigator.clipboard.writeText(text).catch(()=>warn('Không sao chép được. Hãy chọn và sao chép thủ công.'));
  return <>
    <ul aria-label="Địa chỉ dịch vụ OGC" className="ovg-service-list">{(Object.keys(services) as (keyof typeof services)[]).map(key=>
      <li key={key}>{services[key]} · <code>{urls[key]}</code> <button onClick={()=>copy(urls[key])}>Sao chép</button></li>)}</ul>
    <small>Đặt token ở tiêu đề <code>Authorization: Bearer &lt;token&gt;</code> (QGIS: API Header). Không đưa token vào URL: máy chủ từ chối tham số <code>access_token</code>.</small>
    {tokens===null?null:tokens===undefined?<p role="status">Đang tải token…</p>:typeof tokens==='string'?<p role="status">{tokens}</p>:<section aria-label="Token OGC">
      <strong>Token chỉ đọc OGC</strong>
      {!tokens.some(t=>t.credentials.length)&&<p>Chưa có token.</p>}
      {tokens.flatMap(t=>t.credentials.map(c=><div key={c.id} className="ovg-transfer-row">
        <span>{t.name} · <code>{c.prefix}…</code> · {c.revoked?'Đã thu hồi':'Đang dùng'}</span>
        {!c.revoked&&<button disabled={busy} onClick={()=>void act('Thu hồi token '+t.name+' ('+c.prefix+'…)? Ứng dụng đang dùng token sẽ mất quyền đọc.',
          signal=>gis.revokeOgcToken(scope,t.id,c.id,signal))}>Thu hồi</button>}
      </div>))}
      <form className="ovg-service-actions" onSubmit={e=>{e.preventDefault();void act('Tạo token chỉ đọc OGC '+name.trim()+'?',async signal=>{
        const made=await gis.createOgcToken(scope,name,signal);
        if(!signal.aborted){reveal(made.secret);rename('')}
      })}}>
        <label>Tên token<input required maxLength={200} value={name} onChange={e=>rename(e.target.value)}/></label>
        <button type="submit" disabled={busy||!name.trim()}>Tạo token</button>
      </form>
    </section>}
    {secret&&<dialog open aria-label="Token mới">
      <p>Sao chép token ngay. Token chỉ hiện một lần và không được lưu trên máy này.</p>
      <code>{secret}</code>
      <div className="ovg-service-actions"><button onClick={()=>copy(secret)}>Sao chép</button><button onClick={()=>reveal(undefined)}>Đóng</button></div>
    </dialog>}
    {error&&<p role="alert">{error}</p>}
  </>;
}
