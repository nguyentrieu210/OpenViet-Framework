import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Button } from '@arco-design/web-react';
import { IconClose, IconImage, IconCamera } from '@arco-design/web-react/icon';
import type { Picture } from '../aiClient';

const MiB = 1024 * 1024;
type Preview = { image: Picture; size: number; width: number; height: number };
function checkDimensions(width: number, height: number) {
  if (!width || !height || width > 4096 || height > 4096 || width * height > 8_000_000)
    throw new Error('Ảnh vượt quá 4.096 px một chiều hoặc 8 triệu pixel.');
}
async function decode(file: Blob): Promise<Preview> {
  const mime = file.type;
  if (mime !== 'image/png' && mime !== 'image/jpeg') throw new Error('Chỉ hỗ trợ ảnh PNG và JPEG.');
  if (!file.size || file.size > 2 * MiB) throw new Error('Mỗi ảnh tối đa 2 MiB.');
  const bitmap = await createImageBitmap(file).catch(() => { throw new Error('Không đọc được ảnh.'); });
  const { width, height } = bitmap;
  bitmap.close();
  checkDimensions(width, height);
  const data = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(',')[1]);
    reader.onerror = () => reject(new Error('Không đọc được ảnh.'));
    reader.readAsDataURL(file);
  });
  return { image: { mime, data }, size: file.size, width, height };
}
export function useImages() {
  const [items, set] = useState<Preview[]>([]);
  const [error, warn] = useState('');
  const [busy, setBusy] = useState(false);
  const version = useRef(0);
  useEffect(() => () => { ++version.current; }, []);
  async function add(files: Blob[]) {
    if (!files.length || busy) return;
    if (files.length + items.length > 3) return warn('Tối đa 3 ảnh trong một lượt.');
    if ([...items, ...files].reduce((sum, f) => sum + f.size, 0) > 4 * MiB) return warn('Tổng dung lượng tối đa 4 MiB.');
    const current = ++version.current;
    warn(''); setBusy(true);
    try {
      const next = await Promise.all(files.map(decode));
      if (version.current === current) set([...items, ...next]);
    } catch (cause) {
      if (version.current === current) warn((cause as Error).message);
    } finally {
      if (version.current === current) setBusy(false);
    }
  }
  const handlers = {
    onPaste: (e: React.ClipboardEvent) => {
      if (!e.clipboardData.files.length || (e.target instanceof HTMLInputElement && e.target.type === "password")) return;
      if (!e.clipboardData.getData('text/plain')) e.preventDefault();
      void add(Array.from(e.clipboardData.files));
    },
    onDragOver: (e: React.DragEvent) => { if (e.dataTransfer.types.includes('Files')) e.preventDefault(); },
    onDrop: (e: React.DragEvent) => {
      if (!e.dataTransfer.files.length) return;
      e.preventDefault(); e.stopPropagation();
      void add(Array.from(e.dataTransfer.files));
    },
  };
  return { items, busy, error, handlers, add, warn, clear: () => {
    ++version.current; setBusy(false); set([]); warn('');
  }, remove: (index: number) => {
    ++version.current; setBusy(false); set(items.filter((_, i) => i !== index)); warn('');
  } };
}

type Point = { x: number; y: number };
function Region({close,save}:{close:()=>void;save:(blob:Blob)=>void}){
  const dialog=useRef<HTMLDialogElement>(null);
  const [start,begin]=useState<Point>();
  const [end,move]=useState<Point>();
  const [working,wait]=useState(false);
  const [error,warn]=useState('');
  const alive=useRef(true);
  useEffect(()=>{
    const el=dialog.current!;
    alive.current=true;
    el.showModal();
    return ()=>{alive.current=false;el.close();};
  },[]);
  const area=start&&end&&{x:Math.min(start.x,end.x),y:Math.min(start.y,end.y),
    width:Math.abs(end.x-start.x),height:Math.abs(end.y-start.y)};
  const point=(e:React.PointerEvent)=>({x:Math.round(Math.max(0,Math.min(innerWidth,e.clientX))),y:Math.round(Math.max(0,Math.min(innerHeight,e.clientY)))});
  async function capture(rect:NonNullable<typeof area>){
    if(rect.width<8||rect.height<8){warn('Kéo để chọn vùng lớn hơn.');return;}
    if(Array.from(document.querySelectorAll('iframe,video,input[type=password]')).some(el=>{
      const r=el.getBoundingClientRect();
      return r.width&&r.height&&r.left<rect.x+rect.width&&r.right>rect.x&&r.top<rect.y+rect.height&&r.bottom>rect.y;
    })){
      warn('Vùng này chứa nội dung được bảo vệ hoặc ứng dụng nhúng. Dùng Win + Shift + S rồi dán ảnh vào chat.');return;
    }
    wait(true);
    try{
      const {default:snapshot}=await import('html2canvas-pro');
      if(!alive.current)return;
      const frame=await snapshot(document.body,{
        x:rect.x+scrollX,y:rect.y+scrollY,width:rect.width,height:rect.height,
        scale:Math.min(2,devicePixelRatio,4000/Math.max(rect.width,rect.height),Math.sqrt(7600000/(rect.width*rect.height))),
        logging:false,allowTaint:false,imageTimeout:4500,
        ignoreElements:el=>el.matches('.ovf-capture,iframe,video,script'),
        onclone:doc=>{
          doc.querySelectorAll<HTMLElement>('input[type=password],[data-private],.ovf-assistant-rail').forEach(el=>el.style.visibility='hidden');
          // The capture renderer accepts only a single containment keyword.
          doc.querySelectorAll<HTMLElement>('.ovf-collection').forEach(el=>el.style.contain='layout');
        },
      });
      const blob=await new Promise<Blob|null>(resolve=>frame.toBlob(resolve,'image/png'));
      if(!blob)throw Error();
      if(alive.current)save(blob);
    }catch{if(alive.current){wait(false);warn('Không chụp được vùng này. Chọn lại hoặc dán ảnh từ bộ nhớ tạm.');}}
  }
  return createPortal(<dialog ref={dialog} aria-label="Chọn vùng ảnh" className="ovf-capture"
    onCancel={e=>{e.preventDefault();close();}} onKeyDown={e=>{if(e.key==='Escape')e.stopPropagation();}}>
    <div className="ovf-capture-area"
      onPointerDown={e=>{if(working||e.button!==0||!e.isPrimary)return;e.currentTarget.setPointerCapture(e.pointerId);warn('');begin(point(e));move(point(e));}}
      onPointerMove={e=>{if(e.currentTarget.hasPointerCapture(e.pointerId))move(point(e));}}
      onPointerCancel={()=>{begin(undefined);move(undefined);}}
      onPointerUp={e=>{
        if(!start||!e.currentTarget.hasPointerCapture(e.pointerId)||working)return;
        const p=point(e);move(p);
        void capture({x:Math.min(p.x,start.x),y:Math.min(p.y,start.y),width:Math.abs(p.x-start.x),height:Math.abs(p.y-start.y)});
      }}>
      {area&&<i style={{left:area.x,top:area.y,width:area.width,height:area.height}}/>}
    </div>
    <div className="ovf-capture-tip">
      <span>{working?'Đang chụp…':error||'Kéo để chụp vùng · Esc để hủy'}</span>
      <button type="button" onClick={close}>Hủy</button>
    </div>
  </dialog>,document.body);
}

export function Images({ state,compact=false,locked=false }: { compact?:boolean; locked?:boolean; state: ReturnType<typeof useImages> }) {
  const file = useRef<HTMLInputElement>(null);
  const [zoom, view] = useState<number>();
  useEffect(()=>{if(!state.items.length)view(undefined);},[state.items.length]);
  const [capturing, capture] = useState(false);
  const disabled = locked || state.items.length >= 3 || state.busy || capturing;
  return <>
    <div className="ovf-ai-media">
      <input hidden ref={file} type="file" disabled={locked} accept="image/png,image/jpeg" multiple aria-label="Chọn ảnh"
        onChange={e => { void state.add(Array.from(e.currentTarget.files ?? [])); e.currentTarget.value = ''; }} />
      <Button size="mini" type="text" aria-label="Thêm ảnh" title="Thêm ảnh" icon={<IconImage />} disabled={disabled} onClick={() => file.current?.click()}>{!compact&&'Thêm ảnh'}</Button>
      <Button size="mini" type="text" disabled={disabled} aria-label="Chụp vùng" title="Chụp vùng" icon={<IconCamera />} onClick={()=>capture(true)}>{!compact&&"Chụp vùng"}</Button>
      {state.items.map(({ image, width, height }, index) => <span key={index}>
        <button type="button" aria-label={'Xem ảnh ' + (index + 1)} onClick={() => view(zoom === index ? undefined : index)}>
          <img alt={width+' × '+height} src={'data:'+image.mime+';base64,'+image.data} />
        </button>
        <button type="button" disabled={locked} aria-label={'Gỡ ảnh ' + (index + 1)} onClick={() => { state.remove(index); view(undefined); }}><IconClose /></button>
      </span>)}
    </div>
    {zoom !== undefined && state.items[zoom] && <img className="ovf-ai-zoom" alt="Ảnh đính kèm"
      src={'data:'+state.items[zoom].image.mime+';base64,'+state.items[zoom].image.data} />}
    {state.error && <small role="alert">{state.error}</small>}
    {capturing && <Region close={()=>capture(false)} save={blob=>{capture(false);void state.add([blob]);}}/>}
  </>;
}
