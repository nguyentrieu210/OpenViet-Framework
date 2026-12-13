import { followStoreLink } from '../identity/navigation';
import React, { useRef } from 'react';
import { IconApps, IconDownload, IconLeft, IconDesktop, IconRight, IconCloud } from '@arco-design/web-react/icon';
import { isServiceApp, isWorkspaceFrontendDisabled, ServiceApps } from '../ServiceApps';
import type { CatalogItem } from '../MarketplaceExperience';
import { ErpModules } from './ErpModules';
import { ProductArt } from './ProductArt';
import { ProductGallery, type GalleryHandle } from './ProductGallery';
import { DiscoveryIcon } from './DiscoveryIcon';
import { productById, promos, type StoreProduct } from './StoreProducts';
import './store-details.css';

type DetailsProps = {
  item: { id: string; title: string; description: string; module?: string };
  release?: CatalogItem;
  loading: boolean;
  unavailable: boolean;
  Icon: typeof IconApps;
  onRelated: (product: StoreProduct) => void;
  adminToken?: string;
  signedIn: boolean;
  onLaunch?: () => void;
  onBack: () => void;
  control: React.ReactNode;
  running: boolean;
};

export function StoreDetails({ item, release, loading, unavailable, adminToken, signedIn, onRelated, onLaunch, onBack, Icon, control, running }: DetailsProps) {
  const {id} = item;
  const product = productById.get(id);
  const title = product?.title ?? item.title;
  const gallery = useRef<GalleryHandle>(null);
  const features = useRef<HTMLElement>(null);
  const downloads = useRef<HTMLDivElement>(null);
  const back = useRef<HTMLButtonElement>(null);
  const embedded = ['framework','cloud','assistant','work','website'].includes(id);
  const throughCloud = id === 'openviet_flycam' && !release;
  const versions = [...new Set(release?.versions ?? [])].filter(v => Number.isSafeInteger(v) && v > 0).sort((a,b) => b-a);
  const webLabel = !signedIn ? 'Đăng nhập để sử dụng' : throughCloud ? 'Mở OpenViệt Cloud'
    : id === 'framework' || id === 'work' ? 'Việc của tôi' : 'Mở ' + title;
  React.useLayoutEffect(() => {
    back.current?.focus({preventScroll:true});
  }, [item.module]);
  const related = promos.filter(other => other.id !== id);
  const offset = Math.max(0, promos.findIndex(other => other.id === id));
  const suggestions = [...related.slice(offset), ...related.slice(0, offset)].slice(0, 5);
  const description = product?.features[0]?.[1] ?? (id === 'openviet_erp'
    ? 'Quản lý tài chính, nhân sự, sản xuất và kinh doanh. Theo dõi từng chứng từ từ khi lập đến lúc phê duyệt.'
    : item.description);
  const showFeatures = () => {
    features.current?.scrollIntoView({block: 'start', behavior: running ? 'smooth' : 'instant'});
    features.current?.focus({preventScroll:true});
  };
  const openDownloads = () => {
    downloads.current?.scrollIntoView({block:'nearest'});
    downloads.current?.focus({preventScroll:true});
  };
  return <article className="ovf-store-info" aria-label={title} data-motion={running} data-detail={id}>
    <div className="ovf-product-bar">
      <button ref={back} type="button" onClick={onBack}><IconLeft /> Quay lại</button>
      <div className="ovf-product-links">
        <button type="button" onClick={showFeatures}>{id === 'openviet_erp' ? 'Phân hệ' : 'Tính năng'}</button>
        {id !== 'website' && <button type="button" onClick={openDownloads}>Tải xuống</button>}
        {product && control}
      </div>
    </div>
    <div className="ovf-detail-hero">
      {product && <div className="ovf-detail-backdrop"><ProductArt product={product} /></div>}
      <div className="ovf-detail-intro">
        <div className="ovf-product-identity">
          <div className="ovf-app-mark" data-product={id}>{product ? <DiscoveryIcon id={id} /> : <Icon />}</div>
          <div>
            <h1>{title}</h1>
            <div className="ovf-publisher">{product ? 'OpenViệt' : release?.publisher_id ?? 'Ứng dụng của tổ chức'}</div>
            <div className="ovf-meta">
              <span>Ứng dụng web</span>
              {release && <span>Gói v{release.version}</span>}
              <span>{id === 'openviet_erp' ? 'Quản trị doanh nghiệp' : product?.caption ?? item.description}</span>
            </div>
          </div>
        </div>
        <div className="ovf-detail-copy">
          <strong><IconCloud /> {throughCloud ? 'Tích hợp với OpenViệt Cloud' : embedded ? 'Có sẵn trong Framework' : id === 'openviet_erp' ? product?.caption : product?.features[0]?.[0] ?? 'Giới thiệu'}</strong>
          <p>{description}</p>
        </div>
        <section aria-label="Bản web" className="ovf-detail-actions">
          {onLaunch ? <button className="ovf-action" type="button" onClick={onLaunch}>{webLabel}</button>
          : id === 'website' ? <p>Cần quyền quản trị tổ chức để mở trình biên tập.</p>
          : isWorkspaceFrontendDisabled(id) ? <p>Bản web đang được xây dựng lại trong Framework.</p>
          : release && adminToken && isServiceApp(id) ?
            <ServiceApps key={id} storeAppId={id} admin token={adminToken} catalog={[release]} />
          : release && adminToken ? <a className="ovf-action" href="/marketplace" onClick={followStoreLink}>Quản lý cài đặt bản web</a>
          : <p>{loading ? 'Đang kiểm tra…' : unavailable ? 'Chưa đọc được danh mục.' : release ? 'Cần quản trị viên cài bản web.' : 'Chưa có bản web cho tổ chức.'}</p>}
          {id !== 'website' && <button type="button" className="ovf-jump" onClick={openDownloads}><IconDownload /> Xem các phiên bản</button>}
        </section>
        {id !== 'website' && <div className="ovf-platform"><IconDesktop /><div><strong>Windows</strong><small>Chưa có bản tải cho Windows.</small></div></div>}
      </div>
    </div>
    <div className="ovf-product-page">
      <div className="ovf-product-main">
        {product && <ProductGallery ref={gallery} product={product} running={running} module={item.module} />}
        <section ref={features} tabIndex={-1} className="ovf-about">
          <h2>{id === 'openviet_erp' ? 'Phân hệ ERP' : 'Mô tả và tính năng'}</h2>
          {product?.note && <p>{product.note}</p>}
          {id === 'openviet_erp' ? <ErpModules highlight={item.module} preview={title => gallery.current?.showModule(title)} /> : product ?
            <ul className="ovf-feature-list">{product.features.map(([name, description]) =>
              <li key={name}><strong>{name}</strong>{description}</li>)}</ul> : <p>{item.description}</p>}
        </section>

        {id !== 'website' && <div ref={downloads} className="ovf-downloads" tabIndex={-1}>
        <section className="ovf-release-list" aria-label="Phiên bản">
          <h2>Phiên bản và tải xuống</h2>
          {versions.length && release ? <>
            <p>Gói đã ký cho OpenViệt Framework</p>
            {versions.map(v => <a key={v} download href={'/api/marketplace/packages/' + encodeURIComponent(release.app_id) + '/' + v}>
              <IconDownload /> <strong>Tải gói v{v}</strong> <small>.ovpkg.json</small>{v === release.version && <span>Hiện tại</span>}
            </a>)}
            <details><summary>Thông tin phát hành</summary>
              <p>Nhà phát hành · {release.publisher_id}</p><p>Giấy phép · {release.license}</p>
              <p>SHA-256 · v{release.version}</p><code>{release.digest}</code>
            </details>
          </> : <p>{loading ? 'Đang tải danh mục…' : unavailable ? 'Chưa đọc được danh mục.' : 'Chưa có gói tải riêng.'}</p>}
        </section>
        </div>}
      </div>
      <aside className="ovf-related">
        <h2>Khám phá thêm</h2>
        {suggestions.map(other => {
          return <button key={other.id} onClick={() => onRelated(other)} type="button">
            <div className="ovf-app-mark" data-product={other.id}><DiscoveryIcon id={other.id} /></div>
            <span>{other.title}<small>{other.caption}</small></span>
            <IconRight />
          </button>;
        })}
      </aside>
    </div>
  </article>;
}
