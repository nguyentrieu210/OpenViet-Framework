import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { IconUpload } from '@arco-design/web-react/icon';
import { useIdentity } from './IdentityContext';
import { ProfileConflict, saveProfile, type AccountAvatar } from './organizations';
import { useOrganizations } from '../OrganizationExperience';

const side = 256;
const center = { zoom: 1, x: 0, y: 0 };

function encodePhoto(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(blob => {
      if (!blob?.size || blob.type !== 'image/jpeg') reject(new Error('Không tạo được ảnh JPEG. Hãy chọn lại ảnh.'));
      else resolve(blob);
    }, 'image/jpeg', .9);
  });
}

function constrain(image: ImageBitmap, crop: typeof center) {
  const scale = side * crop.zoom / Math.min(image.width, image.height);
  const clamp = (v: number, length: number) => {
    const max = Math.max(0, (length * scale - side) / 2);
    return Math.max(-max, Math.min(max, v));
  };
  return { zoom: crop.zoom, x: clamp(crop.x, image.width), y: clamp(crop.y, image.height) };
}

export function PhotoEditor({ avatar, close }: {avatar: AccountAvatar; close: () => void}) {
  const { identityToken } = useIdentity();
  const { applyAvatar, reload } = useOrganizations();
  const input = useRef<HTMLInputElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const drag = useRef<{x:number; y:number} | null>(null);
  const [image, setImage] = useState<ImageBitmap>();
  const [crop, setCrop] = useState(center);
  const [remove, setRemove] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [revision, setRevision] = useState(avatar.revision);
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  useEffect(() => () => image?.close(), [image]);
  useLayoutEffect(() => {
    const ctx = canvas.current?.getContext('2d');
    if (!image || !ctx) return;
    const scale = side * crop.zoom / Math.min(image.width, image.height);
    const w = image.width * scale, h = image.height * scale;
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, side, side);
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(image, (side - w) / 2 + crop.x, (side - h) / 2 + crop.y, w, h);
  }, [image, crop]);

  async function select(file: File) {
    setError('');
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type) || file.size > 10 * 1024 ** 2) {
      setError('Chọn ảnh JPG, PNG hoặc WebP tối đa 10 MB.');
      return;
    }
    setBusy(true);
    try {
      const bitmap = await createImageBitmap(file);
      if (!mounted.current) { bitmap.close(); return; }
      setImage(bitmap);
      setCrop(center);
      setRemove(false);
      setRevision(avatar.revision);
    } catch { setError('Không đọc được ảnh này. Hãy chọn ảnh khác.'); }
    finally { setBusy(false); }
  }

  async function save() {
    if (busy || (!remove && !image)) return;
    setError('');
    setBusy(true);
    try {
      const endpoint = '/api/identity/avatar';
      const updated = remove
        ? await saveProfile<AccountAvatar>(identityToken, endpoint,
            {method:'PUT', body:JSON.stringify({action:'remove', revision})})
        : await saveProfile<AccountAvatar>(identityToken, `${endpoint}?revision=${revision}`,
            {method:'POST', headers:{'Content-Type':'image/jpeg'}, body:await encodePhoto(canvas.current!)});
      if (remove ? updated.jpeg !== null : !updated.jpeg) throw new Error('Máy chủ chưa xác nhận thay đổi ảnh. Vui lòng thử lại.');
      applyAvatar(updated);
      close();
    } catch (reason) {
      setError(reason instanceof TypeError ? 'Không kết nối được với máy chủ. Hãy kiểm tra mạng và thử lại.'
        : reason instanceof Error ? reason.message : 'Không lưu được ảnh đại diện.');
      if (reason instanceof ProfileConflict) reload();
    } finally { setBusy(false); }
  }

  const stale = revision !== avatar.revision;
  return <section className="photo-editor" aria-label="Ảnh đại diện">
    <input type="file" ref={input} hidden aria-label="Tệp ảnh đại diện" accept="image/jpeg,image/png,image/webp"
      onChange={event => {
        const file = event.target.files?.[0];
        event.target.value = '';
        if (file) void select(file);
      }} />
    {image && !remove && <canvas ref={canvas} width={side} height={side} tabIndex={0}
      aria-label="Xem trước ảnh. Kéo hoặc dùng phím mũi tên để căn chỉnh."
      onPointerDown={e => {
        if (busy) return;
        e.currentTarget.setPointerCapture(e.pointerId);
        drag.current = {x:e.clientX, y:e.clientY};
      }}
      onLostPointerCapture={() => { drag.current = null; }}
      onPointerMove={e => {
        if (busy || !drag.current || !e.currentTarget.hasPointerCapture(e.pointerId)) return;
        const k = side / e.currentTarget.clientWidth;
        const dx = k * (e.clientX - drag.current.x), dy = k * (e.clientY - drag.current.y);
        drag.current = {x:e.clientX, y:e.clientY};
        setCrop(c => constrain(image, {...c, x:c.x + dx, y:c.y + dy}));
      }}
      onKeyDown={e => {
        if (busy) return;
        const delta = ({ArrowLeft:[-6,0],ArrowRight:[6,0],ArrowUp:[0,-6],ArrowDown:[0,6]} as Record<string,number[]>)[e.key];
        if (!delta) return;
        e.preventDefault();
        setCrop(c => constrain(image, {...c, x:c.x + delta[0], y:c.y + delta[1]}));
      }} />}
    <div>
      <h2>{remove ? 'Gỡ ảnh đại diện?' : image ? 'Căn chỉnh ảnh' : 'Ảnh đại diện'}</h2>
      <p>{remove ? 'Tên viết tắt sẽ thay ảnh trong mọi ứng dụng.' : image
        ? 'Kéo ảnh để đặt vào giữa khung tròn.' : 'Dùng chung cho mọi ứng dụng và tổ chức. JPG, PNG hoặc WebP, tối đa 10 MB.'}</p>
      {image && !remove && <input type="range" min="1" max="4" step=".01" value={crop.zoom}
        aria-label="Thu phóng ảnh" disabled={busy} onChange={event => {
          const zoom = Number(event.target.value);
          setCrop(c => constrain(image, {zoom, x:c.x * zoom / c.zoom, y:c.y * zoom / c.zoom}));
        }} />}
      {(error || stale) && <p role="alert">{stale ? 'Ảnh hiện tại đã thay đổi. Kiểm tra ảnh trong hồ sơ trước khi chọn lại.' : error}</p>}
      <div className="photo-actions">
        {!remove && <button type="button" className={image ? '' : 'ovf-entry-button'} disabled={busy}
          onClick={() => input.current?.click()}><IconUpload />{image ? 'Chọn lại' : 'Chọn ảnh'}</button>}
        {!remove && !image && avatar.jpeg && <button type="button" className="org-danger" disabled={busy}
          onClick={() => {setRemove(true); setRevision(avatar.revision); setError('');}}>Gỡ ảnh</button>}
        <button type="button" disabled={busy} onClick={close}>Hủy</button>
        {(image || remove) && <button type="button" className={'ovf-entry-button' + (remove ? ' is-destructive' : '')}
          disabled={busy || stale} onClick={() => void save()}>{busy ? 'Đang lưu…' : remove ? 'Xác nhận gỡ' : 'Lưu ảnh'}</button>}
      </div>
    </div>
  </section>;
}
