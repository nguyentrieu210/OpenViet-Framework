import React, { useCallback, useEffect, useState } from 'react';
import { Alert, Button, Spin, Tag } from '@arco-design/web-react';
import { useWorkbench } from '../WorkbenchContext';
import type { PluginExecutionReport, PluginManifestInfo } from '../types';

export function PluginManagerPanel() {
  const { health, authToken, principal, openSessionDialog } = useWorkbench();
  const [plugins, setPlugins] = useState<PluginManifestInfo[]>([]);
  const [loading, setLoading] = useState(false);
  const [selectedId, setSelectedId] = useState('');
  const [payloadText, setPayloadText] = useState('{\n  "amount": "1500000",\n  "category": "ENG"\n}');
  const [running, setRunning] = useState(false);
  const [report, setReport] = useState<PluginExecutionReport | null>(null);
  const [error, setError] = useState('');

  const canRun = Boolean(health?.documents_enabled && authToken && principal);

  const loadPlugins = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await fetch('/api/plugins', {
        headers: canRun ? { Authorization: `Bearer ${authToken}` } : undefined,
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const list = (await res.json()) as PluginManifestInfo[];
      setPlugins(list);
      if (list[0] && !selectedId) {
        setSelectedId(list[0].id);
      }
    } catch (err) {
      setError(String(err));
    } finally {
      setLoading(false);
    }
  }, [authToken, canRun, selectedId]);

  useEffect(() => {
    void loadPlugins();
  }, [loadPlugins]);

  const handleRunSandbox = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canRun || !selectedId) return;
    setRunning(true);
    setError('');
    setReport(null);
    try {
      const parsed = JSON.parse(payloadText);
      const res = await fetch(`/api/plugins/${encodeURIComponent(selectedId)}/validate`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${authToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(parsed),
      });
      const body = await res.json();
      if (!res.ok) throw new Error(body.message || `HTTP ${res.status}`);
      setReport(body as PluginExecutionReport);
    } catch (err) {
      setError(String(err));
    } finally {
      setRunning(false);
    }
  };

  return (
    <div className="panel">
      <div className="panel-header">
        <div>
          <h1 className="panel-h1">Wasmtime Plugin Manager (SPEC 019)</h1>
          <p className="panel-subtitle">
            Quản lý và chạy kiểm thử các plugin WebAssembly trong sandbox giới hạn CPU (fuel), bộ
            nhớ và capability — không có quyền truy cập hệ thống tệp hay mạng nền.
          </p>
        </div>
        <div className="panel-actions">
          <Button size="small" loading={loading} onClick={() => void loadPlugins()}>
            Làm mới
          </Button>
        </div>
      </div>

      {error && <Alert type="error" className="panel-alert" content={error} />}

      {loading && plugins.length === 0 ? (
        <div className="panel-center">
          <Spin tip="Đang tải danh sách plugin..." />
        </div>
      ) : (
        <div className="schema-table-wrap" style={{ marginBottom: 20 }}>
          <table className="schema-table">
            <caption>Các plugin Wasmtime đã đăng ký ({plugins.length})</caption>
            <thead>
              <tr>
                <th scope="col">ID</th>
                <th scope="col">Tên</th>
                <th scope="col">Phiên bản</th>
                <th scope="col">Hooks</th>
                <th scope="col">Capabilities</th>
                <th scope="col">Fuel Limit</th>
              </tr>
            </thead>
            <tbody>
              {plugins.map((p) => (
                <tr key={p.id}>
                  <td>
                    <code>{p.id}</code>
                  </td>
                  <td>
                    <strong>{p.label}</strong>
                    {p.description && <div className="mono-muted">{p.description}</div>}
                  </td>
                  <td>
                    <code>v{p.version}</code>
                  </td>
                  <td>
                    {p.hooks.map((h) => (
                      <Tag key={h} size="small" color="arcoblue" style={{ marginRight: 4 }}>
                        {h}
                      </Tag>
                    ))}
                  </td>
                  <td>
                    {p.capabilities.map((c) => (
                      <Tag key={c} size="small" color="green" style={{ marginRight: 4 }}>
                        {c}
                      </Tag>
                    ))}
                  </td>
                  <td>
                    <code>{p.fuel_limit ?? 'default'}</code>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <form className="doc-form" onSubmit={handleRunSandbox}>
        <fieldset className="form-section">
          <legend className="form-section-title">Chạy thử Wasmtime Sandbox</legend>
          {!canRun && (
            <Alert
              type="info"
              className="panel-alert"
              content="Đăng nhập phiên để chạy kiểm thử hook validate trong Wasmtime sandbox."
              action={
                <Button size="mini" type="primary" onClick={openSessionDialog}>
                  Đăng nhập
                </Button>
              }
            />
          )}
          <div className="field-group" style={{ maxWidth: 360, marginBottom: 12 }}>
            <label className="field-label" htmlFor="plugin-select">
              Plugin
            </label>
            <select
              id="plugin-select"
              className="control"
              value={selectedId}
              onChange={(e) => setSelectedId(e.target.value)}
            >
              {plugins.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.label} ({p.id})
                </option>
              ))}
            </select>
          </div>
          <div className="field-group" style={{ marginBottom: 12 }}>
            <label className="field-label" htmlFor="plugin-payload">
              JSON Payload đầu vào
            </label>
            <textarea
              id="plugin-payload"
              className="control control-mono"
              rows={4}
              value={payloadText}
              onChange={(e) => setPayloadText(e.target.value)}
              spellCheck={false}
            />
          </div>
          <Button htmlType="submit" type="primary" size="small" disabled={!canRun || !selectedId} loading={running}>
            Chạy hook validate
          </Button>
        </fieldset>
      </form>

      {report && (
        <div className="payload-preview" style={{ marginTop: 16 }}>
          <div className="panel-title-row" style={{ marginBottom: 8 }}>
            <Tag color="green">Hook: {report.hook}</Tag>
            <Tag color="arcoblue">Fuel consumed: {report.fuel_consumed}</Tag>
          </div>
          <pre>{JSON.stringify(report, null, 2)}</pre>
        </div>
      )}
    </div>
  );
}
