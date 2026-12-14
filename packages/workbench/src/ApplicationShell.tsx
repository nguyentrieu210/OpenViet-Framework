import { InlineAccount } from './identity/InlineAccount';
import { InlineLogin } from './identity/InlineLogin';
import { AppearanceProvider, StoreDialog, useAppearance } from './components/Appearance';
import { productById, websiteProduct } from './components/StoreProducts';
import { PublicStore, StoreDirectoryContext, StoreSectionContext } from './components/Store';
import { StoreCardBody } from './components/StoreEcosystem';
import { AppTile, DirectoryTools } from './components/AppDirectory';
import { ProductMark, BrandName, displayBrand } from './components/ProductMark';
import { EcosystemWorkItems } from './EcosystemWorkItems';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ServiceApps } from './ServiceApps';
import {
  IconApps, IconEmail, IconGoogle, IconUser, IconSafe, IconPublic, IconCloud, IconRobot, IconList,
  IconRefresh, IconNotification, IconArrowRight,
} from '@arco-design/web-react/icon';
import { AssistantSession } from './components/AssistantPanel';
import { WorkbenchApp, type WorkbenchAppProps } from './WorkbenchApp';
import { IdentityProvider, useIdentity } from './identity/IdentityContext';
import { FRAMEWORK_PAGES, frameworkPage, STORE_SECTIONS, loginDestination, navigate, openStoreTool, openWorkspaceAccount, pendingDestination, safeIdentityUrl, safeReturnTo, useLocation } from './identity/navigation';
import { rememberInvitation } from './identity/organizations';
import { normalizeSearchText } from './registries';
import type { AppManifest, NotificationRecord } from './types';
import './application.css';
import { OrganizationAccount } from './OrganizationAccount';
import { AccountPhoto, AccountPhotoContext } from './identity/AccountPhoto';
import { useAccountProfile, OrganizationsContext, OrganizationSetup, InvitationAcceptance } from './OrganizationExperience';
import { WebsiteBuilder, PublicPage, PublicWebForm, ExternalApps, PortalDocuments, Marketplace, PublicBlog } from './WebsiteExperience';
import { useResource, type PublishedRoleWorkspace } from './websiteContent';

export type ApplicationShellProps = WorkbenchAppProps;

const PRIVATE_ROUTES = new Set([...Object.values(FRAMEWORK_PAGES), '/invite', '/apps', '/app', '/studio', '/account', '/portal', '/setup', '/website', '/marketplace', '/admin']);
const PAGE_TITLES: Record<string, string> = {
  '/': 'Trang chủ',
  '/ai': 'OpenViệt AI',
  '/work': 'Việc của tôi',
  '/cloud': 'OpenViệt Cloud',
  '/login': 'Đăng nhập',
  '/signup': 'Tạo tài khoản',
  '/forgot-password': 'Khôi phục mật khẩu',
  '/verify-email': 'Xác thực email',
  '/auth/callback': 'Đang xác thực',
  '/apps': 'Ứng dụng của bạn',
  '/account': 'Tài khoản của tôi',
  '/portal': 'Cổng cá nhân',
  '/website': 'Website & Portal',
  '/marketplace': 'Quản lý ứng dụng',
  '/admin': 'Quản trị hệ thống',
  '/setup': 'Tổ chức của bạn',
  '/invite': 'Tham gia tổ chức',
};

function Link({ href, children, onClick, ...props }: React.AnchorHTMLAttributes<HTMLAnchorElement> & { href: string }) {
  return <a {...props} href={href} onClick={(event) => {
    onClick?.(event);
    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || props.target) return;
    event.preventDefault();
    if (STORE_SECTIONS.has(href) || ['/setup','/invite','/account'].includes(href)) openStoreTool(href);
    else if (href === '/') navigate('/');
    else {
      const inDialog = !!event.currentTarget.closest('dialog.ovf-store-dialog');
      navigate(href, {replace: inDialog, storeDialog: inDialog && !href.startsWith('/app') && !!history.state?.storeDialog});
    }
  }}>{children}</a>;
}

function Brand({ name }: { name: string }) {
  return <Link href="/" className="ovf-entry-brand" aria-label={displayBrand(name) + ' — Trang chủ'}>
    <span className="ovf-entry-mark" aria-hidden="true"><ProductMark /></span>
    <span><BrandName name={name} /></span>
  </Link>;
}

function Busy({ label = 'Đang kết nối…' }: { label?: string }) {
  return <div className="ovf-entry-loading" role="status">
    <span className="ovf-entry-spinner" aria-hidden="true" />
    <p>{label}</p>
  </div>;
}

function Notice({ children, error = false }: { children: React.ReactNode; error?: boolean }) {
  return <div className={'ovf-entry-notice' + (error ? ' is-error' : '')} role={error ? 'alert' : 'status'}>
    {children}
  </div>;
}

function ProviderLink({ url, children, secondary = false, newTab = false }: {
  url: string | null | undefined; children: React.ReactNode; secondary?: boolean; newTab?: boolean;
}) {
  const safe = safeIdentityUrl(url);
  if (!safe) return null;
  return <a className={'ovf-entry-button' + (secondary ? ' is-secondary' : '')} href={safe}
    target={newTab ? '_blank' : undefined} rel={newTab ? 'noopener noreferrer' : undefined}>
    {children}<IconArrowRight aria-hidden="true" />
  </a>;
}

function PublicHeader({ brandName, pathname }: { brandName: string; pathname: string }) {
  const identity = useIdentity();
  const signedIn = identity.status === 'authenticated';
  const pending = identity.status === 'pending';
  return <header className="ovf-entry-header">
    <Brand name={brandName} />
    <nav aria-label="Điều hướng chính" className="ovf-entry-nav">
      {signedIn ? <>
        <Link href="/apps" aria-current={pathname === '/apps' ? 'page' : undefined}>Ứng dụng</Link>
        <Link href="/portal" aria-current={pathname === '/portal' ? 'page' : undefined}>Cổng cá nhân</Link>
        <Link href="/account" className="ovf-entry-avatar" aria-label="Tài khoản của tôi" aria-current={pathname === '/account' ? 'page' : undefined}>
          <AccountPhoto><IconUser aria-hidden="true" /></AccountPhoto>
        </Link>
      </> : pending ? <>
        <Link href="/setup" aria-current={pathname === '/setup' ? 'page' : undefined}>Quyền truy cập</Link>
        <Link href="/account" className="ovf-entry-avatar" aria-label="Tài khoản của tôi"><AccountPhoto><IconUser aria-hidden="true" /></AccountPhoto></Link>
      </> : <>
        <Link href="/login" aria-current={pathname === '/login' ? 'page' : undefined}>Đăng nhập</Link>
        <Link href="/signup" className="ovf-entry-button is-small is-secondary" aria-current={pathname === '/signup' ? 'page' : undefined}>Đăng ký</Link>
      </>}
    </nav>
  </header>;
}

function DeveloperLogin() {
  const identity = useIdentity();
  const [token, setToken] = useState('');
  if (identity.config?.allow_developer_login !== true) return null;
  return <details className="ovf-entry-developer">
    <summary>Đăng nhập phát triển</summary>
    <p>Dành cho môi trường phát triển được quản trị viên cho phép.</p>
    <form onSubmit={(event) => {
      event.preventDefault();
      void identity.applyDeveloperToken(token.trim().replace(/^Bearer\s+/i, ''));
    }}>
      <label htmlFor="ovf-dev-token">Mã truy cập phát triển</label>
      <textarea id="ovf-dev-token" value={token} onChange={(event) => setToken(event.target.value)}
        rows={4} required autoComplete="off" spellCheck={false} />
      <button className="ovf-entry-button is-secondary" type="submit" disabled={identity.busy || !token.trim()} data-testid="identity-token-submit">
        {identity.busy ? 'Đang xác minh…' : 'Xác minh và đăng nhập'}
      </button>
    </form>
  </details>;
}

function ServerSettings({ showError = false }: { showError?: boolean }) {
  const identity = useIdentity();
  const [serverUrl, setServerUrl] = useState(identity.serverUrl);
  const [attempted, setAttempted] = useState(false);
  useEffect(() => { setServerUrl(identity.serverUrl); }, [identity.serverUrl]);
  if (!identity.canConfigureServer) return null;
  return <details className="ovf-entry-developer ovf-entry-server">
    <summary>Máy chủ kết nối</summary>
    <p>Đổi máy chủ sẽ kết thúc phiên làm việc hiện tại. Nhập địa chỉ do quản trị viên cung cấp.</p>
    <form onSubmit={(event) => {
      event.preventDefault();
      setAttempted(true);
      void identity.configureServer(serverUrl.trim()).then((ok) => { if (ok) setAttempted(false); });
    }}>
      <label htmlFor="ovf-server-url">Địa chỉ máy chủ</label>
      <input id="ovf-server-url" type="url" value={serverUrl}
        onChange={(event) => { setServerUrl(event.target.value); setAttempted(false); }}
        placeholder="https://api.example.com" autoComplete="url" spellCheck={false} required />
      {showError && attempted && identity.error && <Notice error>{identity.error}</Notice>}
      <button type="submit" className="ovf-entry-button is-secondary" disabled={identity.busy || !serverUrl.trim()}>
        {identity.busy ? 'Đang kiểm tra…' : 'Kiểm tra và kết nối'}
      </button>
    </form>
  </details>;
}

function AuthPage({ pathname, search }: { pathname: string; search: string }) {
  const identity = useIdentity();
  const [email, setEmail] = useState('');
  const returnTo = safeReturnTo(new URLSearchParams(search).get('next'));
  const withNext = (path: string) => path + '?next=' + encodeURIComponent(returnTo);
  const provider = displayBrand(identity.config?.provider_name?.trim() || 'OpenViet ID');
  const inline = !!document.querySelector('meta[name="openviet-login"][content="inline"]');
  const ready = identity.config?.oidc_pkce_enabled === true;
  const registration = safeIdentityUrl(identity.config?.registration_url);
  const reset = safeIdentityUrl(identity.config?.password_reset_url);
  const account = safeIdentityUrl(identity.config?.account_url);
  const isLoading = identity.status === 'loading';
  const appearance = useAppearance();
  const params = new URL(returnTo, location.origin).searchParams;
  const product = productById.get(params.get('app') || params.get('panel') || '');
  const dismiss = () => {
    identity.clearError();
    if (history.state?.storeDialog) history.back();
    else navigate('/', { replace: true });
  };
  if (inline && pathname !== '/login') {
    return <StoreDialog key={pathname} label="ovf-auth-title" theme={appearance?.theme} onDismiss={dismiss} className="ovf-sign-in">
      <section className="ovf-entry-auth-card">
        <div className="ovf-dialog-brand"><ProductMark /><BrandName name="OpenViệt" /></div>
        <InlineAccount key={search} path={pathname} returnTo={returnTo} />
      </section>
    </StoreDialog>;
  }
  let title = 'Đăng nhập';
  let subtitle = product ? 'Đăng nhập để mở ' + product.title + '.' : 'Dùng tài khoản OpenViệt ID để truy cập ứng dụng của bạn.';
  if (pathname === '/signup') {
    title = 'Tạo tài khoản';
    subtitle = 'Bắt đầu với một tài khoản dùng chung cho các ứng dụng OpenViệt.';
  } else if (pathname === '/forgot-password') {
    title = 'Quên mật khẩu?';
    subtitle = 'Khôi phục quyền truy cập bằng email đã dùng để đăng ký.';
  } else if (pathname === '/verify-email') {
    title = 'Kiểm tra email của bạn';
    subtitle = 'Mở thư xác thực và làm theo hướng dẫn để hoàn tất đăng ký.';
  }

  return <StoreDialog label="ovf-auth-title" theme={appearance?.theme} onDismiss={dismiss} className="ovf-sign-in">
    <section className="ovf-entry-auth-card">
      <div className="ovf-dialog-brand"><ProductMark /><BrandName name="OpenViệt" /></div>
      <h1 id="ovf-auth-title" data-initial-focus tabIndex={-1}>{title}</h1>
      <p className="ovf-entry-subtitle">{subtitle}</p>
      {identity.error && <Notice error>{identity.error}</Notice>}
      {isLoading ? <Busy label="Đang kiểm tra dịch vụ tài khoản…" /> : <>
        {pathname === '/login' && <>
          {ready && inline ? <InlineLogin key={returnTo} returnTo={returnTo} /> : ready ? <form className="ovf-entry-auth-form" onSubmit={(event) => {
            event.preventDefault();
            void identity.signIn({ loginHint: email.trim() || undefined, returnTo });
          }}>
            <label htmlFor="ovf-login-email">Email <span>(không bắt buộc)</span></label>
            <div className="ovf-email-input"><IconEmail aria-hidden="true" /><input id="ovf-login-email" type="email" autoComplete="username" placeholder="ban@congty.vn"
              value={email} onChange={(event) => setEmail(event.target.value)} maxLength={254} /></div>
            <button type="submit" className="ovf-entry-button" disabled={identity.busy}>
              {identity.busy ? 'Đang chuyển đến đăng nhập…' : 'Tiếp tục đăng nhập'}<IconArrowRight aria-hidden="true" />
            </button>
            {identity.config?.google_provider_id && <button type="button" className="ovf-entry-button is-secondary" disabled={identity.busy} onClick={() => void identity.signIn({ returnTo, provider: 'google' })}><IconGoogle aria-hidden="true" />Tiếp tục với Google</button>}

          </form> : <div className="ovf-entry-service-state">
            <IconSafe aria-hidden="true" />
            <h2>Dịch vụ đăng nhập chưa sẵn sàng</h2>
            <p>Quản trị viên cần kết nối dịch vụ tài khoản cho hệ thống này.</p>
            <button type="button" className="ovf-entry-button is-secondary" onClick={identity.retry} disabled={identity.busy}><IconRefresh aria-hidden="true" /> Kiểm tra lại</button>
          </div>}
          <div className="ovf-entry-auth-links">
            <Link href={withNext('/forgot-password')}>Quên mật khẩu?</Link>
            <Link href={withNext('/signup')}>Tạo tài khoản mới</Link>
          </div>
          <DeveloperLogin />
          <ServerSettings />
        </>}
        {pathname === '/signup' && <>
          {registration ? <>
            <div className="ovf-entry-auth-step"><span>1</span><div><strong>Tạo tài khoản tại {provider}</strong><p>Dùng email của bạn và hoàn tất xác thực email theo hướng dẫn.</p></div></div>
            <div className="ovf-entry-auth-step"><span>2</span><div><strong>Nhận quyền vào tổ chức</strong><p>Quản trị viên cấp không gian làm việc và vai trò phù hợp cho tài khoản mới.</p></div></div>
            <ProviderLink url={registration}>Tạo tài khoản với {provider}</ProviderLink>
            <p className="ovf-entry-caption">Việc đăng ký chưa cấp quyền truy cập dữ liệu của tổ chức.</p>
            <Link className="ovf-entry-text-link" href={withNext('/verify-email')}>Đã đăng ký và đang chờ email?</Link>
          </> : <Notice>Đăng ký trực tuyến chưa được mở. Hãy liên hệ quản trị viên của tổ chức để được tạo hoặc mời tài khoản.</Notice>}
          <p className="ovf-entry-auth-bottom">Đã có tài khoản? <Link href={withNext('/login')}>Đăng nhập</Link></p>
        </>}
        {pathname === '/forgot-password' && <>
          {reset ? <>
            <p className="ovf-entry-body-copy">Nhập email ở trang khôi phục của {provider}. Dịch vụ tài khoản sẽ hướng dẫn bạn đặt lại mật khẩu.</p>
            <ProviderLink url={reset}>Mở trang khôi phục mật khẩu</ProviderLink>
          </> : <Notice>Khôi phục mật khẩu trực tuyến chưa được cấu hình. Hãy liên hệ quản trị viên hoặc dịch vụ tài khoản của tổ chức.</Notice>}
          <p className="ovf-entry-auth-bottom"><Link href={withNext('/login')}>Quay lại đăng nhập</Link></p>
        </>}
        {pathname === '/verify-email' && <>
          <div className="ovf-entry-email-mark" aria-hidden="true">@</div>
          <p className="ovf-entry-body-copy">Nếu vừa đăng ký, hãy kiểm tra hộp thư và mục thư rác. Link trong email do {provider} gửi sẽ xác thực tài khoản của bạn.</p>
          <Link className="ovf-entry-button" href={withNext('/login')}>Tôi đã xác thực, đăng nhập<IconArrowRight aria-hidden="true" /></Link>
          {account && <ProviderLink url={account} secondary newTab>Mở trang tài khoản</ProviderLink>}
          <p className="ovf-entry-caption">Nếu chưa nhận được thư, sử dụng hướng dẫn gửi lại tại dịch vụ tài khoản hoặc liên hệ quản trị viên.</p>
        </>}
      </>}
    </section>
    {pathname === '/login' && ready && <div className="ovf-dialog-note"><IconSafe />Xác thực qua {provider}</div>}
  </StoreDialog>;
}

function PendingAccess() {
  const identity = useIdentity();
  return <section className="ovf-entry-status-page">
    <span className="ovf-entry-status-icon"><IconSafe aria-hidden="true" /></span>
    <p className="ovf-entry-eyebrow">TÀI KHOẢN ĐÃ ĐƯỢC XÁC THỰC</p>
    <h1 tabIndex={-1}>Chờ cấp quyền truy cập</h1>
    <p className="ovf-entry-subtitle">Tài khoản của bạn chưa được gắn với không gian tổ chức hoặc vai trò làm việc.</p>
    <div className="ovf-entry-pending-help">
      <h2>Bước tiếp theo</h2>
      <p>Gửi email tài khoản của bạn cho quản trị viên tổ chức để được cấp quyền. Khi hoàn tất, đăng nhập lại để nhận quyền mới.</p>
      <p>Bạn vẫn có thể quản lý thông tin tài khoản tại dịch vụ tài khoản.</p>
    </div>
    <div className="ovf-entry-actions">
      {identity.config?.oidc_pkce_enabled && <button type="button" className="ovf-entry-button" onClick={() => document.querySelector('meta[name="openviet-login"][content="inline"]') ? void identity.signOut() : void identity.signIn({ returnTo: '/' })} disabled={identity.busy}>Đăng nhập lại<IconArrowRight aria-hidden="true" /></button>}
      <button type="button" className="ovf-entry-button is-secondary" onClick={identity.retry} disabled={identity.busy}><IconRefresh aria-hidden="true" /> Kiểm tra quyền truy cập</button>
      <Link href="/account" className="ovf-entry-text-link">Xem tài khoản</Link>
    </div>
    <button type="button" className="ovf-entry-text-button" onClick={() => void identity.signOut()} disabled={identity.busy}>Đăng xuất</button>
  </section>;
}

function HomeToolDialog({path, children}: {path:string; children:React.ReactNode}) {
  const appearance = useAppearance();
  return <StoreDialog label="ovf-tool-title" className="ovf-home-tool"
    theme={appearance?.theme} onDismiss={() => {
      if (history.state?.storeDialog) history.back();
      else navigate('/', {replace:true});
    }}>
    <div className="ovf-tool-content" data-tool={path}>
      <Link href="/" className="ovf-dialog-brand" aria-label="OpenViệt Framework — Trang chủ" data-initial-focus><ProductMark /><BrandName name="OpenViệt Framework" /></Link>
      <span id="ovf-tool-title" hidden>{PAGE_TITLES[path] || 'OpenViệt Framework'}</span>
      {children}
    </div>
  </StoreDialog>;
}

function MyAppTile({ list, ...props }: React.ComponentProps<typeof AppTile> & { list: boolean }) {
  const directory=React.useContext(StoreDirectoryContext);
  if (list || !directory) return <AppTile {...props} />;
  const { id, title, summary } = props;
  return <div className="eco-card" data-tone={id}>
    <button type="button" className="eco-preview" aria-label={'Chi tiết '+title} onClick={()=>directory.select({id,title,description:summary})}>
      <StoreCardBody item={{id,title,description:summary}}/>
    </button>
    <AppTile {...props} actionOnly />
  </div>;
}

function MyApps() {
  const identity = useIdentity();
  const [apps, setApps] = useState<AppManifest[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const {query, setQuery, list: listView, setList: setListView, inline} = React.useContext(StoreDirectoryContext)!;
  const [reload, setReload] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError('');
    void fetch('/api/apps', { signal: controller.signal, headers: { Authorization: 'Bearer ' + identity.token } })
      .then(async (response) => {
        if (!response.ok) throw new Error('Không tải được danh mục ứng dụng. Vui lòng thử lại.');
        const body: unknown = await response.json();
        if (!Array.isArray(body) || body.some((app) => !app || typeof app.id !== 'string' || typeof app.label !== 'string' || !Array.isArray(app.doctypes))) {
          throw new Error('Danh mục ứng dụng chưa hợp lệ. Vui lòng liên hệ quản trị viên.');
        }
        return body as AppManifest[];
      }).then((items) => { if (!controller.signal.aborted) setApps(items); })
      .catch((reason) => { if (!controller.signal.aborted) setError(reason instanceof Error ? reason.message : 'Không tải được ứng dụng.'); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [identity.token, reload]);
  const needle = normalizeSearchText(query);
  const filtered = identity.principal?.can_access_workbench === false ? [] : apps.filter(app => normalizeSearchText(app.label + ' ' + app.id).includes(needle));
  const builtins = [
    {id:'work', title:'Việc của tôi', label:'Mở không gian làm việc', description:'Phiếu cần xử lý và việc đã gửi', href:FRAMEWORK_PAGES.work, icon:<IconList />},
    {id:'cloud', title:'OpenViệt Cloud', description:'Tệp và thư mục dùng chung', href:FRAMEWORK_PAGES.cloud, icon:<IconCloud />},
    {id:'assistant', title:'OpenViệt AI', description:'Trợ lý ứng dụng và dữ liệu', href:FRAMEWORK_PAGES.assistant, icon:<IconRobot />},
    ...((identity.principal?.roles.includes('admin') || identity.principal?.capability_roles?.includes('admin'))
      ? [{id:websiteProduct.id, title:websiteProduct.title, description:websiteProduct.caption, href:'/website', icon:<IconPublic />, label:'Mở Website & Portal'}] : []),
  ].filter(item => identity.principal?.can_access_workbench !== false && !apps.some(app => app.id === item.id) &&
    normalizeSearchText(item.title + ' ' + item.description).includes(needle));
  return <div className="ovf-entry-dashboard ovf-my-apps" data-display={listView ? 'list' : 'grid'}>
    {inline ? <h3 className="visually-hidden">Ứng dụng của bạn</h3> : <section className="ovf-entry-page-heading">
      <h1 tabIndex={-1}>Ứng dụng của bạn</h1>
      <DirectoryTools query={query} onQuery={setQuery} list={listView} onList={setListView} hideSearch />
    </section>}
    {identity.principal?.can_access_workbench !== false && identity.principal &&
      <SharedWorkspaces key={identity.principal.tenant_id + ':' + identity.principal.user_id} token={identity.token} />}
    <section className="ovf-entry-app-section" aria-labelledby="ovf-apps-title">
      <h2 id="ovf-apps-title" className="visually-hidden">Danh mục ứng dụng</h2>
      {loading ? <Busy label="Đang tải ứng dụng…" /> : error ? <Notice error><p>{error}</p><button type="button" className="ovf-entry-text-button" onClick={() => setReload((value) => value + 1)}>Thử lại</button></Notice> :
        filtered.length || builtins.length ? <div className={listView ? 'ov-directory' : 'eco-grid'} data-list={listView}>
          {builtins.map(item => <MyAppTile list={listView} key={item.id} {...item} summary={item.description} onOpen={() => item.href === '/website' ? navigate('/', {homeView:'/website'}) : navigate(item.href)} />)}
          {filtered.map(app => {
          const href = '/app?app=' + encodeURIComponent(app.id);
          return <MyAppTile list={listView} key={app.id} id={app.id} href={href} title={app.label}
            label={'Mở ' + app.label} icon={<IconApps />} onOpen={() => navigate(href, {replace:true})}
            summary={app.description || 'Mở danh mục và dữ liệu của ứng dụng.'}
            detail={app.doctypes.filter(doc => !doc.is_child).length + ' danh mục'} />;
        })}</div> :
          <div className="ovf-entry-empty"><IconApps aria-hidden="true" /><h3>{query ? 'Không có kết quả trong danh mục này' : 'Chưa có ứng dụng'}</h3><p>{query ? 'Thử tìm bằng tên khác hoặc xóa nội dung tìm kiếm.' : 'Quản trị viên cần đăng ký ứng dụng để bắt đầu.'}</p>{query && <button className="ovf-entry-text-button" type="button" onClick={() => setQuery('')}>Xóa tìm kiếm</button>}</div>}
    </section>
    {identity.principal?.can_access_workbench !== false && <ServiceApps key={identity.principal?.tenant_id} token={identity.token} query={needle} />}
    <ExternalApps query={needle} />

  </div>;
}

function SharedWorkspaces({ token }: { token: string }) {
  const workspaces = useResource<PublishedRoleWorkspace[]>('/api/member-content/role_workspace', token);
  if (workspaces.error) return <Notice error>{workspaces.error}</Notice>;
  if (!workspaces.data?.length) return null;
  return <section className="ovf-entry-app-section" aria-labelledby="ovf-shared-workspaces-title">
    <h2 id="ovf-shared-workspaces-title">Không gian theo vai trò</h2>
    <div className="ovf-entry-app-grid">{workspaces.data.map(workspace => <article className="ovf-entry-app-card" key={workspace.key}>
      <h3>{workspace.payload.title}</h3>
      {workspace.payload.description && <p>{workspace.payload.description}</p>}
      <ol>{workspace.payload.shortcuts.map(({ app, doctype, label }) => <li key={`${app}/${doctype}`}>
        <Link className="ovf-entry-text-link" href={'/app?' + new URLSearchParams({ app, doctype })}>{label}</Link>
      </li>)}</ol>
    </article>)}</div>
  </section>;
}

const ROLE_LABELS: Record<string, string> = { admin: 'Quản trị viên', editor: 'Biên tập', approver: 'Phê duyệt', viewer: 'Xem dữ liệu' };

function Account() {
  const identity = useIdentity();
  const accountUrl = safeIdentityUrl(identity.config?.account_url);
  const provider = displayBrand(identity.config?.provider_name?.trim() || 'OpenViet ID');
  return <div className="ovf-entry-dashboard ovf-entry-account-page">
    <section className="ovf-entry-page-heading"><div><p className="ovf-entry-eyebrow">TÀI KHOẢN</p><h1 tabIndex={-1}>Tài khoản của tôi</h1><p>Thông tin phiên làm việc và quyền truy cập hiện tại.</p></div></section>
    <div className="ovf-entry-account-grid">
      <section className="ovf-entry-account-card">
        <div className="ovf-entry-profile"><span><AccountPhoto><IconUser aria-hidden="true" /></AccountPhoto></span><div><h2>{identity.principal?.user_id || 'Tài khoản đã xác thực'}</h2><p>{identity.status === 'pending' ? 'Đang chờ cấp quyền vào tổ chức' : 'Đã đăng nhập'}</p></div></div>
        {identity.principal ? <dl className="ovf-entry-account-details">
          <div><dt>Mã tài khoản</dt><dd>{identity.principal.user_id}</dd></div>
          <div><dt>Không gian tổ chức</dt><dd><code>{identity.principal.tenant_id}</code></dd></div>
          <div><dt>Vai trò</dt><dd className="ovf-entry-role-list">{identity.principal.roles.map((role) => <span key={role}>{ROLE_LABELS[role] || role}</span>)}</dd></div>
        </dl> : <Notice>Quản trị viên sẽ gắn tài khoản với không gian tổ chức và vai trò phù hợp.</Notice>}
      </section>
      <section className="ovf-entry-account-card">
        <span className="ovf-entry-small-icon"><IconSafe aria-hidden="true" /></span><h2>Thông tin và bảo mật</h2>
        <p>Quản lý hồ sơ, mật khẩu và các phương thức xác thực tại {provider}.</p>
        {accountUrl ? <ProviderLink url={accountUrl} secondary newTab>Quản lý tài khoản</ProviderLink> :
          <p className="ovf-entry-caption">Trang quản lý tài khoản chưa được kết nối. Hãy liên hệ quản trị viên khi cần cập nhật thông tin.</p>}
        <ServerSettings showError />
        <div className="ovf-entry-account-signout"><h3>Kết thúc phiên làm việc</h3><p>Đăng xuất tài khoản khỏi ứng dụng trên trình duyệt này.</p><button type="button" className="ovf-entry-button is-secondary" onClick={() => void identity.signOut()} disabled={identity.busy}>Đăng xuất</button></div>
      </section>
    </div>
  </div>;
}

type WorkAssignment = {
  id: string;
  app: string;
  doctype: string;
  document_id: string;
  body: string;
};

function WorkInbox() {
  const identity = useIdentity();
  const [items, setItems] = useState<WorkAssignment[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [reload, setReload] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    setItems([]);
    setLoading(true);
    setError(false);
    void fetch('/api/work-inbox', {
      signal: controller.signal,
      headers: { Authorization: 'Bearer ' + identity.token },
    }).then(async (response) => {
      if (!response.ok) throw new Error('work inbox request failed');
      const assignments: WorkAssignment[] = await response.json();
      if (!controller.signal.aborted) setItems(assignments);
    }).catch(() => {
      if (!controller.signal.aborted) setError(true);
    }).finally(() => {
      if (!controller.signal.aborted) setLoading(false);
    });
    return () => controller.abort();
  }, [identity.token, reload]);

  return <section className="ovf-entry-notification-section" aria-labelledby="ovf-work-inbox-title">
    <div className="ovf-entry-section-heading">
      <h2 id="ovf-work-inbox-title"><IconList aria-hidden/>Hộp việc</h2>
      <button type="button" className="ovf-entry-text-button" disabled={loading} title="Làm mới hộp việc" aria-label="Làm mới hộp việc" onClick={() => setReload((value) => value + 1)}>
        <IconRefresh aria-hidden="true" />
      </button>
    </div>
    {loading && <Busy label="Đang tải việc được giao…" />}
    {error && <Notice error>Chưa tải được việc được giao. Vui lòng thử lại.</Notice>}
    {!loading && !error && items.length === 0 && <p>Chưa có việc được giao gần đây.</p>}
    {items.length > 0 && <ul className="ovf-entry-notification-list">{items.map((item) => {
      const query = new URLSearchParams({ app: item.app, doctype: item.doctype, record: item.document_id });
      return <li key={item.id}>
        <div><h3>{item.doctype}</h3><p>{item.body}</p></div>
        {identity.principal?.can_access_workbench !== false && <Link href={'/app?' + query} className="ovf-entry-text-link">Mở hồ sơ</Link>}
      </li>;
    })}</ul>}
  </section>;
}

function Portal() {
  const identity = useIdentity();
  const [notifications, setNotifications] = useState<NotificationRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [reload, setReload] = useState(0);
  const [saving, setSaving] = useState<string | null>(null);
  const [onlyUnread, setOnlyUnread] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError('');
    void fetch('/api/notifications?limit=50', { signal: controller.signal, headers: { Authorization: 'Bearer ' + identity.token } })
      .then(async (response) => {
        if (!response.ok) throw new Error('Không tải được thông báo. Vui lòng thử lại.');
        const data: unknown = await response.json();
        if (!Array.isArray(data)) throw new Error('Phản hồi thông báo chưa hợp lệ.');
        return data as NotificationRecord[];
      }).then((items) => { if (!controller.signal.aborted) setNotifications(items); })
      .catch((reason) => { if (!controller.signal.aborted) setError(reason instanceof Error ? reason.message : 'Không tải được thông báo.'); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [identity.token, reload]);
  const markRead = useCallback(async (id: string) => {
    setSaving(id);
    setError('');
    try {
      const response = await fetch('/api/notifications/' + encodeURIComponent(id) + '/read', { method: 'POST', headers: { Authorization: 'Bearer ' + identity.token } });
      if (!response.ok) throw new Error('Chưa thể đánh dấu thông báo đã đọc. Vui lòng thử lại.');
      setNotifications((items) => items.map((item) => item.id === id ? { ...item, is_read: true } : item));
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'Không cập nhật được thông báo.'); }
    finally { setSaving(null); }
  }, [identity.token]);
  const shown = onlyUnread ? notifications.filter((item) => !item.is_read) : notifications;
  return <div className="ovf-entry-dashboard ovf-personal">
    <section className="ovf-entry-page-heading"><div><h1 tabIndex={-1}>Cổng cá nhân</h1></div>{identity.principal?.can_access_workbench === false ? <Link href="/account" className="ovf-entry-button is-secondary">Tài khoản của tôi</Link> : null}</section>
    <div className="personal-tasks">
    <WorkInbox key={identity.principal?.tenant_id + ':' + identity.principal?.user_id} />
    {identity.principal?.can_access_workbench !== false && <EcosystemWorkItems
      key={'gis:' + identity.principal?.tenant_id + ':' + identity.principal?.user_id} token={identity.token} />}
    <PortalDocuments />
    </div>
    <section className="ovf-entry-notification-section" aria-labelledby="ovf-notification-title">
      <div className="ovf-entry-section-heading"><div><h2 id="ovf-notification-title" title="50 thông báo gần nhất"><IconNotification aria-hidden/>Thông báo của tôi</h2></div>
        <div className="ovf-entry-notification-actions"><label><input type="checkbox" checked={onlyUnread} onChange={(event) => setOnlyUnread(event.target.checked)} /> Chưa đọc</label><button type="button" className="ovf-entry-text-button" disabled={loading} aria-label="Làm mới" title="Làm mới thông báo" onClick={() => setReload((value) => value + 1)}><IconRefresh aria-hidden="true" /></button></div>
      </div>
      {error && <Notice error>{error}</Notice>}
      {loading ? <Busy label="Đang tải thông báo…" /> : !error && shown.length === 0 ? <div className="ovf-entry-empty"><h3>{onlyUnread ? 'Không có thông báo chưa đọc' : 'Bạn chưa có thông báo'}</h3></div> :
        <ul className="ovf-entry-notification-list">{shown.map((item) => {
          const timestamp = new Date(item.created_at);
          return <li key={item.id} className={item.is_read ? '' : 'is-unread'}>
            <span className="ovf-entry-notification-dot" aria-label={item.is_read ? 'Đã đọc' : 'Chưa đọc'} />
            <div><h3>{item.title}</h3><p>{item.body}</p>{!Number.isNaN(timestamp.getTime()) && <time dateTime={item.created_at}>{new Intl.DateTimeFormat('vi-VN', { dateStyle: 'medium', timeStyle: 'short' }).format(timestamp)}</time>}</div>
            {!item.is_read && <button type="button" className="ovf-entry-text-button" disabled={saving !== null} onClick={() => void markRead(item.id)}>{saving === item.id ? 'Đang lưu…' : 'Đánh dấu đã đọc'}</button>}
          </li>;
        })}</ul>}
    </section>
  </div>;
}

function ApplicationExperience(props: WorkbenchAppProps) {
  const brandName = props.brandName || 'OpenViet';
  const identity = useIdentity();
  const { pathname, search, homeView, workspaceAccount } = useLocation();
  const returnTo = safeReturnTo(pathname + search);
  const workbenchQuery = pathname === '/app' ? new URLSearchParams(returnTo.split('?', 2)[1]) : null;
  const privateRoute = PRIVATE_ROUTES.has(pathname);
  const isAdmin = Boolean(identity.principal?.roles.includes('admin') || identity.principal?.capability_roles?.includes('admin'));
  const canAccessWorkbench = identity.principal?.can_access_workbench !== false;
  const publicMatch = pathname.match(/^\/(site|forms)\/([0-9a-f-]{36})\/([a-z0-9][a-z0-9_-]{0,79})$/i);
  const blogMatch = pathname.match(/^\/blog\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})(?:\/([a-z0-9][a-z0-9_-]{0,79}))?$/i);
  const utility = frameworkPage(returnTo);
  const requestedWorkbench = !!utility || pathname === '/app' || pathname === '/studio' || pathname === '/admin';
  const storefront = pathname === '/';
  const legacyHome = pathname === '/catalog' || (pathname === '/app' && returnTo === '/' && identity.status === 'authenticated' && canAccessWorkbench);
  const authScreen = ['/login', '/signup', '/forgot-password', '/verify-email'].includes(pathname);
  const signedIn = identity.status === 'authenticated' || identity.status === 'pending';
  const organizationScreen = signedIn && (pathname === '/invite' ||
    (!!identity.config?.organizations_enabled && (pathname === '/setup' || pathname === '/account')));
  const toolScreen = !organizationScreen && !authScreen && !storefront && !legacyHome && !blogMatch && !publicMatch &&
    (STORE_SECTIONS.has(pathname) || pathname === '/account' || pathname === '/setup' ||
      (requestedWorkbench && (identity.status !== 'authenticated' || !canAccessWorkbench || (!utility && pathname !== '/app' && !isAdmin))) ||
      (!privateRoute && pathname !== '/auth/callback') || (pathname === '/auth/callback' && !!identity.error));
  const sectionPath = identity.status === 'authenticated' ? (STORE_SECTIONS.has(pathname) ? pathname : canAccessWorkbench ? homeView || '' : '') : '';
  const section = sectionPath || (organizationScreen && identity.status === 'authenticated' &&
    STORE_SECTIONS.has(history.state?.previousSection) ? String(history.state.previousSection) : '');
  const overlay = authScreen || organizationScreen || (toolScreen && !sectionPath);
  const keepHome = overlay && (!!section || !!history.state?.fromHome) && identity.status === 'authenticated' && canAccessWorkbench;
  const showWorkbench = identity.status === 'authenticated' && canAccessWorkbench && !legacyHome &&
    (storefront || !!utility || !!section || keepHome || pathname === '/app' || (requestedWorkbench && isAdmin));
  const accountView = requestedWorkbench && showWorkbench && !overlay ? workspaceAccount : undefined;
  function openAccount(view: 'profile' | 'organizations') {
    if (requestedWorkbench) openWorkspaceAccount(view);
    else openStoreTool(view === 'organizations' ? '/account?section=organizations' : '/account');
  }
  const account = useAccountProfile(signedIn && !publicMatch && !blogMatch);
  const { profile } = account;
  const organization = profile?.organizations.find(org => org.tenant_id === identity.principal?.tenant_id);
  const principalKey = identity.status === 'authenticated' && identity.principal ? identity.principal.tenant_id + ':' + identity.principal.user_id : null;
  const workspace = workbenchQuery?.get('app') || '';
  const [openedWorkbench, setOpenedWorkbench] = useState<string | null>(null);
  function switchWorkspace(app = '', doc?: string, record?: string) {
    if (!app) {
      navigate('/');
      return;
    }
    const params = new URLSearchParams();
    params.set('app', app);
    if (doc) params.set('doctype', doc);
    if (record) params.set('record', record);
    navigate('/app?' + params);
  }
  const mainRef = useRef<HTMLElement>(null);

  // Retire old panel URLs without adding another browser history entry.
  useEffect(() => {
    if (utility && identity.status === 'authenticated' && canAccessWorkbench && (utility === 'assistant' || pathname + search !== returnTo))
      navigate(utility === 'assistant' ? '/' : returnTo, {replace:true});
  }, [utility, identity.status, canAccessWorkbench, pathname, search, returnTo]);

  // Old bookmarks and explicit post-login destinations use the same home controls.
  useEffect(() => {
    if (identity.status === 'authenticated' && canAccessWorkbench && STORE_SECTIONS.has(pathname)) {
      navigate('/', {replace:true, homeView: pathname});
    }
  }, [identity.status, canAccessWorkbench, pathname]);

  useEffect(() => { if (legacyHome) navigate('/', { replace: true }); }, [legacyHome]);
  useEffect(() => { if (pathname === '/invite') rememberInvitation(); }, [pathname]);

  useEffect(() => {
    if (!principalKey) setOpenedWorkbench(null);
    else if (showWorkbench) setOpenedWorkbench(principalKey);
  }, [showWorkbench, principalKey, workspace, search]);

  useEffect(() => {
    if (requestedWorkbench && identity.status === 'authenticated' && !canAccessWorkbench) {
      navigate('/portal', { replace: true });
    } else if (privateRoute && identity.status === 'anonymous') {
      navigate('/login?next=' + encodeURIComponent(returnTo), { replace: true });
    } else if (privateRoute && identity.status === 'pending' && pathname !== '/setup' && pathname !== '/account' && pathname !== '/invite') {
      const target = returnTo === '/' ? '/setup' : pendingDestination(returnTo, !!identity.config?.organizations_enabled);
      navigate(target, {replace:true, storeDialog:!!history.state?.storeDialog});

    } else if (pathname === '/login' && identity.status === 'authenticated') {
      navigate(loginDestination(new URLSearchParams(search).get('next'), canAccessWorkbench), { replace: true });
    }
  }, [identity.status, pathname, privateRoute, returnTo, search, requestedWorkbench, canAccessWorkbench, identity.config?.organizations_enabled]);

  useEffect(() => {
    if ((showWorkbench && !keepHome) || legacyHome) return;
    document.title = (PAGE_TITLES[pathname] || (blogMatch ? 'Bài viết và tin tức' : 'Không tìm thấy trang')) + ' | ' + displayBrand(brandName);
    window.scrollTo({ top: 0 });
    const frame = window.requestAnimationFrame(() => {
      // A user may already have tabbed into the form while authentication resolved.
      if (!mainRef.current?.contains(document.activeElement)) {
        mainRef.current?.querySelector<HTMLElement>('h1')?.focus({ preventScroll: true });
      }
    });
    return () => window.cancelAnimationFrame(frame);
  }, [pathname, brandName, showWorkbench, keepHome, legacyHome, identity.status]);

  function renderSection(path: string) {
    if (path === '/apps') return <MyApps />;
    if (path === '/portal') return <Portal />;
    if (!isAdmin || !canAccessWorkbench) return <section className="ovf-entry-status-page">
      <h1 tabIndex={-1}>Bạn chưa có quyền quản trị</h1>
      <Link href="/portal" className="ovf-entry-button">Về cổng cá nhân</Link>
    </section>;
    return path === '/website' ? <WebsiteBuilder /> : <Marketplace />;
  }

  let page: React.ReactNode;
  if (legacyHome) {
    page = <Busy label="Đang mở trang chủ…" />;
  } else if (privateRoute && (identity.status === 'loading' || identity.status === 'anonymous')) {
    page = <Busy label={identity.status === 'loading' ? 'Đang xác thực phiên làm việc…' : 'Đang chuyển đến đăng nhập…'} />;
  } else if (privateRoute && identity.status === 'error') {
    page = <section className="ovf-entry-status-page"><h1 tabIndex={-1}>Chưa thể kết nối</h1><Notice error>{identity.error || 'Không kiểm tra được phiên làm việc. Vui lòng thử lại.'}</Notice><button type="button" className="ovf-entry-button" onClick={identity.retry}>Thử lại</button><Link href="/login" className="ovf-entry-text-link">Về đăng nhập</Link></section>;
  } else if (privateRoute && identity.status === 'pending' && !['/account', '/setup', '/invite'].includes(pathname)) {
    page = <PendingAccess />;

  } else if (blogMatch) {
    page = <PublicBlog tenant={blogMatch[1]} slug={blogMatch[2]} />;
  } else if (publicMatch) {
    page = publicMatch[1] === 'site' ? <PublicPage tenant={publicMatch[2]} slug={publicMatch[3]} /> : <PublicWebForm tenant={publicMatch[2]} slug={publicMatch[3]} />;
  } else if (sectionPath) {
    page = renderSection(sectionPath);
  } else if (requestedWorkbench && !canAccessWorkbench) {
    page = <Busy label="Đang mở cổng khách hàng…" />;
  } else if (storefront) {
    page = null;
  } else if (authScreen) {
    page = <AuthPage pathname={pathname} search={search} />;
  } else if (pathname === '/auth/callback') {
    page = identity.error ? <section className="ovf-entry-status-page"><h1 tabIndex={-1}>Chưa thể đăng nhập</h1><Notice error>{identity.error}</Notice><Link href="/login" className="ovf-entry-button">Đăng nhập lại</Link></section> : <Busy label="Đang hoàn tất đăng nhập…" />;
  } else if (pathname === '/account' || accountView) {
    page = identity.config?.organizations_enabled
      ? <OrganizationAccount key={principalKey || 'pending'} initialView={accountView}><ServerSettings showError /></OrganizationAccount>
      : <Account />;
  } else if ((pathname === '/studio' || pathname === '/admin') && !isAdmin) {
    page = <section className="ovf-entry-status-page"><span className="ovf-entry-status-icon"><IconSafe aria-hidden="true" /></span><h1 tabIndex={-1}>Bạn chưa có quyền vào Studio</h1><p className="ovf-entry-subtitle">Developer Studio dành cho quản trị viên của tổ chức.</p><Link href="/apps" className="ovf-entry-button">Về ứng dụng<IconArrowRight aria-hidden="true" /></Link></section>;
  } else if (pathname === '/setup') {
    page = identity.config?.organizations_enabled ? <OrganizationSetup /> : <PendingAccess />;
  } else if (pathname === '/invite') {
    page = <InvitationAcceptance />;
  } else {
    page = <section className="ovf-entry-status-page"><p className="ovf-entry-eyebrow">404</p><h1 tabIndex={-1}>Không tìm thấy trang</h1><p className="ovf-entry-subtitle">Đường dẫn này không có trong ứng dụng.</p><Link href="/" className="ovf-entry-button">Về trang chủ<IconArrowRight aria-hidden="true" /></Link></section>;
  }

  return <AppearanceProvider prompt={storefront} account={account}
    token={signedIn && identity.config?.organizations_enabled ? identity.identityToken : ''}>
    <OrganizationsContext.Provider value={account}>
    <AccountPhotoContext.Provider value={profile?.avatar?.jpeg ?? null}>
    <StoreSectionContext.Provider value={utility && utility !== 'assistant' ? {path:returnTo, title:PAGE_TITLES[returnTo], content:null} : section ? {
      path: section, title: PAGE_TITLES[section], content: sectionPath ? page : renderSection(section),
    } : null}>
    {principalKey && (showWorkbench || openedWorkbench === principalKey) && identity.principal && identity.config && identity.health &&
      <AssistantSession key={principalKey}>
        <div className="ovf-entry-workbench-host" hidden={!showWorkbench} inert={!showWorkbench || keepHome}>
          <WorkbenchApp {...props} brandName={brandName}
            organizationName={organization?.name} displayName={profile?.display_name || undefined}
            managedSession={{ token: identity.token, principal: identity.principal, config: identity.config, health: identity.health }}
            active={showWorkbench} entryMode={!showWorkbench ? undefined : pathname === '/studio' || pathname === '/admin' ? 'studio' : 'business'}
            initialAppId={workspace || undefined} onWorkspace={switchWorkspace} showAssistant={showWorkbench && utility === 'assistant'}
            frameworkPage={utility === 'assistant' ? undefined : utility}
            initialDocType={workbenchQuery?.get('doctype') || undefined}
            initialRecordId={workbenchQuery?.get('record') || undefined}
            storefront={storefront || !!section || !!utility || keepHome} storePaused={keepHome || (!!section && section !== '/apps')}
            storeTitle={PAGE_TITLES[utility ? returnTo : section]}
            onChangePage={(store, target) => {
              if (target === 'marketplace') navigate('/', {homeView:'/marketplace'});
              else navigate(target ? FRAMEWORK_PAGES[target] : store ? '/' : '/app?view=workspace');
            }}
            onOpenApps={() => navigate('/', {homeView: '/apps'})}
            onOpenOrganization={identity.config?.organizations_enabled ? () => openAccount('organizations') : undefined}
            onOpenAccount={() => openAccount('profile')} />
        </div>
      </AssistantSession>}
    {!showWorkbench && (storefront || !!section || overlay) &&
      <PublicStore brandName={props.brandName || 'OpenViet Framework'} signedIn={signedIn} portalOnly={signedIn && !canAccessWorkbench}
        needsOrganization={identity.status === 'pending' && identity.config?.organizations_enabled} paused={overlay || !!section} />}
    </StoreSectionContext.Provider>
    {(authScreen || organizationScreen) && page}
    {accountView && (identity.config?.organizations_enabled ? page : <HomeToolDialog path="/account">{page}</HomeToolDialog>)}
    {toolScreen && !sectionPath && <HomeToolDialog key={pathname} path={pathname}>{page}</HomeToolDialog>}
    {!showWorkbench && !storefront && !sectionPath && !overlay && <div className="ovf-entry">
      <a href="#ovf-entry-main" className="ovf-entry-skip">Chuyển đến nội dung</a>
      <PublicHeader brandName={brandName} pathname={pathname} />
      <main id="ovf-entry-main" ref={mainRef} className="ovf-entry-main">{page}</main>
      <footer className="ovf-entry-footer"><span>{displayBrand(brandName)}</span><span>Không gian số cho tổ chức của bạn.</span></footer>
    </div>}
    </AccountPhotoContext.Provider>
    </OrganizationsContext.Provider>
  </AppearanceProvider>;
}

/** Public entry, identity screens and a single persistent Workbench for the verified user. */
export function ApplicationShell(props: ApplicationShellProps) {
  return <IdentityProvider apiBaseUrl={props.apiBaseUrl}><ApplicationExperience {...props} /></IdentityProvider>;
}
