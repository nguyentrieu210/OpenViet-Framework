import { documentTile, ModuleGrid } from './ModuleGrid';
import { useEffect, useState } from 'react';
import { Alert, Button } from '@arco-design/web-react';
import { IconApps, IconSearch, IconDashboard, IconNotification } from '@arco-design/web-react/icon';
import { useWorkbench } from '../WorkbenchContext';
import { normalizeSearchText } from '../registries';
import type { PluginManifestInfo } from '../types';

export function OverviewPanel() {
  const {
    metadata,
    commands,
    health,
    principal,
    extensions = [],
    overviewTitle,
    overviewSubtitle,
    studioMode,
    openPalette,
    openSessionDialog,
  } = useWorkbench();
  const [plugins, setPlugins] = useState<PluginManifestInfo[]>([]);
  const [query, setQuery] = useState('');
  const apps = metadata.getApps();
  const doctypes = metadata.getDocTypes();
  const standaloneDocTypes = doctypes.filter((d) => !d.is_child);

  useEffect(() => {
    if (!studioMode) return;
    const controller = new AbortController();
    fetch('/api/plugins', { signal: controller.signal })
      .then((r) => (r.ok ? (r.json() as Promise<PluginManifestInfo[]>) : []))
      .then(list => { if (!controller.signal.aborted && Array.isArray(list)) setPlugins(list); })
      .catch(() => {});
    return () => controller.abort();
  }, [studioMode]);

  const needle = normalizeSearchText(query);
  const matches = (value:string) => normalizeSearchText(value).includes(needle);
  const groups = apps.map(app => {
    const all = matches(app.label + ' ' + app.id);
    const docs = metadata.getDocTypesByApp(app.id).filter(doc =>
      !doc.is_child && (all || matches(doc.label + ' ' + doc.name)));
    return {app, docs};
  }).filter(({app, docs}) => docs.length || matches(app.label + ' ' + app.id));
  const modules = studioMode ? [] : extensions.filter(ext =>
    matches([ext.title, ...(ext.keywords ?? [])].join(' '))).map(ext => ({
      id:'ext:' + ext.id, title:ext.title, label:'Mở ' + ext.title,
      icon:ext.badge || <IconApps/>, summary:ext.commandSubtitle,
    }));
  const visiblePlugins = studioMode ? plugins.filter(p => matches(p.label + ' ' + p.id)) : [];
  return <div className="app-home">
    <div className="app-home-inner">
      <header className="app-banner">
        <h1>{studioMode ? 'Developer Studio' : overviewTitle}</h1>
        {overviewSubtitle && <p>{overviewSubtitle}</p>}
        <div className="app-shortcuts">
          {studioMode && <Button type="primary" onClick={()=>commands.execute('workbench:doctype-builder')}>DocType Builder</Button>}
          <Button icon={<IconSearch/>} onClick={openPalette}>Bảng lệnh (Ctrl+K)</Button>
          {studioMode ? <Button onClick={()=>commands.execute('workbench:reset-layout')}>Đặt lại bố cục</Button> : <>
            <Button icon={<IconDashboard/>} onClick={()=>commands.execute('workbench:reports')}>Báo cáo & Dashboard</Button>
            <Button icon={<IconNotification/>} onClick={()=>commands.execute('workbench:notifications-jobs')}>Thông báo</Button>
          </>}
          {!principal && health?.documents_enabled && <Button onClick={openSessionDialog}>{studioMode ? 'Đăng nhập JWT' : 'Đăng nhập'}</Button>}
        </div>
      </header>
      {studioMode && <details className="studio-system">
        <summary>Trạng thái hệ thống · {health?.status?.toUpperCase() || 'Đang kết nối…'} · {apps.length} ứng dụng · {standaloneDocTypes.length} DocType</summary>
        <dl>
          <div><dt>API</dt><dd>{health?.mode || health?.status || 'Đang kết nối…'}</dd></div>
          <div><dt>Lưu trữ</dt><dd>{health?.storage_backend || 'Chưa cấu hình'}</dd></div>
          <div><dt>Xác thực</dt><dd>{health?.auth_mode || 'Chưa cấu hình'}</dd></div>
          <div><dt>Vai trò</dt><dd>{principal?.roles.join(', ') || 'Chưa đăng nhập'}</dd></div>
          <div><dt>Bảng con</dt><dd>{doctypes.length - standaloneDocTypes.length}</dd></div>
        </dl>
      </details>}
      {studioMode && health && !health.documents_enabled && <Alert type="info" content="Chế độ xem metadata. Hãy cấu hình xác thực và cơ sở dữ liệu để lưu chứng từ."/>}
      <div className="wb-directory">
        <h2>Ứng dụng của bạn</h2>
        <label className="wb-directory-search">
          <IconSearch aria-hidden="true" />
          <input type="search" aria-label="Lọc ứng dụng và danh mục" placeholder="Lọc ứng dụng và danh mục"
            value={query} onChange={event => setQuery(event.target.value)}
            onKeyDown={event => { if (event.key === 'Escape' && query) { event.preventDefault(); setQuery(''); } }} />
        </label>
      </div>
      {!!modules.length && <ModuleGrid items={modules}/>}
      {groups.map(({app,docs}) => <section key={app.id}>
        <h2>{app.label} {studioMode && <small className="mono-muted">{app.id} · v{app.version}</small>}</h2>
        {studioMode && app.description && <p className="mono-muted">{app.description}</p>}
        {docs.length ? <ModuleGrid items={docs.map(doc=>documentTile(doc,studioMode))}/> : <p>Chưa có danh mục.</p>}
      </section>)}
      {!!visiblePlugins.length && <section>
        <h2>Wasmtime Plugins</h2>
        {visiblePlugins.map(p => <details className="studio-system" key={p.id}>
          <summary>{p.label} · {p.id} · v{p.version}</summary>
          {p.description && <p>{p.description}</p>}
          <p>Quyền truy cập · {p.capabilities.join(', ') || 'Không có'}</p>
        </details>)}
      </section>}
      {!groups.length && !modules.length && !visiblePlugins.length && <div role="status">
        {needle ? <>Không có kết quả phù hợp. <Button type="text" onClick={()=>setQuery('')}>Xóa bộ lọc</Button></> : 'Chưa có ứng dụng khả dụng.'}
      </div>}
    </div>
  </div>;
}
