import {useLayoutEffect,useRef,type ReactNode,type DragEvent,type KeyboardEvent,type PointerEvent} from 'react';
import type {Palette} from './layoutProfiles';

type Props={
  host:HTMLElement; item:Palette; label:string; hidden:boolean; icons:string; children:ReactNode;
  change:(patch:Partial<Palette>)=>void; dock:()=>void; accept:(event:DragEvent)=>void;
};
const bound=(value:number,max:number)=>Math.max(0,Math.min(max,value));
const ratio=(value:number,max:number)=>max>0?bound(value,max)/max:0;

export function ToolPalette({host,item,label,hidden,icons,children,change,dock,accept}:Props){
  const panel=useRef<HTMLElement>(null);
  const gesture=useRef<{id:number;x:number;y:number;left:number;top:number;width:number;height:number}|undefined>(undefined);
  function align(){
    const el=panel.current;
    if(!el||!host.clientWidth||gesture.current)return;
    el.style.left=Math.round(item.x*Math.max(0,host.clientWidth-el.offsetWidth))+'px';
    el.style.top=Math.round(item.y*Math.max(0,host.clientHeight-el.offsetHeight))+'px';
  }
  useLayoutEffect(()=>{
    const el=panel.current!;
    const observer=new ResizeObserver(align);
    observer.observe(el);observer.observe(host);
    align();
    return ()=>observer.disconnect();
  },[host,item]);
  function reposition(left:number,top:number){
    const el=panel.current!;
    change({x:ratio(left,host.clientWidth-el.offsetWidth),y:ratio(top,host.clientHeight-el.offsetHeight)});
  }
  function handle(resize:boolean){
    return {
      onPointerDown:(e:PointerEvent<HTMLButtonElement>)=>{
        if(e.button!==0||gesture.current)return;
        e.stopPropagation();
        e.currentTarget.setPointerCapture(e.pointerId);
        const el=panel.current!;
        gesture.current={id:e.pointerId,x:e.clientX,y:e.clientY,left:el.offsetLeft,top:el.offsetTop,width:el.offsetWidth,height:el.offsetHeight};
      },
      onPointerMove:(e:PointerEvent)=>{
        const g=gesture.current,el=panel.current!;
        if(g?.id!==e.pointerId)return;
        const dx=e.clientX-g.x,dy=e.clientY-g.y;
        if(resize){
          el.style.width=Math.max(136,Math.min(g.width+dx,host.clientWidth-g.left))+'px';
          el.style.height=Math.max(68,Math.min(g.height+dy,host.clientHeight-g.top))+'px';
        }else{
          el.style.left=bound(g.left+dx,host.clientWidth-el.offsetWidth)+'px';
          el.style.top=bound(g.top+dy,host.clientHeight-el.offsetHeight)+'px';
        }
      },
      onPointerUp:(e:PointerEvent)=>{
        if(gesture.current?.id!==e.pointerId)return;
        gesture.current=undefined;
        const el=panel.current!;
        if(resize)change({width:el.offsetWidth,height:el.offsetHeight,
          x:ratio(el.offsetLeft,host.clientWidth-el.offsetWidth),y:ratio(el.offsetTop,host.clientHeight-el.offsetHeight)});
        else reposition(el.offsetLeft,el.offsetTop);
      },
      onLostPointerCapture:()=>{
        if(!gesture.current)return;
        gesture.current=undefined;
        const el=panel.current!;
        el.style.width=item.width?item.width+'px':'';
        el.style.height=item.height?item.height+'px':'';
        align();
      },
      onKeyDown:(e:KeyboardEvent<HTMLButtonElement>)=>{
        if(e.key==='Escape'&&gesture.current){
          e.preventDefault();e.currentTarget.releasePointerCapture(gesture.current.id);return;
        }
        if(!['ArrowUp','ArrowDown','ArrowLeft','ArrowRight'].includes(e.key))return;
        e.preventDefault();e.stopPropagation();
        const step=e.shiftKey?1:16,el=panel.current!;
        const dx=e.key==='ArrowLeft'?-step:e.key==='ArrowRight'?step:0;
        const dy=e.key==='ArrowUp'?-step:e.key==='ArrowDown'?step:0;
        if(resize)change({width:el.offsetWidth+dx,height:el.offsetHeight+dy});
        else reposition(el.offsetLeft+dx,el.offsetTop+dy);
      },
    };
  }
  return <section ref={panel} aria-label={'Thanh nổi '+label} className="ovg-palette" hidden={hidden}
    data-icons={icons} style={{width:item.width,height:item.height}} onDragOver={accept} onDrop={accept}>
    <div className="ovg-palette-heading">
      <button type="button" aria-label={'Di chuyển thanh nổi '+label} title="Kéo hoặc dùng phím mũi tên để di chuyển"
        {...handle(false)}>{label}</button>
      <button type="button" aria-label={'Gắn lại '+label} title="Gắn lại vào thanh công cụ" onClick={dock}>↥</button>
    </div>
    <div className="ovg-tools-row" role="toolbar" aria-label={label}>{children}</div>
    <button type="button" aria-label={'Đổi kích thước '+label} title="Kéo để đổi cỡ · Enter để vừa nội dung"
      className="ovg-palette-size" {...handle(true)} onClick={e=>{if(e.detail===0)change({width:undefined,height:undefined})}}/>
  </section>;
}
