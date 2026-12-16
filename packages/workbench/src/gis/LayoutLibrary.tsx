import {useEffect,useRef,useState} from 'react';
import {createPortal} from 'react-dom';
import type {DockviewApi} from 'dockview-react';
import {IconClose,IconDelete,IconEdit,IconDownload,IconUpload} from '@arco-design/web-react/icon';
import {preset,profile,readLibrary,type Named,type Profile,type Chrome} from './layoutProfiles';

type Props={dock:DockviewApi;tools:Parameters<typeof profile>[1];storageKey:string;chrome:Chrome;
  close:()=>void;applyChrome:(value:Chrome)=>void;locked:boolean};

export function LayoutLibrary({dock,tools,storageKey,chrome,close,applyChrome,locked}:Props){
  const dialog=useRef<HTMLDialogElement>(null),input=useRef<HTMLInputElement>(null);
  const [raw,update]=useState<string|null|undefined>(()=>{
    try{return localStorage.getItem(storageKey)}catch{return undefined}
  });
  const [entry,type]=useState(''),[renaming,rename]=useState<string>();
  const [error,report]=useState(''),[notice,message]=useState('');
  const [filePending,wait]=useState(false);
  useEffect(()=>{dialog.current?.showModal()},[]);
  let list:Named[]=[],broken=raw===undefined;
  try{list=readLibrary(raw??null,tools)}catch{broken=true}
  function safe(run:()=>void){
    message('');report('');
    try{run()}catch(err){report(err instanceof Error&&!(err instanceof DOMException)?err.message:'Không lưu được bố cục trong trình duyệt.')}
  }
  function save(rows:Named[]){
    if(broken)throw Error('Không đọc được thư viện bố cục.');
    if(rows.length>32)throw Error('Đã có 32 bố cục. Hãy xóa một mục trước khi lưu.');
    if(localStorage.getItem(storageKey)!==raw)throw Error('Bố cục đã đổi ở cửa sổ khác. Đóng và mở lại thư viện.');
    const value=JSON.stringify(rows);
    localStorage.setItem(storageKey,value);update(value);
    type('');rename(undefined);
  }
  function named(name:string,original?:string){
    const clean=name.trim();
    if(!clean||clean.length>64)throw Error('Tên bố cục cần từ 1 đến 64 ký tự.');
    if(list.some(x=>x.name!==original&&x.name.localeCompare(clean,'vi',{sensitivity:'accent'})===0))throw Error('Tên bố cục đã có.');
    return clean;
  }
  function current(){
    if(dock.hasMaximizedGroup())throw Error('Hiện lại các khung trước khi lưu.');
    return profile({version:1,layout:dock.toJSON(),chrome},tools);
  }
  function apply(item:Profile){
    if(locked)return;
    const next=profile(item,tools,dock);
    const previous=dock.toJSON();
    try{
      dock.fromJSON(next.layout,{reuseExistingPanels:true});
      applyChrome(next.chrome);
    }catch{
      dock.fromJSON(previous,{reuseExistingPanels:true});
      throw Error('Không mở được bố cục đã lưu.');
    }
    close();
  }
  function download(item:Profile){
    const url=URL.createObjectURL(new Blob([JSON.stringify(item)],{type:'application/json'}));
    const link=document.createElement('a');
    link.download='openvietgis-layout.json';link.href=url;link.click();
    setTimeout(()=>URL.revokeObjectURL(url),2000);
  }
  async function upload(file:File){
    wait(true);report('');message('');
    try{
      if(file.size>128000)throw Error();
      const item=profile(JSON.parse(await file.text()),tools);
      if(!dialog.current?.open)return;
      safe(()=>{
        const name=named(entry.trim()||file.name.replace(/\.json$/i,''));
        save([...list,{name,profile:item}]);message('Đã nhập '+name+'. Bấm tên để mở.');
      });
    }catch{report('Tệp bố cục không hợp lệ, quá 128 KB hoặc chứa khung chưa hỗ trợ.')}
    finally{wait(false)}
  }
  return createPortal(<dialog ref={dialog} className="ovg-create ovg-library" aria-label="Bố cục làm việc" onClose={close}>
    <header><h2>Bố cục làm việc</h2><button aria-label="Đóng thư viện" onClick={close}><IconClose/></button></header>
    <small>Lưu cho tài khoản và dự án này trên trình duyệt. Tệp bố cục chỉ chứa cách sắp xếp khung và thanh công cụ.</small>
    {tools.some(t=>t.id==='table')&&<div className="ovg-presets" role="group" aria-label="Bố cục có sẵn">
      {([
        ['qgis','QGIS','Nguồn và lớp bên trái, bảng phía dưới'],
        ['map','Bản đồ','Chỉ giữ lớp và bản đồ, dùng biểu tượng nhỏ'],
        ['analysis','Phân tích','Thuộc tính bên trái, lớp và bảng bên phải'],
      ] as const).map(([id,title,tip])=><button key={id} type="button" title={tip} aria-label={'Dùng bố cục '+title}
        disabled={locked||filePending} onClick={()=>safe(()=>apply(preset(id,tools,dock)))}>
        <span aria-hidden="true" data-layout={id}><i/><i/><i/></span>{title}
      </button>)}
    </div>}
    <div className="ovg-bars">
      <label><input type="checkbox" checked={chrome.project} onChange={e=>applyChrome({...chrome,project:e.target.checked})}/>Thanh dự án</label>
      <label><input type="checkbox" checked={chrome.layers} onChange={e=>applyChrome({...chrome,layers:e.target.checked})}/>Lớp và số hóa</label>
      <label>Cỡ biểu tượng<select value={chrome.icons} onChange={e=>applyChrome({...chrome,icons:e.target.value as Chrome['icons']})}>
        <option value="small">Nhỏ</option><option value="medium">Vừa</option><option value="large">Lớn</option>
      </select></label>
    </div>
    {broken&&<p role="alert">Không đọc được thư viện. Vẫn có thể xuất bố cục hiện tại.</p>}
    <form onSubmit={e=>{e.preventDefault();safe(()=>{
      const name=named(entry,renaming);
      if(renaming)save(list.map(x=>x.name===renaming?{...x,name}:x));
      else save([...list,{name,profile:current()}]);
      message(renaming?'Đã đổi tên.':'Đã lưu '+name+'.');
    })}}>
      <input ref={input} aria-label="Tên bố cục" placeholder="Tên bố cục" value={entry} maxLength={64} onChange={e=>type(e.target.value)}/>
      <button type="submit" disabled={!entry.trim()||broken||filePending}>{renaming?'Đổi tên':'Lưu bố cục'}</button>
      {renaming&&<button type="button" onClick={()=>{rename(undefined);type('')}}>Hủy</button>}
    </form>
    {!!list.length&&<ul>{list.map(({name,profile:item},i)=><li key={name}>
      <button className="ovg-load" disabled={locked||filePending} title={'Mở '+name} onClick={()=>safe(()=>apply(item))}>
        <strong>{name}</strong><small>{Object.keys(item.layout.panels).length} khung</small></button>
      <button title={'Cập nhật '+name} disabled={filePending} onClick={()=>safe(()=>{
        if(confirm('Thay bố cục “'+name+'” bằng bố cục hiện tại?'))save(list.map((row,j)=>i===j?{name,profile:current()}:row));
      })}>Cập nhật</button>
      <button title={'Đổi tên '+name} onClick={()=>{type(name);rename(name);requestAnimationFrame(()=>input.current?.select())}}><IconEdit/></button>
      <button title={'Xuất '+name} onClick={()=>safe(()=>download(item))}><IconDownload/></button>
      <button title={'Xóa '+name} disabled={filePending} onClick={()=>safe(()=>{
        if(confirm('Xóa bố cục “'+name+'”?'))save(list.filter(row=>row.name!==name));
      })}><IconDelete/></button>
    </li>)}</ul>}
    {locked&&<small>Hoàn tất chỉnh sửa để chuyển bố cục.</small>}
    {error?<p role="alert">{error}</p>:notice&&<small role="status">{notice}</small>}
    <footer>
      <input hidden type="file" accept=".json,application/json" aria-label="Tệp bố cục" onChange={e=>{
        const file=e.target.files?.[0];e.target.value='';if(file)void upload(file);
      }}/>
      <button disabled={broken||filePending||!!renaming} onClick={()=>dialog.current?.querySelector<HTMLInputElement>('input[type=file]')?.click()}><IconUpload/>Nhập bố cục</button>
      <button onClick={()=>safe(()=>download(current()))}><IconDownload/>Xuất bố cục hiện tại</button>
    </footer>
  </dialog>,document.body);
}
