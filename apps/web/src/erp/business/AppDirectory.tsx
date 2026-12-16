import { useState } from 'react';
import { AppTile, DirectoryTools, Landscape, normalizeSearchText, panelIdForDocType, useWorkbench } from '@openviet-framework/workbench';
import { appUrl, ERP_WORKSPACES } from './catalog';
import './directory.css';

export function AppDirectory() {
  const { commands, metadata, health, principal, openSessionDialog, workspaces,moduleSettings } = useWorkbench();
  const [query, setQuery] = useState('');
  const [list, setList] = useState(false);
  const needle = normalizeSearchText(query);
  const matches = (value: string) => normalizeSearchText(value).includes(needle);
  const enabled = (workspaces??[]).flatMap(item=>ERP_WORKSPACES.filter(app=>app.id===item.id));
  const shortcuts = needle ? enabled.flatMap(app => (app.documents ?? []).flatMap(({app:scope,name})=>{
    const doc=metadata.getDocType(scope,name);
    if(!doc || doc.is_child || !matches([doc.label,doc.name,app.title].join(' '))) return [];
    return [{key:panelIdForDocType(scope,name),label:doc.label,group:app.title}];
  })) : [];
  const apps = enabled.filter(app =>
    matches([app.title, app.summary, ...(app.keywords ?? [])].join(' ')));
  // Preserve access to tenant-defined documents outside the built-in business apps.
  const other = metadata.getDocTypes().filter(doc => !doc.is_child &&
    !ERP_WORKSPACES.some(app => app.documents?.some(d => d.app === doc.app && d.name === doc.name)) &&
    matches(doc.label + ' ' + doc.name));

  return <div className="erp-directory">
    <div className="erp-catalog">
      <header>
        <Landscape />
        <div><h1>Quản trị doanh nghiệp</h1>
          <DirectoryTools query={query} onQuery={setQuery} list={list} onList={setList}
            onEnter={() => {
              const exact=shortcuts.filter(doc=>normalizeSearchText(doc.label)===needle);
              if (exact.length===1 && !other.length) commands.execute(exact[0].key);
              else if (apps.length === 1 && !other.length && !shortcuts.length) commands.execute('workspace:' + apps[0].id);
              else if (!apps.length && shortcuts.length+other.length===1)
                commands.execute(shortcuts[0]?.key ?? panelIdForDocType(other[0].app,other[0].name));
            }} />
        </div>
      </header>
      {health?.documents_enabled && !principal &&
        <button type="button" className="erp-signin" onClick={openSessionDialog}>Đăng nhập để làm việc với dữ liệu</button>}
      {!!shortcuts.length && <section className="erp-shortcuts" aria-label="Mở nhanh danh mục">
        {shortcuts.map(doc=><button type="button" key={doc.key} onClick={()=>commands.execute(doc.key)}>
          <strong>{doc.label}</strong><small>{doc.group}</small>
        </button>)}
      </section>}
      <nav aria-label="Ứng dụng ERP" className="ov-directory" data-list={list}>
        {apps.map(({ id, icon: Icon, title, summary }) =>
          <AppTile key={id} id={id} title={title} summary={summary} icon={<Icon />}
            detail={moduleSettings?.pins.includes(id)?'Đã ghim':undefined} href={appUrl(id).href} onOpen={() => commands.execute('workspace:' + id)} />)}
      </nav>
      {other.length > 0 && <section>
        <h2>Danh mục khác</h2>
        {other.map(doc => {
          const key = panelIdForDocType(doc.app, doc.name);
          return <button key={key} type="button" onClick={() => commands.execute(key)}>{doc.label}</button>;
        })}
      </section>}
      {!apps.length && !other.length && !shortcuts.length && <p role="status">{moduleSettings && !enabled.length ? "Công ty chưa bật phân hệ nào." : "Không tìm thấy ứng dụng phù hợp."}</p>}
    </div>
  </div>;
}
