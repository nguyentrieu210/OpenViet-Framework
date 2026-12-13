import { forwardRef, useImperativeHandle, useRef, useState } from 'react';
import { IconClose, IconPause, IconPlayArrow, IconLeft, IconRight, IconCheckCircleFill } from '@arco-design/web-react/icon';
import type { StoreProduct } from './StoreProducts';
import { ErpSlides, moduleTones, useInView, useStoreSlides } from './StoreCarousel';
import { ErpIllustration } from './ErpIllustration';
import { erpModules } from './ErpModules';
import { ProductArt } from './ProductArt';
import { ProductPreview } from './ProductPreview';
import { ProductMark } from './ProductMark';

function Demo({product}: {product: StoreProduct}) {
  if (['openviet_gis','framework','openviet_erp','cloud'].includes(product.id)) return <ProductPreview id={product.id} />;
  const rows: Record<string, string[]> = {
    openviet_flycam: ['Khu khảo sát.tif', 'Tải ảnh lên kho dự án', 'Xuất bản lớp ảnh RGB'],
    openviet_gis_server: ['Lớp ảnh trực giao', 'Đường dẫn XYZ', 'Thông tin TileJSON'],
    openviet_cad: ['Mặt bằng tầng 1.dwg', 'Lớp đường trục', 'Kích thước và chú dẫn'],
    openviet_3d: ['Địa hình khảo sát.ply', 'Góc nhìn từ trên', 'Chế độ toàn cảnh'],
    website: ['Soạn nội dung trang', 'Xem trước bản nháp', 'Xuất bản lên website'],
    assistant: ['Tìm hồ sơ dự án', 'Tóm tắt bảng chi phí', 'Xuất báo cáo PDF'],
  };
  return <div className="ovf-demo-screen">
    <div><ProductMark />{product.title}</div>
    <div className="ovf-sample-content">
      <div className="ovf-sample-picture"><img src={product.image} alt="" /></div>
      <div>{rows[product.id]?.map(label => <span key={label}><IconCheckCircleFill />{label}</span>)}</div>
    </div>
  </div>;
}

export type GalleryHandle = { showModule: (title: string) => void };

type GalleryProps = {product: StoreProduct; running: boolean; module?: string};

export const ProductGallery = forwardRef<GalleryHandle, GalleryProps>(function ProductGallery({product, running, module}, handle) {
  const isErp = product.id === 'openviet_erp';
  const {ref, visible} = useInView<HTMLElement>();
  const dialog = useRef<HTMLDialogElement>(null);
  const [index, setIndex] = useState<number | null>(null);
  const initial = Math.max(0, erpModules.findIndex(item => item.title === module));
  const slides = useStoreSlides(erpModules.length, isErp && visible && running && index === null, initial);
  const total = isErp ? erpModules.length + 1 : 2;
  const moduleIndex = (index ?? 0) - 1;
  const selected = isErp && moduleIndex >= 0 ? erpModules[moduleIndex] : undefined;
  const open = (i: number) => {
    setIndex(i);
    dialog.current?.showModal();
  };
  useImperativeHandle(handle, () => ({
    showModule: title => open(1 + erpModules.findIndex(item => item.title === title)),
  }));
  const step = (direction: number) => setIndex(i => ((i ?? 0) + direction + total) % total);
  const cover = <div className="ovf-product-cover"><ProductArt product={product} /><strong>{product.title}</strong></div>;
  const demo = <div className="ovf-demo" data-motion={running}><Demo product={product} /></div>;
  const touch = useRef<[number, number] | null>(null);
  return <section ref={ref} className="ovf-gallery" aria-label="Hình ảnh và minh họa"
    {...(isErp ? slides.interactions : {})}>
    <div className="ovf-gallery-header">
      <h2>Hình ảnh và minh họa</h2>
      {isErp && <div className="ovf-gallery-controls">
        <small>{slides.current+1} / {erpModules.length}</small>
        {running && <button type="button" data-playback onClick={slides.toggle}
          aria-label={slides.paused ? 'Phát ảnh phân hệ' : 'Tạm dừng ảnh phân hệ'}>
          {slides.paused ? <IconPlayArrow /> : <IconPause />}
        </button>}
        <button type="button" aria-label="Phân hệ trước" onClick={() => slides.move(slides.current-1)}><IconLeft /></button>
        <button type="button" aria-label="Phân hệ tiếp theo" onClick={() => slides.move(slides.current+1)}><IconRight /></button>
      </div>}
    </div>
    <div className="ovf-gallery-strip" data-erp={isErp}>
      <button type="button" aria-label="Ảnh giới thiệu" onClick={() => open(0)}>{cover}</button>
      <button type="button" aria-label="Xem minh họa" onClick={() => open(isErp ? slides.current+1 : 1)}>
        {isErp ? <ErpSlides slides={slides} /> : demo}
      </button>
    </div>
    {isErp && <div className="ovf-gallery-caption" aria-live={slides.playing ? 'off' : 'polite'}>
      <strong>{erpModules[slides.current].title}</strong>
      <span>{erpModules[slides.current].detail}</span>
    </div>}
    <dialog onClose={() => {
      if (selected) slides.move(moduleIndex);
      setIndex(null);
    }} ref={dialog} className="ovf-viewer" aria-label={'Thư viện ' + product.title}
      onKeyDown={event => {
        if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
          event.preventDefault();
          step(event.key === 'ArrowLeft' ? -1 : 1);
        }
      }}
      onClick={event => { if (event.target === dialog.current) dialog.current.close(); }}>
      <header><span>{selected?.title ?? product.title} · {(index ?? 0)+1} / {total}</span>
        <button type="button" aria-label="Đóng ảnh" onClick={() => dialog.current?.close()}><IconClose /></button>
      </header>
      <div className="ovf-large-image" data-tone={selected ? moduleTones[moduleIndex % moduleTones.length] : undefined}
        onTouchStart={e => { touch.current = [e.touches[0].clientX, e.touches[0].clientY]; }}
        onTouchEnd={e => {
          if (!touch.current) return;
          const dx = e.changedTouches[0].clientX - touch.current[0];
          const dy = e.changedTouches[0].clientY - touch.current[1];
          if (Math.abs(dx) > Math.max(45, Math.abs(dy)*1.5)) step(-Math.sign(dx));
          touch.current = null;
        }}>
        {index !== null && (index === 0 ? cover : selected ? <ErpIllustration kind={selected.kind} /> : demo)}
      </div>
      <button type="button" aria-label="Ảnh trước" onClick={() => step(-1)}><IconLeft /></button>
      <button type="button" aria-label="Ảnh tiếp theo" onClick={() => step(1)}><IconRight /></button>
    </dialog>
  </section>;
});
