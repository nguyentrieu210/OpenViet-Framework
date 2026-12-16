import React from 'react';
import { hostedErp, SpatialTools, ApplicationShell, WorkspaceGuest, isWorkspaceCallback } from '@openviet-framework/workbench';

const spatial = document.querySelector('meta[name="openviet-spatial"][content="local"]') ? {
  cartography:{
    globe:React.lazy(()=>import('./gis/GlobeView')),
    background:React.lazy(()=>import('./gis/ProjectBackground')),
  },
  gis: React.lazy(() => import('./gis/HostedGis')),
  flycam: React.lazy(() => import('./flycam/HostedFlycam')),
} : null;

const loadErp = async (ids:string[]) => (await import('./erp/registration')).registerErp(ids);
if (hostedErp && location.pathname === '/erp/') {
  const module = new URLSearchParams(location.search).get('app');
  const params=new URLSearchParams({app:'openviet_erp'});
  if (module && /^[a-z][a-z0-9_-]{0,63}$/.test(module)) params.set('module',module);
  history.replaceState(null,'','/app?'+params);
}

// Deployment profile only. Neither URL parameters nor stored preferences can change the shell.
const Product = import.meta.env.MODE === 'gis'
  ? React.lazy(() => import('@openviet-framework/workbench/gis'))
  : import.meta.env.MODE === 'erp'
  ? React.lazy(() => import('./erp/ErpApp'))
  : () => <SpatialTools.Provider value={spatial}><ApplicationShell loadErp={hostedErp ? loadErp : undefined} /></SpatialTools.Provider>;

const guest = window.parent !== window && location.pathname === '/__ovf/workspace'
  && (import.meta.env.MODE === 'gis' || import.meta.env.MODE === 'erp');
export function App() {
  if (import.meta.env.MODE === 'erp' && isWorkspaceCallback()) return <main role="status">Đang hoàn tất đăng nhập ERP…</main>;
  return <React.Suspense fallback={<main role="status">Đang mở OpenViệt…</main>}>
    {guest ? <WorkspaceGuest id={'openviet_' + import.meta.env.MODE}><Product /></WorkspaceGuest> : <Product />}
  </React.Suspense>;
}
