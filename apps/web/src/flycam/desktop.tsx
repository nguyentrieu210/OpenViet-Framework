import { useEffect, useMemo, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { IconMoon, IconSun } from '@arco-design/web-react/icon';
import '@arco-design/web-react/dist/css/arco.css';
import 'dockview/dist/styles/dockview.css';
import '@openviet-framework/workbench/style.css';
import {
  CommandPalette,
  CommandRegistry,
  MetadataRegistry,
  ProductMark,
  WorkbenchContext,
} from '@openviet-framework/workbench';
import HostedFlycam from './HostedFlycam';
import { native } from './desktop';

// Same saved appearance as the Framework shell, which owns it when Flycam is embedded.
const appearance = 'ovf:appearance:v1';
function savedTheme(): 'light' | 'dark' {
  try {
    const v = localStorage.getItem(appearance);
    if (v === 'dark' || v === 'light' || v === 'enterprise') return v === 'dark' ? 'dark' : 'light';
  } catch {
    /* Storage may be blocked; fall back to the system choice. */
  }
  return matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}
const none = async () => {};

function Standalone() {
  const [theme, setTheme] = useState(savedTheme);
  const [palette, setPalette] = useState(false);
  const commands = useMemo(() => new CommandRegistry(), []);
  const metadata = useMemo(() => new MetadataRegistry([], []), []);
  useEffect(() => {
    try {
      const p = localStorage.getItem('ovf:palette:v1');
      if (p && p !== 'classic') document.documentElement.dataset.ovfPalette = p;
    } catch {
      /* Default colours. */
    }
    const sync = (e: StorageEvent) => {
      if (e.key === appearance) setTheme(savedTheme());
    };
    const find = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setPalette(true);
      }
    };
    addEventListener('storage', sync);
    addEventListener('keydown', find);
    return () => {
      removeEventListener('storage', sync);
      removeEventListener('keydown', find);
    };
  }, []);
  const next = theme === 'dark' ? 'light' : 'dark';
  const toggle = () => {
    try {
      localStorage.setItem(appearance, next);
    } catch {
      /* Keep the choice for this tab only. */
    }
    setTheme(next);
  };
  useEffect(
    () =>
      commands.mount('flycam.theme', (q) =>
        'giao dien sang toi theme'.includes(q.toLowerCase().trim())
          ? [{ id: 'flycam:theme', title: next === 'dark' ? 'Giao diện tối' : 'Giao diện sáng', group: 'Flycam', keywords: ['theme'], run: toggle }]
          : [],
      ),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [commands, theme],
  );
  return (
    <WorkbenchContext.Provider
      value={{
        metadata,
        commands,
        health: null,
        activePanelId: null,
        authToken: '',
        principal: null,
        authError: '',
        permissions: [],
        overviewTitle: 'Flycam',
        overviewSubtitle: 'OpenViệt Flycam',
        realtimeConnected: false,
        lastRealtimeEvent: null,
        openPalette: () => setPalette(true),
        openSessionDialog: () => {},
        refreshCustomDocTypes: none,
        refreshPermissions: none,
      }}
    >
      <div className="ovf-workbench fly-standalone" data-theme={theme}>
        <header className="fly-appbar">
          <span className="fly-mark">
            <ProductMark />
          </span>
          <strong className="ovf-wordmark">
            Open<b>Việt</b> Flycam
          </strong>
          <small>{native ? 'Ứng dụng Windows' : 'Chạy trên web · ảnh ở lại trên máy'}</small>
          <button type="button" aria-label={next === 'dark' ? 'Giao diện tối' : 'Giao diện sáng'} onClick={toggle}>
            {next === 'dark' ? <IconMoon /> : <IconSun />}
          </button>
        </header>
        <HostedFlycam active />
        <CommandPalette open={palette} onClose={() => setPalette(false)} commands={commands} />
      </div>
    </WorkbenchContext.Provider>
  );
}
createRoot(document.getElementById('root')!).render(<Standalone />);
