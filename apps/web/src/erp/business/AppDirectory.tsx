import { useState } from 'react';
import { AppTile, DirectoryTools, Landscape, normalizeSearchText, panelIdForDocType, useWorkbench } from '@openviet-framework/workbench';
import { appUrl, ERP_WORKSPACES } from './catalog';
import './directory.css';

export function AppDirectory() {
  const { commands, metadata, health, principal, openSessionDialog, workspaces } = useWorkbench();
  const [query, setQuery] = useState('');
  const [list, setList] = useState(false);
  const needle = normalizeSearchText(query);
  const matches = (value: string) => normalizeSearchText(value).includes(needle);
  const apps = ERP_WORKSPACES.filter(app => workspaces?.includes(app) &&
    matches([app.title, app.summary, ...(app.keywords ?? [])].join(' ')));
  // Preserve access to tenant-defined documents outside the built-in business apps.
  const other = metadata.getDocTypes().filter(doc => !doc.is_child &&
    !ERP_WORKSPACES.some(app => app.documents?.some(d => d.app === doc.app && d.name === doc.name)) &&
    matches(doc.label + ' ' + doc.name));

  return <div className="erp-directory">
    <div className="erp-catalog">
      <header>
        <Landscape />
        <div><h1>Ứng dụng ERP</h1>
          <DirectoryTools query={query} onQuery={setQuery} list={list} onList={setList}
            onEnter={() => {
              if (apps.length === 1 && !other.length) commands.execute('workspace:' + apps[0].id);
            }} />
        </div>
      </header>
      {health?.documents_enabled && !principal &&
        <button type="button" className="erp-signin" onClick={openSessionDialog}>Đăng nhập để làm việc với dữ liệu</button>}
      <nav aria-label="Ứng dụng ERP" className="ov-directory" data-list={list}>
        {apps.map(({ id, icon: Icon, title, summary }) =>
          <AppTile key={id} id={id} title={title} summary={summary} icon={<Icon />}
            href={appUrl(id).href} onOpen={() => commands.execute('workspace:' + id)} />)}
      </nav>
      {other.length > 0 && <section>
        <h2>Danh mục khác</h2>
        {other.map(doc => {
          const key = panelIdForDocType(doc.app, doc.name);
          return <button key={key} type="button" onClick={() => commands.execute(key)}>{doc.label}</button>;
        })}
      </section>}
      {!apps.length && !other.length && <p role="status">Không tìm thấy ứng dụng hoặc danh mục phù hợp.</p>}
    </div>
  </div>;
}
