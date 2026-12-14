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
function Crop({ frame, close, save }: { frame: HTMLCanvasElement; close: () => void; save: (blob: Blob) => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [start, setStart] = useState<Point>();
  const [end, setEnd] = useState<Point>();
  useEffect(() => {
    const el = dialog.current!;
    canvas.current!.getContext('2d')?.drawImage(frame, 0, 0);
    el.showModal();
    return () => el.close();
  }, [frame]);
  const point = (e: React.PointerEvent) => {
    const box = canvas.current!.getBoundingClientRect();
    return {
      x: Math.round(frame.width * Math.min(1, Math.max(0, (e.clientX - box.left) / box.width))),
      y: Math.round(frame.height * Math.min(1, Math.max(0, (e.clientY - box.top) / box.height))),
    };
  };
  const area = start && end && { x: Math.min(start.x,end.x), y: Math.min(start.y,end.y),
    w: Math.abs(end.x - start.x), h: Math.abs(end.y - start.y) };
  const valid = area && area.w && area.h && area.w <= 4096 && area.h <= 4096 && area.w * area.h <= 8_000_000;
  function crop() {
    if (!area || !valid) return;
    const result = document.createElement('canvas');
    result.width = area.w; result.height = area.h;
    result.getContext('2d')?.drawImage(frame, -area.x, -area.y);
    result.toBlob(blob => { if (blob) save(blob); }, 'image/png');
  }
  return createPortal(<dialog ref={dialog} className="ovf-ai-crop" aria-label="Chọn vùng ảnh" onCancel={close}>
    <p>Kéo để chọn vùng cần đính kèm. Kiểm tra thông tin riêng tư trước khi gửi.</p>
    <div>
      <canvas ref={canvas} width={frame.width} height={frame.height}
        onPointerDown={e => { e.currentTarget.setPointerCapture(e.pointerId); setStart(point(e)); setEnd(undefined); }}
        onPointerMove={e => { if (e.currentTarget.hasPointerCapture(e.pointerId)) setEnd(point(e)); }}
        onPointerUp={e => setEnd(point(e))} />
      {area && <i style={{ left: area.x/frame.width*100+'%', top: area.y/frame.height*100+'%',
        width: area.w/frame.width*100+'%', height: area.h/frame.height*100+'%' }} />}
    </div>
    <footer>{area && (valid ? area.w + ' × ' + area.h : 'Chọn vùng nhỏ hơn')}
      <Button onClick={close}>Hủy</Button><Button type="primary" disabled={!valid} onClick={crop}>Dùng vùng đã chọn</Button>
    </footer>
  </dialog>, document.body);
}

export function Images({ state,compact=false,locked=false }: { compact?:boolean; locked?:boolean; state: ReturnType<typeof useImages> }) {
  const file = useRef<HTMLInputElement>(null);
  const [frame, setFrame] = useState<HTMLCanvasElement>();
  const [zoom, view] = useState<number>();
  useEffect(()=>{if(!state.items.length)view(undefined);},[state.items.length]);
  const [capturing, capture] = useState(false);
  const active = useRef<MediaStream | undefined>(undefined);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => { alive.current = false; active.current?.getTracks().forEach(t => t.stop()); };
  }, []);
  async function start() {
    capture(true);
    let stream: MediaStream | undefined;
    try {
      stream = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: false });
      if (!alive.current) return;
      active.current = stream;
      const video = document.createElement('video');
      video.muted = true; video.srcObject = stream;
      await video.play();
      const frame = document.createElement('canvas');
      frame.width = video.videoWidth; frame.height = video.videoHeight;
      frame.getContext('2d')?.drawImage(video, 0, 0);
      if (alive.current) setFrame(frame);
    } catch { state.warn('Đã hủy hoặc trình duyệt không cho phép chụp vùng.'); }
    finally { stream?.getTracks().forEach(t => t.stop()); capture(false); }
  }
  const disabled = locked || state.items.length >= 3 || state.busy || capturing;
  return <>
    <div className="ovf-ai-media">
      <input hidden ref={file} type="file" disabled={locked} accept="image/png,image/jpeg" multiple aria-label="Chọn ảnh"
        onChange={e => { void state.add(Array.from(e.currentTarget.files ?? [])); e.currentTarget.value = ''; }} />
      <Button size="mini" type="text" aria-label="Thêm ảnh" title="Thêm ảnh" icon={<IconImage />} disabled={disabled} onClick={() => file.current?.click()}>{!compact&&'Thêm ảnh'}</Button>
      {typeof navigator.mediaDevices?.getDisplayMedia === 'function' &&
        <Button size="mini" type="text" disabled={disabled} aria-label="Chụp vùng" title="Chụp vùng" icon={<IconCamera />} onClick={start}>{!compact&&"Chụp vùng"}</Button>}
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
    {frame && <Crop frame={frame} close={() => setFrame(undefined)} save={blob => { setFrame(undefined); void state.add([blob]); }} />}
  </>;
}
