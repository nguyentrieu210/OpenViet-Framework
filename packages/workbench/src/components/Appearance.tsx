import { palettes, useAccountAppearance, type Palette, type AppearanceAccount } from '../identity/appearance';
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

const paletteKey = 'ovf:palette:v1';
function savedPalette(): Palette {
  try {
    const saved=localStorage.getItem(paletteKey);
    if (saved && Object.hasOwn(palettes,saved)) return saved as Palette;
  } catch { /* Use default colors when browser storage is blocked. */ }
  return 'classic';
}
type Appearance = {
  installButton?: ReactNode;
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

export function AppearanceProvider({ children, prompt, account, token }: {
  children: ReactNode; prompt: boolean; account: AppearanceAccount; token:string;
}) {
  const installButton = useInstallFramework();
  const [guestTheme, setGuestTheme] = useState(savedTheme);
  const [guestPalette, setGuestPalette] = useState(savedPalette);
  const [editing, setEditing] = useState(false);
  const openColors=useCallback(()=>setEditing(true),[]);
  const {selection,save,error,retry,discard}=useAccountAppearance(token,account,{theme:guestTheme,palette:guestPalette});
  const system = window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  const theme = token ? selection?.theme ?? guestTheme ?? system : guestTheme;
  const palette = token ? selection?.palette ?? guestPalette : guestPalette;
  useLayoutEffect(()=>{
    const root=document.documentElement;
    if(palette==='classic') delete root.dataset.ovfPalette;
    else root.dataset.ovfPalette=palette;
    // Installed PWA chrome takes a solid color. Match the leading stop of the header.
    const meta=document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
    const dark=(theme??system)==='dark';
    const hue = getComputedStyle(root).getPropertyValue('--hue-a').trim();
    if (meta) {
      const base=dark?[25,26,34]:[255,255,255];
      const ratio=dark ? .20 : .32;
      meta.content=palette==='classic'||!/^#[\da-f]{6}$/i.test(hue) ? (dark?'#232324':'#f3f3f3') :
        '#'+base.map((v,i)=>Math.round(v*(1-ratio)+parseInt(hue.slice(1+i*2,3+i*2),16)*ratio)
          .toString(16).padStart(2,'0')).join('');
    }
    return ()=>{delete root.dataset.ovfPalette;};
  },[theme,palette,system]);
  const choose = useCallback((next: WorkbenchTheme) => {
    if (token) save({theme:next,palette});
    else {
      setGuestTheme(next);
      try { localStorage.setItem(key,next); } catch { /* Session only. */ }
    }
    setEditing(false);
  }, [token,save,palette]);
  const setPalette=(next:Palette)=>{
    if(token) save({theme:theme??system,palette:next});
    else {
      setGuestPalette(next);
      try {localStorage.setItem(paletteKey,next);} catch { /* Session only. */ }
    }
  };
  const appearance = useMemo(() => ({theme, choose, palette, openColors,installButton}), [theme, choose, palette, openColors,installButton]);
  const warning=error && <div className="ovf-theme-warning" role="alert">{error}
    <button type="button" onClick={retry}>Thử lại</button>
    <button type="button" onClick={discard}>Bỏ thay đổi</button>
  </div>;
  return <Context.Provider value={appearance}>
    {children}
    {!editing && warning}
    {((prompt && !theme) || editing) && <StoreDialog label="ovf-appearance-title" theme={theme??system} onDismiss={() => theme ? setEditing(false) : choose(system)}>
      <section className="ovf-appearance">
        <div className="ovf-dialog-brand"><ProductMark /><BrandName name="OpenViệt" /></div>
        <h1 id="ovf-appearance-title">Chọn giao diện</h1>
        <p>{token?'Giao diện được đồng bộ theo tài khoản OpenViệt ID.':'Chọn cách hiển thị OpenViệt trên thiết bị này.'}</p>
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
        {warning}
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
