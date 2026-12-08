import React, { useState } from 'react';
import { Alert, Button, Tabs, Tag } from '@arco-design/web-react';
import { useWorkbench } from '../WorkbenchContext';
import { panelIdForDocType } from '../registries';
import type {
  FieldType,
  FrappeImportReport,
  RegisteredDocType,
  SchemaVersionEntry,
} from '../types';

interface DraftField {
  name: string;
  label: string;
  field_type: Exclude<FieldType, 'table'>;
  required: boolean;
  in_list_view: boolean;
  unique: boolean;
  options: string;
  target_doctype: string;
  scale: string;
}

function emptyField(): DraftField {
  return {
    name: '',
    label: '',
    field_type: 'text',
    required: false,
    in_list_view: true,
    unique: false,
    options: '',
    target_doctype: '',
    scale: '',
  };
}

const SAMPLE_FRAPPE_JSON = JSON.stringify(
  {
    doctype: 'DocType',
    name: 'Helpdesk Case',
    is_submittable: 0,
    autoname: 'naming_series:HD-.YYYY.-.####',
    title_field: 'subject',
    fields: [
      { fieldname: 'sec_1', label: 'Thông tin chính', fieldtype: 'Section Break' },
      { fieldname: 'subject', label: 'Tiêu đề', fieldtype: 'Data', reqd: 1, in_list_view: 1 },
      { fieldname: 'category', label: 'Danh mục', fieldtype: 'Link', options: 'Category', in_list_view: 1 },
      {
        fieldname: 'priority',
        label: 'Mức ưu tiên',
        fieldtype: 'Select',
        options: 'Low\nMedium\nHigh',
        default: 'Medium',
        reqd: 1,
        in_list_view: 1,
      },
      { fieldname: 'estimated_budget', label: 'Dự toán', fieldtype: 'Currency' },
      { fieldname: 'description', label: 'Chi tiết', fieldtype: 'Text' },
    ],
  },
  null,
  2
);

export function DocTypeBuilderPanel() {
  const {
    metadata,
    commands,
    authToken,
    principal,
    health,
    openSessionDialog,
    refreshCustomDocTypes,
  } = useWorkbench();

  const [name, setName] = useState('SupportTicket');
  const [label, setLabel] = useState('Phiếu hỗ trợ');
  const [description, setDescription] = useState('DocType tùy chỉnh tạo động theo tenant.');
  const [namingSeries, setNamingSeries] = useState('TKT-.YYYY.-.####');
  const [isSubmittable, setIsSubmittable] = useState(false);
  const [titleField, setTitleField] = useState('subject');
  const [fields, setFields] = useState<DraftField[]>([
    {
      name: 'subject',
      label: 'Tiêu đề',
      field_type: 'text',
      required: true,
      in_list_view: true,
      unique: false,
      options: '',
      target_doctype: '',
      scale: '',
    },
    {
      name: 'severity',
      label: 'Mức độ',
      field_type: 'select',
      required: true,
      in_list_view: true,
      unique: false,
      options: 'low, medium, high',
      target_doctype: '',
      scale: '',
    },
  ]);

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [createdDoc, setCreatedDoc] = useState<RegisteredDocType | null>(null);
  const [editingName, setEditingName] = useState<string | null>(null);
  const [changeNote, setChangeNote] = useState('');
  const [historyTarget, setHistoryTarget] = useState<string | null>(null);
  const [historyRows, setHistoryRows] = useState<SchemaVersionEntry[]>([]);

  // Frappe Importer (SPEC 018) state
  const [frappeJson, setFrappeJson] = useState(SAMPLE_FRAPPE_JSON);
  const [frappeLoading, setFrappeLoading] = useState(false);
  const [frappeError, setFrappeError] = useState('');
  const [frappeReport, setFrappeReport] = useState<FrappeImportReport | null>(null);
  const [frappeAppliedName, setFrappeAppliedName] = useState('');

  const customDocs = metadata.getDocTypesByApp('custom').filter((d) => !d.is_child);
  const isAdmin = Boolean(principal?.roles.includes('admin'));

  const updateField = (idx: number, patch: Partial<DraftField>) => {
    setFields((prev) => prev.map((f, i) => (i === idx ? { ...f, ...patch } : f)));
  };

  const addField = () => setFields((prev) => [...prev, emptyField()]);
  const removeField = (idx: number) =>
    setFields((prev) => (prev.length > 1 ? prev.filter((_, i) => i !== idx) : prev));

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!authToken) {
      openSessionDialog();
      return;
    }
    setSubmitting(true);
    setError('');
    setCreatedDoc(null);
    try {
      const payload = {
        name: name.trim(),
        label: label.trim(),
        version: 1,
        description: description.trim() || undefined,
        is_submittable: isSubmittable,
        is_child: false,
        naming_series: namingSeries.trim() || undefined,
        title_field: titleField.trim() || undefined,
        fields: fields.map((f) => {
          const item: Record<string, unknown> = {
            name: f.name.trim(),
            label: f.label.trim(),
            field_type: f.field_type,
            required: f.required,
            in_list_view: f.in_list_view,
            unique: f.unique,
          };
          if (f.field_type === 'select') {
            item.options = f.options
              .split(',')
              .map((s) => s.trim())
              .filter(Boolean);
          }
          if (f.field_type === 'link' && f.target_doctype.trim()) {
            item.target_doctype = f.target_doctype.trim();
          }
          if (f.field_type === 'decimal' && f.scale.trim() !== '') {
            item.scale = Number(f.scale.trim());
          }
          return item;
        }),
      };

      const isEdit = Boolean(editingName);
      const url = isEdit
        ? `/api/custom-doctypes/${encodeURIComponent(editingName!)}`
        : '/api/custom-doctypes';
      const res = await fetch(url, {
        method: isEdit ? 'PUT' : 'POST',
        headers: {
          Authorization: `Bearer ${authToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(
          isEdit
            ? { doctype: payload, change_note: changeNote.trim() || undefined }
            : payload
        ),
      });
      const body = await res.json();
      if (!res.ok) {
        throw new Error(body.message || body.error || `HTTP ${res.status}`);
      }
      const created = body as RegisteredDocType;
      await refreshCustomDocTypes();
      setCreatedDoc(created);
      setEditingName(null);
      setChangeNote('');
    } catch (err) {
      setError(String(err));
    } finally {
      setSubmitting(false);
    }
  };

  const startEditDocType = (doc: RegisteredDocType) => {
    setEditingName(doc.name);
    setName(doc.name);
    setLabel(doc.label);
    setDescription(doc.description ?? '');
    setNamingSeries(doc.naming_series ?? '');
    setIsSubmittable(doc.is_submittable);
    setTitleField(doc.title_field ?? '');
    setChangeNote('');
    setFields(
      doc.fields
        .filter((f) => f.field_type !== 'table')
        .map((f) => ({
          name: f.name,
          label: f.label,
          field_type: f.field_type as DraftField['field_type'],
          required: f.required,
          in_list_view: f.in_list_view,
          unique: f.unique,
          options: (f.options ?? []).join(', '),
          target_doctype: f.target_doctype ?? '',
          scale: f.scale !== undefined ? String(f.scale) : '',
        }))
    );
    setError('');
    setCreatedDoc(null);
  };

  const handleDeleteCustom = async (docName: string) => {
    if (!authToken) return;
    setError('');
    try {
      const res = await fetch(`/api/custom-doctypes/${encodeURIComponent(docName)}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${authToken}` },
      });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body.message || body.error || `HTTP ${res.status}`);
      }
      await refreshCustomDocTypes();
      if (editingName === docName) setEditingName(null);
      if (historyTarget === docName) {
        setHistoryTarget(null);
        setHistoryRows([]);
      }
    } catch (err) {
      setError(String(err));
    }
  };

  const loadHistory = async (docName: string) => {
    if (!authToken) return;
    setError('');
    try {
      const res = await fetch(`/api/custom-doctypes/${encodeURIComponent(docName)}/history`, {
        headers: { Authorization: `Bearer ${authToken}` },
      });
      const body = await res.json();
      if (!res.ok) throw new Error(body.message || `HTTP ${res.status}`);
      setHistoryTarget(docName);
      setHistoryRows(body as SchemaVersionEntry[]);
    } catch (err) {
      setError(String(err));
    }
  };

  const runFrappeImport = async (apply: boolean) => {
    if (!authToken) {
      openSessionDialog();
      return;
    }
    setFrappeLoading(true);
    setFrappeError('');
    setFrappeAppliedName('');
    try {
      let parsed: unknown;
      try {
        parsed = JSON.parse(frappeJson);
      } catch {
        throw new Error('JSON đầu vào không hợp lệ.');
      }
      const res = await fetch(`/api/import/frappe?apply=${apply ? 'true' : 'false'}`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${authToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(parsed),
      });
      const body = await res.json();
      if (res.status === 422 && body.doctype) {
        setFrappeReport(body as FrappeImportReport);
        return;
      }
      if (!res.ok) {
        throw new Error(body.message || body.error || `HTTP ${res.status}`);
      }
      const report = body as FrappeImportReport;
      setFrappeReport(report);
      if (apply && report.dry_run_valid) {
        await refreshCustomDocTypes();
        setFrappeAppliedName(report.doctype.name);
      }
    } catch (err) {
      setFrappeError(String(err));
    } finally {
      setFrappeLoading(false);
    }
  };

  return (
    <div className="panel">
      <div className="panel-header">
        <div>
          <h1 className="panel-h1">DocType Builder &amp; Frappe Importer</h1>
          <p className="panel-subtitle">
            Tạo DocType tùy chỉnh hoặc nhập trực tiếp JSON DocType của Frappe (SPEC 018) theo
            tenant (lưu <code>ovf.custom_doctype</code> có PostgreSQL RLS, Admin Cedar{' '}
            <code>manage_schema</code>).
          </p>
        </div>
        <div className="panel-actions">
          <a
            href="/api/openapi.json"
            target="_blank"
            rel="noreferrer"
            className="arco-btn arco-btn-secondary arco-btn-size-default"
          >
            Xem OpenAPI 3.1 JSON
          </a>
        </div>
      </div>

      {!health?.documents_enabled && (
        <Alert
          type="warning"
          className="panel-alert"
          content="Document Engine đang tắt. Bật OVF_OIDC_JWKS_URL (hoặc OVF_AUTH_SECRET) + DATABASE_URL / OVF_DEV_MEMORY_STORE=1 để tạo custom DocType."
        />
      )}

      {health?.documents_enabled && !principal && (
        <Alert
          type="info"
          className="panel-alert"
          content="Cần đăng nhập JWT với quyền admin để đăng ký hoặc import custom DocType mới."
          action={
            <Button size="small" type="primary" onClick={openSessionDialog}>
              Đăng nhập JWT
            </Button>
          }
        />
      )}

      {principal && !isAdmin && (
        <Alert
          type="warning"
          className="panel-alert"
          content={`Tài khoản hiện tại (${principal.user_id}: ${principal.roles.join(', ')}) chỉ được chạy Dry-Run; lưu schema yêu cầu quyền admin (Cedar manage_schema).`}
        />
      )}

      <Tabs defaultActiveTab="visual" type="line">
        <Tabs.TabPane key="visual" title="Tạo thủ công">
          {error && <Alert type="error" className="panel-alert" content={error} />}

          {createdDoc && (
            <Alert
              type="success"
              className="panel-alert"
              content={`Đã đăng ký thành công custom.${createdDoc.name} (${createdDoc.label}).`}
              action={
                <Button
                  size="small"
                  type="primary"
                  onClick={() =>
                    commands.execute(panelIdForDocType(createdDoc.app, createdDoc.name))
                  }
                >
                  Mở {createdDoc.label}
                </Button>
              }
            />
          )}

          <form className="doc-form" onSubmit={handleSubmit}>
            <fieldset className="form-section">
              <legend className="form-section-title">Định danh DocType (app: custom)</legend>
              <div className="form-grid">
                <div className="field-group">
                  <label className="field-label" htmlFor="dtb-name">
                    Tên kỹ thuật (ASCII) <span className="req-mark">*</span>
                  </label>
                  <input
                    id="dtb-name"
                    className="control"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    required
                    placeholder="SupportTicket"
                  />
                </div>

                <div className="field-group">
                  <label className="field-label" htmlFor="dtb-label">
                    Nhãn hiển thị <span className="req-mark">*</span>
                  </label>
                  <input
                    id="dtb-label"
                    className="control"
                    value={label}
                    onChange={(e) => setLabel(e.target.value)}
                    required
                    placeholder="Phiếu hỗ trợ"
                  />
                </div>

                <div className="field-group">
                  <label className="field-label" htmlFor="dtb-series">
                    Naming Series (tùy chọn)
                  </label>
                  <input
                    id="dtb-series"
                    className="control"
                    value={namingSeries}
                    onChange={(e) => setNamingSeries(e.target.value)}
                    placeholder="TKT-.YYYY.-.####"
                  />
                </div>

                <div className="field-group">
                  <label className="field-label" htmlFor="dtb-title-field">
                    Title Field (tùy chọn)
                  </label>
                  <input
                    id="dtb-title-field"
                    className="control"
                    value={titleField}
                    onChange={(e) => setTitleField(e.target.value)}
                    placeholder="subject"
                  />
                </div>

                <div className="field-group">
                  <label className="field-label" htmlFor="dtb-desc">
                    Mô tả
                  </label>
                  <input
                    id="dtb-desc"
                    className="control"
                    value={description}
                    onChange={(e) => setDescription(e.target.value)}
                  />
                </div>

                <div className="field-group">
                  <label className="checkbox-row">
                    <input
                      type="checkbox"
                      checked={isSubmittable}
                      onChange={(e) => setIsSubmittable(e.target.checked)}
                    />
                    <span>Hỗ trợ quy trình Submit / Cancel (Submittable)</span>
                  </label>
                </div>
              </div>
            </fieldset>

            <fieldset className="form-section">
              <legend className="form-section-title">
                Danh sách trường dữ liệu ({fields.length})
              </legend>
              <div className="child-table-wrap">
                <div className="schema-table-wrap">
                  <table className="schema-table child-table">
                    <thead>
                      <tr>
                        <th>#</th>
                        <th>Tên trường</th>
                        <th>Nhãn</th>
                        <th>Kiểu</th>
                        <th>Bắt buộc</th>
                        <th>List</th>
                        <th>Unique</th>
                        <th>Options / Target / Scale</th>
                        <th aria-label="Xóa" />
                      </tr>
                    </thead>
                    <tbody>
                      {fields.map((f, idx) => (
                        <tr key={idx}>
                          <td className="child-col-idx">{idx + 1}</td>
                          <td>
                            <input
                              className="control child-cell-control"
                              value={f.name}
                              onChange={(e) => updateField(idx, { name: e.target.value })}
                              placeholder="field_name"
                              required
                            />
                          </td>
                          <td>
                            <input
                              className="control child-cell-control"
                              value={f.label}
                              onChange={(e) => updateField(idx, { label: e.target.value })}
                              placeholder="Nhãn"
                              required
                            />
                          </td>
                          <td>
                            <select
                              className="control child-cell-control"
                              value={f.field_type}
                              onChange={(e) =>
                                updateField(idx, {
                                  field_type: e.target.value as DraftField['field_type'],
                                })
                              }
                            >
                              <option value="text">text</option>
                              <option value="textarea">textarea</option>
                              <option value="integer">integer</option>
                              <option value="decimal">decimal</option>
                              <option value="boolean">boolean</option>
                              <option value="date">date</option>
                              <option value="select">select</option>
                              <option value="link">link</option>
                            </select>
                          </td>
                          <td>
                            <input
                              type="checkbox"
                              checked={f.required}
                              onChange={(e) => updateField(idx, { required: e.target.checked })}
                            />
                          </td>
                          <td>
                            <input
                              type="checkbox"
                              checked={f.in_list_view}
                              onChange={(e) => updateField(idx, { in_list_view: e.target.checked })}
                            />
                          </td>
                          <td>
                            <input
                              type="checkbox"
                              checked={f.unique}
                              onChange={(e) => updateField(idx, { unique: e.target.checked })}
                            />
                          </td>
                          <td>
                            {f.field_type === 'select' && (
                              <input
                                className="control child-cell-control"
                                value={f.options}
                                onChange={(e) => updateField(idx, { options: e.target.value })}
                                placeholder="opt1, opt2"
                              />
                            )}
                            {f.field_type === 'link' && (
                              <input
                                className="control child-cell-control"
                                value={f.target_doctype}
                                onChange={(e) =>
                                  updateField(idx, { target_doctype: e.target.value })
                                }
                                placeholder="demo.Category"
                              />
                            )}
                            {f.field_type === 'decimal' && (
                              <input
                                className="control child-cell-control"
                                value={f.scale}
                                onChange={(e) => updateField(idx, { scale: e.target.value })}
                                placeholder="scale (0-18)"
                              />
                            )}
                          </td>
                          <td>
                            <button
                              type="button"
                              className="child-row-remove"
                              onClick={() => removeField(idx)}
                              title="Xóa trường"
                            >
                              ×
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <div className="child-table-footer">
                  <Button size="small" onClick={addField}>
                    + Thêm trường
                  </Button>
                </div>
              </div>
            </fieldset>

            <div className="form-actions">
              {editingName && (
                <input
                  className="control control-inline"
                  style={{ minWidth: 240 }}
                  value={changeNote}
                  onChange={(e) => setChangeNote(e.target.value)}
                  placeholder="Ghi chú thay đổi phiên bản (tùy chọn)"
                />
              )}
              <Button type="primary" htmlType="submit" loading={submitting} disabled={!authToken}>
                {editingName
                  ? `Cập nhật custom.${editingName} (tăng version)`
                  : 'Đăng ký Custom DocType'}
              </Button>
              {editingName && (
                <Button onClick={() => setEditingName(null)}>Hủy chỉnh sửa</Button>
              )}
            </div>
          </form>
        </Tabs.TabPane>

        <Tabs.TabPane key="frappe" title="Import Frappe JSON (SPEC 018)">
          {frappeError && <Alert type="error" className="panel-alert" content={frappeError} />}

          {frappeAppliedName && (
            <Alert
              type="success"
              className="panel-alert"
              content={`Đã import và kích hoạt thành công custom.${frappeAppliedName}.`}
              action={
                <Button
                  size="small"
                  type="primary"
                  onClick={() =>
                    commands.execute(panelIdForDocType('custom', frappeAppliedName))
                  }
                >
                  Mở custom.{frappeAppliedName}
                </Button>
              }
            />
          )}

          <div className="field-group">
            <label className="field-label" htmlFor="frappe-json-input">
              Dán nội dung tệp Frappe DocType JSON
            </label>
            <textarea
              id="frappe-json-input"
              className="control"
              rows={14}
              value={frappeJson}
              onChange={(e) => setFrappeJson(e.target.value)}
              spellCheck={false}
              style={{ fontFamily: 'monospace', fontSize: 12 }}
            />
          </div>

          <div className="form-actions" style={{ marginTop: 12 }}>
            <Button
              loading={frappeLoading}
              disabled={!authToken}
              onClick={() => void runFrappeImport(false)}
            >
              Dry-Run Kiểm tra
            </Button>
            <Button
              type="primary"
              loading={frappeLoading}
              disabled={!authToken || !isAdmin}
              onClick={() => void runFrappeImport(true)}
            >
              Áp dụng vào Tenant (Admin)
            </Button>
          </div>

          {frappeReport && (
            <section className="app-section" style={{ marginTop: 16 }}>
              <Alert
                type={frappeReport.dry_run_valid ? 'success' : 'error'}
                className="panel-alert"
                content={
                  frappeReport.dry_run_valid
                    ? `Dry-Run hợp lệ: custom.${frappeReport.doctype.name} (${frappeReport.doctype.fields.length} trường, ${frappeReport.warnings.length} cảnh báo).`
                    : `Phát hiện ${frappeReport.conflicts.length} xung đột cần xử lý trước khi áp dụng.`
                }
              />

              {frappeReport.conflicts.length > 0 && (
                <div className="panel-alert">
                  <strong>Xung đột (Conflicts):</strong>
                  <ul>
                    {frappeReport.conflicts.map((c, i) => (
                      <li key={i}>{c}</li>
                    ))}
                  </ul>
                </div>
              )}

              {frappeReport.warnings.length > 0 && (
                <div className="panel-alert">
                  <strong>Cảnh báo ánh xạ (Warnings):</strong>
                  <ul>
                    {frappeReport.warnings.map((w, i) => (
                      <li key={i}>{w}</li>
                    ))}
                  </ul>
                </div>
              )}

              <div className="schema-table-wrap">
                <table className="schema-table">
                  <caption>
                    Bản ánh xạ DocType: custom.{frappeReport.doctype.name} (
                    {frappeReport.doctype.label})
                  </caption>
                  <thead>
                    <tr>
                      <th>Trường</th>
                      <th>Nhãn</th>
                      <th>Kiểu OVF</th>
                      <th>Nhóm</th>
                      <th>Bắt buộc</th>
                      <th>Chi tiết</th>
                    </tr>
                  </thead>
                  <tbody>
                    {frappeReport.doctype.fields.map((f) => (
                      <tr key={f.name}>
                        <td>
                          <code>{f.name}</code>
                        </td>
                        <td>{f.label}</td>
                        <td>
                          <code>{f.field_type}</code>
                        </td>
                        <td>{f.section ?? '—'}</td>
                        <td>{f.required ? 'Có' : 'Không'}</td>
                        <td>
                          {f.target_doctype
                            ? `link→${f.target_doctype}`
                            : f.options?.length
                              ? `[${f.options.join(', ')}]`
                              : f.scale !== undefined
                                ? `scale=${f.scale}`
                                : '—'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          )}
        </Tabs.TabPane>
      </Tabs>

      {customDocs.length > 0 && (
        <section className="app-section">
          <h2 className="panel-h2">Custom DocType hiện có của tenant ({customDocs.length})</h2>
          <div className="doctype-grid">
            {customDocs.map((doc) => (
              <article key={doc.name} className="doctype-card">
                <div className="doctype-card-top">
                  <div>
                    <h3 className="doctype-card-title">{doc.label}</h3>
                    <div className="mono-muted">
                      custom.{doc.name} · v{doc.version}
                    </div>
                  </div>
                  <Tag color="green" size="small">
                    Custom
                  </Tag>
                </div>
                <div className="doctype-card-footer">
                  <span className="mono-muted">{doc.fields.length} trường</span>
                  <div className="panel-actions">
                    <Button
                      size="mini"
                      type="secondary"
                      onClick={() => commands.execute(panelIdForDocType(doc.app, doc.name))}
                    >
                      Mở
                    </Button>
                    {isAdmin && (
                      <Button size="mini" onClick={() => startEditDocType(doc)}>
                        Sửa
                      </Button>
                    )}
                    <Button size="mini" onClick={() => void loadHistory(doc.name)}>
                      Lịch sử
                    </Button>
                    {isAdmin && (
                      <Button
                        size="mini"
                        status="danger"
                        onClick={() => void handleDeleteCustom(doc.name)}
                      >
                        Xóa
                      </Button>
                    )}
                  </div>
                </div>
              </article>
            ))}
          </div>

          {historyTarget && (
            <div className="workflow-meta-box">
              <h3 className="panel-h2">
                Lịch sử phiên bản schema: custom.{historyTarget} ({historyRows.length})
              </h3>
              <div className="schema-table-wrap">
                <table className="schema-table">
                  <thead>
                    <tr>
                      <th>Version</th>
                      <th>Số trường</th>
                      <th>Người sửa</th>
                      <th>Ghi chú</th>
                      <th>Thời điểm</th>
                    </tr>
                  </thead>
                  <tbody>
                    {historyRows.map((h) => (
                      <tr key={h.version}>
                        <td>
                          <code>v{h.version}</code>
                        </td>
                        <td>{h.definition.fields.length}</td>
                        <td>{h.actor_id}</td>
                        <td>{h.change_note ?? '—'}</td>
                        <td className="mono-muted">
                          {new Date(h.created_at).toLocaleString('vi-VN')}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </section>
      )}
    </div>
  );
}
