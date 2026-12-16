import React, {useEffect,useId,useLayoutEffect,useRef,useState} from 'react';
import {IconClose} from '@arco-design/web-react/icon';
import './overlays.css';

export function DocumentDialog({title,busy,close,children,save}:React.PropsWithChildren<{
  title:string;busy:boolean;close:()=>void;save?:()=>void;
}>){
  const ref=useRef<HTMLDialogElement>(null);
  const titleId=useId();
  useLayoutEffect(()=>{
    const dialog=ref.current!;
    dialog.showModal();
    dialog.querySelector<HTMLElement>('.doc-dialog-body :is(input:not([type=hidden]),textarea,select):not(:disabled):not([readonly])')?.focus({preventScroll:true});
    return ()=>dialog.close();
  },[]);
  return <dialog ref={ref} className="doc-dialog" aria-labelledby={titleId}
    onCancel={event=>{event.preventDefault();if(!busy)close();}}
    onKeyDown={event=>{
      event.stopPropagation();
      if(save&&!event.nativeEvent.isComposing&&(event.ctrlKey||event.metaKey)&&event.key.toLowerCase()==='s'){
        event.preventDefault();if(!busy)save();
      }
    }}>
    <header><h2 id={titleId}>{title}</h2>
      <button type="button" aria-label="Đóng" disabled={busy} onClick={close}><IconClose/></button>
    </header>
    <div className="doc-dialog-body">{children}</div>
  </dialog>;
}

export function ListPopover({label,trigger,children,wide=false,onOpen}:{
  label:string;trigger:React.ReactNode;children:(close:()=>void)=>React.ReactNode;wide?:boolean;onOpen?:()=>void;
}){
  const ref=useRef<HTMLDivElement>(null);
  const button=useRef<HTMLButtonElement>(null);
  const id=useId();
  const [open,setOpen]=useState(false);
  const close=()=>{ref.current?.hidePopover();button.current?.focus({preventScroll:true});};
  useEffect(()=>{
    if(!open)return;
    const el=ref.current!;
    const place=()=>{
      if(!button.current)return;
      const rect=button.current.getBoundingClientRect();
      el.style.left=Math.max(8,Math.min(innerWidth-el.offsetWidth-8,wide?rect.left:rect.right-el.offsetWidth))+'px';
      el.style.top=Math.max(8,Math.min(innerHeight-el.offsetHeight-8,rect.bottom+6))+'px';
    };
    const observer=new ResizeObserver(place);
    observer.observe(el);
    window.addEventListener('resize',place);
    return ()=>{observer.disconnect();window.removeEventListener('resize',place);};
  },[open,wide]);
  return <>
    <button ref={button} type="button" className="doc-menu-trigger" aria-label={label} title={label}
      aria-expanded={open} aria-haspopup="dialog" aria-controls={id} onClick={()=>{
        const el=ref.current!;
        if(open){close();return;}
        onOpen?.();
        const rect=button.current!.getBoundingClientRect();
        el.style.top=rect.bottom+6+'px';
        el.style.left=rect.left+'px';
        el.showPopover();
        setOpen(true);
        requestAnimationFrame(()=>el.querySelector<HTMLElement>('button:not(:disabled),input,select')?.focus({preventScroll:true}));
      }}>{trigger}</button>
    <div ref={ref} id={id} role="dialog" aria-label={label} popover="auto" className={'doc-list-popup'+(wide?' doc-filter-popup':'')}
      onToggle={e=>setOpen(e.currentTarget.matches(':popover-open'))}
      onKeyDown={e=>{e.stopPropagation(); if(e.key==='Escape'){e.preventDefault();close();}}}>
      {children(close)}
    </div>
  </>;
}
