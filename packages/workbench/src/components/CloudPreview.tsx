import { useEffect, useRef, useState } from 'react';
import { Button, Spin } from '@arco-design/web-react';
import { IconLeft, IconRight, IconPlus, IconMinus } from '@arco-design/web-react/icon';
import type { PDFDocumentProxy } from 'pdfjs-dist';

export function PdfPreview({blob}: {blob:Blob}) {
  const [doc,setDoc]=useState<PDFDocumentProxy>();
  const [page,setPage]=useState(1);
  const [scale,setScale]=useState(1);
  const [error,setError]=useState(false);
  const [pending,setPending]=useState(true);
  const host=useRef<HTMLDivElement>(null);
  useEffect(()=>{
    let closed=false;
    let task:ReturnType<typeof import('pdfjs-dist').getDocument>|undefined;
    void (async()=>{
      const [pdf,worker,data]=await Promise.all([
        import('pdfjs-dist'),import('pdfjs-dist/build/pdf.worker.min.mjs?url'),blob.arrayBuffer(),
      ]);
      if(closed)return;
      pdf.GlobalWorkerOptions.workerSrc=worker.default;
      task=pdf.getDocument({data:new Uint8Array(data),maxImageSize:16000000,enableXfa:false});
      const loaded=await task.promise;
      if(!closed)setDoc(loaded);
    })().catch(()=>{if(!closed)setError(true);});
    return ()=>{closed=true;void task?.destroy().catch(()=>{});};
  },[blob]);
  useEffect(()=>{
    if(!doc||!host.current)return;
    const box=host.current;
    let closed=false;
    let render:{cancel:()=>void}|undefined;
    setPending(true);setError(false);box.replaceChildren();
    void doc.getPage(page).then(async sheet=>{
      if(closed)return;
      const base=sheet.getViewport({scale:1});
      const factor=Math.min(2*scale,Math.sqrt(6000000/(base.width*base.height)),8192/Math.max(base.width,base.height));
      const viewport=sheet.getViewport({scale:factor});
      const canvas=document.createElement('canvas');
      canvas.width=Math.ceil(viewport.width);
      canvas.height=Math.ceil(viewport.height);
      canvas.setAttribute('aria-label','Trang '+page);
      canvas.style.width='min('+Math.round(base.width*1.35*scale)+'px, '+Math.round(100*scale)+'%)';
      const job=sheet.render({canvas,viewport});
      render=job;
      await job.promise;
      if(!closed){box.replaceChildren(canvas);box.scrollTo(0,0);setPending(false);}
      sheet.cleanup();
    }).catch(()=>{if(!closed)setError(true);});
    return ()=>{closed=true;render?.cancel();};
  },[doc,page,scale]);
  return <>
    {doc&&<div className="ov-pdf-tools">
      <Button size="mini" aria-label="Trang trước" disabled={page<=1} icon={<IconLeft/>} onClick={()=>setPage(page-1)}/>
      <span>{page} / {doc.numPages}</span>
      <Button size="mini" aria-label="Trang sau" disabled={page>=doc.numPages} icon={<IconRight/>} onClick={()=>setPage(page+1)}/>
      <Button size="mini" aria-label="Thu nhỏ" disabled={scale<=0.5} icon={<IconMinus/>} onClick={()=>setScale(scale-.25)}/>
      <span>{scale*100}%</span>
      <Button size="mini" aria-label="Phóng to" disabled={scale>=3} icon={<IconPlus/>} onClick={()=>setScale(scale+.25)}/>
    </div>}
    {error?<p role="alert">Không đọc được trang PDF này. Hãy tải xuống để mở bằng ứng dụng đọc PDF.</p>:pending&&<Spin/>}
    <div ref={host} className="ov-pdf-page"/>
  </>;
}

export function TextPreview({blob,name}:{blob:Blob;name:string}){
  const [text,setText]=useState<string>();
  useEffect(()=>{
    let active=true;
    void import('../readAttachment').then(({readDocument})=>readDocument(new File([blob],name)))
      .then(doc=>{if(active)setText(doc.excerpt+(doc.truncated?'\n… Đã rút gọn bản xem trước.':''));})
      .catch(()=>{if(active)setText('Không có nội dung xem trước. Tải xuống để mở tệp gốc.');});
    return ()=>{active=false;};
  },[blob,name]);
  return text===undefined?<Spin/>:<><small>Xem nhanh nội dung văn bản</small><pre className="ov-file-text">{text}</pre></>;
}
