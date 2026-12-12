import React from 'react';
import { createRoot } from 'react-dom/client';
import '@arco-design/web-react/dist/css/arco.css';
import 'dockview/dist/styles/dockview.css';
import '@openviet-framework/workbench/style.css';
import { markUrl } from '@openviet-framework/workbench';
import { App } from './App';

const icon = document.createElement('link');
icon.rel = 'icon';
icon.href = markUrl;
document.head.append(icon);

createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
