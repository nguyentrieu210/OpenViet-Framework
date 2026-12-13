import { memo, useEffect, useRef } from 'react';
import {
  IconApps, IconArchive, IconArrowRise, IconArrowUp, IconBook, IconCalendar, IconCamera, IconCodeSandbox,
  IconCompass, IconDesktop, IconEdit, IconFile, IconFolder, IconLeft, IconLocation, IconMessage,
  IconPause, IconPlayArrow, IconRight, IconRobot, IconScan, IconSchedule, IconSettings, IconStorage, IconSwap, IconTag,
  IconThunderbolt, IconTool, IconUserAdd, IconUserGroup, IconZoomIn,
} from '@arco-design/web-react/icon';
import type { CatalogItem } from '../MarketplaceExperience';
import { ErpSlides, useInView, useStoreSlides, moduleTones } from './StoreCarousel';
import { ErpIllustration } from './ErpIllustration';
import { erpModules, type ErpKind } from './ErpModules';
import { ProductArt } from './ProductArt';
import { ProductPreview } from './ProductPreview';
import { productById, type StoreProduct } from './StoreProducts';
import { DiscoveryIcon } from './DiscoveryIcon';
import parcel from '../brand/responsive/parcel-240.webp';
import './store-discovery.css';

type Launches = ReadonlyMap<string, () => void>;
type Explore = (product: StoreProduct, module?: string) => void;
type Entry = {
  product: StoreProduct;
  title: string;
  category: string;
  description: string;
  module?: string;
  kind?: ErpKind;
  icon?: typeof IconApps;
  tone?: string;
  survey?: boolean;
};
type Collection = {title: string; label: string; intro: string; icon: typeof IconApps; items: Entry[]};

function app(id: string, category: string, description: string): Entry {
  const product = productById.get(id)!;
  return { product, title: product.title, category, description };
}

const gis = app('openviet_gis', 'Dự án và bản đồ', 'Tạo lớp điểm, đường và vùng. Chọn đối tượng trên bản đồ để xem và sửa thuộc tính.');
const drone = app('openviet_flycam', 'Ảnh khảo sát', 'Đưa ảnh GeoTIFF đã gắn tọa độ từ Cloud vào dự án khi GIS Server sẵn sàng.');
const server = app('openviet_gis_server', 'Xuất bản bản đồ', 'Xuất bản lớp ảnh và dùng đường dẫn XYZ hoặc TileJSON để kết nối các ứng dụng bản đồ.');
const viewer = app('openviet_3d', 'Mô hình và đám mây điểm', 'Xoay, phóng to và xem mô hình PLY, STL hoặc OBJ ngay trên máy.');
const cad = app('openviet_cad', 'Bản vẽ kỹ thuật', 'Mở tệp DWG, DXF và chỉnh sửa từng chi tiết bản vẽ ngay trong trình duyệt.');
const cloud = app('cloud', 'Kho tệp dùng chung', 'Tìm tài liệu theo tên, xem trước tệp và trở về phiếu gốc theo quyền truy cập.');
const assistant = app('assistant', 'Trợ lý dữ liệu', 'Chọn một cột để hỏi về dữ liệu, xem đề xuất sửa văn bản hoặc tạo báo cáo.');
const framework = app('framework', 'Không gian làm việc', 'Chuyển giữa ERP và GIS rồi trở về đúng các tab đang mở. Lưu bố cục theo cách bạn làm việc.');
const erp = app('openviet_erp', erpModules.length + ' phân hệ', 'Quản lý tài chính, nhân sự và sản xuất. Theo dõi chứng từ từ lúc lập đến khi phê duyệt.');
const moduleStyles = [
  ['Tài chính', IconBook], ['Hồ sơ nhân viên', IconUserGroup], ['Quản lý thời gian', IconCalendar],
  ['Chi phí và phê duyệt', IconFile], ['Chi phí dự án', IconCompass], ['Văn bản và chữ ký', IconEdit],
  ['Lương và phụ cấp', IconSchedule], ['Hàng hóa và vật tư', IconArchive], ['Quan hệ khách hàng', IconUserAdd],
  ['Đơn mua', IconTag], ['Báo giá và đơn bán', IconArrowRise], ['Định mức và sản lượng', IconSettings],
  ['Khấu hao và bàn giao', IconDesktop],
] as const;

function feature(source: Entry, title: string, category: string, description: string, icon: typeof IconApps): Entry {
  return { ...source, title, category, description, icon };
}

const collections: Collection[] = [
  {
    title: 'Thiết kế kỹ thuật', label: 'Thiết kế', icon: IconTool,
    intro: 'Đọc bản vẽ, dựng khối và kiểm tra mô hình từ nhiều góc nhìn.',
    items: [
      cad, viewer,
      feature(cad, 'Bắt điểm và vẽ', 'Bản vẽ 2D', 'Căn chính xác các đầu mút, nối đa tuyến và vẽ đường cong trên từng lớp.', IconEdit),
      feature(viewer, 'Đám mây điểm', 'Dữ liệu PLY', 'Xem địa hình khảo sát từ trên cao và phóng to khu vực cần kiểm tra.', IconScan),
      feature(cad, 'Dựng khối 3D', 'Thiết kế CAD', 'Đùn hoặc xoay biên dạng, tạo khối theo đường dẫn và kết hợp các khối.', IconCodeSandbox),
      feature(viewer, 'Khung lưới', 'Bề mặt mô hình', 'Chuyển từ toàn cảnh sang lưới tam giác để kiểm tra cấu trúc bề mặt.', IconZoomIn),
    ],
  },
  {
    title: 'Làm việc thông minh', label: 'Công việc', icon: IconRobot,
    intro: 'Kết nối tài liệu, dữ liệu và các tác vụ trong một không gian.',
    items: [
      assistant, cloud, framework,
      app('website', 'Xuất bản nội dung', 'Tạo website, thiết kế biểu mẫu và quản lý cổng khách hàng của tổ chức.'),
      feature(assistant, 'Hỏi về bảng dữ liệu', 'OpenViệt AI', 'Kiểm tra vùng chọn rồi yêu cầu tóm tắt hoặc đề xuất chỉnh sửa nội dung.', IconMessage),
      feature(cloud, 'Quản lý kho tệp', 'OpenViệt Cloud', 'Xem các kho được cấp và chọn nơi lưu tệp đính kèm cho từng phiếu.', IconFolder),
      feature(framework, 'Chuyển ứng dụng', 'OpenViệt Framework', 'Giữ nguyên các tab khi chuyển ứng dụng, chia màn hình và lưu bố cục riêng.', IconSwap),
    ],
  },
  {
    title: 'Bản đồ và khảo sát', label: 'Bản đồ', icon: IconCompass,
    intro: 'Từ ảnh khảo sát đến lớp bản đồ dùng chung cho cả dự án.',
    items: [
      {...feature(gis, 'Vẽ ranh thửa', 'OpenViệt GIS', 'Đặt các đỉnh trên ảnh nền hoặc nhập tọa độ WGS 84. Khép vùng để lưu ranh lô đất.', IconLocation), survey: true},
      drone, server, viewer, gis,
      feature(gis, 'Bảng thuộc tính', 'OpenViệt GIS', 'Tìm đối tượng trong bảng, xem vị trí và cập nhật thông tin của từng thửa đất.', IconEdit),
      feature(drone, 'Nạp ảnh GeoTIFF', 'OpenViệt Flycam', 'Chọn ảnh trực giao đã ghép, gắn tọa độ và tải lên kho ảnh của dự án.', IconCamera),
      feature(server, 'Phân phối lớp ảnh', 'OpenViệt GIS Server', 'Lấy địa chỉ ô bản đồ XYZ và thông tin TileJSON để dùng lại lớp trong ứng dụng khác.', IconStorage),
    ],
  },
  {
    title: 'Quản trị doanh nghiệp', label: 'Quản trị', icon: IconBook,
    intro: 'Khám phá ' + erpModules.length + ' phân hệ trong OpenViệt ERP.',
    items: erpModules.map(({kind, title, detail}, i) => ({
      ...erp, kind, module: title, title, category: moduleStyles[i][0], icon: moduleStyles[i][1],
      tone: moduleTones[i % moduleTones.length], description: detail,
    })),
  },
  {
    title: 'Ứng dụng thiết yếu', label: 'Nổi bật', icon: IconApps,
    intro: 'Các ứng dụng OpenViệt cho công việc hằng ngày của bạn.',
    items: [cloud, drone, viewer, server, cad, assistant, gis, erp],
  },
];

function artwork(item: Entry) {
  if (item.survey) return parcel;
  return item.product.thumbnail;
}

const CollectionPanel = memo(function CollectionPanel({collection, explore, running, launches}: {launches?: Launches; collection: Collection; explore: Explore; running: boolean}) {
  const {ref, visible, entered} = useInView<HTMLElement>(false, true);
  const {title, items} = collection;
  const isErp = !!items[0].kind;
  const slides = useStoreSlides(items.length, isErp && visible && running);
  const {current} = slides;
  const touch = useRef<{x: number; y: number} | null>(null);
  const item = items[current];
  const start = Math.floor(current / 8) * 8;
  const thumbStart = Math.min(Math.floor(current / 4) * 4, items.length - 4);
  const open = () => explore(item.product, item.module);
  const move = (i: number) => slides.move(isErp ? i : Math.max(0, Math.min(i, items.length-1)));
  return <section ref={ref} {...(isErp ? slides.interactions : {})} className="ovf-collection" data-visible={visible} data-entered={entered} aria-label={title}>
    <div className="ovf-collection-art" data-survey={item.survey} data-tone={item.tone ?? item.product.id}
      onTouchStart={e => { const point = e.touches[0]; touch.current = {x: point.clientX, y: point.clientY}; }}
      onTouchEnd={e => {
        if (!touch.current) return;
        const point = e.changedTouches[0], dx = point.clientX - touch.current.x, dy = point.clientY - touch.current.y;
        if (Math.abs(dx) > 50 && Math.abs(dx) > 1.5 * Math.abs(dy)) move(current - Math.sign(dx));
        touch.current = null;
      }}>
      <div key={isErp ? "erp" : item.title} className="ovf-collection-scene" aria-hidden="true">
        {entered && (item.kind ? <ErpSlides slides={slides} />
          : item.survey ? <div className="ovf-demo" data-motion={running}><ProductPreview id={item.product.id} compact /></div>
          : <ProductArt product={item.product} lazy sizes="(max-width: 1012px) 100vw, 48vw" />)}
      </div>
      <div className="ovf-collection-copy" aria-live={slides.playing ? "off" : "polite"}>
        <h4>{item.title}</h4>
        <p>{item.description}</p>
        <button type="button" onClick={open}>Khám phá</button>
        <div><DiscoveryIcon id={item.product.id} /><span>{item.title === item.product.title ? 'OpenViệt' : item.product.title}<small>{item.category === item.product.title ? item.title : item.category}</small></span></div>
      </div>
      <div className="ovf-collection-thumbs">
        {items.slice(thumbStart, thumbStart + 4).map((entry, i) =>
          <button type="button" key={entry.title} data-tone={entry.tone ?? entry.product.id} title={entry.title} aria-label={'Xem trước ' + entry.title}
            aria-pressed={current === i + thumbStart} onClick={() => move(i + thumbStart)}>
            {entered && (entry.kind ? <ErpIllustration kind={entry.kind} />
              : <img alt="" decoding="async" loading="lazy" src={artwork(entry)} />)}
            {entry.icon && !entry.kind && <DiscoveryIcon id={entry.product.id} icon={entry.icon} tone={entry.tone} />}
          </button>)}
      </div>
    </div>
    <div className="ovf-collection-catalog">
      <div className="ovf-collection-heading">
        <div><h3><button type="button" onClick={open}>{title} <IconRight /></button></h3><p>{collection.intro}</p></div>
        <div className="ovf-collection-pager">
          {isErp && running && <button type="button" data-playback onClick={slides.toggle}
            aria-label={slides.paused ? 'Phát trình chiếu ERP' : 'Tạm dừng trình chiếu ERP'}>
            {slides.paused ? <IconPlayArrow /> : <IconPause />}
          </button>}
          {items.length > 8 && <small>{current+1}/{items.length}</small>}
          <button type="button" aria-label={title + ' trước'} disabled={!isErp && current === 0} onClick={() => move(current-1)}><IconLeft /></button>
          <button type="button" aria-label={title + ' tiếp theo'} disabled={!isErp && current === items.length-1} onClick={() => move(current+1)}><IconRight /></button>
        </div>
      </div>
      <div className="ovf-collection-options" key={start} role="group" aria-label={'Chọn mục · ' + title}>
        {items.slice(start,start+8).map((entry,i) =>
          <button key={entry.title} type="button" aria-pressed={current === i+start}
            onClick={() => {
              const run = entry.title === entry.product.title && launches?.get(entry.product.id);
              if (run) run();
              else if (current === i + start) open();
              else move(i + start);
            }}>
            <DiscoveryIcon id={entry.product.id} icon={entry.icon} tone={entry.tone} />
            <span><strong>{entry.title}</strong><small>{entry.category}</small></span>
          </button>)}
        {items.length > 8 && <button type="button" className="ovf-collection-page" onClick={() => move(start ? 0 : 8)}>
          {start ? 'Xem 8 phân hệ đầu' : 'Xem các phân hệ còn lại'} <IconRight />
        </button>}
      </div>
    </div>
  </section>;
});

export function StoreDiscovery({ explore, releases, running, onTop, launches }: {
  launches?: Launches;
  explore: Explore; releases: CatalogItem[]; running: boolean; onTop: () => void;
}) {
  const area = useRef<HTMLDivElement>(null);
  useEffect(() => {
    // The first scroll shouldn't have to decode every thumbnail and survey photo.
    // Only prime the existing desktop previews, leaving later selections lazy.
    if (!window.matchMedia('(min-width: 753px)').matches) return;
    const connection = (navigator as Navigator & {connection?: {saveData?: boolean}}).connection;
    if (connection?.saveData) return;
    area.current?.querySelectorAll('img').forEach(image => {
      image.fetchPriority = 'low';
      image.loading = 'eager';
      void image.decode().catch(() => { /* The source may change during navigation. */ });
    });
  }, []);
  const jump = (index: number) => {
    const target = area.current?.querySelectorAll(':scope > section')[index];
    target?.scrollIntoView({block: 'start', behavior: running ? 'smooth' : 'instant'});
  };
  const news = [
    ['openviet_erp', 'Văn phòng số', 'Trình duyệt văn bản và đặt chữ ký cá nhân lên PDF.'],
    ['openviet_gis', 'Không gian theo dự án', 'Lưu bố cục bản đồ, lớp dữ liệu và bảng thuộc tính riêng cho từng dự án.'],
    ['openviet_cad', 'Bản vẽ trên trình duyệt', 'Mở, chỉnh sửa và lưu trực tiếp bản vẽ DWG hoặc DXF.'],
  ];
  return <div ref={area} className="ovf-discovery" data-paused={!running}>
    <div className="ovf-explore-heading">
      <h2>Khám phá OpenViệt</h2>
      <div className="ovf-explore-links">
        {[...collections, {label:'Có gì mới', icon:IconThunderbolt}].map(({label, icon:Icon},i) =>
          <button type="button" key={label} onClick={() => jump(i)}><Icon />{label}</button>)}
      </div>
    </div>
    {collections.map(collection => <CollectionPanel key={collection.title} collection={collection} launches={launches} explore={explore} running={running} />)}
    <section className="ovf-discovery-news">
      <div className="ovf-deck-title"><h3>Có gì mới</h3>
        <button type="button" className="ovf-return-top" onClick={onTop}><IconArrowUp /> Lên đầu trang</button>
      </div>
      <div className="ovf-news-grid">
        {news.map(([id, title, copy]) => {
          const product = productById.get(id)!;
          const release = releases.find(item => item.app_id === id);
          return <button type="button" key={id} onClick={() => explore(product)}>
            <img src={product.thumbnail} decoding="async" loading="lazy" alt="" />
            <div>
              <small>{product.title}{release && ' · Gói v' + release.version}</small>
              <strong>{title}</strong><p>{copy}</p>
            </div>
            <IconRight />
          </button>;
        })}
      </div>
    </section>
  </div>;
}
