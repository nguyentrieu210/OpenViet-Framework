import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Alert, Button, Spin, Tag } from '@arco-design/web-react';
import { useWorkbench } from '../WorkbenchContext';
import type { ReportResult, SavedReport } from '../types';

export function ReportBuilderPanel() {
  const { metadata, health, authToken, principal, openSessionDialog } = useWorkbench();
  const standaloneDocTypes = useMemo(
    () => metadata.getDocTypes().filter((d) => !d.is_child),
    [metadata]
  );

  const [selectedKey, setSelectedKey] = useState<string>(() =>
    standaloneDocTypes[0] ? `${standaloneDocTypes[0].app}.${standaloneDocTypes[0].name}` : ''
  );
  const [statusFilter, setStatusFilter] = useState<string>('');
  const [groupBy, setGroupBy] = useState<string>('');
  const [aggregateField, setAggregateField] = useState<string>('');
  const [aggregateOp, setAggregateOp] = useState<string>('count');
  const [chartType, setChartType] = useState<'table' | 'bar' | 'kpi'>('bar');

  const [reportName, setReportName] = useState('');
  const [reportLabel, setReportLabel] = useState('');

  const [savedReports, setSavedReports] = useState<SavedReport[]>([]);
  const [result, setResult] = useState<ReportResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const canUse = Boolean(health?.documents_enabled && authToken && principal);
  const selectedDoc = useMemo(() => {
    const [app, name] = selectedKey.split('.');
    return standaloneDocTypes.find((d) => d.app === app && d.name === name) ?? standaloneDocTypes[0];
  }, [selectedKey, standaloneDocTypes]);

  useEffect(() => {
    if (!selectedKey && standaloneDocTypes[0]) {
      setSelectedKey(`${standaloneDocTypes[0].app}.${standaloneDocTypes[0].name}`);
    }
  }, [selectedKey, standaloneDocTypes]);

  const loadSaved = useCallback(async () => {
    if (!canUse) return;
    try {
      const res = await fetch('/api/reports', {
        headers: { Authorization: `Bearer ${authToken}` },
      });
      if (res.ok) {
        setSavedReports((await res.json()) as SavedReport[]);
      }
    } catch {
      // Non-fatal
    }
  }, [authToken, canUse]);

  useEffect(() => {
    void loadSaved();
  }, [loadSaved]);

  const buildQueryBody = () => {
    if (!selectedDoc) return null;
    return {
      app: selectedDoc.app,
      doctype: selectedDoc.name,
      columns: [],
      group_by: groupBy || null,
      aggregate_field: groupBy && aggregateOp !== 'count' ? aggregateField || null : null,
      aggregate_op: groupBy ? aggregateOp : null,
      status_filter: statusFilter || null,
      limit: 500,
    };
  };

  const handleRun = async () => {
    const body = buildQueryBody();
    if (!body || !canUse) return;
    setLoading(true);
    setError('');
    setNotice('');
    try {
      const res = await fetch('/api/reports/run', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${authToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(body),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.message || `HTTP ${res.status}`);
      setResult(data as ReportResult);
    } catch (err) {
      setError(String(err));
    } finally {
      setLoading(false);
    }
  };

  const handleExportCsv = async () => {
    const body = buildQueryBody();
    if (!body || !canUse) return;
    setError('');
    try {
      const res = await fetch('/api/reports/export.csv', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${authToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(body),
      });
      if (!res.ok) throw new Error(`Xuất CSV thất bại (HTTP ${res.status})`);
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${body.app}_${body.doctype}_report.csv`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch (err) {
      setError(String(err));
    }
  };

  const handleSaveReport = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedDoc || !canUse || !reportName.trim() || !reportLabel.trim()) return;
    setSaving(true);
    setError('');
    setNotice('');
    try {
      const res = await fetch('/api/reports', {
        method: 'PUT',
        headers: {
          Authorization: `Bearer ${authToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          name: reportName.trim(),
          label: reportLabel.trim(),
          app: selectedDoc.app,
          doctype: selectedDoc.name,
          columns: [],
          group_by: groupBy || null,
          aggregate_field: groupBy && aggregateOp !== 'count' ? aggregateField || null : null,
          aggregate_op: groupBy ? aggregateOp : null,
          status_filter: statusFilter || null,
          chart_type: chartType,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.message || `HTTP ${res.status}`);
      setNotice(`Đã lưu báo cáo "${reportLabel.trim()}".`);
      await loadSaved();
    } catch (err) {
      setError(String(err));
    } finally {
      setSaving(false);
    }
  };

  const applySavedReport = (rep: SavedReport) => {
    setSelectedKey(`${rep.app}.${rep.doctype}`);
    setStatusFilter(rep.status_filter ?? '');
    setGroupBy(rep.group_by ?? '');
    setAggregateField(rep.aggregate_field ?? '');
    setAggregateOp(rep.aggregate_op ?? 'count');
    setChartType((rep.chart_type as 'table' | 'bar' | 'kpi') || 'table');
    setReportName(rep.name);
    setReportLabel(rep.label);
  };

  const handleDeleteSaved = async (id: string) => {
    if (!canUse) return;
    try {
      const res = await fetch(`/api/reports/${id}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${authToken}` },
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      await loadSaved();
    } catch (err) {
      setError(String(err));
    }
  };

  const maxChartVal = useMemo(() => {
    if (!result || result.chart_series.length === 0) return 1;
    const nums = result.chart_series.map((p) => Math.abs(Number(p.value) || p.count));
    return Math.max(1, ...nums);
  }, [result]);

  const numericFields = useMemo(
    () =>
      selectedDoc?.fields.filter(
        (f) => f.field_type === 'decimal' || f.field_type === 'integer'
      ) ?? [],
    [selectedDoc]
  );

  return (
    <div className="panel">
      <div className="panel-header">
        <div>
          <h1 className="panel-h1">Report &amp; Dashboard Builder (SPEC 009)</h1>
          <p className="panel-subtitle">
            Truy vấn động theo bất kỳ DocType nào, nhóm &amp; tổng hợp số học chính xác{' '}
            <code>Decimal</code>, tuân thủ phân quyền RBAC/ẩn trường và xuất CSV an toàn.
          </p>
        </div>
        <div className="panel-actions">
          <Button size="small" type="primary" disabled={!canUse} loading={loading} onClick={() => void handleRun()}>
            Chạy báo cáo
          </Button>
          <Button size="small" disabled={!canUse} onClick={() => void handleExportCsv()}>
            Xuất CSV
          </Button>
        </div>
      </div>

      {!health?.documents_enabled ? (
        <Alert
          type="info"
          className="panel-alert"
          content="Document Engine đang tắt. Bật xác thực và lưu trữ để chạy báo cáo động."
        />
      ) : !principal ? (
        <Alert
          type="info"
          className="panel-alert"
          content="Đăng nhập để xây dựng báo cáo động và quản lý bảng điều khiển của tenant."
          action={
            <Button size="mini" type="primary" onClick={openSessionDialog}>
              Đăng nhập
            </Button>
          }
        />
      ) : (
        <>
          {error && <Alert type="error" className="panel-alert" content={error} />}
          {notice && <Alert type="success" className="panel-alert" content={notice} />}

          <div className="doc-form" style={{ marginBottom: 16 }}>
            <fieldset className="form-section">
              <legend className="form-section-title">Cấu hình truy vấn báo cáo</legend>
              <div className="form-grid">
                <div className="field-group">
                  <label className="field-label" htmlFor="rpt-doctype">
                    DocType nguồn
                  </label>
                  <select
                    id="rpt-doctype"
                    className="control"
                    value={selectedDoc ? `${selectedDoc.app}.${selectedDoc.name}` : ''}
                    onChange={(e) => {
                      setSelectedKey(e.target.value);
                      setGroupBy('');
                      setAggregateField('');
                    }}
                  >
                    {standaloneDocTypes.map((d) => (
                      <option key={`${d.app}.${d.name}`} value={`${d.app}.${d.name}`}>
                        {d.label} ({d.app}.{d.name})
                      </option>
                    ))}
                  </select>
                </div>

                <div className="field-group">
                  <label className="field-label" htmlFor="rpt-status">
                    Lọc trạng thái
                  </label>
                  <select
                    id="rpt-status"
                    className="control"
                    value={statusFilter}
                    onChange={(e) => setStatusFilter(e.target.value)}
                  >
                    <option value="">Tất cả</option>
                    <option value="draft">Draft</option>
                    <option value="submitted">Submitted</option>
                    <option value="cancelled">Cancelled</option>
                  </select>
                </div>

                <div className="field-group">
                  <label className="field-label" htmlFor="rpt-group">
                    Nhóm theo (Group By)
                  </label>
                  <select
                    id="rpt-group"
                    className="control"
                    value={groupBy}
                    onChange={(e) => setGroupBy(e.target.value)}
                  >
                    <option value="">Không nhóm (dạng bảng chi tiết)</option>
                    <option value="status">Trạng thái (status)</option>
                    <option value="created_by">Người tạo (created_by)</option>
                    {selectedDoc?.fields
                      .filter((f) => f.field_type !== 'table')
                      .map((f) => (
                        <option key={f.name} value={f.name}>
                          {f.label} ({f.name})
                        </option>
                      ))}
                  </select>
                </div>

                {groupBy && (
                  <>
                    <div className="field-group">
                      <label className="field-label" htmlFor="rpt-op">
                        Phép tổng hợp
                      </label>
                      <select
                        id="rpt-op"
                        className="control"
                        value={aggregateOp}
                        onChange={(e) => setAggregateOp(e.target.value)}
                      >
                        <option value="count">Đếm số bản ghi (COUNT)</option>
                        <option value="sum">Tổng (SUM)</option>
                        <option value="avg">Trung bình (AVG)</option>
                        <option value="min">Nhỏ nhất (MIN)</option>
                        <option value="max">Lớn nhất (MAX)</option>
                      </select>
                    </div>
                    {aggregateOp !== 'count' && (
                      <div className="field-group">
                        <label className="field-label" htmlFor="rpt-agg-field">
                          Trường số cần tổng hợp
                        </label>
                        <select
                          id="rpt-agg-field"
                          className="control"
                          value={aggregateField}
                          onChange={(e) => setAggregateField(e.target.value)}
                        >
                          <option value="">-- Chọn trường số --</option>
                          {numericFields.map((f) => (
                            <option key={f.name} value={f.name}>
                              {f.label} ({f.name})
                            </option>
                          ))}
                        </select>
                      </div>
                    )}
                  </>
                )}

                <div className="field-group">
                  <label className="field-label" htmlFor="rpt-chart">
                    Hiển thị Dashboard
                  </label>
                  <select
                    id="rpt-chart"
                    className="control"
                    value={chartType}
                    onChange={(e) => setChartType(e.target.value as 'table' | 'bar' | 'kpi')}
                  >
                    <option value="bar">Biểu đồ cột ngang + Bảng</option>
                    <option value="kpi">Thẻ KPI + Bảng</option>
                    <option value="table">Chỉ hiển thị bảng</option>
                  </select>
                </div>
              </div>
            </fieldset>
          </div>

          <form className="inline-create-bar" onSubmit={handleSaveReport} style={{ marginBottom: 16 }}>
            <input
              className="control"
              placeholder="Mã báo cáo (vd: req_by_cat)"
              value={reportName}
              onChange={(e) => setReportName(e.target.value)}
            />
            <input
              className="control"
              placeholder="Tiêu đề báo cáo"
              value={reportLabel}
              onChange={(e) => setReportLabel(e.target.value)}
            />
            <Button htmlType="submit" size="small" loading={saving}>
              Lưu báo cáo
            </Button>
          </form>

          {loading && (
            <div className="panel-center">
              <Spin tip="Đang tính toán báo cáo..." />
            </div>
          )}

          {result && (
            <div style={{ marginBottom: 20 }}>
              <div className="panel-title-row" style={{ marginBottom: 12 }}>
                <Tag color="arcoblue">Tổng bản ghi: {result.total_records}</Tag>
                <Tag color="green">Số dòng kết quả: {result.rows.length}</Tag>
                <span className="mono-muted">
                  Tạo lúc {new Date(result.generated_at).toLocaleString('vi-VN')}
                </span>
              </div>

              {chartType === 'kpi' && result.chart_series.length > 0 && (
                <div className="form-grid" style={{ marginBottom: 16 }}>
                  {result.chart_series.map((pt) => (
                    <div
                      key={pt.label}
                      style={{
                        border: '1px solid var(--border, #e5e7eb)',
                        borderRadius: 8,
                        padding: 12,
                        background: '#fff',
                      }}
                    >
                      <div className="mono-muted" style={{ fontSize: 12 }}>
                        {pt.label}
                      </div>
                      <div style={{ fontSize: 22, fontWeight: 700, marginTop: 4 }}>{pt.value}</div>
                      <div className="mono-muted" style={{ fontSize: 11 }}>
                        {pt.count} bản ghi
                      </div>
                    </div>
                  ))}
                </div>
              )}

              {chartType === 'bar' && result.chart_series.length > 0 && (
                <div
                  style={{
                    border: '1px solid var(--border, #e5e7eb)',
                    borderRadius: 8,
                    padding: 12,
                    marginBottom: 16,
                    background: '#fff',
                  }}
                >
                  {result.chart_series.map((pt) => {
                    const num = Math.abs(Number(pt.value) || pt.count);
                    const pct = Math.max(4, Math.round((num / maxChartVal) * 100));
                    return (
                      <div key={pt.label} style={{ marginBottom: 8 }}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 13 }}>
                          <strong>{pt.label}</strong>
                          <code>
                            {pt.value} ({pt.count})
                          </code>
                        </div>
                        <div style={{ background: '#f3f4f6', borderRadius: 4, height: 10, marginTop: 4 }}>
                          <div
                            style={{
                              width: `${pct}%`,
                              background: '#165dff',
                              height: '100%',
                              borderRadius: 4,
                            }}
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}

              <div className="schema-table-wrap">
                <table className="schema-table">
                  <caption>
                    Kết quả báo cáo {result.app}.{result.doctype}
                  </caption>
                  <thead>
                    <tr>
                      {result.columns.map((c) => (
                        <th key={c} scope="col">
                          {c}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {result.rows.length === 0 ? (
                      <tr>
                        <td colSpan={Math.max(1, result.columns.length)} className="table-empty-cell">
                          Không có dữ liệu khớp bộ lọc.
                        </td>
                      </tr>
                    ) : (
                      result.rows.map((row, idx) => (
                        <tr key={idx}>
                          {result.columns.map((col) => (
                            <td key={col}>
                              {row[col] === null || row[col] === undefined ? '—' : String(row[col])}
                            </td>
                          ))}
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {savedReports.length > 0 && (
            <div className="schema-table-wrap">
              <table className="schema-table">
                <caption>Báo cáo đã lưu trong tenant ({savedReports.length})</caption>
                <thead>
                  <tr>
                    <th scope="col">Tên báo cáo</th>
                    <th scope="col">DocType</th>
                    <th scope="col">Nhóm / Tổng hợp</th>
                    <th scope="col">Hiển thị</th>
                    <th scope="col">Thao tác</th>
                  </tr>
                </thead>
                <tbody>
                  {savedReports.map((rep) => (
                    <tr key={rep.id}>
                      <td>
                        <strong>{rep.label}</strong> (<code>{rep.name}</code>)
                      </td>
                      <td>
                        <code>
                          {rep.app}.{rep.doctype}
                        </code>
                      </td>
                      <td>
                        {rep.group_by
                          ? `${rep.group_by} (${rep.aggregate_op ?? 'count'}${rep.aggregate_field ? `:${rep.aggregate_field}` : ''})`
                          : 'Chi tiết'}
                      </td>
                      <td>
                        <Tag size="small">{rep.chart_type}</Tag>
                      </td>
                      <td>
                        <div className="panel-actions">
                          <Button size="mini" onClick={() => applySavedReport(rep)}>
                            Nạp
                          </Button>
                          <Button
                            size="mini"
                            status="danger"
                            onClick={() => void handleDeleteSaved(rep.id)}
                          >
                            Xóa
                          </Button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
    </div>
  );
}
