import { useCallback, useEffect, useMemo, useState } from 'react';
import { apiUrl, WorkbenchApp, useWorkspaceParent } from '@openviet-framework/workbench';
import { appUrl, currentApp } from './business/catalog';
import { registerErp } from './registration';

export default function ErpApp() {
  const embedded = useWorkspaceParent();
  const [bundle, setBundle] = useState<ReturnType<typeof registerErp>>();
  const enabled=bundle?.workspaces;
  const [error, setError] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      const response = await fetch(apiUrl('/api/erp/apps'), { signal: controller.signal, cache: 'no-store' });
      if (!response.ok) throw Error('Cannot load ERP apps');
      const ids: unknown = await response.json();
      if (!Array.isArray(ids)) throw Error('Invalid ERP app catalog');
      const registration=registerErp(ids);
      const apps = registration.workspaces;
      if (!apps.length) throw Error('No supported ERP apps');
      if (!controller.signal.aborted) setBundle(registration);
    }
    void load().catch(() => { if (!controller.signal.aborted) setError(true); });
    return () => { controller.abort(); };
  }, []);
  const [app, setApp] = useState(currentApp);
  useEffect(() => {
    const restore = () => setApp(currentApp());
    window.addEventListener('popstate', restore);
    return () => window.removeEventListener('popstate', restore);
  }, []);
  // Registration can filter panels by creating a new workspace object.
  const registered = enabled?.find(item => item.id === app?.id);
  useEffect(() => {
    document.title = registered ? registered.title + ' · OpenViệt ERP · Quản trị doanh nghiệp' : 'OpenViệt ERP · Quản trị doanh nghiệp';
  }, [registered]);
  const navigate = useCallback((id?: string) => {
    const url = appUrl(id);
    if (url.href !== window.location.href) {
      if (embedded) window.history.replaceState(null, '', url);
      else window.history.pushState(null, '', url);
    }
    setApp(currentApp());
  }, [embedded]);
  const route = useMemo(() => ({ id: registered?.id, navigate }), [registered?.id, navigate]);



  if (error) return <main role="alert">Không tải được danh sách ứng dụng ERP. <button onClick={() => window.location.reload()}>Thử lại</button></main>;
  if (!bundle) return <main role="status">Đang tải ứng dụng ERP…</main>;


  return (
    <WorkbenchApp
      brandName="OpenViet ERP"
      brandSubtitle="Quản trị doanh nghiệp"
      overviewTitle="Quản trị doanh nghiệp"
      workspaces={bundle.workspaces}
      productHome={bundle.home}
      productBoundary={bundle.boundary}
      productTools={bundle.tools}
      productRoute={route}
    />
  );
}
