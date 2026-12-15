import {useId,useLayoutEffect,useRef,useState,type KeyboardEvent} from 'react';
import {createPortal} from 'react-dom';
import {IconDownload,IconEye,IconEyeInvisible,IconFolderAdd,IconExpand,IconStorage,IconSettings,
  IconMinusCircle,IconCopy,IconPalette,IconEdit,IconList,IconFolder,IconRefresh,IconUp,IconDown} from '@arco-design/web-react/icon';
import {exportLayer} from './commands';
import {labelStyle} from './mapLabels';
import {groupPlan,type GroupEdit} from './layerTree';
import {useGis} from './projectModel';

export type TreeMenu={x:number;y:number;anchor:HTMLElement;ids:string[];row?:string;path?:string};
type Action={id?:string;title:string;run:()=>void;icon:typeof IconEye;off?:boolean;divider?:boolean};
type Props={detach:(ids:string[])=>void;rename:(id:string)=>void;menu:TreeMenu;close:()=>void;edit:(action:GroupEdit)=>void;filtered:boolean;
  isolate:(ids:string[])=>void;restore?:()=>void};

export function TreeActions({detach,rename,menu,close,edit,filtered,isolate,restore}:Props){
  const m=useGis();
  const ref=useRef<HTMLDivElement>(null);
  const {path,ids,anchor,x,y}=menu;
  const selected=new Set(ids);
  const rows=m.layers.filter(row=>row.meta.readable&&selected.has(row.meta.id));
  const layer=rows.find(row=>row.meta.id===menu.row);
  const writable=m.doc.allowed&&(!path||!filtered);
  const actions:Action[]=[];
  const shutdown=()=>{close();if(anchor.isConnected)anchor.focus({preventScroll:true})};
  useLayoutEffect(()=>{
    const el=ref.current;
    if(!el)return;
    const box=el.getBoundingClientRect();
    el.style.left=Math.max(6,Math.min(x,innerWidth-box.width-6))+'px';
    el.style.top=Math.max(6,Math.min(y,innerHeight-box.height-6))+'px';
    (el.querySelector<HTMLButtonElement>('button:enabled')??el).focus({preventScroll:true});
    const outside=(event:Event)=>{if(!(event.target instanceof Node)||!el.contains(event.target))close()};
    window.addEventListener('pointerdown',outside,true);
    window.addEventListener('resize',outside);
    document.addEventListener('scroll',outside,true);
    return ()=>{
      window.removeEventListener('pointerdown',outside,true);
      window.removeEventListener('resize',outside);
      document.removeEventListener('scroll',outside,true);
    };
  },[menu]);
  function navigate(e:KeyboardEvent<HTMLDivElement>){
    if(!['ArrowDown','ArrowUp','Home','End','Escape'].includes(e.key))return;
    e.preventDefault();e.stopPropagation();
    if(e.key==='Escape'){shutdown();return}
    const list=Array.from(e.currentTarget.querySelectorAll('button:enabled')) as HTMLButtonElement[];
    const index=list.indexOf(document.activeElement as HTMLButtonElement);
    const next=e.key==='Home'?0:e.key==='End'?list.length-1:(index+list.length+(e.key==='ArrowDown'?1:-1))%list.length;
    list[next]?.focus();
  }
  function show(visible:boolean){
    m.choose(null);m.search('');m.showGroup(rows,visible);
  }
  if(layer&&ids.length===1){
    const id=layer.meta.id;
    actions.push(
      {title:'Phóng tới lớp',icon:IconExpand,off:!layer.visible||!layer.features.length,
        run:()=>{m.activate(id);m.open('map');m.fitLayer(n=>n+1)}},
      {title:'Bảng thuộc tính',icon:IconStorage,run:()=>{m.activate(id);m.open('table')}},
      ...(m.desktop?[{title:'Danh sách đối tượng',icon:IconList,run:()=>{m.activate(id);m.open('objects')}}]:[]),
      {...exportLayer(m,layer),icon:IconDownload},
      {title:'Kiểu lớp',icon:IconPalette,run:()=>{m.activate(id,false);m.open('style')}},
      ...(m.desktop?[{title:'Tên hiển thị riêng…',icon:IconEdit,run:()=>rename(id)}]:[]),
      {title:'Thuộc tính lớp…',icon:IconSettings,run:()=>m.showProperties(id)}
    );
  }
  const name=path?'nhóm':ids.length>1?ids.length+' lớp':'lớp';
  if(!filtered||!path){
    if(rows.some(r=>!r.visible))actions.push({title:'Hiện '+name,icon:IconEye,divider:true,run:()=>show(true)});
    if(rows.some(r=>r.visible))actions.push({title:'Ẩn '+name,icon:IconEyeInvisible,divider:rows.every(r=>r.visible),run:()=>show(false)});
    if(m.layers.some(r=>r.meta.readable&&!selected.has(r.meta.id)))actions.push({title:'Chỉ hiện '+name+' này',icon:IconEye,run:()=>isolate(ids)});
  }
  if(restore)actions.push({title:'Khôi phục hiển thị',icon:IconRefresh,run:restore});
  if(layer&&ids.length===1)actions.push({title:'Sao chép kiểu nhãn',icon:IconCopy,divider:true,run:()=>m.copyLabel(labelStyle(layer.ref?.display))});
  if(m.copiedLabel&&!(filtered&&path))actions.push({title:'Dán kiểu nhãn',icon:IconPalette,run:()=>m.restyle(ids,{labels:m.copiedLabel})});
  if(m.desktop&&!path)actions.push({
    title:ids.length>1?'Gỡ '+ids.length+' lớp khỏi bản đồ…':'Gỡ lớp khỏi bản đồ…',
    icon:IconMinusCircle,divider:true,off:!writable||!m.doc.base||m.doc.conflict||rows.some(r=>!r.meta.processable),
    run:()=>detach(ids)
  });
  if(path){
    actions.push(
      {title:m.exclusive.has(path)?'Cho hiện nhiều lớp':'Chỉ hiện một lớp trong nhóm',icon:IconEye,divider:true,off:!writable,run:()=>m.toggleExclusive(path)},
      {title:'Đổi tên nhóm',icon:IconEdit,divider:true,off:!writable,run:()=>edit({kind:'rename',from:path,ids})},
      {title:'Giải tán nhóm',icon:IconFolder,off:!writable,run:()=>edit({kind:'dissolve',from:path,ids})}
    );
  }else{
    actions.push({title:ids.length>1?'Gộp '+ids.length+' lớp đã chọn':'Chuyển vào nhóm',icon:IconFolderAdd,
      divider:true,off:!writable,run:()=>edit({kind:'assign',ids})});
    if(rows.some(r=>r.ref?.group))actions.push({title:'Đưa ra khỏi nhóm',icon:IconFolder,off:!writable,run:()=>edit({kind:'remove',ids})});
  }
  if(!filtered){
    const others=m.layers.filter(r=>r.meta.readable&&!selected.has(r.meta.id));
    if(others.length)actions.push(
      {title:'Đưa lên trên cùng',icon:IconUp,divider:true,run:()=>m.orderLayers(selected,others[0].meta.id,false)},
      {title:'Đưa xuống dưới cùng',icon:IconDown,run:()=>m.orderLayers(selected,others[others.length-1].meta.id,true)}
    );
  }
  if(rows.length!==ids.length||!ids.length)return null;
  const title=path??(ids.length>1?ids.length+' lớp đã chọn':layer?.meta.name);
  return createPortal(<div ref={ref} tabIndex={-1} role="menu" aria-label={'Thao tác · '+title}
    className="ovg-row-menu" onKeyDown={navigate} onContextMenu={e=>e.preventDefault()}
    onBlur={e=>{if(!e.currentTarget.contains(e.relatedTarget as Node))close()}}>
    <strong>{title}</strong>
    {actions.map(({id,title,icon:Icon,off,divider,run})=><button key={title} type="button" role="menuitem"
      disabled={off} data-command={id?'gis:'+id:undefined} data-divider={divider||undefined} onClick={()=>{shutdown();run()}}><Icon/>{title}</button>)}
  </div>,document.body);
}

export function GroupDialog({action,close,groups,apply}:{action:GroupEdit;close:()=>void;groups:string[];apply:(paths:Map<string,string>,from?:string,to?:string)=>void}){
  const m=useGis();
  const dialog=useRef<HTMLDialogElement>(null);
  const id=useId();
  const [value,change]=useState(action.from??'');
  const [message,warn]=useState('');
  const title={assign:'Chuyển vào nhóm',remove:'Đưa ra khỏi nhóm',dissolve:'Giải tán nhóm',rename:'Đổi tên nhóm'}[action.kind];
  const input=action.kind==='assign'||action.kind==='rename';
  useLayoutEffect(()=>{
    const el=dialog.current!;
    el.showModal();el.querySelector('input')?.select();
    return ()=>el.close();
  },[]);
  return createPortal(<dialog className="ovg-create ovg-edit-group" aria-labelledby={id} ref={dialog}
    onCancel={e=>{e.preventDefault();close()}}>
    <form onSubmit={e=>{
      e.preventDefault();
      if(!m.doc.allowed||m.doc.pending||m.doc.working||m.busy)return;
      try{
        const paths=groupPlan(m.layers,action,value);
        apply(paths,action.from,action.kind==='rename'?value.split('/').map(p=>p.trim()).join('/'):undefined);close();
      }catch(e){warn(e instanceof Error?e.message:'Không thể cập nhật nhóm.')}
    }}>
      <h2 id={id}>{title}</h2>
      {input?<fieldset>
        <label>Đường dẫn nhóm<input required value={value} list={action.kind==='assign'?id+'-groups':undefined}
          placeholder="Hiện trạng/Giao thông" onChange={e=>{change(e.target.value);warn('')}}/></label>
        <datalist id={id+'-groups'}>{groups.map(g=><option key={g} value={g}/>)}</datalist>
        <small>{action.ids.length} lớp · Dùng dấu / để phân cấp nhóm.</small>
      </fieldset>:<span>{action.kind==='dissolve'?'Chuyển các lớp và nhóm con của “'+action.from+'” lên một cấp.':'Chuyển '+action.ids.length+' lớp đã chọn ra ngoài mọi nhóm.'} Dữ liệu lớp được giữ nguyên.</span>}
      {message&&<p role="alert">{message}</p>}
      <div className="ovg-create-actions"><button type="button" onClick={close}>Hủy</button>
        <button type="submit" disabled={input&&!value.trim()}>Áp dụng</button></div>
    </form>
  </dialog>,document.body);
}

export function DetachDialog({ids,close}:{ids:string[];close:(applied:boolean)=>void}){
  const m=useGis();
  const dialog=useRef<HTMLDialogElement>(null);
  const title=useId();
  const names=m.layers.filter(r=>ids.includes(r.meta.id)).map(r=>r.meta.name);
  useLayoutEffect(()=>{
    const el=dialog.current!;
    el.showModal();
    return ()=>el.close();
  },[]);
  return createPortal(<dialog className="ovg-create ovg-edit-group" ref={dialog} aria-labelledby={title}
    onCancel={e=>{e.preventDefault();close(false)}}>
    <form onSubmit={e=>{
      e.preventDefault();
      if(!m.busy&&m.detach(new Set(ids))){m.choose(null);m.search('');close(true)}
    }}>
      <h2 id={title}>Gỡ {ids.length>1?ids.length+' ':''}lớp khỏi bản đồ?</h2>
      <strong style={{overflowWrap:'anywhere',maxHeight:128,overflowY:'auto'}}>{names.join(' · ')}</strong>
      <span>Nguồn PostGIS và các đối tượng vẫn được giữ nguyên. Bạn có thể thêm lại lớp từ Trình duyệt.</span>
      <span>Chọn “Lưu bản đồ” để áp dụng thay đổi cho cả dự án.</span>
      <div className="ovg-create-actions">
        <button type="button" onClick={()=>close(false)}>Hủy</button>
        <button type="submit" disabled={!m.doc.allowed||m.doc.conflict||names.length!==ids.length}>Gỡ khỏi bản đồ</button>
      </div>
    </form>
  </dialog>,document.body);
}
