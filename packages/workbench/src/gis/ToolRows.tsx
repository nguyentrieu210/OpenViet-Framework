import {useRef,useState,type ReactNode,type DragEvent} from 'react';
import {defaultBands,type Band,type Chrome} from './layoutProfiles';

const names:Record<Band,string>={file:'Dự án',view:'Góc nhìn',map:'Điều hướng, chọn và đo',layers:'Lớp',edit:'Biên tập',table:'Bảng dữ liệu',tools:'Công cụ',history:'Lịch sử'};

export function ToolRows({parts,chrome,change,hidden,children}:{
  parts:Record<Band,ReactNode>;chrome:Chrome;change:(patch:Partial<Chrome>)=>void;hidden:boolean;children:ReactNode
}){
  const dragging=useRef<Band|undefined>(undefined);
  const [hint,setHint]=useState('');
  const rows=chrome.bands??defaultBands;
  const cancel=()=>{dragging.current=undefined;setHint('')};
  function move(which:Band,row:number,at:number){
    const target=rows[row],index=target.indexOf(which);
    const next=rows.map(r=>r.filter(s=>s!==which));
    next[row].splice(index!==-1&&at>index?at-1:at,0,which);
    change({bands:next});
    cancel();
  }
  function over(e:DragEvent,row:number,at:number,drop=false){
    const id=dragging.current;
    if(!id)return;
    e.preventDefault();e.stopPropagation();
    if(drop){move(id,row,at);return}
    e.dataTransfer.dropEffect='move';
    setHint(row+'-'+at);
  }
  const side=(e:DragEvent,i:number)=>{
    const rect=e.currentTarget.getBoundingClientRect();
    return e.clientX>=rect.left+rect.width/2?i+1:i;
  };
  return <>{rows.map((items,row)=><div key={row} hidden={hidden||!(row?chrome.layers:chrome.project)}
    className="ovg-tools-row" role="toolbar" aria-label={row?'Lớp và số hóa':'Dự án GIS'}
    onDragOver={e=>over(e,row,items.length)} onDrop={e=>over(e,row,items.length,true)}
    data-at-end={hint===row+'-'+items.length||undefined}>
    {items.map((id,i)=>parts[id]&&<div key={id} className="ovg-band" data-band={id}
      onDragOver={e=>over(e,row,side(e,i))} onDrop={e=>over(e,row,side(e,i),true)}
      data-before={hint===row+'-'+i||undefined}>
      <button type="button" draggable className="ovg-band-handle" aria-label={'Di chuyển cụm '+names[id]}
        title={names[id]+' · Kéo để sắp xếp hoặc dùng các phím mũi tên'}
        onDragStart={e=>{dragging.current=id;e.dataTransfer.effectAllowed='move';e.dataTransfer.setData('text/plain',names[id])}}
        onDragEnd={cancel} onKeyDown={e=>{
          if(!['ArrowLeft','ArrowRight','ArrowUp','ArrowDown'].includes(e.key))return;
          e.preventDefault();e.stopPropagation();
          const dest=e.key==='ArrowUp'?0:e.key==='ArrowDown'?1:row;
          if(!(dest?chrome.layers:chrome.project))return;
          const at=e.key==='ArrowLeft'?Math.max(0,i-1):e.key==='ArrowRight'?i+2:Math.min(i,rows[dest].length);
          const frame=e.currentTarget.closest('header');
          move(id,dest,at);
          requestAnimationFrame(()=>frame?.querySelector<HTMLButtonElement>('[data-band="'+id+'"] .ovg-band-handle')?.focus());
        }}/>
      {parts[id]}
    </div>)}
    {row===1&&children}
  </div>)}</>;
}
