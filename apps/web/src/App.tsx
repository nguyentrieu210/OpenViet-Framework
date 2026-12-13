import React from 'react';
import { ApplicationShell, WorkspaceGuest, isWorkspaceCallback } from '@openviet-framework/workbench';

// Deployment profile only. Neither URL parameters nor stored preferences can change the shell.
const Product = import.meta.env.MODE === 'gis'
  ? React.lazy(() => import('@openviet-framework/workbench/gis'))
  : import.meta.env.MODE === 'erp'
  ? React.lazy(() => import('./erp/ErpApp'))
  : ApplicationShell;

const guest = window.parent !== window && location.pathname === '/__ovf/workspace'
  && (import.meta.env.MODE === 'gis' || import.meta.env.MODE === 'erp');
export function App() {
  if (import.meta.env.MODE === 'erp' && isWorkspaceCallback()) return <main role="status">Đang hoàn tất đăng nhập ERP…</main>;
  return <React.Suspense fallback={<main role="status">Đang mở OpenViệt…</main>}>
    {guest ? <WorkspaceGuest id={'openviet_' + import.meta.env.MODE}><Product /></WorkspaceGuest> : <Product />}
  </React.Suspense>;
}
