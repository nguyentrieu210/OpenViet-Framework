import type {LocalSession} from './LocalProjectView';
import {projectModule} from './projectStore';
import {useEffect,useRef,useState} from 'react';
import {useWorkbench} from '../WorkbenchContext';
import {ShareReaders} from '../components/ShareReaders';
import {sizeLabel} from '../components/driveTransfer';
import {useGis} from './projectModel';
import {describe} from './useProject';
import {GisError} from './api';
import {archiveDrive,type Copy} from './archiveDrive';
import {snapshot,inspectArchive,restoreArchive} from './archive';
import './archive.css';
type Info=Awaited<ReturnType<typeof inspectArchive>>;
export default function ProjectArchive({close,select,title,openLocal}:{close:()=>void;select:(id:string)=>void;title:string;openLocal?:(s:LocalSession)=>boolean}){
  const {authToken,principal}=useWorkbench();
  const {scope,gis,doc,delta,refresh:reloadProject}=useGis();
  const dialog=useRef<HTMLDialogElement>(null);
  const op=useRef<AbortController|null>(null);
  const [files,list]=useState<Copy[]>([]),[busy,wait]=useState(''),[error,warn]=useState(''),[notice,say]=useState('');
  const [selected,pick]=useState<Copy>(),[info,show]=useState<Info>(),[sharing,share]=useState(false);
  const [name,change]=useState(''),[reload,refresh]=useState(0);
  const member=principal?.user_id??'',tenant=principal?.tenant_id??'';
  const drive=archiveDrive(authToken,tenant+':'+member);
  const reset=()=>{pick(undefined);show(undefined);share(false);change('')};
  async function run(label:string,task:(signal:AbortSignal)=>Promise<void>){
    if(op.current)return;
    const ctl=new AbortController();op.current=ctl;
    wait(label);warn('');say('');
    try{
      if(!tenant||!member)throw Error('Cần tài khoản trong tổ chức.');
      await task(ctl.signal);
    }catch(e){
      if(!ctl.signal.aborted){
        reset();
        warn(e instanceof GisError?describe(e):e instanceof Error&&!(e instanceof TypeError)?e.message:'Không xác minh được thao tác. Hãy làm mới trước khi tiếp tục.');
      }
    }finally{if(op.current===ctl){wait('');op.current=null}}
  }
  async function scan(signal:AbortSignal){
    const result=await drive.list(signal);
    if(!signal.aborted)list(result.items.sort((a,b)=>b.modified.localeCompare(a.modified)));
  }
  useEffect(()=>{dialog.current?.showModal()},[]);
  useEffect(()=>{
    reset();list([]);void run('Đang đọc Cloud…',scan);
    return ()=>{op.current?.abort();op.current=null};
  },[authToken,member,tenant,scope.organizationId,scope.projectId,reload]);
  const [copies,setCopies]=useState<string[]>([]),[copy,setCopy]=useState('')
  const secret=useRef<HTMLInputElement>(null)
  useEffect(()=>{void projectModule().then(m=>m.copies()).then(setCopies).catch(()=>{})},[])
  function offline(sync:boolean){
    const base=doc.base,pass=secret.current?.value??''
    if(!base||!secret.current)return
    secret.current.value=''
    void run('Đang kiểm tra bản ngoại tuyến…',async signal=>{
      const mod=await projectModule(),owner=JSON.stringify([tenant,member])
      if(sync){
        const count=await mod.sync(gis,scope,owner,copy,pass,signal)
        say('Đã xác nhận '+count+' đối tượng mới đồng bộ. Tải bản mới để cập nhật dữ liệu.')
        reloadProject()
      }else{
        const result=await mod.download(gis,scope,base,owner,title,pass,signal,wait)
        setCopies(await mod.copies());setCopy(result.id)
        say('Đã tải '+result.count+' lớp · '+result.total+' đối tượng. Mở và đánh dấu trang ngoại tuyến.')
      }
    })
  }
  function save(){
    const base=doc.base;
    if(!base||!confirm('Lưu lớp vector của bản đồ '+title+' cùng hình học và thuộc tính vào kho cá nhân?'))return;
    reset();
    void run('Đang tạo bản sao…',async signal=>{
      const {sha,blob}=await snapshot(gis,base,signal);
      const f=await drive.save(blob,base.revision,signal,wait);
      const verified=await inspectArchive(gis,scope,await drive.read(f,signal),signal);
      if(sha!==verified.sha)throw Error('Kiểm tra lại bản sao trên Cloud.');
      await scan(signal);
      if(!signal.aborted){pick(f);show(verified);say('Đã kiểm tra bản sao trên Cloud.')}
    });
  }
  function open(f:Copy){
    reset();
    void run('Đang kiểm tra nguồn và SHA-256…',async signal=>{
      const v=await inspectArchive(gis,scope,await drive.read(f,signal),signal);
      if(!signal.aborted){pick(f);show(v)}
    });
  }
  function restore(){
    if(!selected||!info||!name.trim()||!confirm('Tạo dự án '+name.trim()+' trong tổ chức hiện tại? Dự án mới dùng quyền mặc định của tổ chức.'))return;
    void run('Đang tạo dự án mới…',async signal=>{
      const p=await restoreArchive(gis,scope,await drive.read(selected,signal),info.sha,name.trim(),signal);
      if(!signal.aborted){close();select(p.id)}
    });
  }
  return <dialog aria-label="Sao lưu GIS" className="ovg-create ovg-archive" ref={dialog} onCancel={e=>{if(busy)e.preventDefault()}} onClose={close}>
    <header><strong>Bản sao trên Cloud</strong><button disabled={!!busy} onClick={close}>Đóng</button></header>
    <section>
      <aside>
        <details><summary>Dự án PostGIS ngoại tuyến</summary>
        <small>Toàn bộ lớp vector có quyền xuất. Dùng máy riêng. Mất mật khẩu hoặc xóa dữ liệu trang sẽ mất bản tải và sửa đổi.</small>
        <input placeholder="Mật khẩu riêng ≥ 12 ký tự" type="password" autoComplete="new-password" ref={secret}/>
        <button disabled={!!busy||!doc.base||doc.dirty||!!doc.conflict||!!delta.batch} onClick={()=>offline(false)}>Tải toàn dự án</button>
        {busy&&<button onClick={()=>op.current?.abort()}>Hủy</button>}
        <select aria-label="Bản ngoại tuyến" value={copy} onChange={e=>setCopy(e.target.value)}><option value="">Bản trên thiết bị</option>{copies.map(id=><option key={id} value={id}>{id.slice(0,12)}</option>)}</select>
        {openLocal&&<button disabled={!copy||!tenant||!member||!scope.projectId||!!busy||!!delta.batch||doc.dirty||!!doc.pending||!!doc.conflict} onClick={()=>{
          const pass=secret.current?.value??'';
          if(!pass){warn('Nhập mật khẩu của bản trên thiết bị.');return;}
          if(openLocal({id:copy,pass,nonce:crypto.randomUUID(),owner:JSON.stringify([tenant,member]),viewer:tenant+':'+member})){if(secret.current)secret.current.value='';close();}
          else warn('Lưu hoặc đối soát bản đang mở trước khi đổi nguồn.');
        }}>Mở trong GIS</button>}
        <a target="_blank" rel="noopener" href={'/assets/project113v1.html#'+copy}>Mở dự phòng khi không tải được GIS</a>
        <button disabled={!copy||!!busy||!!delta.batch||doc.dirty||!!doc.conflict} onClick={()=>{if(confirm('Ghi các lô sửa ngoại tuyến vào dự án theo từng lớp?'))offline(true)}}>Đồng bộ bản sửa</button>
        </details>
        <div><button disabled={!!busy||!doc.base||doc.dirty||!!doc.conflict} onClick={save}>Sao lưu bản đồ</button>
          <button disabled={!!busy} onClick={()=>refresh(n=>n+1)}>Làm mới</button></div>
        {!files.length&&!busy&&!error&&<small>Chưa có bản sao vector.</small>}
        {files.map(f=><article key={f.id}><button disabled={!!busy} aria-pressed={selected?.id===f.id} onClick={()=>open(f)}>
          {f.name}<small>{sizeLabel(f.size)} · {f.owned?'Của tôi':'Được chia sẻ'}</small></button>
          {f.owned&&!f.organization&&<button disabled={!!busy} onClick={()=>{reset();warn('');say('');pick(f);share(true)}}>Chia sẻ</button>}</article>)}
      </aside>
      <main>
        {busy?<span role="status">{busy}</span>:sharing&&selected?
          <form onSubmit={e=>{
            e.preventDefault();const fields=new FormData(e.currentTarget);
            if(String(fields.get('lookup')||'').trim()){warn('Chọn thành viên trước khi lưu.');return}
            const readers=String(fields.get('readers')||'').split('\n').filter(Boolean);
            if(!confirm('Cập nhật quyền đọc tệp cho '+readers.length+' thành viên? Các bản đã tải về vẫn còn.'))return;
            void run('Đang cập nhật quyền…',async signal=>{
              await drive.share(selected,readers,signal);await scan(signal);
              if(!signal.aborted){reset();say('Đã cập nhật quyền đọc tệp.')}
            });
          }}><strong>{selected.name}</strong>
            <small>Người nhận có thể tải dữ liệu. Quyền đọc dự án nguồn vẫn được kiểm tra riêng khi khôi phục.</small>
            <ShareReaders key={selected.id} initial={selected.readers??[]} member={member}/>
            <button type="submit">Lưu chia sẻ</button>
          </form>:info?<form onSubmit={e=>{e.preventDefault();restore()}}>
            <strong>{info.payload.layers.length} lớp · {info.count} đối tượng · v{info.payload.revision}</strong>
            <small>SHA-256 · {info.sha}</small>
            <ul>{info.payload.layers.map(l=><li key={l.id}>{l.name} · {l.rows.length}</li>)}</ul>
            <label>Tên dự án mới<input required maxLength={200} value={name} onChange={e=>change(e.target.value)}/></label>
            <small>Giữ hình học, thuộc tính, nhóm, kiểu cơ bản và góc nhìn đã lưu. Mỗi lớp được ghi riêng. Nếu bị gián đoạn, dự án mới có thể chưa đủ lớp.</small>
            <button type="submit" disabled={!name.trim()}>Khôi phục sang dự án mới</button>
          </form>:<>
            <strong>{title}</strong>
            <p>Sao lưu các lớp vector trong bản đồ đã lưu. Với bản đồ chưa có phiên bản, dùng toàn bộ lớp vector trong danh mục.</p>
            <p>Điểm, đường và vùng đơn · EPSG:4326 · tối đa 2.000 đối tượng mỗi lớp, 7 MiB mỗi lớp và 16 MiB mỗi bản sao.</p>
            <small>Không gồm raster, CAD, lịch sử, quyền, tệp đính kèm, nhãn nâng cao và bố cục in.</small>
          </>}
        {error&&<p role="alert">{error}</p>}{notice&&<span role="status">{notice}</span>}
      </main>
    </section>
  </dialog>;
}
