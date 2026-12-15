import { lazy,Suspense,useEffect, useRef, useState } from 'react';
import { Button } from '@arco-design/web-react';
import { IconCloud, IconDownload, IconImage, IconLocation, IconClose, IconLeft, IconRight } from '@arco-design/web-react/icon';
import { downloadBlob } from '@openviet-framework/workbench';
import { photoPoints, readPhoto, type Photo } from './photos';
import './flycam.css';

const SurveyReport=lazy(()=>import('./SurveyReport'));
function Preview({ photo }: { photo: Photo }) {
  const { file, position } = photo;
  const [url, setUrl] = useState('');
  const [failed, setFailed] = useState(false);
  const [pixels, setPixels] = useState('');
  useEffect(() => {
    const src = URL.createObjectURL(file);
    setUrl(src);
    return () => URL.revokeObjectURL(src);
  }, [file]);
  return <figure>
    <div className="ov-fly-image">
      {failed ? 'Không xem được ảnh này.' : url && <img alt={file.name} src={url}
        onError={() => setFailed(true)} onLoad={({currentTarget}) =>
          setPixels(currentTarget.naturalWidth + ' × ' + currentTarget.naturalHeight + ' px')} />}
    </div>
    <figcaption>
      <strong>{file.name}</strong>
      <span>{[photo.camera, photo.captured, pixels, (file.size / 1024 ** 2).toLocaleString('vi-VN', {maximumFractionDigits:2}) + ' MiB']
        .filter(Boolean).join(' · ')}</span>
      <span><IconLocation /> {position ? 'Vĩ độ ' + position.latitude.toFixed(7) + ' · Kinh độ ' + position.longitude.toFixed(7)
        + (position.altitude == null ? '' : ' · Độ cao ' + position.altitude.toFixed(1) + ' m') : photo.error || 'Không có tọa độ GPS trong EXIF'}</span>
    </figcaption>
  </figure>;
}

export default function HostedFlycam({ active, onCloud, onMap }: {active: boolean; onCloud: () => void; onMap?:(file:File)=>void}) {
  const [report,review]=useState(false);
  const input = useRef<HTMLInputElement>(null);
  const batch = useRef(0);
  const [photos, setPhotos] = useState<Photo[]>([]);
  const [selected, select] = useState(0);
  const [pending, setPending] = useState(0);
  const [notice, setNotice] = useState('');
  const [over, setOver] = useState(false);
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => () => { batch.current++; }, []);
  useEffect(() => {
    list.current?.children[selected]?.scrollIntoView({block:'nearest'});
  }, [selected, active]);

  async function add(files: FileList | null) {
    if (!files?.length || pending) return;
    const token = ++batch.current;
    const additions = Array.from(files).filter(f => /\.jpe?g$/i.test(f.name) || f.type === 'image/jpeg');
    setNotice(files.length === additions.length ? '' : 'Đã bỏ qua tệp khác định dạng JPG, JPEG.');
    setPending(additions.length);
    for (let i = 0; i < additions.length; i += 8) {
      const group = await Promise.all(additions.slice(i, i + 8).map(readPhoto));
      if (batch.current !== token) return;
      setPhotos(current => [...current, ...group]);
      setPending(additions.length - i - group.length);
    }
  }
  function clear() {
    batch.current++;
    setPending(0); setPhotos([]); select(0); setNotice('');
  }
  function points() {
    return new File([JSON.stringify(photoPoints(photos))], 'flycam.geojson', {type:'application/geo+json'});
  }
  function save() {
    downloadBlob(points(),'flycam.geojson');
  }
  if (!active) return null;
  const current = photos[selected];
  const count = photos.filter(p => p.position).length;
  const choose = <Button type="primary" icon={<IconImage />} disabled={!!pending} onClick={() => input.current?.click()}>
    {current ? 'Thêm ảnh' : 'Chọn ảnh'}
  </Button>;
  return <section className="ov-fly" data-over={over} aria-label="OpenViệt Flycam"
    onDragOver={event => { event.preventDefault(); setOver(!pending); }}
    onDragLeave={event => { if (!(event.relatedTarget instanceof Node) || !event.currentTarget.contains(event.relatedTarget)) setOver(false); }}
    onDrop={event => { event.preventDefault(); setOver(false); void add(event.dataTransfer.files); }}>
    <input hidden type="file" multiple accept="image/jpeg,.jpg,.jpeg" ref={input} aria-label="Chọn ảnh JPEG"
      onChange={event => { void add(event.target.files); event.target.value = ''; }} />
    <div className="ov-fly-tools">
      <h2>OpenViệt Flycam</h2>
      <span role="status">{pending ? 'Còn ' + pending + ' ảnh đang đọc…' : notice}</span>
      <Button icon={<IconCloud />} onClick={onCloud}>Tệp ứng dụng</Button>
      {current && <>
        <Button disabled={!!pending} onClick={()=>review(true)}>Kiểm tra ảnh bay</Button>
        <Button icon={<IconDownload />} disabled={!count || !!pending} onClick={save}
          title="Chỉ xuất điểm chụp có GPS và thông tin ảnh">Xuất GeoJSON ({count})</Button>
        {onMap && <Button icon={<IconLocation />} disabled={!count || !!pending}
          onClick={()=>onMap(points())}>Xem trên GIS</Button>}
        {choose}
      </>}
    </div>
    {current&&report&&<Suspense fallback={null}><SurveyReport photos={photos} selected={selected} select={select} close={()=>review(false)}/></Suspense>}
    {current ? <div className="ov-fly-main">
      <aside>
        <div className="ov-fly-tools">
          <strong>{photos.length} ảnh · {count} có GPS</strong>
          <Button type="text" title="Bỏ bộ ảnh khỏi phiên" aria-label="Bỏ bộ ảnh khỏi phiên" icon={<IconClose />} onClick={clear} />
        </div>
        <div className="ov-fly-list" ref={list} onKeyDown={event => {
          if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
          const next = event.key === 'ArrowDown' ? selected + 1 : selected - 1;
          event.preventDefault();
          if (next >= 0 && next < photos.length) {
            select(next);
            (list.current?.children[next] as HTMLElement | undefined)?.focus();
          }
        }}>
          {photos.map((item, i) => <button key={i} type="button" tabIndex={i === selected ? 0 : -1} aria-pressed={i === selected} onClick={() => select(i)}>
            <span title={item.file.name}>{item.file.name}</span>
            <small>{item.position ? <><IconLocation /> GPS</> : item.error || 'Thiếu GPS'}</small>
          </button>)}
        </div>
        <div className="ov-fly-tools">
          <Button icon={<IconLeft />} aria-label="Ảnh trước" disabled={!selected} onClick={() => select(selected - 1)} />
          <span>{selected + 1} / {photos.length}</span>
          <Button icon={<IconRight />} aria-label="Ảnh sau" disabled={selected + 1 === photos.length} onClick={() => select(selected + 1)} />
        </div>
      </aside>
      <Preview key={selected} photo={current} />
    </div> : <div className="ov-fly-start">
      <IconImage />
      <h3>Kéo thả bộ ảnh khảo sát vào đây</h3>
      <p>Chọn nhiều ảnh JPG, JPEG để xem thông tin chụp và xuất tọa độ GPS sang GeoJSON.</p>
      {choose}
      <small>Ảnh được đọc trên máy của bạn và không tự tải lên Cloud.</small>
    </div>}
  </section>;
}
