import React, { useEffect, useState } from 'react';
import { Alert, Button, Tag, Typography } from '@arco-design/web-react';
import { IconApps, IconFile, IconRight, IconSearch, IconDashboard, IconNotification } from '@arco-design/web-react/icon';
import { useWorkbench } from '../WorkbenchContext';
import { normalizeSearchText, panelIdForDocType } from '../registries';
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
      .then((list) => setPlugins(list))
      .catch(() => {});
    return () => controller.abort();
  }, [studioMode]);

  if (!studioMode) {
    const needle = normalizeSearchText(query);
    const matches = (value: string) => normalizeSearchText(value).includes(needle);
    const modules = extensions.filter(ext => matches([ext.title, ...(ext.keywords ?? [])].join(' ')));
    const groups = apps.map(app => {
      const matchApp = matches(app.label + ' ' + app.id);
      const docs = metadata.getDocTypesByApp(app.id).filter(doc =>
        !doc.is_child && (matchApp || matches(doc.label + ' ' + doc.name))
      );
      return { app, docs, matchApp };
    }).filter(group => group.matchApp || group.docs.length);

    return (
      <div className="panel wb-business-home">
        <section className="wb-business-intro">
          <div className="panel-header">
            <div>
              <h1 className="panel-h1">{overviewTitle}</h1>
              <p className="panel-subtitle">
                {principal ? 'Xin chào, ' + principal.user_id + '. Chọn phân hệ để bắt đầu làm việc.' : 'Chọn ứng dụng và danh mục để bắt đầu làm việc.'}
              </p>
            </div>
            {!principal && health?.documents_enabled && <Button type="primary" onClick={openSessionDialog}>Đăng nhập</Button>}
          </div>
          <div className="wb-quick-links">
            <Button type="secondary" icon={<IconSearch />} onClick={openPalette}>Tìm kiếm</Button>
            <Button icon={<IconDashboard />} onClick={() => commands.execute('workbench:reports')}>Báo cáo & Dashboard</Button>
            <Button icon={<IconNotification />} onClick={() => commands.execute('workbench:notifications-jobs')}>Thông báo</Button>
          </div>
        </section>
        <div className="wb-directory">
          <h2 className="wb-home-heading">Ứng dụng của bạn</h2>
          <label className="wb-directory-search">
            <IconSearch aria-hidden="true" />
            <input type="search" aria-label="Lọc ứng dụng và danh mục" placeholder="Lọc ứng dụng và danh mục"
              value={query} onChange={event => setQuery(event.target.value)}
              onKeyDown={event => { if (event.key === 'Escape' && query) { event.preventDefault(); setQuery(''); } }} />
          </label>
        </div>
        {modules.length > 0 && (
          <div className="wb-modules">
            {modules.map(ext => (
              <button key={ext.id} type="button" className="wb-module" aria-label={'Mở ' + ext.title}
                onClick={() => commands.execute('ext:' + ext.id)}>
                <span className="wb-module-badge" aria-hidden="true">{ext.badge || <IconApps />}</span>
                <span><strong>{ext.title}</strong>{ext.commandSubtitle && <small>{ext.commandSubtitle}</small>}</span>
                <IconRight aria-hidden="true" />
              </button>
            ))}
          </div>
        )}
        <div className="wb-home-sections">
          {groups.map(({ app, docs }) => (
              <section key={app.id} className="wb-home-app">
                <header className="wb-home-app-header">
                  <IconApps aria-hidden="true" /><h2>{app.label}</h2><span>{docs.length} danh mục</span>
                </header>
                <div className="wb-home-app-list">
                  {docs.map((doc) => (
                    <button key={doc.name} type="button" className="wb-home-link" onClick={() => commands.execute(panelIdForDocType(doc.app, doc.name))}>
                      <IconFile aria-hidden="true" /><span>{doc.label}</span><IconRight aria-hidden="true" />
                    </button>
                  ))}
                  {!docs.length && <div className="wb-home-empty">Chưa có danh mục.</div>}
                </div>
              </section>
          ))}
          {!groups.length && !modules.length && (
            <div className="wb-home-empty" role="status">
              {needle ? <>Không có kết quả phù hợp. <Button type="text" onClick={() => setQuery('')}>Xóa bộ lọc</Button></> : 'Chưa có ứng dụng khả dụng.'}
            </div>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="panel">
      <div className="panel-header">
        <div>
          <h1 className="panel-h1">{overviewTitle}</h1>
          <Typography.Paragraph className="panel-subtitle">{overviewSubtitle}</Typography.Paragraph>
        </div>
        <div className="panel-actions">
          <Button type="primary" onClick={openPalette}>
            Bảng lệnh (Ctrl+K)
          </Button>
          <Button onClick={() => commands.execute('workbench:doctype-builder')}>
            DocType Builder
          </Button>
          <Button onClick={openSessionDialog}>
            {principal ? `Phiên: ${principal.user_id}` : 'Đăng nhập JWT'}
          </Button>
          <Button onClick={() => commands.execute('workbench:reset-layout')}>
            Đặt lại bố cục
          </Button>
        </div>
      </div>

      {health?.documents_enabled ? (
        <Alert
          type={principal ? 'success' : 'info'}
          className="panel-alert"
          content={
            principal
              ? `Document Engine đang hoạt động (${health.storage_backend}). Đã xác thực với ${principal.user_id} (${principal.roles.join(', ')}) thuộc tenant ${principal.tenant_id}.`
              : `Document Engine đang bật (${health.storage_backend}). Nhấn "Đăng nhập JWT" để nạp Bearer token và sử dụng Danh sách, Tạo/Sửa, Submit/Cancel, DocType Builder và Audit trail.`
          }
        />
      ) : (
        <Alert
          type="info"
          className="panel-alert"
          content="Chế độ xem metadata & kiểm định stateless (SPEC 002 / 006 / 007). Để bật lưu trữ Document Engine có RLS & Cedar (SPEC 003 / 004 / 005), đặt OVF_OIDC_JWKS_URL (hoặc OVF_AUTH_SECRET) và DATABASE_URL khi chạy server."
        />
      )}

      <section className="overview-metrics" aria-label="Trạng thái hệ thống">
        <div className="metric-card">
          <span className="metric-label">Trạng thái API</span>
          <strong className="metric-value">
            {health ? `${health.status.toUpperCase()} · ${health.mode}` : 'Đang kết nối...'}
          </strong>
        </div>
        <div className="metric-card">
          <span className="metric-label">Xác thực / Lưu trữ</span>
          <strong className="metric-value">
            {health
              ? `${(health.auth_mode ?? 'disabled').toUpperCase()} · ${health.storage_backend.toUpperCase()}`
              : '...'}
          </strong>
        </div>
        <div className="metric-card">
          <span className="metric-label">Ứng dụng đã đăng ký</span>
          <strong className="metric-value">{apps.length}</strong>
        </div>
        <div className="metric-card">
          <span className="metric-label">DocType khả dụng</span>
          <strong className="metric-value">
            {standaloneDocTypes.length} (+{doctypes.length - standaloneDocTypes.length} child)
          </strong>
        </div>
      </section>

      {apps.map((app) => {
        const appDocTypes = metadata.getDocTypesByApp(app.id).filter((d) => !d.is_child);
        return (
          <section key={app.id} className="app-section">
            <div className="app-section-head">
              <h2 className="panel-h2">
                {app.label}{' '}
                <span className="mono-muted">
                  ({app.id} · v{app.version})
                </span>
              </h2>
              {app.description && <p className="section-desc">{app.description}</p>}
            </div>

            <div className="doctype-grid">
              {appDocTypes.map((doc) => (
                <article key={`${doc.app}.${doc.name}`} className="doctype-card">
                  <div className="doctype-card-top">
                    <div>
                      <h3 className="doctype-card-title">{doc.label}</h3>
                      <div className="mono-muted">
                        {doc.app}.{doc.name} · v{doc.version}
                      </div>
                    </div>
                    <Tag color={doc.is_submittable ? 'arcoblue' : 'gray'} size="small">
                      {doc.is_submittable ? 'Submittable' : 'Standard'}
                    </Tag>
                  </div>
                  {doc.description && <p className="doctype-card-desc">{doc.description}</p>}
                  <div className="doctype-card-footer">
                    <span className="mono-muted">{doc.fields.length} trường</span>
                    <Button
                      size="small"
                      type="secondary"
                      onClick={() => commands.execute(panelIdForDocType(doc.app, doc.name))}
                    >
                      Mở DocType
                    </Button>
                  </div>
                </article>
              ))}
            </div>
          </section>
        );
      })}

      {plugins.length > 0 && (
        <section className="app-section">
          <div className="app-section-head">
            <h2 className="panel-h2">
              Wasmtime Plugins <span className="mono-muted">(SPEC 019 sandbox)</span>
            </h2>
          </div>
          <div className="doctype-grid">
            {plugins.map((p) => (
              <article key={p.id} className="doctype-card">
                <div className="doctype-card-top">
                  <div>
                    <h3 className="doctype-card-title">{p.label}</h3>
                    <div className="mono-muted">
                      {p.id} · v{p.version}
                    </div>
                  </div>
                  <Tag color="purple" size="small">
                    Wasm
                  </Tag>
                </div>
                {p.description && <p className="doctype-card-desc">{p.description}</p>}
                <div className="doctype-card-footer">
                  <span className="mono-muted">caps: {p.capabilities.join(', ')}</span>
                </div>
              </article>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
