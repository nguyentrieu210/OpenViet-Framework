// SPDX-License-Identifier: AGPL-3.0-or-later
// Adapted from OpenVietGIS public entry at 51d946f33139bf3a9ef512c3bc01957c0feb75a8.
import { useEffect, useRef, useState } from 'react';
import { Button, Card, Modal, Tag } from '@arco-design/web-react';
import {
  IconApps, IconArrowRight, IconBook, IconClose, IconCode, IconCompass,
  IconGithub, IconLaunch, IconMenu, IconMoon, IconPublic, IconSafe, IconSun,
} from '@arco-design/web-react/icon';
import './landing.css';

const repository = 'https://github.com/nguyentrieu210/OpenViet-Framework';
const gisRepository = 'https://github.com/nguyentrieu210/OpenVietGis';
const brandMark = new URL('./assets/brand-mark.svg', import.meta.url).href;
const captures = [
  {
    id: 'gis',
    src: new URL('./assets/gis-clean.webp', import.meta.url).href,
    title: 'Không gian làm việc OpenVietGIS',
    description: 'Bản đồ, cây lớp và bộ công cụ trong cùng một giao diện.',
  },
  {
    id: 'attributes',
    src: new URL('./assets/attributes-clean.webp', import.meta.url).href,
    title: 'Bản đồ và bảng thuộc tính',
    description: 'Theo dõi dữ liệu không gian cùng các thông tin liên quan.',
  },
] as const;
type Capture = (typeof captures)[number];

export interface FrameworkLandingProps {
  brandName: string;
  authenticated: boolean;
  pending: boolean;
  onLogin: () => void;
  onRegister: () => void;
  onOpenApps: () => void;
  canRegister: boolean;
}

export function FrameworkLanding({
  brandName, authenticated, pending, onLogin, onRegister, onOpenApps, canRegister,
}: FrameworkLandingProps) {
  const root = useRef<HTMLDivElement>(null);
  const previewTrigger = useRef<HTMLElement | null>(null);
  const [mobileMenu, setMobileMenu] = useState(false);
  const [capture, setCapture] = useState<Capture | null>(null);
  const [dark, setDark] = useState(() =>
    typeof window !== 'undefined' && window.matchMedia('(prefers-color-scheme: dark)').matches);
  const primaryLabel = pending ? 'Xem quyền truy cập' : authenticated ? 'Mở ứng dụng' : 'Đăng nhập';
  const enter = () => { setMobileMenu(false); (authenticated || pending ? onOpenApps : onLogin)(); };
  const register = () => { setMobileMenu(false); onRegister(); };
  const name = brandName.trim() || 'OpenViet';

  useEffect(() => {
    if (!mobileMenu) return;
    const close = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        setMobileMenu(false);
        root.current?.querySelector<HTMLButtonElement>('.ovf-landing-menu-toggle')?.focus();
      }
    };
    window.addEventListener('keydown', close);
    return () => window.removeEventListener('keydown', close);
  }, [mobileMenu]);

  function preview(item: Capture, trigger: HTMLElement) {
    previewTrigger.current = trigger;
    setCapture(item);
  }

  const navigation = <>
    <a href="#ovf-ecosystem" onClick={() => setMobileMenu(false)}>Hệ sinh thái</a>
    <a href="#ovf-interface" onClick={() => setMobileMenu(false)}>Giao diện</a>
    <a href={repository + '/tree/main/docs'}>Tài liệu <IconLaunch aria-hidden="true" /></a>
  </>;

  return <div className="ovf-landing" data-theme={dark ? 'dark' : 'light'} ref={root}>
    <a className="ovf-landing-skip" href="#ovf-landing-content">Chuyển đến nội dung</a>
    <header className="ovf-landing-header">
      <div className="ovf-landing-container ovf-landing-nav">
        <div className="ovf-landing-brand-group">
          <Button type="text" icon={<IconApps />} onClick={enter}
            className="ovf-landing-switcher" aria-label={authenticated ? 'Mở danh sách ứng dụng' : 'Đăng nhập để mở ứng dụng'} />
          <span className="ovf-landing-divider" aria-hidden="true" />
          <a className="ovf-landing-brand" href="/" aria-label={name + ' — Trang chủ'}>
            <img src={brandMark} width="32" height="32" alt="" />
            <span>{name}</span>
          </a>
        </div>
        <nav className="ovf-landing-main-nav" aria-label="Điều hướng chính">{navigation}</nav>
        <div className="ovf-landing-actions">
          <Button className="ovf-landing-source" type="text" href={repository} icon={<IconGithub />} aria-label="Mã nguồn OpenViet trên GitHub" />
          <Button type="text" icon={dark ? <IconSun /> : <IconMoon />}
            aria-label={dark ? 'Chuyển sang giao diện sáng' : 'Chuyển sang giao diện tối'}
            onClick={() => setDark(value => !value)} />
          {!authenticated && !pending && canRegister &&
            <Button className="ovf-landing-register" type="text" onClick={register}>Đăng ký</Button>}
          <Button type="primary" onClick={enter} data-entry-login>{primaryLabel}</Button>
          <Button type="text" className="ovf-landing-menu-toggle"
            icon={mobileMenu ? <IconClose /> : <IconMenu />} aria-label="Menu điều hướng"
            aria-expanded={mobileMenu} aria-controls="ovf-landing-mobile-nav"
            onClick={() => setMobileMenu(value => !value)} />
        </div>
      </div>
      {mobileMenu && <nav id="ovf-landing-mobile-nav" className="ovf-landing-mobile-nav" aria-label="Điều hướng trên điện thoại">
        {navigation}
        <a href={repository}>Mã nguồn <IconGithub aria-hidden="true" /></a>
        {!authenticated && !pending && canRegister &&
          <Button type="outline" onClick={register}>Tạo tài khoản</Button>}
      </nav>}
    </header>

    <main id="ovf-landing-content" tabIndex={-1}>
      <section className="ovf-landing-hero">
        <div className="ovf-landing-container ovf-landing-hero-layout">
          <div className="ovf-landing-hero-copy">
            <div className="ovf-landing-eyebrow"><span className="ovf-landing-dot" /> HỆ SINH THÁI OPENVIET</div>
            <h1 tabIndex={-1}>Một nền tảng.<br /><span>Mọi công việc.</span></h1>
            <p className="ovf-landing-intro">Ứng dụng, dữ liệu và công việc của tổ chức trong một không gian chung.
              Bắt đầu với tài khoản OpenViet và mở ứng dụng bạn cần.</p>
            <div className="ovf-landing-hero-actions">
              <Button type="primary" size="large" onClick={enter}>{primaryLabel} <IconArrowRight aria-hidden="true" /></Button>
              <Button type="outline" size="large" href="#ovf-ecosystem">Khám phá OpenViet</Button>
            </div>
            <div className="ovf-landing-meta">
              <a href={repository}><IconGithub aria-hidden="true" /> Mã nguồn mở</a>
              <span className="ovf-landing-divider" aria-hidden="true" />
              <span>Phát triển tại Việt Nam</span>
            </div>
            <p className="ovf-landing-session-note"><IconSafe aria-hidden="true" />
              {pending ? 'Tài khoản đang chờ cấp quyền truy cập.'
                : authenticated ? 'Bạn đã đăng nhập. Tiếp tục vào ứng dụng của mình.'
                  : 'Ứng dụng và dữ liệu được hiển thị theo quyền truy cập của bạn.'}
            </p>
          </div>
          <figure className="ovf-landing-hero-visual">
            <div className="ovf-landing-product-frame">
              <div className="ovf-landing-frame-header">
                <span className="ovf-landing-frame-title"><img src={brandMark} width="22" height="22" alt="" /> OpenVietGIS <span>Studio</span></span>
                <Tag color="gray">Ảnh thực tế</Tag>
                <Button type="text" size="mini" icon={<IconLaunch />} aria-label="Phóng to giao diện OpenVietGIS"
                  onClick={event => { if (event.currentTarget instanceof HTMLElement) preview(captures[0], event.currentTarget); }} />
              </div>
              <button type="button" className="ovf-landing-image-button" aria-label="Xem ảnh lớn giao diện OpenVietGIS"
                onClick={event => { if (event.currentTarget instanceof HTMLElement) preview(captures[0], event.currentTarget); }}>
                <img src={captures[0].src} width="1440" height="900" fetchPriority="high"
                  alt="Giao diện OpenVietGIS với bản đồ, cây lớp và dữ liệu Natural Earth." />
              </button>
              <div className="ovf-landing-frame-footer">
                <span><span className="ovf-landing-dot" /> OpenVietGIS · Bản đồ / CAD / 3D</span>
                <span>Natural Earth</span>
              </div>
            </div>
            <figcaption>Một sản phẩm trong hệ sinh thái · Ảnh chụp OpenVietGIS với dữ liệu minh họa công khai.</figcaption>
          </figure>
        </div>
      </section>

      <section className="ovf-landing-principles" aria-label="Trải nghiệm OpenViet">
        <div className="ovf-landing-container ovf-landing-principles-inner">
          <div><IconApps /><span><strong>Một cổng ứng dụng</strong><small>Mở công cụ từ cùng một nơi</small></span></div>
          <div><IconSafe /><span><strong>Đúng quyền truy cập</strong><small>Theo tài khoản và tổ chức</small></span></div>
          <div><IconPublic /><span><strong>Làm việc trên web</strong><small>Bắt đầu ngay từ trình duyệt</small></span></div>
          <div><IconCode /><span><strong>Mở rộng theo nhu cầu</strong><small>Ứng dụng và module nghiệp vụ</small></span></div>
        </div>
      </section>

      <section className="ovf-landing-section ovf-landing-container" id="ovf-ecosystem">
        <div className="ovf-landing-section-heading">
          <div><span className="ovf-landing-kicker">HỆ SINH THÁI</span><h2>Công cụ phù hợp.<br />Không gian thống nhất.</h2></div>
          <p>Mỗi sản phẩm phục vụ một nhu cầu chuyên môn. Cổng OpenViet giúp bạn truy cập những ứng dụng được triển khai cho tổ chức.</p>
        </div>
        <div className="ovf-landing-product-grid">
          <Card className="ovf-landing-product-card is-primary">
            <div className="ovf-landing-feature-icon"><IconApps /></div>
            <span className="ovf-landing-product-kind">NỀN TẢNG DÙNG CHUNG</span>
            <h3>OpenViet Framework</h3>
            <p>Cổng ứng dụng, tài khoản, dữ liệu và không gian làm việc. Nền tảng để tổ chức xây dựng quy trình của mình.</p>
            <Button type="text" onClick={enter}>Vào không gian làm việc <IconArrowRight /></Button>
          </Card>
          <Card className="ovf-landing-product-card is-gis">
            <div className="ovf-landing-feature-icon"><IconCompass /></div>
            <span className="ovf-landing-product-kind">DỮ LIỆU KHÔNG GIAN</span>
            <h3>OpenVietGIS</h3>
            <p>Khám phá bản đồ, dữ liệu địa lý, CAD và 3D trong không gian làm việc dành cho công việc chuyên môn.</p>
            <a className="ovf-landing-inline-link" href="https://openvietgis.cloud/">Tìm hiểu OpenVietGIS <IconArrowRight /></a>
          </Card>
          <Card className="ovf-landing-product-card is-business">
            <div className="ovf-landing-feature-icon"><IconCode /></div>
            <span className="ovf-landing-product-kind">ỨNG DỤNG NGHIỆP VỤ</span>
            <h3>OpenViet ERP</h3>
            <p>Bộ ứng dụng nghiệp vụ phát triển trên Framework. Các module được triển khai theo nhu cầu của từng tổ chức.</p>
            <Button type="text" onClick={enter}>Xem ứng dụng của bạn <IconArrowRight /></Button>
          </Card>
        </div>
        <p className="ovf-landing-section-note">Danh sách ứng dụng có thể sử dụng sẽ được hiển thị trong Desk sau khi đăng nhập.</p>
      </section>

      <section className="ovf-landing-section ovf-landing-gallery-section" id="ovf-interface">
        <div className="ovf-landing-container">
          <div className="ovf-landing-section-heading">
            <div><span className="ovf-landing-kicker">GIAO DIỆN SẢN PHẨM</span><h2>Từ bản đồ đến dữ liệu.</h2></div>
            <p>Khám phá giao diện OpenVietGIS qua ảnh chụp không gian làm việc và bảng thuộc tính.</p>
          </div>
          <div className="ovf-landing-gallery-grid">
            {captures.map(item => <figure className="ovf-landing-gallery-card" key={item.id}>
              <button type="button" className="ovf-landing-image-button" aria-label={'Xem ảnh lớn: ' + item.title}
                onClick={event => { if (event.currentTarget instanceof HTMLElement) preview(item, event.currentTarget); }}>
                <img src={item.src} width="1440" height="900" alt={item.title} loading="lazy" />
              </button>
              <figcaption><div><h3>{item.title}</h3><p>{item.description}</p></div>
                <Button type="text" icon={<IconLaunch />} aria-label={'Phóng to: ' + item.title}
                  onClick={event => { if (event.currentTarget instanceof HTMLElement) preview(item, event.currentTarget); }} />
              </figcaption>
            </figure>)}
          </div>
          <p className="ovf-landing-section-note">Ảnh chụp OpenVietGIS · Dữ liệu Natural Earth công khai. <a href={gisRepository + '/blob/51d946f33139bf3a9ef512c3bc01957c0feb75a8/apps/frontend/public/brand/product/README.md'}>Nguồn ảnh <IconLaunch /></a></p>
        </div>
      </section>

      <section className="ovf-landing-section ovf-landing-container">
        <div className="ovf-landing-community">
          <div><span className="ovf-landing-kicker">BẮT ĐẦU CÙNG OPENVIET</span>
            <h2>Không gian cho công việc của bạn.</h2>
            <p>Mở ứng dụng của tổ chức hoặc tìm hiểu cách xây dựng module trên nền tảng OpenViet.</p>
          </div>
          <div className="ovf-landing-hero-actions">
            <Button type="primary" size="large" onClick={enter}>{primaryLabel} <IconArrowRight /></Button>
            <Button type="outline" size="large" href={repository + '/tree/main/docs'} icon={<IconBook />}>Tài liệu</Button>
          </div>
        </div>
      </section>
    </main>

    <footer className="ovf-landing-footer">
      <div className="ovf-landing-container ovf-landing-footer-grid">
        <div className="ovf-landing-footer-brand">
          <a className="ovf-landing-brand" href="/"><img src={brandMark} width="32" height="32" alt="" /><span>{name}</span></a>
          <p>Nền tảng mở cho ứng dụng, dữ liệu và công việc của tổ chức.</p>
          <small>Phát triển tại Việt Nam</small>
        </div>
        <div><h3>Khám phá</h3><a href="#ovf-ecosystem">Hệ sinh thái</a><a href="#ovf-interface">Giao diện sản phẩm</a><a href="https://openvietgis.cloud/">OpenVietGIS</a></div>
        <div><h3>Tài nguyên</h3><a href={repository + '/tree/main/docs'}>Tài liệu</a><a href={repository}>Mã nguồn GitHub</a><a href={repository + '/issues'}>Góp ý và báo lỗi</a></div>
        <div><h3>Tài khoản</h3><button type="button" onClick={enter}>{primaryLabel}</button>
          {!authenticated && !pending && canRegister && <button type="button" onClick={register}>Tạo tài khoản</button>}
        </div>
      </div>
      <div className="ovf-landing-container ovf-landing-footer-bottom"><span>© OpenViet · Mã nguồn mở</span><a href={repository}>Mã nguồn và thông tin giấy phép <IconLaunch /></a></div>
    </footer>

    <Modal visible={capture !== null} title={capture?.title} footer={null}
      onCancel={() => setCapture(null)} className="ovf-landing-preview" focusLock escToExit
      getPopupContainer={() => root.current ?? document.body}
      afterClose={() => { if (previewTrigger.current?.isConnected) previewTrigger.current.focus(); }}
      style={{ width: 1200, maxWidth: 'calc(100vw - 32px)' }}>
      {capture && <figure><img src={capture.src} alt={capture.title} width="1440" height="900" />
        <figcaption>OpenVietGIS · Dữ liệu minh họa công khai · <a href={capture.src} target="_blank" rel="noreferrer">Mở ảnh gốc <IconLaunch /></a></figcaption>
      </figure>}
    </Modal>
  </div>;
}
