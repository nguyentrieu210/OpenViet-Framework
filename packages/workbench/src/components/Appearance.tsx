import { createContext, useCallback, useContext, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { IconClose, IconMoon, IconSun } from '@arco-design/web-react/icon';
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

type Appearance = {theme?: WorkbenchTheme; choose: (theme: WorkbenchTheme) => void};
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

export function AppearanceProvider({ children, prompt }: { children: ReactNode; prompt: boolean }) {
  const [theme, setTheme] = useState(savedTheme);
  const choose = useCallback((next: WorkbenchTheme) => {
    setTheme(next);
    try { localStorage.setItem(key, next); } catch { /* Use the current session. */ }
  }, []);
  const appearance = useMemo(() => ({theme, choose}), [theme, choose]);
  const system = window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  return <Context.Provider value={appearance}>
    {children}
    {prompt && !theme && <StoreDialog label="ovf-appearance-title" theme={system} onDismiss={() => choose(system)}>
      <section className="ovf-appearance">
        <div className="ovf-dialog-brand"><ProductMark /><BrandName name="OpenViệt" /></div>
        <h1 id="ovf-appearance-title">Chọn giao diện</h1>
        <p>Chọn cách hiển thị OpenViệt trên thiết bị này.</p>
        <div className="ovf-theme-options">
          {(['light','dark'] as const).map(value => <button key={value} type="button" data-preview={value}
            data-initial-focus={value === system || undefined} onClick={() => choose(value)}>
            <span className="ovf-theme-preview" aria-hidden="true">
              <span><ProductMark /><i /></span><img src={city} alt="" />
              <span><i /><i /><i /></span>
            </span>
            {value === 'dark' ? <><IconMoon />Tối</> : <><IconSun />Sáng</>}
          </button>)}
        </div>
      </section>
      <div className="ovf-dialog-note">Bạn có thể đổi lại bằng nút cạnh biểu tượng tài khoản.</div>
    </StoreDialog>}
  </Context.Provider>;
}

export function ThemeButton() {
  const appearance = useAppearance();
  if (!appearance) return null;
  const dark = appearance.theme === 'dark';
  const label = dark ? 'Chuyển sang giao diện sáng' : 'Chuyển sang giao diện tối';
  return <button type="button" className="ovf-theme-toggle wb-icon-btn" title={label} aria-label={label}
    onClick={() => appearance.choose(dark ? 'light' : 'dark')}>
    {dark ? <IconSun /> : <IconMoon />}
  </button>;
}
