import {ProjectCrs,QgisExchange} from './QgisExchange';
import {useState} from 'react';
import {IconDown, IconUp, IconHistory, IconRefresh, IconSave} from '@arco-design/web-react/icon';
import {useGis} from './projectModel';
import './mapDocument.css';

export function ProjectOptions(){
  return <div className="gis-panel"><MapDocumentPanel/></div>;
}

export function MapDocumentPanel(){
  const m=useGis(),doc=m.doc;
  const [expanded,toggle]=useState(m.desktop);
  const [past,showHistory]=useState(false);
  const locked=m.loading||m.busy||doc.working;
  const blocked=locked||!!doc.pending;
  const index=m.layers.findIndex(r=>r===m.layer);
  const version=doc.base?.revision;
  const viewpoint=doc.base?.config.default_viewpoint;
  if(!doc.base&&!doc.problem)return null;
  return <section className="ovg-doc" aria-label="Cấu hình bản đồ dự án">
    <div className="ovg-doc-bar">
      <button type="button" aria-label="Tùy chọn bản đồ" aria-expanded={expanded} onClick={()=>toggle(!expanded)}>
        <IconDown/> Bản đồ {version?'· v'+version:''}{doc.dirty?' *':''}
      </button>
      <button type="button" title="Lịch sử bản đồ" aria-label="Lịch sử bản đồ" aria-pressed={past}
        disabled={locked||!doc.base} onClick={()=>{showHistory(!past);if(!past)doc.list()}}><IconHistory/></button>
      <button type="button" title="Tải lại cấu hình" aria-label="Tải lại cấu hình"
        disabled={locked} onClick={doc.reload}><IconRefresh/></button>
      {doc.allowed && <button className="gis-primary" type="button" aria-label={m.desktop?'Lưu cấu hình dự án':'Lưu bản đồ'} title="Lưu cấu hình bản đồ cho dự án"
        disabled={blocked||!doc.base||doc.conflict} onClick={doc.save}><IconSave/>Lưu</button>}
    </div>
    {expanded && <div className="ovg-doc-options">
      <div><span>Thứ tự lớp</span>
        <button type="button" aria-label="Đưa lớp lên" disabled={blocked||index<=0} onClick={()=>m.reorder(m.layer!.meta.id,-1)}><IconUp/></button>
        <button type="button" aria-label="Đưa lớp xuống" disabled={blocked||index<0||index>=m.layers.length-1} onClick={()=>m.reorder(m.layer!.meta.id,1)}><IconDown/></button>
      </div>
      <ProjectCrs/>
      {m.desktop&&<QgisExchange/>}
      {viewpoint && <button type="button" disabled={locked} onClick={()=>doc.locate(viewpoint)}>Về góc nhìn đã lưu</button>}
      {doc.allowed && <div>
        <button type="button" disabled={blocked} aria-pressed={doc.intent.mode==='set'} onClick={()=>doc.setView('set')}>Lấy góc nhìn</button>
        <button type="button" disabled={blocked} aria-pressed={doc.intent.mode==='clear'} onClick={()=>doc.setView('clear')}>Bỏ góc nhìn</button>
      </div>}
      {doc.intent.mode!=='preserve' && <button type="button" disabled={blocked} onClick={()=>doc.setView('preserve')}>Giữ góc nhìn cũ</button>}
      {doc.dirty && <button type="button" disabled={locked} onClick={doc.discard}>Bỏ bản nháp hiển thị</button>}
      <small>{doc.allowed?'Lưu thứ tự, màu và hiển thị lớp cho dự án. Đối tượng được lưu riêng.':'Chỉ xem cấu hình của dự án.'}</small>
    </div>}
    {doc.problem && <p role="alert">{doc.problem}</p>}
    {(doc.notice||doc.working) && <p role="status">{doc.working?'Đang xử lý…':doc.notice}</p>}
    {doc.pending && <div className="ovg-doc-options">
      <button type="button" disabled={locked} onClick={doc.verify}>Kiểm tra lần lưu</button>
      <button type="button" disabled={locked} onClick={doc.save}>Gửi lại yêu cầu cũ</button>
    </div>}
    {past && <div className="ovg-revisions">
      {doc.revisions.map(row=><div key={row.revision}>
        <span><strong>v{row.revision} · {row.actor}</strong>
          <small>{new Date(row.when).toLocaleString('vi-VN',{dateStyle:'short',timeStyle:'short'})} · {row.config.layers.length} lớp</small>
        </span>
        {row.revision===version?<small>Hiện tại</small>:doc.allowed &&
          <button type="button" disabled={blocked||doc.conflict||row.revision>version!}
            aria-label={'Áp dụng phiên bản '+row.revision} onClick={()=>doc.restore(row)}>Áp dụng</button>}
      </div>)}
      {doc.next!==null && <button type="button" disabled={locked} onClick={()=>doc.list(doc.next!)}>Xem bản cũ hơn</button>}
    </div>}
  </section>;
}
