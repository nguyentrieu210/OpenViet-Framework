import React, { useState } from 'react';
import { Alert, Button, Empty, Spin } from '@arco-design/web-react';
import { IconArrowRight, IconBook, IconCalendar, IconCompass, IconFile, IconNotification, IconRefresh, IconRight } from '@arco-design/web-react/icon';
import { useWorkbench } from '../WorkbenchContext';
import { panelIdForDocType } from '../registries';
import { useWorkHome } from './WorkHome';

function Landscape() {
  return <svg viewBox="0 0 600 240" preserveAspectRatio="xMaxYMax slice" aria-hidden="true">
    <circle cx="426" cy="81" r="44" fill="#ffda92"/>
    <path fill="#fff" opacity=".75" d="M190 65h122q0-8-22-10-19-36-49-7-18-6-21 7-21 0-30 10M475 46h125v-12l-38 1q-30-37-49 0-32-1-38 11"/>
    <path fill="#b0d4fb" d="M0 175 156 102l36 9 78-46 86 56 27-7 102 46 115-81v161H0"/>
    <path fill="#81b8ef" d="m214 162 82-47 35 19 60-35 22 13 49-35 138 86v77H190"/>
    <path fill="#5a94dc" d="M0 173q170-83 290-19t310-19v105H0"/>
    <path fill="#80d6cd" d="M600 85Q497 97 447 134t-172 31q-149 0-275 48v27h600"/>
    <path fill="#349fae" d="M600 117q-90 3-173 55t-214 22L0 240h600"/>
    <path fill="#2068ba" d="M600 163q-86-7-170 40t-267 37h437"/>
    <g stroke="#e3ffff" strokeWidth="1.5" fill="none" opacity=".75">
      <path d="M610 94q-85 7-139 45t-201 31M610 103q-76 9-135 45t-214 30M610 112q-75 9-137 46t-223 27M610 130q-85-1-164 48t-218 26M610 142q-76-2-156 44t-219 32M610 154q-70-3-151 40t-227 40M610 180q-79-9-170 40l-60 26M610 197q-93-7-167 49"/>
    </g>
    <g fill="#265991"><path d="m320 49 11 2 11-7-10 11zm31-15 8 2 8-5-7 9zm-52 3 6 1 7-4-6 8z"/></g>
  </svg>;
}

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
