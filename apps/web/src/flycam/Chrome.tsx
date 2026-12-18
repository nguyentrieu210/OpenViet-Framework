import { Fragment, useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { normalizeSearchText, type CommandRegistry } from '@openviet-framework/workbench';
import { ToolIcon, type Glyph } from '@openviet-framework/workbench/gis/map';

// One action feeds the menu bar, the toolbar and the command registry (Ctrl+K).
export type Action = {
  id: string;
  title: string;
  glyph: Glyph;
  run: () => void;
  /** Why the action is unavailable. Empty means available. */
  off?: string;
  key?: string;
  /** Step state shown beside workflow items. */
  state?: string;
  pressed?: boolean;
  href?: string;
};

const combo = (e: globalThis.KeyboardEvent) =>
  [e.ctrlKey || e.metaKey ? 'Ctrl' : '', e.shiftKey ? 'Shift' : '', e.altKey ? 'Alt' : '', e.key.length === 1 ? e.key.toUpperCase() : e.key]
    .filter(Boolean)
    .join('+');

// True when the key would scroll a pane (log, tables, photo grid) under the focus.
const scrolls = (el: Element | null) => {
  for (; el instanceof HTMLElement; el = el.parentElement)
    if (el.scrollHeight > el.clientHeight && /auto|scroll/.test(getComputedStyle(el).overflowY)) return true;
  return false;
};

export function useCommands(registry: CommandRegistry | undefined, all: Action[], active: boolean) {
  // Menus share actions (Thêm ảnh, GeoJSON); register each id once.
  const actions = [...new Map(all.map((a) => [a.id, a])).values()];
  const current = useRef(actions);
  current.current = actions;
  const signature = actions.map((a) => a.id + (a.off ? '!' : '') + a.title).join();
  useLayoutEffect(() => {
    if (!registry || !active) return;
    return registry.mount('flycam', (query) => {
      const terms = normalizeSearchText(query).split(/\s+/);
      return current.current
        .filter((a) => !a.off && !a.href)
        .filter((a) => [a.title, a.id].some((t) => terms.every((w) => normalizeSearchText(t).includes(w))))
        .map((a) => ({
          id: 'flycam:' + a.id,
          // Keep the …: it tells a settings dialog (Căn ảnh…) from its run-now command (Căn ảnh).
          title: a.title,
          subtitle: a.state,
          group: 'Flycam',
          keywords: [a.id],
          shortcut: a.key,
          run: () => current.current.find((b) => b.id === a.id && !b.off)?.run(),
        }));
    });
  }, [registry, active, signature]);
  useEffect(() => {
    if (!active) return;
    const handler = (e: globalThis.KeyboardEvent) => {
      if (e.defaultPrevented || e.isComposing || document.querySelector('dialog[open]')) return;
      if (e.target instanceof Element && e.target.closest('input,select,textarea,[contenteditable],[role=menu]')) return;
      const action = current.current.find((a) => a.key && a.key === combo(e));
      if (!action) return;
      // Plain keys (PageUp/PageDown) only act when they run and nothing under the focus scrolls.
      // Ctrl shortcuts always claim the key so the browser's own Save/Open never opens.
      const plain = !e.ctrlKey && !e.metaKey && !e.altKey;
      if (plain && (action.off || scrolls(e.target as Element))) return;
      e.preventDefault();
      if (!e.repeat && !action.off) action.run();
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [active]);
}

export function MenuItem({ action, close }: { action: Action; close: () => void }) {
  const { title, glyph, off, key, state, href, run } = action;
  const body = (
    <>
      <ToolIcon name={glyph} />
      <span>{title}</span>
      {(off || state) && <small className="fly-why">{off || state}</small>}
      {key && <small aria-hidden="true">{key}</small>}
    </>
  );
  if (href)
    return (
      <a role="menuitem" tabIndex={-1} href={href} download onClick={close}>
        {body}
      </a>
    );
  return (
    <button
      type="button"
      role="menuitem"
      tabIndex={-1}
      aria-disabled={!!off || undefined}
      data-command={'flycam:' + action.id}
      onClick={() => {
        if (off) return;
        close();
        run();
      }}
    >
      {body}
    </button>
  );
}

// Menu bar per the application-menu pattern: one tab stop, Left/Right between menus,
// focus previews, ArrowDown enters, hover switches while a menu is open.
export function Menubar({ items, label }: { items: Record<string, Action[]>; label: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const id = useId();
  const names = Object.keys(items);
  const [open, setOpen] = useState('');
  const [stop, setStop] = useState(0);
  const enter = useRef<'first' | 'last' | ''>('');
  const triggers = () => Array.from(ref.current?.querySelectorAll<HTMLButtonElement>(':scope > div > [aria-haspopup]') ?? []);
  const entries = () => Array.from(ref.current?.querySelectorAll<HTMLElement>('[role=menu] [role^=menuitem]') ?? []);
  useEffect(() => {
    if (!open) return;
    if (enter.current) {
      const list = entries();
      list[enter.current === 'first' ? 0 : list.length - 1]?.focus();
      enter.current = '';
    }
    const outside = (e: Event) => {
      if (!ref.current?.contains(e.target as Node)) setOpen('');
    };
    document.addEventListener('pointerdown', outside);
    return () => document.removeEventListener('pointerdown', outside);
  }, [open]);
  function move(from: number, step: number) {
    const next = (from + step + names.length) % names.length;
    setStop(next);
    setOpen('');
    triggers()[next]?.focus();
  }
  function onMenuKey(e: KeyboardEvent, index: number) {
    const list = entries();
    const at = list.indexOf(document.activeElement as HTMLElement);
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp' || e.key === 'Home' || e.key === 'End') {
      e.preventDefault();
      const next =
        e.key === 'Home' ? 0 : e.key === 'End' ? list.length - 1 : (at + (e.key === 'ArrowUp' ? -1 : 1) + list.length) % list.length;
      list[next]?.focus();
    } else if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      e.preventDefault();
      move(index, e.key === 'ArrowLeft' ? -1 : 1);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      setOpen('');
      triggers()[index]?.focus();
    }
  }
  return (
    <div
      ref={ref}
      role="menubar"
      aria-label={label}
      className="fly-menubar"
      onBlur={(e) => {
        if (!ref.current?.contains(e.relatedTarget as Node | null)) setOpen('');
      }}
    >
      {names.map((name, i) => (
        <div key={name} role="none">
          <button
            type="button"
            role="menuitem"
            id={id + i}
            tabIndex={i === stop ? 0 : -1}
            aria-haspopup="menu"
            aria-expanded={open === name}
            onFocus={(e) => {
              setStop(i);
              if (e.currentTarget.matches(':focus-visible') && open !== name) setOpen(name);
            }}
            onPointerEnter={(e) => {
              if (open && open !== name) {
                setOpen(name);
                e.currentTarget.focus({ preventScroll: true });
              }
            }}
            // Keyboard activation (detail 0) is handled in onKeyDown; only a pointer click toggles.
            onClick={(e) => e.detail && setOpen(open === name ? '' : name)}
            onKeyDown={(e) => {
              if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
                e.preventDefault();
                move(i, e.key === 'ArrowLeft' ? -1 : 1);
              } else if (['ArrowDown', 'Home', 'End', 'Enter', ' '].includes(e.key)) {
                e.preventDefault();
                enter.current = e.key === 'End' ? 'last' : 'first';
                if (open === name) {
                  const list = entries();
                  list[e.key === 'End' ? list.length - 1 : 0]?.focus();
                  enter.current = '';
                } else setOpen(name);
              } else if (e.key === 'Escape' && open) {
                e.preventDefault();
                setOpen('');
              }
            }}
          >
            {name}
          </button>
          {open === name && (
            <div role="menu" aria-labelledby={id + i} className="ovg-menu" onKeyDown={(e) => onMenuKey(e, i)}>
              {items[name].map((a) => (
                <MenuItem key={a.id} action={a} close={() => setOpen('')} />
              ))}
            </div>
          )}
        </div>
      ))}
    </div>
  );
}

const nativeGroup = typeof HTMLElement !== 'undefined' && 'focusGroup' in HTMLElement.prototype;
// Icon toolbar: focusgroup where the browser has it, otherwise a roving tab stop.
export function Toolbar({ groups, label, children }: { groups: [string, Action[]][]; label: string; children?: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const [stop, setStop] = useState(0);
  const all = groups.flatMap(([, group]) => group);
  return (
    <div
      ref={ref}
      role="toolbar"
      aria-label={label}
      className="fly-toolbar"
      {...(nativeGroup ? { focusgroup: 'toolbar wrap' } : {})}
      onKeyDown={(e) => {
        if (nativeGroup || !['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) return;
        const buttons = Array.from(ref.current?.querySelectorAll<HTMLButtonElement>('button') ?? []);
        const at = buttons.indexOf(document.activeElement as HTMLButtonElement);
        if (at < 0) return;
        e.preventDefault();
        const next =
          e.key === 'Home' ? 0 : e.key === 'End' ? buttons.length - 1 : (at + (e.key === 'ArrowLeft' ? -1 : 1) + buttons.length) % buttons.length;
        setStop(next);
        buttons[next].focus();
      }}
    >
      {groups.map(([name, group], g) => (
        <Fragment key={name}>
          {g > 0 && <span role="separator" aria-orientation="vertical" />}
          <div className="ovg-strip" role="group" aria-label={name}>
            {group.map((a) => {
              const i = all.indexOf(a);
              return (
                <button
                  key={a.id}
                  type="button"
                  data-command={'flycam:' + a.id}
                  tabIndex={nativeGroup ? undefined : i === Math.min(stop, all.length - 1) ? 0 : -1}
                  aria-label={a.title}
                  aria-disabled={!!a.off || undefined}
                  aria-pressed={a.pressed}
                  title={a.title + (a.key ? ' · ' + a.key : '') + (a.off ? ' · ' + a.off : '')}
                  onFocus={() => setStop(i)}
                  onClick={() => !a.off && a.run()}
                >
                  <ToolIcon name={a.glyph} />
                </button>
              );
            })}
          </div>
        </Fragment>
      ))}
      {children}
    </div>
  );
}

// Blocking step settings use the native modal dialog: inert page, focus return, Esc.
export function Dialog({ title, onClose, children, footer }: { title: string; onClose: () => void; children: ReactNode; footer: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  const id = useId();
  useLayoutEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    dialog.querySelector<HTMLElement>('[data-autofocus]')?.focus();
    return () => dialog.close();
  }, []);
  return (
    <dialog
      ref={ref}
      className="fly-dialog"
      aria-labelledby={id}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
    >
      <header>
        <h2 id={id}>{title}</h2>
        <button type="button" className="fly-close" aria-label="Đóng hộp thoại" onClick={onClose}>
          ×
        </button>
      </header>
      <div className="fly-dialog-body">{children}</div>
      <footer>{footer}</footer>
    </dialog>
  );
}
