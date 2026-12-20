import { useId, useRef, useLayoutEffect, type ReactNode } from 'react';
export { MenuItem, Menubar, Toolbar, useCommands, type Action } from '@openviet-framework/workbench/gis/map';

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
