import React from 'react';
import { Alert, Button, Tag, Typography } from '@arco-design/web-react';
import { useWorkbench } from '../WorkbenchContext';
import { panelIdForDocType } from '../registries';

export function OverviewPanel() {
  const { metadata, commands, health, openPalette } = useWorkbench();
  const apps = metadata.getApps();
  const doctypes = metadata.getDocTypes();

  return (
    <div className="panel">
      <div className="panel-header">
        <div>
          <h1 className="panel-h1">OpenVietFramework Workbench</h1>
          <Typography.Paragraph className="panel-subtitle">
            Nền tảng ERP điều khiển bằng metadata (Rust / Axum + React / Dockview). Mọi phân hệ,
            DocType và biểu mẫu được nạp động từ máy chủ.
          </Typography.Paragraph>
        </div>
        <div className="panel-actions">
          <Button type="primary" onClick={openPalette}>
            Bảng lệnh (Ctrl+K)
          </Button>
          <Button onClick={() => commands.execute('workbench:reset-layout')}>
            Đặt lại bố cục
          </Button>
        </div>
      </div>

      <Alert
        type="info"
        className="panel-alert"
        content="Môi trường phát triển (SPEC 002 / 006 / 007): hỗ trợ kiểm tra metadata và kiểm định dữ liệu phía máy chủ (stateless). Chưa mở ghi dữ liệu bền vững cho đến khi hoàn thiện cách ly tenant và phân quyền (SPEC 005)."
      />

      <section className="overview-metrics" aria-label="Trạng thái hệ thống">
        <div className="metric-card">
          <span className="metric-label">Trạng thái API</span>
          <strong className="metric-value">
            {health ? `${health.status.toUpperCase()} · ${health.mode}` : 'Đang kết nối...'}
          </strong>
        </div>
        <div className="metric-card">
          <span className="metric-label">Ứng dụng đã đăng ký</span>
          <strong className="metric-value">{apps.length}</strong>
        </div>
        <div className="metric-card">
          <span className="metric-label">DocType khả dụng</span>
          <strong className="metric-value">{doctypes.length}</strong>
        </div>
      </section>

      {apps.map((app) => {
        const appDocTypes = metadata.getDocTypesByApp(app.id);
        return (
          <section key={app.id} className="app-section">
            <div className="app-section-head">
              <h2 className="panel-h2">
                {app.label} <span className="mono-muted">({app.id} · v{app.version})</span>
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
                      Mở biểu mẫu
                    </Button>
                  </div>
                </article>
              ))}
            </div>
          </section>
        );
      })}
    </div>
  );
}
