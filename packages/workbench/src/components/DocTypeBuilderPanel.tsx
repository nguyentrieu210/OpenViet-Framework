import React, { useState } from 'react';
import { Alert, Button, Tag } from '@arco-design/web-react';
import { useWorkbench } from '../WorkbenchContext';
import { panelIdForDocType } from '../registries';
import type { FieldType, RegisteredDocType } from '../types';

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

      const res = await fetch('/api/custom-doctypes', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${authToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(payload),
      });
      const body = await res.json();
      if (!res.ok) {
        throw new Error(body.message || body.error || `HTTP ${res.status}`);
      }
      const created = body as RegisteredDocType;
      await refreshCustomDocTypes();
      setCreatedDoc(created);
    } catch (err) {
      setError(String(err));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="panel">
      <div className="panel-header">
        <div>
          <h1 className="panel-h1">DocType Builder (Runtime Schema)</h1>
          <p className="panel-subtitle">
            Tạo DocType tùy chỉnh theo tenant (lưu bảng <code>ovf.custom_doctype</code> có
            PostgreSQL RLS, chỉ Admin được phép theo Cedar <code>manage_schema</code>). Dùng ngay
            không cần restart server.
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
          content="Document Engine đang tắt. Bật OVF_AUTH_SECRET (hoặc OIDC) + DATABASE_URL / OVF_DEV_MEMORY_STORE=1 để tạo custom DocType."
        />
      )}

      {health?.documents_enabled && !principal && (
        <Alert
          type="info"
          className="panel-alert"
          content="Cần đăng nhập JWT với quyền admin để đăng ký custom DocType mới."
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
          content={`Tài khoản hiện tại (${principal.user_id}: ${principal.roles.join(', ')}) không có quyền admin (Cedar manage_schema sẽ từ chối 403).`}
        />
      )}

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
              onClick={() => commands.execute(panelIdForDocType(createdDoc.app, createdDoc.name))}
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
          <legend className="form-section-title">Danh sách trường dữ liệu ({fields.length})</legend>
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
                            onChange={(e) => updateField(idx, { target_doctype: e.target.value })}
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
          <Button type="primary" htmlType="submit" loading={submitting} disabled={!authToken}>
            Đăng ký Custom DocType
          </Button>
        </div>
      </form>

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
      )}
    </div>
  );
}
