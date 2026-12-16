import React from 'react';
import { createRoot } from 'react-dom/client';
import '@arco-design/web-react/dist/css/arco.css';
import 'dockview/dist/styles/dockview.css';
import '@openviet-framework/workbench/style.css';
import { markUrl } from '@openviet-framework/workbench';
import { App } from './App';
import './titlebar.css';

const icon = document.createElement('link');
icon.rel = 'icon';
icon.href = markUrl;
document.head.append(icon);

if (import.meta.env.PROD && location.protocol === 'https:' && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    void navigator.serviceWorker.register('/sw.js', { updateViaCache: 'none' }).catch(() => {
      // A blocked worker must not interrupt a normal browser session.
    });
  }, {once:true});
}

createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
