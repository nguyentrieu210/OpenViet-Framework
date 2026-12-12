import React, { useState } from 'react';
import { Alert, Button, Empty, Spin } from '@arco-design/web-react';
import { IconArrowRight, IconBook, IconCalendar, IconCompass, IconFile, IconNotification, IconRefresh, IconRight } from '@arco-design/web-react/icon';
import { useWorkbench } from '../WorkbenchContext';
import { panelIdForDocType } from '../registries';
import { useWorkHome } from './WorkHome';

import { Landscape } from '../brand/Landscape';

export function Welcome() {
  const { organizationName, displayName, principal, commands, openDocument } = useWorkbench();
  const { notifications, notificationError, unread, refresh } = useWorkHome();
  const [onlyUnread, setOnlyUnread] = useState(false);
  const showAll = () => commands.execute('workbench:notifications-jobs');
  const rows = notifications?.filter(row => !onlyUnread || !row.is_read);
  return <section className="ovf-welcome" aria-label="Trang chủ Framework">
    <div className="ovf-bulletin">
      <header className="ovf-intro">
        <Landscape />
        <div>
          <span><IconCalendar /> {new Date().toLocaleDateString('vi-VN', { dateStyle: 'full' })}</span>
          <h1>Xin chào, {displayName || principal?.user_id}</h1>
          <p>Chào mừng bạn đến với không gian làm việc {organizationName ? 'của ' + organizationName : 'OpenViet Framework'}. Theo dõi thông báo và cập nhật công việc của tổ chức tại đây.</p>
        </div>
      </header>
      <div className="ovf-news-header"><h2>Thông báo</h2>
        <Button type="text" icon={<IconRefresh />} aria-label="Làm mới thông báo" onClick={refresh}/>
        <Button type="text" onClick={showAll}>Xem tất cả <IconArrowRight /></Button>
      </div>
      <div className="ovf-news-tabs">
        <button type="button" aria-pressed={!onlyUnread} onClick={() => setOnlyUnread(false)}>Mới nhất</button>
        <button type="button" aria-pressed={onlyUnread} onClick={() => setOnlyUnread(true)}>Chưa đọc ({unread})</button>
      </div>
      {notificationError ? <Alert type="error" content="Không tải được thông báo. Hãy thử làm mới." /> :
        !rows ? <Spin /> : !rows.length ? <Empty description={onlyUnread ? 'Bạn đã đọc hết thông báo.' : 'Chưa có thông báo.'} /> :
        rows.slice(0, 12).map(row => <button key={row.id} type="button" className="ovf-news-row" data-unread={!row.is_read}
          onClick={() => row.app && row.doctype && row.document_id && openDocument ? openDocument(row.app, row.doctype, row.document_id) : showAll()}>
          <IconNotification /><span><strong>{row.title}</strong><small>{row.body}</small></span>
          {row.created_at && <time>{new Date(row.created_at).toLocaleDateString('vi-VN')}</time>}
          <IconRight />
        </button>)}
    </div>
  </section>;
}

export function AppHome() {
  const { workspaceApp, metadata, commands, workspaces = [] } = useWorkbench();
  const app = metadata.getApps().find(item => item.id === workspaceApp);
  const docs = metadata.getDocTypesByApp(workspaceApp || '').filter(doc => !doc.is_child);
  if (!app) return <Empty description="Không tìm thấy ứng dụng trong tổ chức này." />;
  const Icon = /gis/i.test(app.label) ? IconCompass : IconBook;
  return <section className="ovf-welcome" aria-label="Không gian nghiệp vụ">
    <div className="ovf-bulletin">
      <header className="ovf-app-title"><Icon /><div><h1>{app.label}</h1>{app.description && <p>{app.description}</p>}</div></header>
      <h2>Phân hệ nghiệp vụ</h2>
      <div className="ovf-modules">{workspaces.map(item => <button key={item.id} type="button"
        onClick={() => commands.execute('workspace:' + item.id)}>
        {React.createElement(item.icon ?? IconBook)}<span>{item.title}</span><IconRight />
      </button>)}{docs.filter(doc => !workspaces.some(item => item.documents?.some(row => row.app === doc.app && row.name === doc.name))).map(doc => <button key={doc.name} type="button"
        onClick={() => commands.execute(panelIdForDocType(doc.app, doc.name))}>
        <IconFile /><span>{doc.label}{doc.description && <small>{doc.description}</small>}</span><IconRight />
      </button>)}</div>
      {!docs.length && !workspaces.length && <Empty description="Chưa có phân hệ khả dụng." />}
    </div>
  </section>;
}
