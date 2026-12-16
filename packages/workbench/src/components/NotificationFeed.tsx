import { useEffect, useReducer, useRef, useState } from 'react';
import { IconCheck } from '@arco-design/web-react/icon';
import type { NotificationRecord } from '../types';
import { request } from '../workItems';

export function useNotifications(token: string, active: boolean, revision = 0, jobs = false) {
  const [result, setResult] = useState<{owner: string; rows: NotificationRecord[]; error?: boolean}>();
  const [refresh, refreshNotifications] = useReducer(n => n + 1, 0);
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);
  const pending = useRef<AbortController | null>(null);
  useEffect(() => {
    setSaving(false);
    setFailed(false);
    return () => { pending.current?.abort(); pending.current = null; };
  }, [token]);
  useEffect(() => {
    if (!active || !token) return;
    const controller = new AbortController();
    request<NotificationRecord[]>('/api/notifications?limit=50', token, controller.signal)
      .then(rows => {
        if (!Array.isArray(rows)) throw new Error();
        if (!controller.signal.aborted) setResult({owner: token, rows});
      })
      .catch(() => {
        if (!controller.signal.aborted) setResult({owner: token, rows: [], error: true});
      });
    return () => controller.abort();
  }, [active, token, revision, jobs, refresh]);

  async function markRead(notificationId?: string) {
    if (!token || pending.current) return;
    const controller = new AbortController();
    pending.current = controller;
    setSaving(true);
    setFailed(false);
    try {
      const path = notificationId ? encodeURIComponent(notificationId) + '/read' : 'read-all';
      const response = await fetch('/api/notifications/' + path, {
        method: 'POST', headers: { Authorization: 'Bearer ' + token }, signal: controller.signal,
      });
      if (!response.ok) throw new Error();
      if (!controller.signal.aborted) refreshNotifications();
    } catch {
      if (!controller.signal.aborted) setFailed(true);
    } finally {
      if (pending.current === controller) { pending.current = null; setSaving(false); }
    }
  }


  const current = result?.owner === token ? result : undefined;
  const notifications = current?.rows;
  const unread = notifications?.filter(row => !row.is_read).length ?? 0;
  return { notifications, unread, notificationError: !!current?.error, refreshNotifications, saving, failed, markRead };
}

export function NotificationFeed({feed, openDocument, close}: {
  feed: ReturnType<typeof useNotifications>;
  openDocument?: (app:string, doctype:string, id:string)=>void;
  close?: ()=>void;
}) {
  const [onlyUnread, setOnlyUnread] = useState(false);
  const {notifications, unread, notificationError, saving, failed, markRead} = feed;
  const rows = notifications?.filter(item => !onlyUnread || !item.is_read);
  return <div className="wh-feed">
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
              {Number.isFinite(Date.parse(created_at)) && <time dateTime={created_at}>{new Date(created_at).toLocaleString('vi-VN', {
                hour: '2-digit', minute: '2-digit', day: '2-digit', month: '2-digit',
              })}</time>}
              {app && doctype && document_id && openDocument &&
                <button type="button" onClick={() => {
                  close?.();
                  if (!is_read) void markRead(id);
                  openDocument(app, doctype, document_id);
                }}>Mở chứng từ</button>}
              {!is_read && <button type="button" disabled={saving} aria-label={'Đánh dấu đã đọc ' + title}
                title="Đánh dấu đã đọc" onClick={() => markRead(id)}><IconCheck /></button>}
            </div>
          </article>)}
    </div>
  </div>;
}
