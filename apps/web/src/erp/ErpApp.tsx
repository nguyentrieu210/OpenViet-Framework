import { useCallback, useEffect, useMemo, useState } from 'react';
import { apiUrl, installApiBaseUrlInterceptor, WorkbenchApp, HostedWorkbench, useWorkspaceParent } from '@openviet-framework/workbench';
import { appUrl, currentApp, ERP_WORKSPACES } from './business/catalog';
import { CompanyBoundary, CompanyTools } from './business/accounting/Companies';
import { AppDirectory } from './business/AppDirectory';

const hosted = location.pathname === '/erp/' &&
  !!document.querySelector('meta[name="openviet-erp"][content="hosted"]');
if (hosted) installApiBaseUrlInterceptor();

export default function ErpApp() {
  const embedded = useWorkspaceParent();
  const [enabled, setEnabled] = useState<typeof ERP_WORKSPACES>();
  const [error, setError] = useState(false);
  useEffect(() => {
    if (hosted && !sessionStorage.getItem('ovf:session:token')) {
      location.replace('/app?app=openviet_erp');
      return;
    }
    const expired = () => {
      if (hosted) location.replace('/app?app=openviet_erp');
    };
    window.addEventListener('ovf:unauthorized', expired);
    const controller = new AbortController();
    async function load() {
      const response = await fetch(apiUrl('/api/erp/apps'), { signal: controller.signal, cache: 'no-store' });
      if (!response.ok) throw Error('Cannot load ERP apps');
      const ids: unknown = await response.json();
      if (!Array.isArray(ids)) throw Error('Invalid ERP app catalog');
      const apps = ERP_WORKSPACES.filter(item => ids.includes(item.id));
      if (!apps.length) throw Error('No supported ERP apps');
      if (!controller.signal.aborted) setEnabled(apps);
    }
    void load().catch(() => { if (!controller.signal.aborted) setError(true); });
    return () => { controller.abort(); window.removeEventListener('ovf:unauthorized', expired); };
  }, []);
  const [app, setApp] = useState(currentApp);
  useEffect(() => {
    const restore = () => setApp(currentApp());
    window.addEventListener('popstate', restore);
    return () => window.removeEventListener('popstate', restore);
  }, []);
  useEffect(() => {
    document.title = app && enabled?.includes(app) ? app.title + ' · OpenViệt ERP · Quản trị doanh nghiệp' : 'OpenViệt ERP · Quản trị doanh nghiệp';
  }, [app, enabled]);
  const navigate = useCallback((id?: string) => {
    const url = appUrl(id);
    if (url.href !== window.location.href) {
      if (embedded) window.history.replaceState(null, '', url);
      else window.history.pushState(null, '', url);
    }
    setApp(currentApp());
  }, [embedded]);
  const route = useMemo(() => ({ id: app && enabled?.includes(app) ? app.id : undefined, navigate }), [app, enabled, navigate]);

  const workspaces = useMemo(() => {
    if (!enabled || enabled.some(item => item.id === 'inventory')) return enabled;
    return enabled.map(item => item.id === 'accounting'
      ? {...item, panels:item.panels?.filter(panel => panel.id !== 'stock-ledger')}
      : item);
  }, [enabled]);

  if (error) return <main role="alert">Không tải được danh sách ứng dụng ERP. <button onClick={() => window.location.reload()}>Thử lại</button></main>;
  if (!workspaces) return <main role="status">Đang tải ứng dụng ERP…</main>;

  const Workspace = hosted ? HostedWorkbench : WorkbenchApp;
  return (
    <Workspace
      brandName="OpenViet ERP"
      brandSubtitle="Quản trị doanh nghiệp"
      overviewTitle="Quản trị doanh nghiệp"
      workspaces={workspaces}
      productHome={AppDirectory}
      productBoundary={CompanyBoundary}
      productTools={route.id==='accounting'?undefined:CompanyTools}
      productRoute={route}
    />
  );
}
