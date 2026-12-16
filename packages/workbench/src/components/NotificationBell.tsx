import { NotificationFeed } from './NotificationFeed';
import { useEffect, useId, useImperativeHandle, useRef, useState, type Ref } from 'react';
import { IconClose, IconNotification, IconRefresh } from '@arco-design/web-react/icon';
import { useWorkbench } from '../WorkbenchContext';
import { useWorkHome } from './WorkHome';

export function NotificationBell({ showNotifications }: { showNotifications?: Ref<() => void> }) {
  const { openDocument } = useWorkbench();
  const { feed, onPortal, portalInbox } = useWorkHome();
  const { unread, refreshNotifications } = feed;
  const [open, setOpen] = useState(false);
  const host = useRef<HTMLDivElement>(null);
  const bell = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const id = useId();

  function show() {
    if (onPortal && portalInbox.current) {
      portalInbox.current.focus();
      portalInbox.current.scrollIntoView({block:'nearest'});
      refreshNotifications();
    } else setOpen(true);
  }
  useImperativeHandle(showNotifications, () => show, [onPortal, portalInbox, refreshNotifications]);
  useEffect(() => { if (onPortal) setOpen(false); }, [onPortal]);
  useEffect(() => {
    if (!open) return;
    refreshNotifications();
    panel.current?.focus({ preventScroll: true });
    const outside = (event: Event) => {
      if (!host.current?.contains(event.target as Node)) setOpen(false);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        close();
      }
    };
    document.addEventListener('pointerdown', outside, true);
    document.addEventListener('focusin', outside);
    document.addEventListener('keydown', escape, true);
    return () => {
      document.removeEventListener('pointerdown', outside, true);
      document.removeEventListener('focusin', outside);
      document.removeEventListener('keydown', escape, true);
    };
  }, [open, refreshNotifications]);

  function close() {
    setOpen(false);
    bell.current?.focus({ preventScroll: true });
  }
  return <div className="wh-bell-host" ref={host}>
    <button type="button" className="wb-icon-btn wh-bell" aria-label="Xem thông báo"
      aria-haspopup={onPortal ? undefined : 'dialog'} aria-expanded={onPortal ? undefined : open}
      aria-controls={onPortal ? 'personal-notifications' : open ? id : undefined}
      ref={bell} onClick={open ? close : show}>
      <IconNotification />{unread > 0 && <i />}
    </button>
    {open && <div id={id} ref={panel} className="wh-inbox" role="dialog" aria-label="Thông báo" tabIndex={-1}>
      <div className="wh-inbox-title">
        <strong>Thông báo</strong>
        <button type="button" aria-label="Làm mới thông báo" onClick={refreshNotifications}><IconRefresh /></button>
        <button type="button" aria-label="Đóng thông báo" onClick={close}><IconClose /></button>
      </div>
      <NotificationFeed feed={feed} close={close} openDocument={openDocument} />
    </div>}
  </div>;
}
