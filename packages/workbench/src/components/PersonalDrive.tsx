import React, { useEffect, useRef, useState } from 'react';
import { Button, Input, Alert, Dropdown, Menu } from '@arco-design/web-react';
import { IconCloud, IconFile, IconFilePdf, IconFileImage, IconFolder, IconUpload, IconRefresh, IconSearch, IconDownload, IconPlus, IconMore, IconDelete, IconShareAlt, IconClockCircle, IconApps, IconUserGroup, IconUser, IconList, IconClose, IconArrowLeft, IconEdit, IconEye, IconArrowRight } from '@arco-design/web-react/icon';
import { downloadBlob } from '../dataQuery';
import { normalizeSearchText } from '../registries';
import { DriveSearch } from './AssistantPanel';
import { AttachmentPreview } from './AttachmentPreview';

import { ShareReaders } from './ShareReaders';
import { clearResume, DriveError, sizeLabel, transferParts, type PendingFile, type Progress } from './driveTransfer';
import './personal-drive.css';

const tabs = [
  ['mine','Tệp của tôi',IconUser], ['team','Tệp tổ chức',IconUserGroup], ['shared','Được chia sẻ',IconShareAlt],
  ['recent','Gần đây',IconClockCircle], ['apps','Tệp ứng dụng',IconApps], ['trash','Thùng rác',IconDelete],
] as const;
type Tab = typeof tabs[number][0];
type Item = {
  id:string; name:string; parent:string|null; folder:boolean; size:number; modified:string; revision:number;
  content_type:string; owned:boolean; organization:boolean; readers:string[]; trashed:boolean;
};
type Library = {items:Item[]; quota:number; max_bytes:number;part_bytes?:number;organization_quota?:number;
  usage?:{used:number;reserved:number;organization_used:number;organization_reserved:number;organization_count:number}};
const actions = {folder:'Thư mục mới',rename:'Đổi tên',move:'Di chuyển',share:'Chia sẻ',trash:'Chuyển vào thùng rác',restore:'Khôi phục',purge:'Xóa vĩnh viễn'};
type Action = keyof typeof actions;
type Editor = {action:Action; rows:Item[]; parent?:string|null};
const api = '/api/cloud/drive';
const errors: Record<string,string> = {
  'invalid file manifest':'Dung lượng hoặc thông tin tệp không hợp lệ.',
  'block mismatch':'Nội dung tệp thay đổi khi đang tải lên. Chọn lại tệp gốc.',
  'operation already used':'Phiên tải không còn phù hợp. Làm mới kho trước khi chọn lại tệp.',
  'drive quota exceeded':'Đã hết dung lượng hoặc đạt giới hạn số tệp.',
  'stale revision':'Tệp đã thay đổi. Làm mới trước khi thử lại.',
  'invalid member':'Không tìm thấy thành viên đang hoạt động trong tổ chức.',
  'too many readers':'Chỉ có thể chia sẻ cho tối đa 32 thành viên.',
  'invalid readers':'Kiểm tra mã thành viên. Bạn chỉ có thể chia sẻ cho tối đa 32 người khác.',
  'cyclic folder':'Không thể chuyển thư mục vào bên trong chính nó.',
  'folder not empty':'Hãy chuyển các tệp ra khỏi thư mục trước khi xóa.',
};


function kindOf(i:Item){
  if(i.folder)return 'folder';
  if(i.content_type.startsWith('image/'))return 'image';
  if(i.content_type==='application/pdf'||/\.pdf$/i.test(i.name))return 'pdf';
  if(/\.(xlsx?|csv|tsv)$/i.test(i.name))return 'sheet';
  if(/\.(docx?|txt|md)$/i.test(i.name))return 'text';
  if(/^(video|audio)\//.test(i.content_type))return 'media';
  return 'other';
}

export function PersonalDrive({token, member, tenant, children, initialTab = 'mine'}: React.PropsWithChildren<{token:string; member:string;tenant:string; initialTab?:'mine'|'apps'}>) {
  const [tab, setTab] = useState<Tab>(initialTab);
  const [folder, setFolder] = useState<string|null>(null);
  const [data, setData] = useState<Library>();
  const [progress,setProgress]=useState<Progress>();
  const paused=useRef(false);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [query, setQuery] = useState('');
  const assistant=React.useContext(DriveSearch);
  useEffect(()=>{
    if(!assistant.query)return;
    navigate('mine');
    setQuery(assistant.query.text);
    assistant.search();
  },[assistant.query,assistant.search]);
  const [sort, setSort] = useState('date');
  const [filter, setFilter] = useState('');
  const [editor, setEditor] = useState<Editor>();
  const [preview, setPreview] = useState<Item>();
  const [drag, setDrag] = useState(false);
  const [over,setOver]=useState('');
  const dragging=useRef<Item[]>([]);
  const [layout,setLayout]=useState<'list'|'grid'>(()=>{try{return localStorage.getItem('ovf:drive:layout')==='grid'?'grid':'list';}catch{return 'list';}});
  const [selection,select]=useState<string[]>([]);
  const [stale,setStale]=useState(false);
  const [retry,setRetry]=useState<PendingFile[]>([]);
  const [notice,inform]=useState('');
  const [copied,setCopied] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const request = useRef<AbortController|null>(null);
  const root = useRef<HTMLDivElement>(null);
  const items = data?.items ?? [];
  const index = new Map(items.map(i=>[i.id,i]));
  const used = items.reduce((n,i)=>n+(i.owned?i.size:0),0);
  const mine = tab==='mine';
  const locked=!!busy||stale;
  const rootName='Tệp của tôi';
  function ancestors(id:string|null){
    const path:Item[]=[];
    const seen=new Set<string>();
    while(id&&!seen.has(id)){
      const value=index.get(id);
      if(!value)break;
      seen.add(id);path.unshift(value);id=value.parent;
    }
    return path;
  }
  const folders=items.filter(i=>i.folder&&i.owned&&!i.trashed);
  const duplicates=new Map<string,number>();
  const keyOf=(i:Item)=>JSON.stringify([i.parent,i.name]);
  for(const i of folders)duplicates.set(keyOf(i),(duplicates.get(keyOf(i))||0)+1);
  const label=(i:Item)=>i.name+((duplicates.get(keyOf(i))||0)>1?' · '+i.id.slice(0,8):'');
  const pathOf=(id:string|null)=>[rootName,...ancestors(id).map(label)].join(' / ');
  const crumbs=ancestors(folder);
  const visible = items.filter(i=>{
    if(tab==='trash') return i.owned&&i.trashed;
    if(i.trashed) return false;
    if(tab==='team') return i.organization;
    if(tab==='shared') return !i.owned&&!i.organization;
    if(tab==='recent') return !i.folder;
    return i.owned && (query.trim() || i.parent===folder);
  }).filter(i=>normalizeSearchText(i.name).includes(normalizeSearchText(query.trim())) &&
    (!filter || (filter==='folder'?i.folder:kindOf(i)===filter)))
    .sort((a,b)=>Number(b.folder)-Number(a.folder) || (sort==='name'? a.name.localeCompare(b.name,'vi',{numeric:true}) : sort==='size'? b.size-a.size : b.modified.localeCompare(a.modified)));
  const owned=visible.filter(i=>i.owned);
  const selected=owned.filter(i=>selection.includes(i.id));
  function canMove(rows:Item[],parent:string|null){
    return rows.length>0 && rows.every(i=>i.owned&&!i.trashed) && rows.some(i=>i.parent!==parent) &&
      !ancestors(parent).some(i=>rows.some(row=>row.id===i.id));
  }
  const targets=editor?.action==='move'?[null,...folders.map(i=>i.id)].filter(id=>canMove(editor.rows,id))
    .map(id=>({id,path:pathOf(id)})).sort((a,b)=>a.path.localeCompare(b.path,'vi')):[];
  const dragType='application/x-ovf-drive';
  async function call(path:string,signal:AbortSignal,init:RequestInit={}) {
    const res=await fetch(api+path,{...init,signal,redirect:'error',cache:'no-store',headers:{Authorization:'Bearer '+token,...init.headers}});
    if(!res.ok){
      const problem=await res.json().catch(()=>null);
      throw new DriveError(errors[problem?.message] ?? (res.status===413?'Tệp vượt quá giới hạn cho phép.':res.status===403?'Bạn chưa có quyền thực hiện thao tác này.':res.status===400?'Kiểm tra tên tệp hoặc thư mục. Không dùng ký tự đường dẫn.':'Không thực hiện được thao tác. Hãy làm mới và thử lại.'),res.status);
    }
    return res;
  }
  async function run(title:string,fn?:(signal:AbortSignal)=>Promise<void>,reload=true){
    if(request.current) return;
    const controller=new AbortController();
    request.current=controller;
    const {signal}=controller;
    paused.current=false;setProgress(undefined);
    setBusy(title);setError('');inform('');
    let wrote=false;
    try{
      if(fn){await fn(signal);wrote=true;}
      if(reload&&!signal.aborted){
        const next:Library=await (await call('',signal)).json();
        if(!Array.isArray(next.items))throw new Error('Kho cá nhân chưa sẵn sàng.');
        if(signal.aborted)return;
        setData(next);setStale(false);
        setFolder(id=>next.items.some(i=>i.id===id&&i.folder&&!i.trashed)?id:null);
        setRetry(old=>old.filter(u=>!next.items.some(i=>i.owned&&i.id===u.operation)));
        select([]);
      }
    }catch(err){
      if(signal.aborted)return;
      if(reload)setStale(true);
      if(wrote)setError(current=>[current,'Chưa cập nhật được danh sách. Hãy làm mới để kiểm tra trước khi gửi lại.'].filter(Boolean).join(' '));
      else setError(err instanceof DriveError?err.message:'Mất kết nối tới Cloud. Hãy làm mới danh sách.');
    }finally{if(request.current===controller){request.current=null;setBusy('');setProgress(undefined);paused.current=false;}}
  }
  useEffect(()=>{
    void run('Đang mở kho tệp…');
    return ()=>{request.current?.abort();request.current=null;};
  },[token]);
  function navigate(next:Tab,id:string|null=null){
    select([]);inform('');setDrag(false);setOver('');
    setTab(next); setQuery(''); setFolder(id); setFilter(''); if(!stale)setError(''); setPreview(undefined); setEditor(undefined);
    root.current?.scrollTo(0,0);
  }
  function upload(files:File[],parent=folder){
    if(!files.length||!data||!mine||locked||retry.length)return;
    root.current?.scrollTo(0,0);
    transfer(files.map(file=>({file,operation:crypto.randomUUID(),parent})));
  }
  function transfer(batch:PendingFile[]){
    if(!data||locked)return;
    setEditor(undefined);setPreview(undefined);
    void run('Đang tải lên…',async signal=>{
      const failures:string[]=[],uncertain:PendingFile[]=[];
      let count=0;
      for(const [i,job] of batch.entries()){
        if(signal.aborted)return;
        const {file,operation,parent}=job;
        setBusy('Đang tải '+(i+1)+'/'+batch.length+' · '+file.name);
        if(file.size>data.max_bytes){failures.push(file.name+' vượt '+sizeLabel(data.max_bytes));continue;}
        // Keep the operation ID with the original File until the server acknowledges it.
        const params=new URLSearchParams({operation});
        if(parent)params.set('parent',parent);
        try{
          if(data.part_bytes){
            await transferParts(job,data.part_bytes,tenant+':'+member,call,signal,paused,setProgress);
          }else await call('?'+params,signal,{method:'POST',headers:{'Content-Type':file.type||'application/octet-stream','x-filename-utf8':encodeURIComponent(file.name)},body:file});
          count++;
        }catch(err){
          if(err instanceof DriveError&&err.status<500&&![408,429].includes(err.status))failures.push(file.name+' · '+err.message);
          else{
            uncertain.push(job,...batch.slice(i+1));
            break;
          }
        }
      }
      if(signal.aborted)return;
      setProgress(undefined);setRetry(uncertain);setError(failures.slice(0,3).join(' · '));
      if(count)inform('Đã tải '+count+' tệp vào '+pathOf(batch[0].parent)+'.');
      setFilter('');setQuery('');setSort('date');
    });
  }
  function discard(){
    void run('Đang hủy…',async signal=>{
      for(const job of retry){
        if(job.resumeKey)await call('/uploads/'+job.operation,signal,{method:'DELETE'});
        clearResume(job);
      }
      setRetry([]);
    });
  }
  function open(action:Action,rows:Item[]=[],parent?:string|null){
    if(locked)return;
    if(rows.length===1)select([]);
    setEditor({action,rows,parent});setPreview(undefined);setError('');inform('');root.current?.scrollTo(0,0);
  }
  function save(event:React.FormEvent<HTMLFormElement>){
    event.preventDefault();
    if(!editor||locked)return;
    const {action,rows}=editor;
    const values=new FormData(event.currentTarget);
    const change:Record<string,unknown>={action};
    if(action==='folder'||action==='rename')change.name=String(values.get('name')).trim();
    if(action==='folder')change.parent=folder;
    if(action==='move'){
      const parent=String(values.get('parent')||'')||null;
      if(!canMove(rows,parent))return;
      change.parent=parent;
    }
    if(action==='share'){
      if(String(values.get('lookup')||'').trim()){
        setError('Chọn một người nhận trong danh sách hoặc xóa nội dung đang tìm trước khi lưu.');return;
      }
      change.organization=values.has('organization');
      change.readers=String(values.get('readers')||'').split('\n').filter(Boolean);
    }
    const jobs=action==='folder'?[undefined]:rows.filter(i=>action!=='move'||i.parent!==change.parent);
    // Empty selected descendants first. Unselected folder contents are never removed.
    if(action==='trash')jobs.sort((a,b)=>ancestors(b?.parent??null).length-ancestors(a?.parent??null).length);
    void run('Đang lưu…',async signal=>{
      const failures:string[]=[];
      let staleRow=false;
      for(const [i,row] of jobs.entries()){
        if(signal.aborted)return;
        if(jobs.length>1)setBusy(actions[action]+' · '+(i+1)+'/'+jobs.length);
        const operation=crypto.randomUUID();
        try{
          await call('/actions',signal,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({operation,id:row?.id??operation,revision:row?.revision??0,change})});
        }catch(err){
          if(!(err instanceof DriveError)||err.status>=500){setEditor(undefined);throw err;}
          if(err.status===409||err.status===404)staleRow=true;
          failures.push((row?.name?row.name+' · ':'')+err.message);
        }
      }
      if(signal.aborted)return;
      if(failures.length)setError(failures.length+' mục chưa lưu. '+failures.slice(0,3).join(' · '));
      if(!failures.length||jobs.length>1||staleRow)setEditor(undefined);
      if(action==='folder'){setQuery('');setFilter('');}
      if(jobs.length>1)inform('Đã xử lý '+(jobs.length-failures.length)+'/'+jobs.length+' mục.');
    });
  }
  const pick = (row:Item) => {
    if(row.trashed)return open('restore',[row]);
    if(row.folder)return navigate('mine',row.id);
    if(row.size>32*1024*1024){
      setPreview(undefined);setEditor(undefined);inform('Tệp trên 32 MiB. Dùng nút tải xuống để mở trên máy.');root.current?.scrollTo(0,0);return;
    }
    setEditor(undefined);setPreview(row);root.current?.scrollTo(0,0);
  };
  function download(row:Item){
    void run('Đang tải…',async signal=>{
      const picker=(window as Window & {showSaveFilePicker?:(options:{suggestedName:string})=>Promise<FileSystemFileHandle>}).showSaveFilePicker;
      if(row.size>32*1024*1024&&picker){
        try{
          const handle=await picker.call(window,{suggestedName:row.name});
          const result=await call('/'+row.id+'/download',signal);
          if(!result.body)throw new Error('Missing body');
          const file=await handle.createWritable();
          let received=0;
          await result.body.pipeThrough(new TransformStream<Uint8Array,Uint8Array>({
            transform(chunk,controller){
              received+=chunk.length;
              controller.enqueue(chunk);
              setBusy('Đang tải xuống '+Math.floor(received/row.size*100)+'%');
            },
            flush(){if(received!==row.size)throw Error('Incomplete download');}
          })).pipeTo(file,{signal});
        }catch(err){if(!(err instanceof DOMException&&err.name==='AbortError'))throw err;}
      }else{
        const blob=await (await call('/'+row.id+'/download',signal)).blob();
        if(!signal.aborted)downloadBlob(blob,row.name);
      }
    },false);
  }
  function dropTarget(parent:string|null){
    const key=parent??'root';
    return {
      onDragOver:(e:React.DragEvent)=>{
        if(locked||!mine)return;
        if(!dragging.current.length&&!e.dataTransfer.types.includes('Files'))return;
        e.preventDefault();e.stopPropagation();
        const allowed=dragging.current.length?canMove(dragging.current,parent):!retry.length;
        e.dataTransfer.dropEffect=allowed?(dragging.current.length?'move':'copy'):'none';
        setOver(allowed?key:'');
      },
      onDragLeave:(e:React.DragEvent)=>{if(!(e.relatedTarget instanceof Node&&e.currentTarget.contains(e.relatedTarget)))setOver('');},
      onDrop:(e:React.DragEvent)=>{
        e.preventDefault();e.stopPropagation();setDrag(false);setOver('');
        const rows=dragging.current;dragging.current=[];
        if(!mine||locked)return;
        if(rows.length){if(canMove(rows,parent))open('move',rows,parent);}
        else upload(Array.from(e.dataTransfer.files),parent);
      }
    };
  }
  function renderRow(row:Item){
    const kind=kindOf(row);
    const Icon=row.folder?IconFolder:kind==='image'?IconFileImage:kind==='pdf'?IconFilePdf:IconFile;
    const marked=selection.includes(row.id);
    const group=marked&&selected.length>1?selected:[row];
    const multiple=group.length>1;
    const menu=<Menu onClickMenuItem={id=>{
      if(id==='view')pick(row);
      else if(id==='download')download(row);
      else open(id as Action,group);
    }}>
      {!multiple&&!row.trashed&&<Menu.Item key="view"><IconEye/> {row.folder?'Mở thư mục':'Xem trước'}</Menu.Item>}
      {!multiple&&!row.trashed&&!row.folder&&<Menu.Item key="download"><IconDownload/> Tải xuống</Menu.Item>}
      {row.owned&&(row.trashed?<Menu.Item key="restore"><IconRefresh/> Khôi phục</Menu.Item>:<>
        {!multiple&&!row.folder&&<Menu.Item key="share"><IconShareAlt/> Chia sẻ</Menu.Item>}
        {!multiple&&<Menu.Item key="rename"><IconEdit/> Đổi tên</Menu.Item>}
        <Menu.Item key="move"><IconArrowRight/> Di chuyển</Menu.Item>
      </>)}
      {row.owned&&<Menu.Item key={row.trashed?'purge':'trash'}><IconDelete/> {row.trashed?actions.purge:actions.trash}</Menu.Item>}
    </Menu>;
    return <Dropdown key={row.id} trigger="contextMenu" triggerProps={{alignPoint:true}} disabled={locked} droplist={menu}>
      <div className="ov-drive-row" data-kind={kind} data-selected={marked} data-over={over===row.id}
        draggable={mine&&row.owned&&!locked}
        onDragStart={e=>{
          dragging.current=group;
          e.dataTransfer.effectAllowed='move';e.dataTransfer.setData(dragType,row.id);
        }}
        onDragEnd={()=>{dragging.current=[];setDrag(false);setOver('');}}
        {...(row.folder?dropTarget(row.id):{})}>
        {row.owned?<input type="checkbox" checked={marked} disabled={locked} aria-label={'Chọn '+row.name}
          onChange={()=>{setEditor(undefined);select(marked?selection.filter(id=>id!==row.id):[...selection,row.id]);}}/>:<span/>}
        <button className="ov-drive-file" onClick={()=>pick(row)} type="button" title={row.name} aria-label={row.name}>
          <Icon/><span>{row.folder?label(row):row.name}
          {query.trim()&&mine&&<small>{pathOf(row.parent)}</small>}</span>
        </button>
        <small className="ov-file-access">{row.trashed?'Đã xóa':row.organization?'Tổ chức':!row.owned?'Đã chia sẻ':row.readers.length?row.readers.length+' người':'Riêng tư'}</small>
        <time>{new Date(row.modified).toLocaleDateString('vi-VN')}</time>
        <small className="ov-file-size">{row.folder?'':sizeLabel(row.size)}</small>
        {!row.trashed&&!row.folder?<Button type="text" disabled={!!busy} aria-label={'Tải xuống '+row.name} icon={<IconDownload/>} onClick={()=>download(row)}/>:<span/>}
        <Dropdown trigger="click" position="br" droplist={menu} disabled={locked}>
          <Button type="text" disabled={locked} icon={<IconMore/>} aria-label={'Thao tác với '+row.name}/>
        </Dropdown>
      </div>
    </Dropdown>;
  }
  const row=editor?.rows[0];
  const refresh=()=>{setEditor(undefined);setPreview(undefined);void run('Đang tải…');};
  return <section className="ovf-welcome ov-drive" aria-label="Kho tệp dùng chung">
    <div className="ovf-bulletin">
      <div className="ovf-cloud-tools">
        <h1><IconCloud/>OpenViệt Cloud</h1>
        {tab!=='apps' && <>
          <div className="ovf-file-search"><Input allowClear prefix={<IconSearch/>} aria-label="Tìm theo tên tệp" placeholder="Tìm theo tên tệp" value={query} onChange={v=>{setQuery(v);select([]);setEditor(undefined);setPreview(undefined);}}/></div>
          <Button disabled={!!busy} icon={<IconRefresh/>} aria-label="Làm mới kho tệp" onClick={refresh}/>
          {mine && <>
            <Button className="ov-new-folder" aria-label="Thư mục" title="Tạo thư mục" icon={<IconPlus/>} disabled={locked||!data} onClick={()=>open('folder')}><span>Thư mục</span></Button>
            <input hidden type="file" multiple ref={input} aria-label="Tải tệp trực tiếp" onChange={e=>{upload(Array.from(e.target.files||[]));e.target.value='';}}/>
            <Button type="primary" disabled={locked||!data||!!retry.length} icon={<IconUpload/>} onClick={()=>input.current?.click()} title={'Tải vào '+pathOf(folder)}>Tải lên</Button>
          </>}
        </>}
      </div>
      <nav aria-label="Không gian Cloud">{tabs.map(([id,label,Icon])=>
        <button type="button" key={id} aria-pressed={tab===id} onClick={()=>navigate(id)}><Icon/>{label}</button>)}</nav>
    </div>
    {tab==='apps'?children:<div className="ov-drive-body" ref={root} data-drag={drag}
      onDragOver={e=>{e.preventDefault();if(mine&&data&&!locked&&!retry.length&&e.dataTransfer.types.includes('Files'))setDrag(true);}}
      onDragLeave={e=>{if(!(e.relatedTarget instanceof Node&&e.currentTarget.contains(e.relatedTarget)))setDrag(false);}}
      onDrop={e=>{e.preventDefault();setDrag(false);setOver('');if(mine&&!locked)upload(Array.from(e.dataTransfer.files));}}>
      <div className="ovf-cloud-filter">
        {mine&&folder&&<div className="ov-path">
          {folder&&<button type="button" aria-label="Lên một cấp" onClick={()=>navigate('mine',index.get(folder)?.parent??null)}><IconArrowLeft/></button>}
          <button type="button" aria-label="Về thư mục gốc" data-over={over==='root'} {...dropTarget(null)} onClick={()=>navigate('mine')}>{rootName}</button>
          {crumbs.map(c=><React.Fragment key={c.id}> / <button type="button" aria-label={'Đường dẫn '+label(c)} data-over={over===c.id} {...dropTarget(c.id)} onClick={()=>navigate('mine',c.id)}>{label(c)}</button></React.Fragment>)}
        </div>}
        <strong aria-live="polite">{busy||visible.length+' mục'}</strong>
        {tab==='shared'&&<Button size="mini" type="text" onClick={async()=>{
          try{await navigator.clipboard.writeText(member);setCopied(true);}catch{setError('Không sao chép được. Hãy cấp quyền clipboard.');}
        }}>{copied?'Đã sao chép':'Sao chép mã thành viên'}</Button>}
        <select aria-label="Lọc loại tệp" value={filter} onChange={e=>{setFilter(e.target.value);select([]);setEditor(undefined);setPreview(undefined);}}>
          <option value="">Mọi loại tệp</option><option value="image">Hình ảnh</option><option value="pdf">PDF</option><option value="folder">Thư mục</option>
          <option value="sheet">Bảng tính</option><option value="text">Văn bản</option><option value="media">Video và âm thanh</option><option value="other">Tệp khác</option>
        </select>
        <select aria-label="Sắp xếp tệp" value={sort} onChange={e=>setSort(e.target.value)}>
          <option value="date">Mới cập nhật</option><option value="name">Tên A–Z</option><option value="size">Lớn nhất</option>
        </select>
        <div className="ov-drive-switch">{(['list','grid'] as const).map(mode=>
          <button key={mode} type="button" aria-label={mode==='grid'?'Dạng lưới':'Dạng danh sách'} aria-pressed={layout===mode}
            onClick={()=>{setLayout(mode);try{localStorage.setItem('ovf:drive:layout',mode);}catch{/* optional preference */}}}>
            {mode==='list'?<IconList/>:<IconApps/>}
          </button>)}</div>
      </div>
      {mine&&query.trim()&&<div className="ov-search-scope">Tìm trong toàn bộ kho cá nhân · Tải lên và tạo thư mục tại <b>{pathOf(folder)}</b></div>}
      {progress&&<div className="ov-transfer">
        <div><strong>{progress.stage} · {progress.percent}%</strong><span>{progress.name}</span></div>
        <progress aria-label="Tiến độ tải tệp" max="100" value={progress.percent}/>
        <Button size="small" onClick={()=>{
          paused.current=!paused.current;
          setProgress(p=>p&&({...p,paused:paused.current,stage:paused.current?'Đang tạm dừng':'Đang tiếp tục'}));
        }}>{progress.paused?'Tiếp tục':'Tạm dừng'}</Button>
        <small>Nếu tải lại trang, chọn lại đúng tệp tại thư mục này trong 24 giờ để tiếp tục.</small>
      </div>}
      {error&&<Alert type="error" content={error}/>}
      {stale&&<Button size="small" disabled={!!busy} icon={<IconRefresh/>} onClick={refresh}>Tải lại danh sách</Button>}
      {retry.length>0&&!stale&&!busy&&<div className="ov-drive-retry">
        Chưa xác nhận được {retry.length} tệp trong {pathOf(retry[0].parent)}.
        <Button size="small" onClick={()=>transfer(retry)}>Thử tải lại</Button>
        <Button size="small" onClick={discard}>Bỏ qua</Button>
      </div>}
      {notice&&<small role="status" className="ov-drive-notice">{notice}</small>}
      {editor&&<form key={JSON.stringify([editor.action,editor.rows.map(i=>i.id),editor.parent])} onSubmit={save} className="ov-drive-edit">
        <strong>{actions[editor.action]}{row&&' · '+(editor.rows.length>1?editor.rows.length+' mục':row.name)}</strong>
        {['folder','rename'].includes(editor.action)&&<input className="control" autoFocus required aria-label="Tên mới" maxLength={160} defaultValue={row?.name} name="name" placeholder="Nhập tên"/>}
        {editor.action==='move'&&(targets.length?<select name="parent" aria-label="Thư mục đích" defaultValue={editor.parent===undefined?targets[0].id??'':editor.parent??''}>
          {targets.map(t=><option key={t.id??'root'} value={t.id??''}>{t.path}</option>)}</select>:<small>Chưa có thư mục đích phù hợp.</small>)}
        {editor.action==='share'&&row&&<>
          <label><input type="checkbox" name="organization" defaultChecked={row.organization}/> Cho cả tổ chức xem và tải xuống</label>
          <ShareReaders member={member} initial={row.readers}/>
        </>}
        {editor.action==='trash'&&<small>Quyền chia sẻ sẽ bị thu hồi. Chỉ có thể xóa thư mục trống.</small>}
        {editor.action==='restore'&&<small>Khôi phục về Tệp của tôi với quyền riêng tư.</small>}
        {editor.action==='purge'&&<small>Thao tác này không thể hoàn tác.</small>}
        <footer><Button disabled={!!busy} onClick={()=>setEditor(undefined)}>Hủy</Button>
          <Button type="primary" status={editor.action==='purge'?'danger':undefined} disabled={locked||(editor.action==='move'&&!targets.length)} htmlType="submit">{editor.action==='purge'?'Xóa vĩnh viễn':editor.action==='trash'?'Chuyển vào thùng rác':'Lưu'}</Button></footer>
      </form>}
      {preview && <AttachmentPreview key={preview.id} personal token={token} id={preview.id} filename={preview.name} onClose={()=>setPreview(undefined)}/>}
      {!busy && !visible.length && !error && !editor && <div className="ov-drive-empty">
        <IconFolder/><strong>{query||filter?'Không có kết quả':mine?'Kéo tệp vào đây để tải lên':tab==='trash'?'Thùng rác trống':tab==='shared'?'Chưa có tệp được chia sẻ với bạn':tab==='team'?'Chưa có tệp chung của tổ chức':'Chưa có tệp gần đây'}</strong>
        {mine && !query && !filter && <span>Tệp mới chỉ mình bạn xem được.</span>}
      </div>}
      {!!visible.length&&<div className="ov-drive-list" data-layout={layout}>
        <div className="ov-drive-columns" data-active={!!selected.length}>
          {owned.length>0?<input type="checkbox" aria-label="Chọn tất cả mục của tôi" disabled={locked}
            checked={selected.length===owned.length} ref={el=>{if(el)el.indeterminate=selected.length>0&&selected.length<owned.length;}}
            onChange={e=>{select(e.target.checked?owned.map(r=>r.id):[]);setEditor(undefined);}}/>:<span/>}
          {selected.length?<div className="ov-multi">
            <b>{selected.length} đã chọn</b>
            {(!editor&&(tab==='trash'?['restore','purge']:['move','trash'])||[]).map(a=>
              <Button key={a} type="text" size="small" disabled={locked} onClick={()=>open(a as Action,selected)}>{actions[a as Action]}</Button>)}
            <Button type="text" size="small" icon={<IconClose/>} aria-label="Bỏ chọn" onClick={()=>{select([]);setEditor(undefined);}}/>
          </div>:<><span>{layout==='grid'?(owned.length?'Chọn tất cả mục của tôi':'Tệp được chia sẻ'):'Tên'}</span><span>Quyền xem</span><span>Cập nhật</span><span>Kích thước</span></>}
        </div>
        {visible.map(renderRow)}
      </div>}

    </div>}
    {tab!=='apps' && data && <footer className="ov-drive-info">
      <div title="Dung lượng tài khoản bao gồm cả thùng rác">
        <meter value={used+(data.usage?.reserved??0)} max={data.quota}/>
        <span>Cá nhân {sizeLabel(used)} / {sizeLabel(data.quota)}</span>
        {!!data.usage?.reserved&&<span>Đang tải {sizeLabel(data.usage.reserved)}</span>}
        <span>· {items.filter(i=>i.owned).length}/500 mục</span>
      </div>
      {data.usage&&data.organization_quota&&<div title={'Tổ chức · '+data.usage.organization_count+'/5.000 mục'}>
        <meter value={data.usage.organization_used+data.usage.organization_reserved} max={data.organization_quota}/>
        <span>Tổ chức {sizeLabel(data.usage.organization_used)} / {sizeLabel(data.organization_quota)}</span>
        {!!data.usage.organization_reserved&&<span>Đang tải {sizeLabel(data.usage.organization_reserved)}</span>}
      </div>}
      <span>Tối đa {sizeLabel(data.max_bytes)} mỗi tệp</span>
    </footer>}
  </section>;
}
