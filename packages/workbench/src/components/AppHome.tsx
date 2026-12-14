import type {IDockviewPanelProps} from 'dockview-react';
import { OpenPanels } from './doctype/OpenPanels';
import React, { useState } from 'react';
import { Empty } from '@arco-design/web-react';
import { IconArrowRight, IconBook, IconCalendar, IconCheckCircle, IconDashboard, IconRefresh, IconRight } from '@arco-design/web-react/icon';
import { useWorkbench } from '../WorkbenchContext';
import { panelIdForDocType } from '../registries';
import { workStatus } from '../workItems';
import { CreateMenu, useWorkHome } from './WorkHome';
import { modulePresentation } from './modulePresentation';
import './app-home.css';

function AppInbox() {
  const { appItems, refresh, loading, error } = useWorkHome();
  const { metadata, openDocument } = useWorkbench();
  const [done, setDone] = useState(false);
  const items = appItems.filter(row => {
    const doc = metadata.getDocType(row.app, row.doctype);
    return doc && !doc.is_child && row.status === (done ? 'submitted' : 'draft');
  });
  return <section className="app-inbox" aria-label="Việc được giao">
    <header>
      <h2>Việc được giao</h2>
      <div className="app-inbox-tabs">
        <button type="button" aria-pressed={!done} onClick={() => setDone(false)}>Cần xử lý</button>
        <button type="button" aria-pressed={done} onClick={() => setDone(true)}>Đã duyệt</button>
      </div>
      <button type="button" className="app-reload" aria-label="Làm mới công việc" title="Làm mới công việc" onClick={refresh}><IconRefresh /></button>
    </header>
    {loading ? <p role="status">Đang tải công việc…</p> : error ?
      <p role="alert">Không tải được công việc. <button type="button" onClick={refresh}>Thử lại</button></p> :
      !items.length ? <div className="app-inbox-empty"><IconCheckCircle aria-hidden="true" />
        <span>{done ? 'Chưa có việc đã duyệt.' : 'Bạn không có việc nào cần xử lý.'}</span>
      </div> :
      items.map(item => {
        const label = metadata.getDocType(item.app, item.doctype)?.label;
        return <button key={item.id} type="button" className="app-assignment"
          onClick={() => openDocument?.(item.app, item.doctype, item.document_id)}>
          <span><strong>{item.body || label}</strong><small>{[item.doc_no, item.body && label].filter(Boolean).join(' · ')}</small></span>
          <span className="app-status" data-done={done}>{workStatus(item)}</span>
          {item.due_date && <time dateTime={item.due_date}><IconCalendar /> Hạn {item.due_date.split('-').reverse().join('/')}</time>}
          <IconRight aria-hidden="true" />
        </button>;
      })}
  </section>;
}

export function AppHome({containerApi}:IDockviewPanelProps) {
  const { workspaceApp, metadata, commands, workspaces = [], workspace, health, principal } = useWorkbench();
  const { framework } = useWorkHome();
  const app = metadata.getApps().find(item => item.id === workspaceApp);
  const docs = metadata.getDocTypesByApp(workspaceApp || '').filter(doc => !doc.is_child &&
    !workspaces.some(item => item.documents?.some(row => row.app === doc.app && row.name === doc.name)));
  if (!app) return <Empty description="Không tìm thấy ứng dụng trong tổ chức này." />;
  const overview = framework && !workspace && health?.documents_enabled && principal;
  const description = app.id === 'demo' ? docs.map(doc=>doc.label).join(' · ') : app.description;
  const modules = [
    ...workspaces.map(item => ({ id: 'workspace:' + item.id, title: item.title, icon: item.icon ?? IconBook, tone: 'blue', summary: undefined })),
    ...docs.map(doc => ({ id: panelIdForDocType(doc.app, doc.name), title: doc.label, ...modulePresentation(doc) })),
  ];
  return <section className="app-home" aria-label="Không gian nghiệp vụ">
    <div className="app-home-inner">
      <header className="app-banner">
        <h1>{app.label}</h1>
        {description && <p>{description}</p>}
        <div className="app-shortcuts">
          {overview && <CreateMenu documents={docs} />}
          {containerApi && overview && <OpenPanels dock={containerApi}/>}
          {commands.list().some(item => item.id === 'workbench:reports') && <button type="button" className="app-reports"
            onClick={() => commands.execute('workbench:reports')}><IconDashboard aria-hidden="true" />Báo cáo</button>}
        </div>
      </header>
      <section aria-label="Phân hệ nghiệp vụ">
        <h2>Phân hệ nghiệp vụ</h2>
        <div className="app-modules">{modules.map(({id, title, icon: Icon, tone, summary}) =>
          <button key={id} type="button" aria-label={title} data-tone={tone} onClick={() => commands.execute(id)}>
            <span className="app-glyph"><Icon /></span>
            <IconArrowRight className="app-arrow" aria-hidden="true" />
            <strong>{title}</strong>
            {summary && <small>{summary}</small>}
          </button>)}</div>
        {!modules.length && <Empty description="Chưa có phân hệ khả dụng." />}
      </section>
      {overview && modules.length > 0 && <AppInbox />}
    </div>
  </section>;
}
