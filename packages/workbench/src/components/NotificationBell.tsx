import { useEffect, useId, useImperativeHandle, useRef, useState, type Ref } from 'react';
import { IconCheck, IconClose, IconNotification, IconRefresh } from '@arco-design/web-react/icon';
import { useWorkbench } from '../WorkbenchContext';
import { useWorkHome } from './WorkHome';

export function NotificationBell({ showNotifications }: { showNotifications?: Ref<() => void> }) {
  const { authToken, openDocument } = useWorkbench();
  const { notifications, unread, refreshNotifications, notificationError } = useWorkHome();
  const [open, setOpen] = useState(false);
  const [onlyUnread, setOnlyUnread] = useState(false);
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);
  const host = useRef<HTMLDivElement>(null);
  const bell = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const pending = useRef<AbortController | null>(null);
  const id = useId();

  useImperativeHandle(showNotifications, () => () => setOpen(true), []);
  useEffect(() => () => pending.current?.abort(), [authToken]);
  useEffect(() => {
    if (!open) return;
    refreshNotifications();
    setOnlyUnread(false);
    setFailed(false);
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
  async function markRead(notificationId?: string) {
    if (!authToken || saving) return;
    const controller = new AbortController();
    pending.current = controller;
    setSaving(true);
    setFailed(false);
    try {
      const path = notificationId ? encodeURIComponent(notificationId) + '/read' : 'read-all';
      const response = await fetch('/api/notifications/' + path, {
        method: 'POST', headers: { Authorization: 'Bearer ' + authToken }, signal: controller.signal,
      });
      if (!response.ok) throw new Error();
      if (!controller.signal.aborted) refreshNotifications();
    } catch {
      if (!controller.signal.aborted) setFailed(true);
    } finally {
      if (pending.current === controller) setSaving(false);
    }
  }

  const rows = notifications?.filter(item => !onlyUnread || !item.is_read);
  return <div className="wh-bell-host" ref={host}>
    <button type="button" className="wb-icon-btn wh-bell" aria-label="Xem thông báo"
      aria-haspopup="dialog" aria-expanded={open} aria-controls={open ? id : undefined}
      ref={bell} onClick={() => setOpen(!open)}>
      <IconNotification />{unread > 0 && <i />}
    </button>
    {open && <div id={id} ref={panel} className="wh-inbox" role="dialog" aria-label="Thông báo" tabIndex={-1}>
      <div className="wh-inbox-title">
        <strong>Thông báo</strong>
        <button type="button" aria-label="Làm mới thông báo" onClick={refreshNotifications}><IconRefresh /></button>
        <button type="button" aria-label="Đóng thông báo" onClick={close}><IconClose /></button>
      </div>
      <div className="wh-inbox-filters">
        <button type="button" aria-pressed={!onlyUnread} onClick={() => setOnlyUnread(false)}>Tất cả</button>
        <button type="button" aria-pressed={onlyUnread} onClick={() => setOnlyUnread(true)}>Chưa đọc ({unread})</button>
        {unread > 0 && <button type="button" disabled={saving} onClick={() => markRead()}>Đọc tất cả</button>}
      </div>
      {failed && <p role="alert">Chưa thể đánh dấu đã đọc. Hãy thử lại.</p>}
      <div className="wh-inbox-list" aria-live="polite">
        {notificationError ? <p role="alert">Không tải được thông báo. Hãy bấm làm mới.</p>
          : !rows ? <p>Đang tải thông báo…</p>
          : !rows.length ? <p>{onlyUnread ? 'Bạn đã đọc hết thông báo.' : 'Chưa có thông báo.'}</p>
          : rows.map(({ id, title, body, created_at, is_read, app, doctype, document_id }) =>
            <article key={id} data-unread={!is_read}>
              <strong>{title}</strong>
              {body && <div>{body}</div>}
              <div className="wh-inbox-meta">
                <time dateTime={created_at}>{new Date(created_at).toLocaleString('vi-VN', {
                  hour: '2-digit', minute: '2-digit', day: '2-digit', month: '2-digit',
                })}</time>
                {app && doctype && document_id && openDocument &&
                  <button type="button" onClick={() => {
                    close();
                    if (!is_read) void markRead(id);
                    openDocument(app, doctype, document_id);
                  }}>Mở chứng từ</button>}
                {!is_read && <button type="button" disabled={saving} aria-label={'Đánh dấu đã đọc ' + title}
                  title="Đánh dấu đã đọc" onClick={() => markRead(id)}><IconCheck /></button>}
              </div>
            </article>)}
      </div>
    </div>}
  </div>;
}
