import { createContext, useCallback, useContext, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { IconCheck, IconClose, IconDownload, IconMoon, IconSun } from '@arco-design/web-react/icon';
import type { WorkbenchTheme } from '../preferences';
import { BrandName, ProductMark } from './ProductMark';
import city from '../brand/responsive/city-240.webp';
import './appearance.css';

const key = 'ovf:appearance:v1';
function savedTheme(): WorkbenchTheme | undefined {
  try {
    const value = localStorage.getItem(key);
    if (value === 'light' || value === 'dark' || value === 'enterprise') return value;
  } catch { /* Private browsing may block persistence. */ }
}

const palettes = {
  classic: 'Mặc định', rose: 'Hồng phấn', iris: 'Tử đinh hương', sky: 'Thiên thanh',
  mint: 'Bạc hà', amber: 'Nắng mật ong', dusk: 'Hoàng hôn',
};
type Palette = keyof typeof palettes;
const paletteKey = 'ovf:palette:v1';
function savedPalette(): Palette {
  try {
    const saved=localStorage.getItem(paletteKey);
    if (saved && Object.hasOwn(palettes,saved)) return saved as Palette;
  } catch { /* Use default colors when browser storage is blocked. */ }
  return 'classic';
}
type Appearance = {
  theme?: WorkbenchTheme;
  choose: (theme: WorkbenchTheme) => void;
  palette: Palette;
  openColors: () => void;
};
const Context = createContext<Appearance | null>(null);
export const useAppearance = () => useContext(Context);

export function StoreDialog({ children, label, onDismiss, theme, className = '' }: {
  children: ReactNode; label: string; onDismiss: () => void; theme?: WorkbenchTheme; className?: string;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    dialog.querySelector<HTMLElement>('[data-initial-focus]')?.focus({preventScroll:true});
    return () => dialog.close();
  }, [label]);
  return <dialog ref={ref} className={'ovf-store-dialog ' + className} data-theme={theme}
    aria-labelledby={label} onCancel={event => { event.preventDefault(); event.stopPropagation(); onDismiss(); }}
    onClick={event => { if (event.target === event.currentTarget) onDismiss(); }}>
    <div className="ovf-entry">
      <button type="button" className="ovf-dialog-close" aria-label="Đóng" onClick={onDismiss}><IconClose /></button>
      {children}
    </div>
  </dialog>;
}

type InstallPrompt = Event & {
  prompt: () => Promise<void>;
  userChoice: Promise<{outcome:'accepted'|'dismissed'}>;
};

function useInstallFramework() {
  const [install, setInstall] = useState<InstallPrompt>();
  const [pending, setPending] = useState(false);
  const [help, setHelp] = useState(false);
  const [installed, setInstalled] = useState(() => window.matchMedia('(display-mode: standalone)').matches);
  useLayoutEffect(() => {
    if (installed) return;
    const ready = (event: Event) => {
      if (!('prompt' in event)) return;
      event.preventDefault();
      setInstall(event as InstallPrompt);
      setHelp(false);
    };
    const done = () => setInstalled(true);
    window.addEventListener('beforeinstallprompt', ready);
    window.addEventListener('appinstalled', done);
    return () => {
      window.removeEventListener('beforeinstallprompt', ready);
      window.removeEventListener('appinstalled', done);
    };
  }, [installed]);
  if (installed) return null;

  async function download() {
    if (!install) { setHelp(!help); return; }
    setInstall(undefined);
    setPending(true);
    try {
      await install.prompt();
      const result = await install.userChoice;
      if (result.outcome === 'accepted') setInstalled(true);
    } catch { setHelp(true); }
    finally { setPending(false); }
  }
  return <div className="ovf-install">
    <div>
      <span>OpenViệt cho máy tính</span>
      <button type="button" onClick={download} disabled={pending}>
        <IconDownload/>{pending?'Đang mở…':'Tải xuống'}
      </button>
    </div>
    {help && <p role="status">Mở trang này bằng Chrome hoặc Edge, rồi chọn biểu tượng cài đặt trên thanh địa chỉ. Nếu đã cài, mở OpenViệt từ danh sách ứng dụng.</p>}
  </div>;
}

export function AppearanceProvider({ children, prompt }: { children: ReactNode; prompt: boolean }) {
  const installButton = useInstallFramework();
  const [theme, setTheme] = useState(savedTheme);
  const [palette, setPalette] = useState(savedPalette);
  const [editing, setEditing] = useState(false);
  const openColors=useCallback(()=>setEditing(true),[]);
  useLayoutEffect(()=>{
    const root=document.documentElement;
    if(palette==='classic') delete root.dataset.ovfPalette;
    else root.dataset.ovfPalette=palette;
    try { localStorage.setItem(paletteKey,palette); } catch { /* Session only. */ }
    return ()=>{delete root.dataset.ovfPalette;};
  },[palette]);
  const choose = useCallback((next: WorkbenchTheme) => {
    setTheme(next);
    setEditing(false);
    try { localStorage.setItem(key, next); } catch { /* Use the current session. */ }
  }, []);
  const appearance = useMemo(() => ({theme, choose, palette, openColors}), [theme, choose, palette, openColors]);
  const system = window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  return <Context.Provider value={appearance}>
    {children}
    {((prompt && !theme) || editing) && <StoreDialog label="ovf-appearance-title" theme={theme??system} onDismiss={() => theme ? setEditing(false) : choose(system)}>
      <section className="ovf-appearance">
        <div className="ovf-dialog-brand"><ProductMark /><BrandName name="OpenViệt" /></div>
        <h1 id="ovf-appearance-title">Chọn giao diện</h1>
        <p>Chọn cách hiển thị OpenViệt trên thiết bị này.</p>
        <div className="ovf-theme-options">
          {(['light','dark'] as const).map(value => <button key={value} type="button" data-preview={value}
            aria-pressed={value===theme} data-initial-focus={value === (theme??system) || undefined} onClick={() => choose(value)}>
            <span className="ovf-theme-preview" aria-hidden="true">
              <span><ProductMark /><i /></span><img src={city} alt="" />
              <span><i /><i /><i /></span>
            </span>
            {value === 'dark' ? <><IconMoon />Tối</> : <><IconSun />Sáng</>}
          </button>)}
        </div>
        <div className="ovf-palette" role="group" aria-label="Màu chủ đề">
          <div><strong>Màu chủ đề</strong><span>{palettes[palette]}</span></div>
          <div>{(Object.keys(palettes) as Palette[]).map(color=>
            <button key={color} type="button" title={palettes[color]} aria-label={palettes[color]}
              data-color={color} aria-pressed={color===palette} onClick={()=>setPalette(color)}>
              {color===palette && <IconCheck/>}
            </button>)}</div>
        </div>
        {installButton}
      </section>
      {editing ? <div className="ovf-dialog-note"><button type="button" className="ovf-finish" onClick={()=>setEditing(false)}>Xong</button></div> :
        <div className="ovf-dialog-note">Chọn Sáng hoặc Tối để tiếp tục.</div>}
    </StoreDialog>}
  </Context.Provider>;
}

export function ThemeButton() {
  const appearance = useAppearance();
  if (!appearance) return null;
  const dark = appearance.theme === 'dark';
  const label = dark ? 'Chuyển sang giao diện sáng' : 'Chuyển sang giao diện tối';
  return <>
    <button type="button" className="ovf-color-toggle wb-icon-btn" title="Màu chủ đề" aria-label="Màu chủ đề" onClick={appearance.openColors}>
      <span data-color={appearance.palette==='classic'?'dusk':appearance.palette}/>
    </button>
    <button type="button" className="ovf-theme-toggle wb-icon-btn" title={label} aria-label={label}
    onClick={() => appearance.choose(dark ? 'light' : 'dark')}>
    {dark ? <IconSun /> : <IconMoon />}
  </button></>;
}
