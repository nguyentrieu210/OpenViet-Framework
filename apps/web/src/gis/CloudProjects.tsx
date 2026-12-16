import {useEffect, useLayoutEffect, useRef, useState} from 'react';
import {IconCloud, IconFile, IconRefresh, IconRight, IconSearch, IconUpload} from '@arco-design/web-react/icon';
import {normalizeSearchText, useIdentity} from '@openviet-framework/workbench';
import {DriveError, sizeLabel, transferParts, type PendingFile, type Progress} from '@openviet-framework/workbench/gis/map';
import './cloudProjects.css';

type Props = {
  snapshot: () => Blob;
  restore: (file:File) => Promise<void>;
  saved: (name:string,version:unknown) => void;
  version: () => unknown;
  busy: boolean;
};
type Item = {id:string; name:string; modified:string; size:number; owned:boolean; folder:boolean; trashed:boolean};
type Library = {
  items:Item[]; quota:number; max_bytes:number; part_bytes?:number; organization_quota?:number;
  usage?:{used:number;reserved:number;organization_used:number;organization_reserved:number};
};

const base = '/api/cloud/drive';
const extension = /\.ovgis(?:\.json)?$/i;
const maxBytes = 32 * 1024 * 1024;
const quotaMessage = 'Kho Cloud không còn đủ dung lượng hoặc đã đạt giới hạn số tệp.';

function available(library:Library) {
  const {usage,items,quota,organization_quota}=library;
  const used=usage ? usage.used + usage.reserved : items.reduce((n,row)=>row.owned?n+row.size:n,0);
  const organization=usage && organization_quota!=null
    ? organization_quota-usage.organization_used-usage.organization_reserved : Infinity;
  return Math.max(0,Math.min(quota-used,organization));
}

function filename(name:string, items:Item[]) {
  const title=name.trim().replace(extension,'').trim();
  if (!title || /[/\\\u0000-\u001f\u007f]|\.\.|\.$/.test(title)) throw new Error('Kiểm tra tên dự án, không dùng dấu phân cách đường dẫn.');
  const taken=new Set(items.filter(i=>i.owned && !i.trashed).map(i=>i.name.toLowerCase()));
  let result=title+'.ovgis';
  for(let n=2;taken.has(result.toLowerCase());n++) result=title+' ('+n+').ovgis';
  if (new TextEncoder().encode(result).length>255) throw new Error('Tên dự án quá dài. Hãy đặt tên ngắn hơn.');
  return result;
}

async function failure(res:Response) {
  const problem=await res.json().catch(()=>null);
  const message=problem?.message==='drive quota exceeded' ? quotaMessage :
    res.status===401 ? 'Phiên Cloud đã hết hạn. Hãy đăng nhập lại.' :
    res.status===403 ? 'Bạn không có quyền truy cập tệp hoặc kho Cloud này.' :
    res.status===404 ? 'Không tìm thấy dự án. Hãy làm mới danh sách.' :
    res.status===413 ? 'Dự án vượt giới hạn dung lượng của Cloud.' :
    res.status===409 ? 'Thông tin tệp đã thay đổi. Hãy làm mới trước khi lưu lại.' :
    res.status===429 ? 'Cloud đang bận. Hãy thử lại sau.' :
    'Không thể thực hiện thao tác trên Cloud. Hãy làm mới và thử lại.';
  return new DriveError(message,res.status);
}

async function download(row:Item,res:Response) {
  if (!res.body) throw new Error('Không đọc được nội dung dự án.');
  const reader=res.body.getReader();
  const parts:BlobPart[]=[];
  let bytes=0;
  for (;;) {
    const {done,value}=await reader.read();
    if(done) break;
    bytes+=value.byteLength;
    if (bytes>row.size || bytes>maxBytes) {
      await reader.cancel();
      throw new Error('Dung lượng dự án thay đổi. Hãy làm mới danh sách.');
    }
    parts.push(value.slice());
  }
  if (bytes!==row.size) throw new Error('Tệp nhận được chưa đầy đủ. Hãy thử mở lại.');
  return new File(parts,row.name.replace(extension,'.ovgis'),{type:'application/json'});
}

export default function CloudProjects(props:Props) {
  const {principal,token,serverUrl}=useIdentity();
  if (!token || !principal?.tenant_id || !principal.user_id) {
    return <div className="gis-cloud-empty">Đăng nhập và chọn tổ chức để dùng kho cá nhân.</div>;
  }
  const {tenant_id,user_id}=principal;
  return <LibraryPanel key={JSON.stringify([serverUrl,tenant_id,user_id])}
    scope={tenant_id+':'+user_id} token={token} {...props}/>;
}

function LibraryPanel(props:Props & {token:string;scope:string}) {
  const [data,setData]=useState<Library>();
  const [title,setTitle]=useState('');
  const [query,setQuery]=useState('');
  const [action,setAction]=useState('');
  const [progress,setProgress]=useState<Progress>();
  const [error,setError]=useState('');
  const [notice,setNotice]=useState('');
  const request=useRef<AbortController|null>(null);
  const latest=useRef(props);
  useLayoutEffect(()=>{latest.current=props;});
  useLayoutEffect(()=>()=>{request.current?.abort();request.current=null;},[]);

  // Same-account renewal can occur between parts. A tenant/user/server change
  // remounts this panel and aborts the old request instead of sharing its token.
  async function call(path:string,signal:AbortSignal,init:RequestInit={}) {
    const send=(token:string)=>fetch(base+path,{...init,signal,redirect:'error',cache:'no-store',
      headers:{...init.headers,Authorization:'Bearer '+token}});
    const token=latest.current.token;
    let res=await send(token);
    if (res.status===401 && token!==latest.current.token) res=await send(latest.current.token);
    if (!res.ok) throw await failure(res);
    return res;
  }

  async function load(signal:AbortSignal) {
    const library:Library=await (await call('',signal)).json();
    signal.throwIfAborted();
    if (!Array.isArray(library.items) || !(library.max_bytes>0) || !Number.isFinite(available(library)) ||
      (library.part_bytes!=null && !(Number.isSafeInteger(library.part_bytes) && library.part_bytes>0))) {
      throw new Error('Kho cá nhân chưa sẵn sàng.');
    }
    setData(library);
  }

  async function run(label:string,task:(signal:AbortSignal)=>Promise<void>) {
    if(request.current) return;
    const controller=new AbortController();
    request.current=controller;
    setError('');setNotice('');setAction(label);setProgress(undefined);
    try { await task(controller.signal); }
    catch (reason) {
      if (controller.signal.aborted) return;
      if (reason instanceof DriveError && [401,403].includes(reason.status)) setData(undefined);
      setError(reason instanceof Error && !(reason instanceof TypeError || reason instanceof SyntaxError)
        ?reason.message:'Không kết nối được tới Cloud. Hãy làm mới và thử lại.');
    } finally {
      if (request.current===controller) {
        request.current=null;
        setProgress(undefined);
        setAction('');
      }
    }
  }

  function refresh() { void run('Đang mở kho cá nhân…',load); }
  useEffect(refresh,[props.token]);

  function upload() {
    if (!data || props.busy) return;
    const version=props.version();
    void run('Đang lưu dự án…',async signal=>{
      const name=filename(title,data.items);
      const file=new File([props.snapshot()],name,{type:'application/json'});
      const limit=Math.min(maxBytes,data.max_bytes);
      if (file.size>limit) throw new Error('Dự án vượt giới hạn '+sizeLabel(limit)+' mỗi tệp.');
      if (file.size>available(data)) throw new Error(quotaMessage);
      const job:PendingFile={file,operation:crypto.randomUUID(),parent:null};
      if (data.part_bytes) {
        await transferParts(job,data.part_bytes,props.scope,call,signal,{current:false},setProgress);
      } else {
        const receipt=await call('?operation='+job.operation,signal,{method:'POST',body:file,
          headers:{'Content-Type':file.type,'x-filename-utf8':encodeURIComponent(name)}});
        if(receipt.status!==201) throw new Error('Chưa nhận được xác nhận lưu. Hãy làm mới kho trước khi thử lại.');
      }
      signal.throwIfAborted();
      latest.current.saved(name,version);
      setNotice('Đã lưu '+name+' vào Tệp của tôi.');
      setQuery('');setProgress(undefined);
      try { await load(signal); }
      catch {
        if (!signal.aborted) {
          setData(undefined);
          setError('Đã lưu nhưng chưa cập nhật được danh sách. Hãy làm mới.');
        }
      }
    });
  }

  function open(row:Item) {
    if (props.busy) return;
    void run('Đang mở '+row.name+'…',async signal=>{
      if (row.size>maxBytes) throw new Error('Dự án vượt giới hạn 32 MiB.');
      const file=await download(row,await call('/'+encodeURIComponent(row.id)+'/download',signal));
      signal.throwIfAborted();
      if (latest.current.busy) throw new Error('Bản đồ đang bận. Hãy thử mở lại.');
      await latest.current.restore(file);
      if (!signal.aborted) setTitle(file.name.replace(extension,''));
    });
  }

  const locked=props.busy || !!action;
  const search=normalizeSearchText(query);
  const visible=(data?.items??[]).filter(i=>i.owned && !i.folder && !i.trashed && extension.test(i.name) &&
    normalizeSearchText(i.name).includes(search)).sort((a,b)=>b.modified.localeCompare(a.modified));
  return <section className="gis-cloud" aria-label="Dự án Cloud">
    <div className="gis-cloud-head">
      <IconCloud/><strong>Tệp của tôi</strong>
      {data && <small>Còn {sizeLabel(available(data))}</small>}
      <button type="button" title="Làm mới dự án" aria-label="Làm mới dự án" disabled={!!action} onClick={refresh}><IconRefresh/></button>
    </div>
    <small>Mỗi lần lưu tạo một tệp .ovgis riêng gồm các lớp và góc nhìn 2D. Các thay đổi sau đó cần lưu lại.</small>
    <form onSubmit={e=>{e.preventDefault();if(title.trim()) upload();}}>
      <input aria-label="Tên dự án Cloud" placeholder="Tên dự án" value={title} maxLength={120}
        onChange={e=>setTitle(e.target.value)} disabled={!!action}/>
      <button type="submit" disabled={locked || !data || !title.trim()}><IconUpload/>Lưu bản mới</button>
    </form>
    <label className="gis-cloud-search"><IconSearch/>
      <input type="search" aria-label="Tìm dự án" placeholder="Tìm dự án" value={query} onChange={e=>setQuery(e.target.value)}/>
    </label>
    {error && <div role="alert">{error}</div>}
    {(action || notice) && <div role="status">{progress?progress.stage+' · '+progress.percent+'%':notice || action}</div>}
    {data && !visible.length && <div className="gis-cloud-empty">
      {search?'Không tìm thấy dự án phù hợp.':'Chưa có dự án GIS trong kho cá nhân.'}
    </div>}
    <div className="gis-cloud-list">
      {visible.map(row=><button key={row.id} type="button" disabled={locked} aria-label={'Mở '+row.name}
        title={row.name} onClick={()=>open(row)}>
        <IconFile/><span><strong>{row.name}</strong>
          <small>{sizeLabel(row.size)} · {new Date(row.modified).toLocaleString('vi-VN',{dateStyle:'short',timeStyle:'short'})}</small>
        </span><IconRight/>
      </button>)}
    </div>
  </section>;
}
