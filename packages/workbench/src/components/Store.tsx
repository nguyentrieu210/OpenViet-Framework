import {SpatialTools, spatialTools} from '../SpatialTools';
import {hostedErp} from '../api';
import { FRAMEWORK_PAGES, frameworkPage } from '../identity/navigation';
import { AccountPhoto } from '../identity/AccountPhoto';
import './store-sections.css';
import React, { useState } from 'react';
import { ThemeButton, useAppearance } from './Appearance';
import { DirectoryTools } from './AppDirectory';
import { StoreEcosystem, type Listing as Product } from './StoreEcosystem';
import { StoreDiscovery } from './StoreDiscovery';
import { slideInterval, useInView, useSlideInteraction } from './StoreCarousel';
import { StoreDetails } from './StoreDetails';
import { IconSettings, IconPublic, IconApps, IconCamera, IconBook, IconCloud, IconCodeSandbox, IconCompass, IconLeft, IconList, IconRobot, IconSearch, IconStorage, IconTool, IconUser, IconUserGroup } from '@arco-design/web-react/icon';
import { gisServerId, isServiceApp, isWorkspaceFrontendDisabled, isWorkspaceService } from '../ServiceApps';
import { navigate, openStoreTool, pendingDestination } from '../identity/navigation';
import { normalizeSearchText } from '../registries';
import { useResource } from '../websiteContent';
import type { CatalogItem } from '../MarketplaceExperience';
import { ProductMark, BrandName, displayBrand } from './ProductMark';
import { ProductArt } from './ProductArt';
import { promos, productById, type StoreProduct } from './StoreProducts';
import { useStoreMotion } from './useStoreMotion';
import type { AppManifest } from '../types';
import type {StoreErpAccess} from './StoreErpAccess';
import { erpModules, isErpApp, moduleUrl, type ErpEntry } from './ErpModules';
import './store.css';
import './home.css';

function moduleListing(entry:ErpEntry):Product {
  return {id:'openviet_erp',module:entry.id,title:entry.title,description:entry.detail};
}

function listing({ id, title, caption }: StoreProduct): Product {
  return { id, title, description: caption };
}

const utilities = new Set([gisServerId, 'cloud', 'assistant', 'framework']);
const tools: Product[] = promos.filter(item => utilities.has(item.id)).map(listing);
const work = { id: 'work', title: 'Việc của tôi', description: 'Theo dõi các phiếu và việc được giao' };
const icons: Record<string, typeof IconApps> = {
  openviet_flycam: IconCamera, openviet_gis: IconCompass, openviet_erp: IconBook, openviet_cad: IconTool, openviet_3d: IconCodeSandbox,
  website: IconPublic, openviet_gis_server: IconStorage, cloud: IconCloud, assistant: IconRobot, work: IconList,
};
type Actions = Map<string, () => void>;
const rotors = [0, 3, 5, 6];
const slotSizes = (offset: number) => offset === 0 ? '(max-width: 752px) 100vw, 58vw' : offset === 3 ? '40vw' : '20vw';
const wrap = (index: number) => (index + promos.length) % promos.length;

function Highlights({ running, reduced, control, select }: {
  running: boolean; reduced: boolean; control: React.ReactNode; select: (item: StoreProduct) => void;
}) {
  const [{slide, previous, reverse}, setFrame] = useState({slide: 0, previous: -1, reverse: false});
  const {ref: hero, visible} = useInView<HTMLDivElement>(true);
  const [showTiles, setShowTiles] = useState(false);
  React.useLayoutEffect(() => {
    const el = hero.current!;
    const update = () => setShowTiles(getComputedStyle(el).display === 'grid');
    update();
    const observer = new ResizeObserver(update);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  const {interactions, interacting} = useSlideInteraction();
  React.useEffect(() => {
    if (reduced) setFrame(old => old.previous < 0 ? old : {...old, previous: -1});
  }, [reduced]);
  const move = (next: number, backwards = false) => {
    if (next !== slide) setFrame({ slide: next, previous: reduced ? -1 : slide, reverse: backwards });
  };
  React.useEffect(() => {
    if (!running || !visible || interacting) return;
    // Decode only visible slots, close to the next automatic transition.
    const preload = window.setTimeout(() => {
      for (const offset of showTiles ? rotors : [0]) {
        const next = new Image();
        next.fetchPriority = 'low';
        const product = promos[wrap(slide + offset + 1)];
        next.sizes = slotSizes(offset);
        next.srcset = product.srcSet;
        next.src = product.image;
        void next.decode().catch(() => {});
      }
    }, slideInterval - 2000);
    const timer = window.setTimeout(() => setFrame({slide: wrap(slide + 1), previous: slide, reverse: false}), slideInterval);
    return () => { window.clearTimeout(preload); window.clearTimeout(timer); };
  }, [running, visible, interacting, slide, showTiles]);

  return <div ref={hero} className="ovf-featured" data-visible={visible} data-reverse={reverse} {...interactions}>
    {(showTiles ? rotors : [0]).map(offset => {
      const main = !offset;
      const current = promos[wrap(slide + offset)];
      const frames = <div className="ovf-slide-window">
        {[previous, slide].filter(index => index >= 0).map(index => {
          const promo = promos[wrap(index + offset)];
          const outgoing = index !== slide;
          const erp = promo.id === 'openviet_erp';
          return <div key={index} className="ovf-slide-frame" aria-hidden={outgoing} inert={outgoing}
            data-move={previous < 0 ? undefined : outgoing ? 'out' : 'in'}
            onAnimationEnd={main && !outgoing ? e => {
              if (e.target === e.currentTarget) setFrame(old => old.slide === index ? {...old, previous: -1} : old);
            } : undefined}>
            {main ? <div className="ovf-promo" data-product={promo.id}>
              <ProductArt product={promo} sizes={slotSizes(offset)} priority />
              <h2><button type="button" className="ovf-hero-details" onClick={() => select(promo)}>{promo.title}</button></h2><p>{promo.caption}</p>
              <button type="button" onClick={() => select(promo)}>
                {erp ? 'Xem ' + erpModules.length + ' phân hệ' : 'Xem tính năng'}
              </button>
            </div> : <div className="ovf-tile-picture" data-product={promo.id}>
              <ProductArt product={promo} sizes={slotSizes(offset)} />
              <span>{promo.title}{erp && offset === 3 && <small>{erpModules.length} phân hệ ›</small>}</span>
            </div>}
          </div>;
        })}
      </div>;
      return main ? <div key={offset} className="ovf-store-hero" data-slide={slide}>
        {frames}
        <button type="button" className="ovf-slide-arrow is-prev" aria-label="Banner trước" onClick={() => move(wrap(slide - 1), true)} />
        <button type="button" className="ovf-slide-arrow is-next" aria-label="Banner tiếp theo" onClick={() => move(wrap(slide + 1))} />
        <div className="ovf-promo-dots">
          {promos.map(({title},i) => <button key={title} type="button" aria-current={slide === i ? 'true' : undefined} aria-label={'Hiện ' + title} onClick={() => move(i, i < slide)} />)}
          {control}
        </div>
      </div> : <button key={offset} type="button" aria-label={'Khám phá ' + current.title}
        className={'ovf-store-tile' + (offset === 3 ? ' ovf-suite' : '')} onClick={() => select(current)}>
        {frames}
      </button>;
    })}
  </div>;
}

export const StoreSectionContext = React.createContext<{
  path: string; title: string; content: React.ReactNode;
} | null>(null);

export const StoreDirectoryContext = React.createContext<{
  hostedModules:boolean; myModules:Product[]; select: (item: Product) => void; query: string; setQuery: (value: string) => void; list: boolean; setList: (list: boolean) => void; inline: boolean;
} | null>(null);

function StoreSection({inline = false}: {inline?: boolean}) {
  const section = React.useContext(StoreSectionContext);
  const region = React.useRef<HTMLElement>(null);
  React.useLayoutEffect(() => {
    if (inline || !section || !region.current) return;
    if (!document.querySelector('dialog[open]')) region.current.focus({ preventScroll: true });
  }, [section?.path, inline]);
  if (!section) return null;
  return <section key={section.path} tabIndex={-1} ref={region} aria-label={section.title}
    className="ovf-section ovf-home-tool">
    <div className="ovf-entry">
      <div className="ovf-tool-content" data-tool={section.path}>
        {section.content}
      </div>
    </div>
  </section>;
}

function HomeNav({ admin }: { admin: boolean }) {
  const section = React.useContext(StoreSectionContext);
  const current = section?.path === '/apps' ? '/' : section?.path || '/';
  const tabs = [
    ['/', 'Khám phá', IconCompass],
    ['/portal', 'Cá nhân', IconUser],
    ['/marketplace', 'Quản lý', IconSettings],
  ] as const;
  return <nav className="ovf-home-nav" aria-label="Trang chủ OpenViệt">
    {tabs.map(([path, title, Icon]) => (admin || path !== '/marketplace') && <a key={path}
      href={path} aria-current={current === path ? 'page' : undefined} onClick={event => {
        if (event.button || event.ctrlKey || event.shiftKey || event.metaKey || event.altKey) return;
        event.preventDefault();
        if (current !== path || section?.path === '/apps') navigate('/', { homeView: path === '/' ? undefined : path });
      }}><Icon aria-hidden="true" />{title}</a>)}
  </nav>;
}

export function StoreSearch({ query, onChange }: { query: string; onChange: (value: string) => void }) {
  const section = React.useContext(StoreSectionContext);
  const [term, setTerm] = useState('');
  if (section && section.path !== '/apps') return <div className="ovf-section-search">
    {!frameworkPage(section.path) && <button type="button" className="wb-icon-btn" aria-label="Quay lại"
      onClick={() => history.state?.storeDialog ? history.back() : navigate('/', {replace:true})}><IconLeft /></button>}
    <label className="ovf-store-search">
      <input type="search" aria-label="Tìm trong cửa hàng" placeholder="Tìm ứng dụng" value={term}
        onChange={event => setTerm(event.target.value)} onKeyDown={event => {
          if (event.key === 'Escape') setTerm('');
          if (event.key === 'Enter' && term.trim()) {
            onChange(term.trim()); setTerm(''); navigate('/');
          }
        }} />
      <IconSearch aria-hidden="true" />
    </label>
  </div>;
  return <label className="ovf-store-search">
    <input type="search" aria-label="Tìm ứng dụng" placeholder={section ? 'Tìm trong ứng dụng của bạn' : 'Tìm ứng dụng và tiện ích'} value={query}
      onChange={event => onChange(event.target.value)} onKeyDown={event => {
        if (event.key === 'Escape') onChange('');
      }} />
    <IconSearch aria-hidden="true" />
  </label>;
}

export function Store({ localTools, erpAccess, query, setQuery, actions, installed = [], adminToken, request, paused, portalOnly }: { localTools?:readonly {id:string}[]; erpAccess?:StoreErpAccess; portalOnly?: boolean; request?: (next: string) => void; paused?: boolean; query: string; setQuery: (value: string) => void; actions?: Actions; installed?: AppManifest[]; adminToken?: string }) {
  const catalog = useResource<CatalogItem[]>('/api/marketplace/catalog');
  const [selected, setSelected] = useState<Product>();
  const feed = React.useRef<HTMLDivElement>(null);
  const { control, running: motion, reduced } = useStoreMotion();
  const section = React.useContext(StoreSectionContext);
  const mine = !!actions && section?.path === '/apps';
  const [list, setList] = useState(false);
  const directory = { query, setQuery, list, setList, inline: mine };
  const running = motion && !paused;
  const toTop = React.useCallback(() => {
    feed.current?.scrollTo({top: 0, behavior: running ? 'smooth' : 'instant'});
    feed.current?.querySelector('h1')?.focus({preventScroll:true});
  }, [running]);
  const opener = React.useRef<HTMLElement | null>(null);
  const select = React.useCallback((item: Product) => {
    opener.current = document.activeElement as HTMLElement;
    window.history.pushState({storeProduct: item.id}, '');
    setSelected(item);
  }, []);
  const explore = React.useCallback((product: StoreProduct, module?: string) => {
    select({...listing(product), module});
  }, [select]);
  const related = (promo: StoreProduct) => {
    window.history.replaceState({storeProduct: promo.id}, '');
    setSelected(listing(promo));
  };
  const closeDetails = () => {
    if (window.history.state?.storeProduct) window.history.back();
    else setSelected(undefined);
  };
  React.useEffect(() => {
    if (!selected) { opener.current?.focus({ preventScroll:true }); opener.current = null; }
    if (paused) return;
    const key = (e: KeyboardEvent) => { if (selected && e.key === 'Escape' && !document.querySelector('.ovf-viewer[open]')) closeDetails(); };
    const goHome = (event: MouseEvent) => {
      if (event.target instanceof Element && event.target.closest('button[aria-label="Trang chủ"],button[aria-label="Mở trang chủ"]')) {
        opener.current = null;
        if (selected) closeDetails();
        toTop();
      }
    };
    document.addEventListener('click', goHome);
    const back = () => setSelected(undefined);
    window.addEventListener('popstate', back);
    window.addEventListener('keydown', key);
    return () => {
      document.removeEventListener('click', goHome);
      window.removeEventListener('popstate', back);
      window.removeEventListener('keydown', key);
    };
  }, [selected, toTop, paused]);
  React.useLayoutEffect(() => {
    setSelected(undefined);
    if (feed.current) feed.current.scrollTop = 0;
  }, [query]);
  React.useEffect(() => {
    if (section) setSelected(undefined);
  }, [section?.path]);
  const packages = Array.isArray(catalog.data) ? catalog.data : [];
  const apps: Product[] = promos.filter(item => !utilities.has(item.id)).map(listing);
  const shortcuts = actions?.has('work') || query.trim() ? [...tools, work] : tools;
  const localErp = !actions?.has('openviet_erp') && actions?.has('erp_core') &&
    installed.some(app => app.id === 'erp_core' && displayBrand(app.label) === productById.get('openviet_erp')?.title);
  for (const app of installed) {
    if ((erpAccess && isErpApp(app.id)) || (localErp && app.id === 'erp_core')) continue;
    if (actions?.has(app.id) && ![...apps, ...shortcuts].some(item => item.id === app.id)) {
      apps.push({ id: app.id, title: displayBrand(app.label), description: app.description || 'Ứng dụng của tổ chức' });
    }
  }
  for (const item of packages) {
    if (erpAccess && isErpApp(item.app_id)) continue;
    if (![...apps, ...shortcuts].some(app => app.id === item.app_id)) apps.push({ id: item.app_id, title: displayBrand(item.title), description: item.description?.replace(/ · [a-f0-9]{64}$/i, '') || item.publisher_id });
  }
  const needle = normalizeSearchText(query.trim());
  const matches = (item: Product) => {
    const features = productById.get(item.id)?.features.flat().join(' ') ?? '';
    return normalizeSearchText([item.title, item.description, features].join(' ')).includes(needle);
  };
  const results = needle ? apps.filter(matches) : apps, matchingTools = needle ? shortcuts.filter(matches) : shortcuts;
  const {catalog:companyCatalog,settings}=erpAccess??{};
  const company=companyCatalog?.company;
  const ready=!!company && company.code===settings?.company && !erpAccess?.error;
  const catalogModules=erpModules.filter(entry=>!needle ||
    normalizeSearchText(['OpenViệt ERP',entry.title,entry.category,entry.detail,entry.id].join(' ')).includes(needle));
  const modules=catalogModules.map(entry=>{
    const status=!ready?undefined:!companyCatalog.installed.includes(entry.id)?'Chưa cài'
      : !settings.enabled.includes(entry.id)?'Đã tắt':settings.pins.includes(entry.id)?'Đã ghim':undefined;
    return {...moduleListing(entry),status};
  });
  const myModules=ready ? [...new Set([...settings.pins,...settings.enabled])].flatMap(id=>{
    const item=modules.find(row=>row.module===id);
    return item && settings.enabled.includes(id) ? [item] : [];
  }) : [];
  const active = selected?.id === 'website' ? undefined : packages.find(item => item.app_id === selected?.id);
  const spatial=React.useContext(SpatialTools);
  const launches = new Map(actions);
  if (actions) {
    if (adminToken) launches.set('website', () => navigate('/', {homeView: '/website'}));
    else launches.delete('website');
    if (localErp) launches.set('openviet_erp', actions.get('erp_core')!);
    if (actions.has('work')) launches.set('framework', actions.get('work')!);
    if (!spatial && !actions.has('openviet_flycam') && actions.has('cloud')) launches.set('openviet_flycam', actions.get('cloud')!);
  } else {
    for (const {id} of [...apps, ...shortcuts]) {
      if (id === 'website' && portalOnly) continue;
      if (!(spatial && spatialTools.some(tool=>tool.id===id)) && isServiceApp(id) && (!isWorkspaceService(id) || id==='openviet_cad') && !packages.some(item => item.app_id === id)) continue;
      const target = !spatial && id === 'openviet_flycam' ? 'cloud' : id;
      const next = target === 'website' ? '/website'
        : target === 'framework' || target === 'work' ? FRAMEWORK_PAGES.work
        : target === 'cloud' || target === 'assistant' ? FRAMEWORK_PAGES[target]
        : '/app?app=' + encodeURIComponent(target);
      launches.set(id, () => (request ?? navigate)(next));
    }
  }
  for (const id of launches.keys()) {
    if (isWorkspaceFrontendDisabled(id) && !((localErp || hostedErp) && id === 'openviet_erp')) launches.delete(id);
  }

  if(erpAccess && ready) {
    for(const entry of erpModules)if(settings.enabled.includes(entry.id))
      launches.set('erp:'+entry.id,()=>navigate(moduleUrl(entry.id)));
  }
  const openSelected = selected?.module
    ? (!actions && hostedErp ? ()=> (request??navigate)(moduleUrl(selected.module!))
      : launches.get('erp:'+selected.module) ?? (!hostedErp?launches.get(selected.id):undefined))
    : selected && launches.get(selected.id);
  const chooseModule=(entry:ErpEntry)=>setSelected(moduleListing(entry));
  return <StoreDirectoryContext.Provider value={{...directory,select,myModules,hostedModules:!!erpAccess}}>
    {actions && section?.path !== '/website' && (!selected || (section && !mine)) && <HomeNav admin={!!adminToken} />}
    <section className="ovf-store" hidden={!!section && !mine} data-animated={!reduced} data-motion={running && !selected} aria-label="Trang chủ Framework">
    <div ref={feed} className="ovf-store-feed" data-covered={!!selected} inert={!!selected}>
      <h1 className="ovf-store-heading" tabIndex={-1}>OpenViệt</h1>
      {!needle && <div className="ovf-store-content">
        <Highlights running={running && !selected} reduced={reduced} control={control} select={explore} />
      </div>}
      <StoreEcosystem modules={modules} search={needle} apps={results} tools={matchingTools} launches={launches} select={select}
        viewControls={mine && <DirectoryTools query={query} onQuery={setQuery} list={list} onList={setList} hideSearch />}
        loading={catalog.loading} retry={catalog.error ? catalog.refresh : undefined}
        onMine={actions ? show => navigate('/', {homeView: show ? '/apps' : undefined}) : undefined}>
        {mine && <StoreSection inline />}
      </StoreEcosystem>
      {!needle && <StoreDiscovery releases={packages} running={running && !selected} onTop={toTop}
        explore={explore} />}
    </div>
    {selected && <StoreDetails localFile={!!selected && (actions ? localTools?.some(t=>t.id===selected.id) : !!spatial)} erpAccess={erpAccess} onModule={chooseModule} key={selected.module??selected.id} item={selected} onRelated={related} release={active} loading={catalog.loading} unavailable={!!catalog.error}
      Icon={icons[selected.id] ?? IconApps} adminToken={adminToken} signedIn={!!actions}
      onBack={closeDetails} running={running} control={control}
      onLaunch={openSelected ? () => { setSelected(undefined); openSelected(); } : undefined} />}
  </section>
  {!mine && <StoreSection />}
  </StoreDirectoryContext.Provider>;
}

export function PublicStore({ brandName, signedIn, paused, needsOrganization, portalOnly }: { brandName: string; signedIn: boolean; paused?: boolean; needsOrganization?: boolean; portalOnly?: boolean }) {
  const appearance = useAppearance();
  const section = React.useContext(StoreSectionContext);
  const request = (next: string) => {
    if (!signedIn) return openStoreTool(next === '/' ? '/login' : '/login?next=' + encodeURIComponent(next));
    if (portalOnly && next !== '/account') return openStoreTool('/portal');
    if (needsOrganization) return openStoreTool(pendingDestination(next, true));
    if (next.startsWith('/app?')) navigate(next);
    else openStoreTool(next);
  };
  const [query, setQuery] = useState('');
  return <div className="ovf-public-store" data-theme={appearance?.theme}>
    <header>
      <div><ProductMark /><BrandName name={brandName} /></div>
      <StoreSearch query={query} onChange={setQuery} />
      <div className="ovf-store-account">
      {portalOnly && <button type="button" className="ovf-store-organization" aria-label="Cổng cá nhân" onClick={() => request('/portal')}>
        <IconUserGroup /><span>Cổng cá nhân</span>
      </button>}
      {needsOrganization && <button type="button" className="ovf-store-organization" aria-label="Chọn tổ chức" title="Tạo hoặc tham gia tổ chức" onClick={() => request('/setup')}>
        <IconUserGroup /><span>Chọn tổ chức</span>
      </button>}
      <ThemeButton />
      <button type="button" aria-label={signedIn ? 'Tài khoản của tôi' : 'Đăng nhập'} onClick={() => request(signedIn ? '/account' : '/')}>
        <AccountPhoto><IconUser /></AccountPhoto><span>{signedIn ? 'Tài khoản' : 'Đăng nhập'}</span>
      </button></div>
    </header>
    <nav aria-label="Điều hướng chính">
      <button type="button" aria-label="Trang chủ" aria-current={section ? undefined : 'page'} onClick={() => section ? navigate('/') : setQuery('')}><i className="ovf-fluent-home" aria-hidden="true" /></button>
      <button type="button" onClick={() => { if (section) navigate('/'); setQuery(''); document.querySelector<HTMLInputElement>('.ovf-store-search input')?.focus(); }}><IconApps />Ứng dụng</button>
      <button type="button" onClick={() => request('/apps')}><IconBook />Thư viện</button>
    </nav>
    <main><Store query={query} setQuery={setQuery} request={request} paused={paused} portalOnly={portalOnly} /></main>
  </div>;
}
