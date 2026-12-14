import {useEffect,useRef,useState} from 'react';
import {useAttachmentPreview} from './AttachmentPreview';
import type {DocumentRecord} from '../types';
import {stateNames} from './doctype/presentation';

function Thumbnail({value,token}:{value:unknown;token:string}){
  const target=useRef<HTMLSpanElement>(null);
  const [visible,show]=useState(false);
  const [broken,setBroken]=useState(false);
  const id=typeof value==='string' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(value)?value:'';
  useEffect(()=>{
    if(!id||!target.current)return;
    const observer=new IntersectionObserver(([entry])=>show(entry.isIntersecting),{rootMargin:'160px'});
    observer.observe(target.current);
    return ()=>observer.disconnect();
  },[id]);
  const {state,error,image}=useAttachmentPreview(visible?id:'',token);
  return <span className="wb-thumbnail" ref={target}>
    {!value?'Chưa có ảnh':!id||error||broken||(state&&!image)?'Ảnh không khả dụng':
      state&&image?<img src={state.url} alt="" decoding="async" onError={()=>setBroken(true)}/>:'Đang tải ảnh…'}
  </span>;
}

export function RecordGallery({records,field,token,title,open}:{
  records:DocumentRecord[];field:string;token:string;title:(row:DocumentRecord)=>string;open:(row:DocumentRecord)=>void;
}){
  return <div className="wb-record-gallery">{records.map(row=>
    <button type="button" key={row.id} onClick={()=>open(row)}>
      <Thumbnail key={String(row.data[field])} value={row.data[field]} token={token}/>
      <strong>{title(row)}</strong><small>{[row.doc_no,stateNames[row.status]].filter(Boolean).join(' · ')}</small>
    </button>)}</div>;
}
