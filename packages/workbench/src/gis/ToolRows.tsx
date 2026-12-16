import {useLayoutEffect,useRef,useState,type ReactNode,type DragEvent} from 'react';
import {createPortal} from 'react-dom';
import {defaultBands,type Band,type Chrome,type Palette} from './layoutProfiles';
import {ToolPalette} from './ToolPalette';

const names:Record<Band,string>={file:'Dự án',view:'Góc nhìn',map:'Điều hướng, chọn và đo',layers:'Lớp',edit:'Biên tập',table:'Bảng dữ liệu',tools:'Công cụ',history:'Lịch sử'};
const ids=defaultBands.flat();
function detach(palettes:Palette[],id:Band){
  return palettes.map(p=>({...p,ids:p.ids.filter(b=>b!==id)})).filter(p=>p.ids.length);
}

function ToolLine({hidden,label,children,accept,end}:{
  hidden:boolean;label:string;children:ReactNode;accept:(event:DragEvent)=>void;end:boolean;
}){
  const row=useRef<HTMLDivElement>(null);
  const [edges,set]=useState(0);
  useLayoutEffect(()=>{
    const el=row.current!;
    const sync=()=>{
      const extra=el.scrollWidth-el.clientWidth;
      set((el.scrollLeft>1?1:0)|(extra-el.scrollLeft>1?2:0));
    };
    const observer=new ResizeObserver(sync);
    observer.observe(el);
    for(const child of el.children)observer.observe(child);
    el.addEventListener('scroll',sync);
    sync();
    return ()=>{el.removeEventListener('scroll',sync);observer.disconnect()};
  },[children]);
  const step=(dir:number)=>row.current?.scrollBy({left:dir*Math.max(90,row.current.clientWidth*.6)});
  return <div className="ovg-toolbar-line" hidden={hidden} onDragOver={accept} onDrop={accept}>
    <div ref={row} hidden={hidden} className="ovg-tools-row" role="toolbar" aria-label={label}
      data-at-end={end||undefined}>{children}</div>
    {!!edges&&<div className="ovg-shift">
      <button aria-label={'Cuộn trái '+label} disabled={!(edges&1)} onClick={()=>step(-1)}>‹</button>
      <button aria-label={'Cuộn phải '+label} disabled={!(edges&2)} onClick={()=>step(1)}>›</button>
    </div>}
  </div>;
}

export function ToolRows({parts,chrome,change,hidden,children,host}:{
  parts:Record<Band,ReactNode>;chrome:Chrome;change:(patch:Partial<Chrome>)=>void;
  hidden:boolean;children:ReactNode;host:HTMLDivElement|null
}){
  const dragging=useRef<Band|undefined>(undefined);
  const [hint,setHint]=useState('');
  // Move the DOM host, never the React component that owns history and tool state.
  const [slots]=useState(()=>new Map(ids.map(id=>[id,document.createElement('div')] as const)));
  const rows=chrome.bands??defaultBands;
  const palettes=chrome.palettes??[];
  const cancel=()=>{dragging.current=undefined;setHint('')};
  function commit(id:Band,next:Palette[],bands=rows,show:Partial<Chrome>={}){
    cancel();
    change({...show,bands,palettes:next});
    requestAnimationFrame(()=>slots.get(id)?.closest('.ovg-band')?.querySelector<HTMLButtonElement>('.ovg-band-handle')?.focus());
  }
  function dock(id:Band){
    const row=rows.findIndex(line=>line.includes(id));
    commit(id,detach(palettes,id),rows,{[row?'layers':'project']:true});
  }
  function float(id:Band,x=.2,y=.12){
    if(host)commit(id,[...detach(palettes,id),{ids:[id],x,y}]);
  }
  useLayoutEffect(()=>{
    if(!host)return;
    function drop(e:globalThis.DragEvent){
      const id=dragging.current;
      if(!id||e.target instanceof Element&&e.target.closest('.ovg-palette'))return;
      e.preventDefault();e.stopPropagation();
      if(e.dataTransfer)e.dataTransfer.dropEffect='move';
      if(e.type==='drop'){
        const rect=host!.getBoundingClientRect();
        const band=slots.get(id)?.closest<HTMLElement>('.ovg-band');
        const w=(band?.offsetWidth??0)+18,h=(band?.offsetHeight??0)+29;
        float(id,(e.clientX-rect.left-9)/Math.max(1,rect.width-w),(e.clientY-rect.top-34)/Math.max(1,rect.height-h));
      }
    }
    host.addEventListener('dragover',drop,true);
    host.addEventListener('drop',drop,true);
    return ()=>{host.removeEventListener('dragover',drop,true);host.removeEventListener('drop',drop,true)};
  });
  function move(id:Band,row:number,at:number){
    const index=rows[row].indexOf(id);
    const next=rows.map(line=>line.filter(b=>b!==id));
    next[row].splice(index!==-1&&at>index?at-1:at,0,id);
    commit(id,detach(palettes,id),next);
  }
  function accept(e:DragEvent,row:number,at:number,palette?:Palette){
    const id=dragging.current;
    if(!id)return;
    e.preventDefault();e.stopPropagation();
    if(e.type==='drop'){
      if(!palette){move(id,row,at);return}
      const index=palette.ids.indexOf(id);
      const group=palette.ids.filter(b=>b!==id);
      group.splice(index!==-1&&at>index?at-1:at,0,id);
      commit(id,[...detach(palettes.filter(p=>p!==palette),id),{...palette,ids:group}]);
    }else{
      e.dataTransfer.dropEffect='move';
      setHint(row+'-'+at);
    }
  }
  function band(id:Band,row:number,palette?:Palette){
    if(!parts[id])return null;
    const list=palette?.ids??rows[row],i=list.indexOf(id);
    const target=(e:DragEvent)=>{
      const rect=e.currentTarget.getBoundingClientRect();
      accept(e,row,e.clientX>=rect.left+rect.width/2?i+1:i,palette);
    };
    return <div key={id} className="ovg-band" data-band={id} onDragOver={target} onDrop={target}
      data-before={hint===row+'-'+i||undefined}>
      <button type="button" draggable className="ovg-band-handle" aria-label={'Di chuyển cụm '+names[id]}
        title={names[id]+' · Kéo hoặc dùng mũi tên · Enter để '+(palette?'gắn lại':'tách nổi')}
        onDragStart={e=>{dragging.current=id;setHint('drag');e.dataTransfer.effectAllowed='move';e.dataTransfer.setData('text/plain',names[id])}}
        onDragEnd={cancel} onClick={e=>{if(e.detail===0)palette?dock(id):float(id)}}
        onDoubleClick={()=>palette?dock(id):float(id)} onKeyDown={e=>{
          if(!['ArrowLeft','ArrowRight','ArrowUp','ArrowDown'].includes(e.key))return;
          e.preventDefault();e.stopPropagation();
          if(palette&&(e.key==='ArrowLeft'||e.key==='ArrowRight')){
            const group=[...list];
            group.splice(i,1);group.splice(Math.max(0,i+(e.key==='ArrowLeft'?-1:1)),0,id);
            commit(id,palettes.map(p=>p===palette?{...p,ids:group}:p));return;
          }
          const dest=e.key==='ArrowUp'?0:e.key==='ArrowDown'?1:row;
          if(!(dest?chrome.layers:chrome.project))return;
          const at=e.key==='ArrowLeft'?Math.max(0,i-1):e.key==='ArrowRight'?i+2:Math.min(i,rows[dest].length);
          move(id,dest,at);
        }}/>
      <div style={{display:'contents'}} ref={el=>{
        const slot=slots.get(id)!;
        if(el&&slot.parentElement!==el)el.appendChild(slot);
      }}/>
    </div>;
  }
  return <>
    {ids.map(id=>createPortal(parts[id],slots.get(id)!,id))}
    {rows.map((items,row)=><ToolLine key={row} hidden={hidden||!(row?chrome.layers:chrome.project)||
      (row===0&&!!host&&!dragging.current&&items.every(id=>palettes.some(p=>p.ids.includes(id))))}
      label={row?'Lớp và số hóa':'Dự án GIS'} accept={e=>accept(e,row,items.length)}
      end={hint===row+'-'+items.length}>
      {items.map(id=>host&&palettes.some(p=>p.ids.includes(id))?null:band(id,row))}
      {row===1&&children}
    </ToolLine>)}
    {host&&palettes.map((p,index)=>{
      const visible=p.ids.filter(id=>parts[id]);
      if(!visible.length)return null;
      return createPortal(<ToolPalette host={host} item={p} hidden={hidden} icons={chrome.icons}
        label={visible.length>2?'Công cụ GIS ('+visible.length+')':visible.map(id=>names[id]).join(' · ')}
        dock={()=>commit(visible[0],palettes.filter(a=>a!==p),rows,{
          project:chrome.project||rows[0].some(id=>p.ids.includes(id)),
          layers:chrome.layers||rows[1].some(id=>p.ids.includes(id))})}
        accept={e=>accept(e,index+2,p.ids.length,p)}
        change={patch=>change({palettes:palettes.map(a=>a===p?{...a,...patch}:a)})}>
        {p.ids.map(id=>band(id,index+2,p))}
      </ToolPalette>,host,'palette-'+index);
    })}
  </>;
}
