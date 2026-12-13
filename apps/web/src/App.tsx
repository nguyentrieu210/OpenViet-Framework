import React from 'react';
import { ApplicationShell } from '@openviet-framework/workbench';

// Deployment profile only. Neither URL parameters nor stored preferences can change the shell.
const Product = import.meta.env.MODE === 'gis'
  ? React.lazy(() => import('@openviet-framework/workbench/gis'))
  : import.meta.env.MODE === 'erp'
  ? React.lazy(() => import('./erp/ErpApp'))
  : ApplicationShell;

export function App() {
  return <React.Suspense fallback={<main role="status">Đang mở OpenViet…</main>}>
    <Product />
  </React.Suspense>;
}
