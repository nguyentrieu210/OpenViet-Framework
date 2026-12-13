import React from 'react';
import { Empty } from '@arco-design/web-react';
import { IconBook, IconCompass, IconFile, IconRight } from '@arco-design/web-react/icon';
import { useWorkbench } from '../WorkbenchContext';
import { panelIdForDocType } from '../registries';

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
