import React, { useEffect, useRef, useState } from 'react';
import { Button, Input, Alert, Dropdown, Menu } from '@arco-design/web-react';
import { IconCloud, IconFile, IconFilePdf, IconFileImage, IconFolder, IconUpload, IconRefresh, IconSearch, IconDownload, IconPlus, IconMore, IconDelete, IconShareAlt, IconClockCircle, IconApps, IconUserGroup, IconUser } from '@arco-design/web-react/icon';
import { downloadBlob } from '../dataQuery';
import { normalizeSearchText } from '../registries';
import { DriveSearch } from './AssistantPanel';
import { AttachmentPreview } from './AttachmentPreview';
import { formatBytes } from './AttachmentsSection';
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
type Library = {items:Item[]; quota:number; max_bytes:number};
const actions = {folder:'Thư mục mới',rename:'Đổi tên',move:'Di chuyển',share:'Chia sẻ',trash:'Chuyển vào thùng rác',restore:'Khôi phục',purge:'Xóa vĩnh viễn'};
type Action = keyof typeof actions;
type Editor = {action:Action; row?:Item};
const api = '/api/cloud/drive';
const errors: Record<string,string> = {
  'drive quota exceeded':'Đã hết dung lượng hoặc đạt giới hạn số tệp.',
  'stale revision':'Tệp đã thay đổi. Làm mới trước khi thử lại.',
  'invalid member':'Không tìm thấy thành viên đang hoạt động trong tổ chức.',
  'invalid readers':'Kiểm tra mã thành viên. Bạn chỉ có thể chia sẻ cho tối đa 32 người khác.',
  'cyclic folder':'Không thể chuyển thư mục vào bên trong chính nó.',
  'folder not empty':'Hãy chuyển các tệp ra khỏi thư mục trước khi xóa.',
};

export function PersonalDrive({token, member, children}: React.PropsWithChildren<{token:string; member:string}>) {
  const [tab, setTab] = useState<Tab>('mine');
  const [folder, setFolder] = useState<string|null>(null);
  const [data, setData] = useState<Library>();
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
  const [copied,setCopied] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const request = useRef<AbortController|null>(null);
  const root = useRef<HTMLDivElement>(null);
  const items = data?.items ?? [];
  const found = (id:string|null) => items.find(i=>i.id===id);
  const used = items.reduce((n,i)=>n+(i.owned?i.size:0),0);
  const mine = tab==='mine';
  const crumbs:Item[]=[];
  for(let item=found(folder);item && !crumbs.includes(item);item=found(item.parent)) crumbs.unshift(item);
  const visible = items.filter(i=>{
    if(tab==='trash') return i.trashed;
    if(i.trashed) return false;
    if(tab==='team') return i.organization;
    if(tab==='shared') return !i.owned;
    if(tab==='recent') return !i.folder;
    return i.owned && (query.trim() || i.parent===folder);
  }).filter(i=>normalizeSearchText(i.name).includes(normalizeSearchText(query)) &&
    (!filter || (filter==='image'? i.content_type.startsWith('image/') : filter==='pdf'? i.content_type==='application/pdf' : i.folder)))
    .sort((a,b)=>Number(b.folder)-Number(a.folder) || (sort==='name'? a.name.localeCompare(b.name,'vi',{numeric:true}) : sort==='size'? b.size-a.size : b.modified.localeCompare(a.modified)));

  async function call(path:string,signal:AbortSignal,init:RequestInit={}) {
    const res=await fetch(api+path,{...init,signal,redirect:'error',cache:'no-store',headers:{Authorization:'Bearer '+token,...init.headers}});
    if(!res.ok){
      const problem=await res.json().catch(()=>null);
      throw new Error(errors[problem?.message] ?? (res.status===413?'Tệp vượt quá giới hạn cho phép.':res.status===403?'Bạn chưa có quyền thực hiện thao tác này.':res.status===400?'Kiểm tra tên tệp hoặc thư mục. Không dùng ký tự đường dẫn.':'Không thực hiện được thao tác. Hãy làm mới và thử lại.'));
    }
    return res;
  }
  async function run(label:string,fn?:(signal:AbortSignal)=>Promise<void>,reload=true){
    if(request.current) return;
    const controller = new AbortController();
    request.current=controller;
    const {signal}=controller;
    setBusy(label); setError('');
    try{
      if(fn) await fn(signal);
      if(reload && !signal.aborted){
        const next:Library=await (await call('',signal)).json();
        if(!Array.isArray(next.items)) throw new Error('Kho cá nhân chưa sẵn sàng.');
        if(signal.aborted)return;
        setData(next);
        if(!next.items.some(i=>i.id===folder && !i.trashed)) setFolder(null);
      }
    }catch(err){ if(!signal.aborted)setError(err instanceof Error && err.name==='Error'?err.message:'Mất kết nối tới Cloud. Hãy thử lại.'); }
    finally{if(request.current===controller){request.current=null;setBusy('');}}
  }
  useEffect(()=>{
    void run('Đang mở kho tệp…');
    return ()=>{request.current?.abort();request.current=null;};
  },[token]);
  function navigate(next:Tab,id:string|null=null){
    setTab(next); setQuery(''); setFolder(id); setFilter(''); setError(''); setPreview(undefined); setEditor(undefined);
    root.current?.scrollTo(0,0);
  }
  function upload(files:File[]){
    if(!files.length || !data || !mine)return;
    setEditor(undefined);setPreview(undefined);
    void run('Đang tải lên…',async signal=>{
      const failures:string[]=[];
      for(const [i,file] of files.entries()){
        if(signal.aborted)return;
        setBusy('Đang tải '+(i+1)+'/'+files.length);
        if(file.size>data.max_bytes){failures.push(file.name+' vượt '+formatBytes(data.max_bytes));continue;}
        const params=new URLSearchParams({operation:crypto.randomUUID()});
        if(folder)params.set('parent',folder);
        try{
          await call('?'+params,signal,{method:'POST',headers:{'Content-Type':file.type||'application/octet-stream','x-filename-utf8':encodeURIComponent(file.name)},body:file});
        }catch(err){failures.push(file.name+' · '+(err instanceof Error && err.name==='Error'?err.message:'Tải lên thất bại'));}
      }
      if(signal.aborted)return;
      setError(failures.slice(0,3).join(' · '));setFilter('');setQuery('');setSort('date');
    });
  }
  function open(action:Action,row?:Item){
    setEditor({action,row});setPreview(undefined);setError('');root.current?.scrollTo(0,0);
  }
  function save(event:React.FormEvent<HTMLFormElement>){
    event.preventDefault();
    if(!editor)return;
    const {action,row}=editor;
    const values=new FormData(event.currentTarget);
    const change:Record<string,unknown>={action};
    if(action==='folder'||action==='rename') change.name=String(values.get('name')).trim();
    if(action==='folder')change.parent=folder;
    if(action==='move')change.parent=values.get('parent')||null;
    if(action==='share'){
      change.organization=values.has('organization');
      change.readers=String(values.get('readers')||'').split(/[\s,]+/).filter(Boolean);
    }
    const operation=crypto.randomUUID();
    void run('Đang lưu…',async signal=>{
      await call('/actions',signal,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({operation,id:row?.id??operation,revision:row?.revision??0,change})});
      setEditor(undefined);
      if(action==='folder'){setQuery('');setFilter('');}
    });
  }
  const pick = (row:Item) => {
    if(row.trashed)return open('restore',row);
    if(row.folder)return navigate('mine',row.id);
    setEditor(undefined);setPreview(row);root.current?.scrollTo(0,0);
  };
  const rowActions=(row:Item):Action[]=>row.trashed?['restore','purge']:row.folder?['rename','move','trash']:['share','rename','move','trash'];
  return <section className="ovf-welcome ov-drive" aria-label="Kho tệp dùng chung">
    <div className="ovf-bulletin">
      <div className="ovf-cloud-tools">
        <h1><IconCloud/>OpenViệt Cloud</h1>
        {tab!=='apps' && <>
          <div className="ovf-file-search"><Input allowClear prefix={<IconSearch/>} aria-label="Tìm theo tên tệp" placeholder="Tìm theo tên tệp" value={query} onChange={setQuery}/></div>
          <Button disabled={!!busy} icon={<IconRefresh/>} aria-label="Làm mới kho tệp" onClick={()=>{setEditor(undefined);setPreview(undefined);void run('Đang tải…');}}/>
          {mine && <>
            <Button className="ov-new-folder" aria-label="Thư mục" title="Tạo thư mục" icon={<IconPlus/>} disabled={!!busy || !data} onClick={()=>open('folder')}><span>Thư mục</span></Button>
            <input hidden type="file" multiple ref={input} aria-label="Tải tệp trực tiếp" onChange={e=>{upload(Array.from(e.target.files||[]));e.target.value='';}}/>
            <Button type="primary" disabled={!!busy || !data} icon={<IconUpload/>} onClick={()=>input.current?.click()}>Tải lên</Button>
          </>}
        </>}
      </div>
      <nav aria-label="Không gian Cloud">{tabs.map(([id,label,Icon])=>
        <button type="button" key={id} aria-pressed={tab===id} onClick={()=>navigate(id)}><Icon/>{label}</button>)}</nav>
    </div>
    {tab==='apps'?children:<div className="ov-drive-body" ref={root} data-drag={drag}
      onDragOver={e=>{e.preventDefault(); if(mine && data && !busy)setDrag(true);}}
      onDragLeave={e=>{if(!e.currentTarget.contains(e.relatedTarget as Node))setDrag(false);}}
      onDrop={e=>{e.preventDefault();setDrag(false);if(mine&&!busy)upload(Array.from(e.dataTransfer.files));}}>
      <div className="ovf-cloud-filter">
        {mine && (folder || query.trim()) && <div className="ov-path">
          <button type="button" onClick={()=>navigate('mine')}>Tệp của tôi</button>
          {query.trim()?' / Tìm kiếm':crumbs.map(c=><React.Fragment key={c.id}> / <button type="button" onClick={()=>navigate('mine',c.id)}>{c.name}</button></React.Fragment>)}
        </div>}
        <strong aria-live="polite">{busy || visible.length+' mục'}</strong>
        {tab==='shared' && <Button size="mini" type="text" onClick={async()=>{
          try{await navigator.clipboard.writeText(member);setCopied(true);}catch{setError('Không sao chép được. Hãy cấp quyền clipboard.');}
        }}>{copied?'Đã sao chép':'Sao chép mã thành viên'}</Button>}
        <select aria-label="Lọc loại tệp" value={filter} onChange={e=>setFilter(e.target.value)}>
          <option value="">Mọi loại tệp</option><option value="image">Hình ảnh</option><option value="pdf">PDF</option><option value="folder">Thư mục</option>
        </select>
        <select aria-label="Sắp xếp tệp" value={sort} onChange={e=>setSort(e.target.value)}>
          <option value="date">Mới cập nhật</option><option value="name">Tên A–Z</option><option value="size">Lớn nhất</option>
        </select>
      </div>
      {error && <Alert type="error" content={error}/>}
      {editor && <form key={editor.action+editor.row?.id} onSubmit={save} className="ov-drive-edit">
        <strong>{actions[editor.action]}{editor.row && ' · '+editor.row.name}</strong>
        {['folder','rename'].includes(editor.action) && <input className="control" autoFocus required aria-label="Tên mới" maxLength={160} defaultValue={editor.row?.name} name="name" placeholder="Nhập tên"/>}
        {editor.action==='move' && <select name="parent" aria-label="Thư mục đích" defaultValue={editor.row?.parent||''}><option value="">Tệp của tôi</option>
          {items.filter(i=>i.folder && !i.trashed && i.id!==editor.row?.id).map(i=><option key={i.id} value={i.id}>{i.name}</option>)}</select>}
        {editor.action==='share' && <>
          <label><input type="checkbox" name="organization" defaultChecked={editor.row?.organization}/> Cho cả tổ chức xem và tải xuống</label>
          <label>Mã thành viên được xem riêng
          <textarea name="readers" rows={2} defaultValue={editor.row?.readers.join('\n')} placeholder="Mỗi dòng một mã"/></label>
          <small>Người nhận sao chép mã ở mục Được chia sẻ. Bỏ chọn và xóa hết mã để đặt lại quyền riêng tư.</small>
        </>}
        {editor.action==='trash' && <small>Quyền chia sẻ sẽ bị thu hồi. Khi khôi phục, mục này trở về Tệp của tôi.</small>}
        {editor.action==='purge' && <small>Thao tác này không thể hoàn tác.</small>}
        <footer><Button disabled={!!busy} onClick={()=>setEditor(undefined)}>Hủy</Button>
          <Button type="primary" status={editor.action==='purge'?'danger':undefined} disabled={!!busy} htmlType="submit">{editor.action==='purge'?'Xóa vĩnh viễn':editor.action==='trash'?'Chuyển vào thùng rác':'Lưu'}</Button></footer>
      </form>}
      {preview && <AttachmentPreview key={preview.id} personal token={token} id={preview.id} filename={preview.name} onClose={()=>setPreview(undefined)}/>}
      {!busy && !visible.length && !error && !editor && <div className="ov-drive-empty">
        <IconFolder/><strong>{query||filter?'Không có kết quả':mine?'Kéo tệp vào đây để tải lên':tab==='trash'?'Thùng rác trống':tab==='shared'?'Chưa có tệp được chia sẻ với bạn':tab==='team'?'Chưa có tệp chung của tổ chức':'Chưa có tệp gần đây'}</strong>
        {mine && !query && !filter && <span>Tệp mới chỉ mình bạn xem được.</span>}
      </div>}
      {visible.map(row=>{
        const Icon=row.folder?IconFolder:row.content_type.startsWith('image/')?IconFileImage:row.content_type==='application/pdf'?IconFilePdf:IconFile;
        return <div className="ov-drive-row" key={row.id}>
          <button className="ov-drive-file" onClick={()=>pick(row)} type="button" title={row.name}>
            <Icon className={row.folder?'folder':''}/><span>{row.name}</span>
          </button>
          <small>{row.organization?'Tổ chức':!row.owned?'Đã chia sẻ':row.readers.length?row.readers.length+' người':'Riêng tư'}</small>
          <time>{new Date(row.modified).toLocaleDateString('vi-VN')}</time>
          <small>{row.folder?'':formatBytes(row.size)}</small>
          {!row.trashed && !row.folder?<Button type="text" disabled={!!busy} aria-label={'Tải xuống '+row.name} icon={<IconDownload/>} onClick={()=>void run('Đang tải…',async signal=>{
            const blob=await (await call('/'+row.id+'/download',signal)).blob();
            if(!signal.aborted)downloadBlob(blob,row.name);
          },false)}/>:<span/>}
          {row.owned && <Dropdown trigger="click" position="br" droplist={<Menu onClickMenuItem={id=>open(id as Action,row)}>
            {rowActions(row).map(a=><Menu.Item key={a}>{actions[a]}</Menu.Item>)}</Menu>}>
            <Button type="text" disabled={!!busy} icon={<IconMore/>} aria-label={'Thao tác với '+row.name}/>
          </Dropdown>}
        </div>;
      })}
    </div>}
    {tab!=='apps' && data && <footer className="ov-drive-info">
      <meter value={used} max={data.quota}/><span>{formatBytes(used)} / {data.quota / 1048576} MiB</span>
      <span>Tối đa {data.max_bytes / 1048576} MiB mỗi tệp</span>
    </footer>}
  </section>;
}
