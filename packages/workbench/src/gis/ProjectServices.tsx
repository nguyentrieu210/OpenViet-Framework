import {useEffect,useRef,useState} from 'react';
import {useGis} from './projectModel';
import {describe} from './useProject';
import type {GisClient,ProviderSource} from './api';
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
        <p>OGC API Features · WFS 2.0 · WMS 1.3.0</p>
        <p>Các ứng dụng ngoài có thông tin xác thực và quyền đọc dự án có thể truy cập lớp được công bố.</p>
        <div><button disabled={!allow||busy} onClick={()=>void submit((published?'Ngừng công bố ':'Cho phép đọc qua OGC · ')+target.name+'?',async signal=>{
          const list=await gis.publish(scope,target.id,!published,signal);
          if(!signal.aborted)set(list.includes(target.id));
        })}>{published?'Ngừng công bố':'Công bố lớp'}</button></div>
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
