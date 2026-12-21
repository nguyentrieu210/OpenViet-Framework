import { lazy, Suspense, useEffect, useMemo, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { IconMoon, IconSun } from '@arco-design/web-react/icon';
import '@arco-design/web-react/dist/css/arco.css';
import 'dockview/dist/styles/dockview.css';
import '@openviet-framework/workbench/style.css';
import {
  CommandPalette,
  CommandRegistry,
  MetadataRegistry,
  normalizeSearchText,
  ProductMark,
  WorkbenchContext,
} from '@openviet-framework/workbench';
import HostedFlycam from './HostedFlycam';
import { native } from './desktop';

// Starts from the Framework shell's appearance; the standalone toggle keeps its own key so it
// never overwrites the shell's choice (for example 'enterprise').
const appearance = 'ovf:appearance:v1';
const own = 'ovf:flycam:theme:v1';
function savedTheme(): 'light' | 'dark' {
  try {
    const v = localStorage.getItem(own) ?? localStorage.getItem(appearance);
    if (v === 'dark' || v === 'light' || v === 'enterprise') return v === 'dark' ? 'dark' : 'light';
  } catch {
    /* Storage may be blocked; fall back to the system choice. */
  }
  return matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}
import type { MapPack } from './mapExchange';
const LocalMap = lazy(() => import('../gis/HostedGis').then((m) => ({ default: m.LocalGis })));
const none = async () => {};

function Standalone() {
  const [pack, setPack] = useState<MapPack>();
  const [gis, showGis] = useState(false);
  useEffect(() => {
    const open = (e: Event) => {
      setPack((e as CustomEvent<MapPack>).detail);
      showGis(true);
    };
    window.addEventListener('ov-add-ortho', open);
    return () => window.removeEventListener('ov-add-ortho', open);
  }, []);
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
      if (e.key === appearance || e.key === own) setTheme(savedTheme());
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
      localStorage.setItem(own, next);
    } catch {
      /* Keep the choice for this tab only. */
    }
    setTheme(next);
  };
  // Arco dialogs and buttons read the theme from body, as in the Framework shell.
  useEffect(() => {
    document.body.setAttribute('arco-theme', theme);
  }, [theme]);
  useEffect(
    () =>
      commands.mount('flycam.theme', (q) =>
        normalizeSearchText(q)
          .split(/\s+/)
          .every((w) => 'giao dien sang toi theme'.includes(w))
          ? [
              {
                id: 'flycam:theme',
                title: next === 'dark' ? 'Giao diện tối' : 'Giao diện sáng',
                group: 'Flycam',
                keywords: ['theme'],
                run: toggle,
              },
            ]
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
          <small>
            {native ? 'Ứng dụng Windows' : 'Xử lý trên máy · chỉ gửi bản đồ khi xuất bản hoặc chia sẻ'}
          </small>
          <button
            type="button"
            aria-label={next === 'dark' ? 'Giao diện tối' : 'Giao diện sáng'}
            onClick={toggle}
          >
            {next === 'dark' ? <IconMoon /> : <IconSun />}
          </button>
        </header>
        {pack && (
          <div style={{ display: gis ? 'flex' : 'none', flexDirection: 'column', flex: 1, minHeight: 0 }}>
            <button type="button" onClick={() => showGis(false)}>
              ← Trở lại Flycam
            </button>
            <Suspense fallback={<p>Đang mở GIS…</p>}>
              <LocalMap
                active={gis}
                owner="flycam-local"
                pack={pack}
                onCloud={() => window.open('/app?app=openviet_gis', '_blank', 'noopener')}
                onFlycam={() => showGis(false)}
              />
            </Suspense>
          </div>
        )}
        <div style={{ display: gis ? 'none' : 'contents' }}>
          <HostedFlycam active={!gis} />
        </div>
        <CommandPalette open={palette} onClose={() => setPalette(false)} commands={commands} />
      </div>
    </WorkbenchContext.Provider>
  );
}
createRoot(document.getElementById('root')!).render(<Standalone />);
