import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import { Alert, Button, Spin, Tabs, Tag } from '@arco-design/web-react';
import type { IDockviewPanelProps } from 'dockview-react';
import { useWorkbench } from '../WorkbenchContext';
import { panelIdForDocType } from '../registries';
import type {
  FieldMetadata,
  RegisteredDocType,
  ValidationError,
  ValidationResponse,
} from '../types';

export interface DocTypePanelParams {
  app: string;
  name: string;
}

type FormValues = Record<string, string | boolean>;

function buildInitialValues(doc: RegisteredDocType): FormValues {
  const values: FormValues = {};
  for (const field of doc.fields) {
    if (field.field_type === 'boolean') {
      values[field.name] = typeof field.default === 'boolean' ? field.default : false;
    } else if (field.default !== undefined && field.default !== null) {
      values[field.name] = String(field.default);
    } else {
      values[field.name] = '';
    }
  }
  return values;
}

function buildSampleValues(doc: RegisteredDocType): FormValues {
  const values = buildInitialValues(doc);
  for (const field of doc.fields) {
    if (field.read_only && values[field.name] !== '') continue;
    switch (field.field_type) {
      case 'boolean':
        values[field.name] = typeof field.default === 'boolean' ? field.default : true;
        break;
      case 'integer':
        values[field.name] = field.default !== undefined ? String(field.default) : '3';
        break;
      case 'decimal':
        values[field.name] = field.scale && field.scale > 0 ? '250000.50' : '2500000';
        break;
      case 'date':
        values[field.name] = '2026-12-08';
        break;
      case 'select':
        values[field.name] = field.options?.[0] ?? '';
        break;
      case 'link':
        values[field.name] = `${(field.target_doctype ?? 'DOC').toUpperCase()}-001`;
        break;
      case 'textarea':
        values[field.name] = `Nội dung mẫu cho ${field.label.toLowerCase()}.`;
        break;
      case 'text':
        if (!values[field.name]) {
          values[field.name] = field.name.includes('code')
            ? `${doc.name.slice(0, 3).toUpperCase()}-001`
            : `${field.label} mẫu`;
        }
        break;
    }
  }
  return values;
}

function toValidationPayload(doc: RegisteredDocType, values: FormValues): Record<string, unknown> {
  const payload: Record<string, unknown> = {};
  for (const field of doc.fields) {
    const raw = values[field.name];
    if (field.field_type === 'boolean') {
      payload[field.name] = Boolean(raw);
      continue;
    }
    const text = typeof raw === 'string' ? raw : '';
    if (text === '') {
      // Omit blank optional fields; let server enforce required fields explicitly.
      continue;
    }
    if (field.field_type === 'integer') {
      const trimmed = text.trim();
      if (/^[+-]?\d+$/.test(trimmed)) {
        const parsed = Number.parseInt(trimmed, 10);
        payload[field.name] = Number.isSafeInteger(parsed) ? parsed : trimmed;
      } else {
        // Send raw value so authoritative server validation reports invalid_type.
        payload[field.name] = text;
      }
      continue;
    }
    // Keep decimal, date, text, textarea, select, and link as exact strings.
    payload[field.name] = text;
  }
  return payload;
}

interface FieldSection {
  title: string;
  fields: FieldMetadata[];
}

function groupFieldsBySection(fields: FieldMetadata[]): FieldSection[] {
  const sections: FieldSection[] = [];
  const byTitle = new Map<string, FieldSection>();

  for (const field of fields) {
    const title = field.section?.trim() || 'Thông tin chung';
    let group = byTitle.get(title);
    if (!group) {
      group = { title, fields: [] };
      byTitle.set(title, group);
      sections.push(group);
    }
    group.fields.push(field);
  }
  return sections;
}

export function DocTypePanel(props: IDockviewPanelProps<DocTypePanelParams>) {
  const { app, name } = props.params;
  const { metadata, commands } = useWorkbench();
  const baseId = useId();
  const errorSummaryRef = useRef<HTMLDivElement | null>(null);

  const cached = metadata.getDocType(app, name);
  const [doc, setDoc] = useState<RegisteredDocType | undefined>(cached);
  const [loading, setLoading] = useState(!cached);
  const [loadError, setLoadError] = useState('');

  const [values, setValues] = useState<FormValues>(() =>
    cached ? buildInitialValues(cached) : {}
  );
  const [submitting, setSubmitting] = useState(false);
  const [validationResult, setValidationResult] = useState<ValidationResponse | null>(null);
  const [submitError, setSubmitError] = useState('');
  const [lastPayload, setLastPayload] = useState<Record<string, unknown> | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    setLoadError('');
    fetch(`/api/doctypes/${encodeURIComponent(app)}/${encodeURIComponent(name)}`, {
      signal: controller.signal,
    })
      .then((res) => {
        if (!res.ok) {
          throw new Error(`Không tải được metadata ${app}.${name} (HTTP ${res.status})`);
        }
        return res.json() as Promise<RegisteredDocType>;
      })
      .then((fresh) => {
        setDoc(fresh);
        setValues((prev) => {
          if (Object.keys(prev).length > 0) return prev;
          return buildInitialValues(fresh);
        });
        setLoading(false);
      })
      .catch((err) => {
        if (!controller.signal.aborted) {
          setLoadError(String(err));
          setLoading(false);
        }
      });
    return () => controller.abort();
  }, [app, name]);

  const sections = useMemo(() => (doc ? groupFieldsBySection(doc.fields) : []), [doc]);

  const fieldErrorMap = useMemo(() => {
    const map = new Map<string, ValidationError[]>();
    if (!validationResult || validationResult.valid) return map;
    for (const err of validationResult.errors) {
      if (!err.field) continue;
      const list = map.get(err.field) ?? [];
      list.push(err);
      map.set(err.field, list);
    }
    return map;
  }, [validationResult]);

  function updateField(fieldName: string, nextValue: string | boolean) {
    setValues((prev) => ({ ...prev, [fieldName]: nextValue }));
    // Clear existing server validation error for this field while editing.
    setValidationResult((prev) => {
      if (!prev || prev.valid) return prev;
      const remaining = prev.errors.filter((e) => e.field !== fieldName);
      if (remaining.length === prev.errors.length) return prev;
      return { ...prev, errors: remaining };
    });
  }

  async function handleValidate(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!doc || submitting) return;

    const payload = toValidationPayload(doc, values);
    setLastPayload(payload);
    setSubmitting(true);
    setSubmitError('');

    try {
      const res = await fetch(
        `/api/doctypes/${encodeURIComponent(doc.app)}/${encodeURIComponent(doc.name)}/validate`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        }
      );
      if (!res.ok && res.status !== 422) {
        throw new Error(`Lỗi máy chủ kiểm định (HTTP ${res.status})`);
      }
      const data = (await res.json()) as ValidationResponse;
      setValidationResult(data);
      if (!data.valid) {
        requestAnimationFrame(() => {
          const firstField = data.errors.find((err) => err.field)?.field;
          const firstInput = firstField
            ? document.getElementById(`${baseId}-field-${firstField}`)
            : null;
          if (firstInput) {
            firstInput.focus();
          } else {
            errorSummaryRef.current?.focus();
          }
        });
      }
    } catch (err) {
      setSubmitError(String(err));
    } finally {
      setSubmitting(false);
    }
  }

  if (loading) {
    return (
      <div className="panel panel-center">
        <Spin tip={`Đang tải metadata ${app}.${name}...`} />
      </div>
    );
  }

  if (!doc) {
    return (
      <div className="panel">
        <Alert type="error" content={loadError || `Không tìm thấy DocType ${app}.${name}.`} />
      </div>
    );
  }

  const headingId = `${baseId}-heading`;

  return (
    <div className="panel">
      <div className="panel-header">
        <div>
          <div className="panel-title-row">
            <h2 id={headingId} className="panel-h1">
              {doc.label}
            </h2>
            <Tag color="gray" size="small">
              {doc.app}.{doc.name} · v{doc.version}
            </Tag>
            <Tag color={doc.is_submittable ? 'arcoblue' : 'green'} size="small">
              {doc.is_submittable ? 'Submittable (Draft → Submitted → Cancelled)' : 'Standard'}
            </Tag>
          </div>
          {doc.description && <p className="panel-subtitle">{doc.description}</p>}
        </div>
      </div>

      {loadError && <Alert type="warning" className="panel-alert" content={loadError} />}

      <Tabs defaultActiveTab="form" type="line">
        <Tabs.TabPane key="form" title="Biểu mẫu & Kiểm định">
          <Alert
            type="info"
            className="panel-alert"
            content="Biểu mẫu sinh động từ metadata máy chủ. Nút Kiểm định gọi trực tiếp bộ kiểm định Rust (POST /validate) — chưa lưu cơ sở dữ liệu."
          />

          <div aria-live="polite" className="validation-live">
            {submitError && <Alert type="error" className="panel-alert" content={submitError} />}

            {validationResult && validationResult.valid && (
              <Alert
                type="success"
                className="panel-alert"
                title="Hợp lệ theo kiểm định máy chủ"
                content={`Payload thỏa mãn toàn bộ ràng buộc của ${validationResult.app}.${validationResult.doctype} (v${validationResult.version}).`}
              />
            )}

            {validationResult && !validationResult.valid && validationResult.errors.length > 0 && (
              <div
                ref={errorSummaryRef}
                tabIndex={-1}
                role="alert"
                className="error-summary"
              >
                <strong>
                  Máy chủ phát hiện {validationResult.errors.length} lỗi kiểm định:
                </strong>
                <ul>
                  {validationResult.errors.map((err, idx) => (
                    <li key={`${err.field ?? 'root'}-${err.code}-${idx}`}>
                      {err.field ? <code>{err.field}</code> : 'payload'}: {err.message}{' '}
                      <span className="mono-muted">({err.code})</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>

          <form
            className="metadata-form"
            aria-labelledby={headingId}
            noValidate
            onSubmit={handleValidate}
          >
            {sections.map((section) => (
              <fieldset key={section.title} className="form-fieldset">
                <legend className="form-legend">{section.title}</legend>
                <div className="form-grid">
                  {section.fields.map((field) => {
                    const inputId = `${baseId}-field-${field.name}`;
                    const descId = field.description ? `${inputId}-desc` : undefined;
                    const errors = fieldErrorMap.get(field.name) ?? [];
                    const errorId = errors.length > 0 ? `${inputId}-err` : undefined;
                    const describedBy =
                      [descId, errorId].filter(Boolean).join(' ') || undefined;
                    const hasError = errors.length > 0;
                    const value = values[field.name];
                    const linkedTarget =
                      field.field_type === 'link' && field.target_doctype
                        ? metadata.resolveLinkTarget(doc.app, field.target_doctype)
                        : undefined;

                    if (field.field_type === 'boolean') {
                      return (
                        <div key={field.name} className="field-group field-group-checkbox">
                          <div className="checkbox-row">
                            <input
                              id={inputId}
                              name={field.name}
                              type="checkbox"
                              checked={Boolean(value)}
                              disabled={field.read_only}
                              aria-invalid={hasError || undefined}
                              aria-describedby={describedBy}
                              onChange={(ev) => updateField(field.name, ev.target.checked)}
                            />
                            <label htmlFor={inputId} className="checkbox-label">
                              {field.label}
                              {field.required && (
                                <span className="required-mark" aria-hidden="true">
                                  {' '}
                                  *
                                </span>
                              )}
                            </label>
                          </div>
                          {field.description && (
                            <p id={descId} className="field-hint">
                              {field.description}
                            </p>
                          )}
                          {hasError && (
                            <p id={errorId} className="field-error">
                              {errors.map((err) => err.message).join('; ')}
                            </p>
                          )}
                        </div>
                      );
                    }

                    return (
                      <div key={field.name} className="field-group">
                        <div className="field-label-row">
                          <label htmlFor={inputId} className="field-label">
                            {field.label}
                            {field.required && (
                              <span className="required-mark" aria-hidden="true">
                                {' '}
                                *
                              </span>
                            )}
                          </label>
                          <span className="field-type-badge">
                            {field.field_type}
                            {field.scale !== undefined ? `(${field.scale})` : ''}
                            {field.read_only ? ' · chỉ đọc' : ''}
                          </span>
                        </div>

                        {field.description && (
                          <p id={descId} className="field-hint">
                            {field.description}
                          </p>
                        )}

                        {field.field_type === 'textarea' ? (
                          <textarea
                            id={inputId}
                            name={field.name}
                            className={hasError ? 'control is-invalid' : 'control'}
                            rows={3}
                            required={field.required}
                            readOnly={field.read_only}
                            aria-invalid={hasError || undefined}
                            aria-describedby={describedBy}
                            value={typeof value === 'string' ? value : ''}
                            onChange={(ev) => updateField(field.name, ev.target.value)}
                          />
                        ) : field.field_type === 'select' ? (
                          <select
                            id={inputId}
                            name={field.name}
                            className={hasError ? 'control is-invalid' : 'control'}
                            required={field.required}
                            disabled={field.read_only}
                            aria-invalid={hasError || undefined}
                            aria-describedby={describedBy}
                            value={typeof value === 'string' ? value : ''}
                            onChange={(ev) => updateField(field.name, ev.target.value)}
                          >
                            <option value="">-- Chọn {field.label.toLowerCase()} --</option>
                            {(field.options ?? []).map((opt) => (
                              <option key={opt} value={opt}>
                                {opt}
                              </option>
                            ))}
                          </select>
                        ) : field.field_type === 'link' ? (
                          <div className="link-control-row">
                            <input
                              id={inputId}
                              name={field.name}
                              type="text"
                              className={hasError ? 'control is-invalid' : 'control'}
                              required={field.required}
                              readOnly={field.read_only}
                              autoCorrect="off"
                              autoCapitalize="none"
                              spellCheck={false}
                              aria-invalid={hasError || undefined}
                              aria-describedby={describedBy}
                              placeholder={`Mã ${field.target_doctype ?? ''}`}
                              value={typeof value === 'string' ? value : ''}
                              onChange={(ev) => updateField(field.name, ev.target.value)}
                            />
                            {linkedTarget && (
                              <button
                                type="button"
                                className="link-jump-btn"
                                onClick={() =>
                                  commands.execute(
                                    panelIdForDocType(linkedTarget.app, linkedTarget.name)
                                  )
                                }
                              >
                                Mở {linkedTarget.label}
                              </button>
                            )}
                          </div>
                        ) : field.field_type === 'date' ? (
                          <input
                            id={inputId}
                            name={field.name}
                            type="date"
                            className={hasError ? 'control is-invalid' : 'control'}
                            required={field.required}
                            readOnly={field.read_only}
                            aria-invalid={hasError || undefined}
                            aria-describedby={describedBy}
                            value={typeof value === 'string' ? value : ''}
                            onChange={(ev) => updateField(field.name, ev.target.value)}
                          />
                        ) : field.field_type === 'decimal' ? (
                          <input
                            id={inputId}
                            name={field.name}
                            type="text"
                            inputMode="decimal"
                            className={hasError ? 'control control-mono is-invalid' : 'control control-mono'}
                            required={field.required}
                            readOnly={field.read_only}
                            autoCorrect="off"
                            autoCapitalize="none"
                            spellCheck={false}
                            aria-invalid={hasError || undefined}
                            aria-describedby={describedBy}
                            placeholder={field.scale === 0 ? 'Ví dụ: 10000000' : 'Ví dụ: 125000.50'}
                            value={typeof value === 'string' ? value : ''}
                            onChange={(ev) => updateField(field.name, ev.target.value)}
                          />
                        ) : field.field_type === 'integer' ? (
                          <input
                            id={inputId}
                            name={field.name}
                            type="text"
                            inputMode="numeric"
                            className={hasError ? 'control control-mono is-invalid' : 'control control-mono'}
                            required={field.required}
                            readOnly={field.read_only}
                            autoCorrect="off"
                            autoCapitalize="none"
                            spellCheck={false}
                            aria-invalid={hasError || undefined}
                            aria-describedby={describedBy}
                            value={typeof value === 'string' ? value : ''}
                            onChange={(ev) => updateField(field.name, ev.target.value)}
                          />
                        ) : (
                          <input
                            id={inputId}
                            name={field.name}
                            type="text"
                            className={hasError ? 'control is-invalid' : 'control'}
                            required={field.required}
                            readOnly={field.read_only}
                            autoCorrect={field.name.includes('code') ? 'off' : undefined}
                            autoCapitalize={field.name.includes('code') ? 'none' : undefined}
                            spellCheck={field.name.includes('code') ? false : undefined}
                            aria-invalid={hasError || undefined}
                            aria-describedby={describedBy}
                            value={typeof value === 'string' ? value : ''}
                            onChange={(ev) => updateField(field.name, ev.target.value)}
                          />
                        )}

                        {hasError && (
                          <p id={errorId} className="field-error">
                            {errors.map((err) => err.message).join('; ')}
                          </p>
                        )}
                      </div>
                    );
                  })}
                </div>
              </fieldset>
            ))}

            <div className="form-actions">
              <Button htmlType="submit" type="primary" loading={submitting}>
                Kiểm định phía máy chủ
              </Button>
              <Button
                htmlType="button"
                onClick={() => {
                  setValues(buildSampleValues(doc));
                  setValidationResult(null);
                  setSubmitError('');
                }}
              >
                Điền dữ liệu mẫu
              </Button>
              <Button
                htmlType="button"
                onClick={() => {
                  setValues(buildInitialValues(doc));
                  setValidationResult(null);
                  setSubmitError('');
                  setLastPayload(null);
                }}
              >
                Đặt lại biểu mẫu
              </Button>
            </div>
          </form>

          {lastPayload && (
            <details className="payload-preview">
              <summary>JSON payload gửi tới /api/doctypes/{doc.app}/{doc.name}/validate</summary>
              <pre>{JSON.stringify(lastPayload, null, 2)}</pre>
            </details>
          )}
        </Tabs.TabPane>

        <Tabs.TabPane key="schema" title={`Metadata (${doc.fields.length} trường)`}>
          <div className="schema-table-wrap">
            <table className="schema-table">
              <caption>
                Định nghĩa trường của {doc.app}.{doc.name} (phiên bản {doc.version})
              </caption>
              <thead>
                <tr>
                  <th scope="col">Tên trường</th>
                  <th scope="col">Nhãn</th>
                  <th scope="col">Kiểu</th>
                  <th scope="col">Nhóm</th>
                  <th scope="col">Bắt buộc</th>
                  <th scope="col">Ràng buộc / Mặc định</th>
                </tr>
              </thead>
              <tbody>
                {doc.fields.map((f) => {
                  const notes: string[] = [];
                  if (f.read_only) notes.push('read_only');
                  if (f.in_list_view) notes.push('in_list_view');
                  if (f.scale !== undefined) notes.push(`scale=${f.scale}`);
                  if (f.target_doctype) notes.push(`link→${f.target_doctype}`);
                  if (f.options && f.options.length > 0) {
                    notes.push(`options=[${f.options.join(', ')}]`);
                  }
                  if (f.default !== undefined) {
                    notes.push(`default=${JSON.stringify(f.default)}`);
                  }
                  return (
                    <tr key={f.name}>
                      <td>
                        <code>{f.name}</code>
                      </td>
                      <td>{f.label}</td>
                      <td>
                        <code>{f.field_type}</code>
                      </td>
                      <td>{f.section ?? 'Thông tin chung'}</td>
                      <td>{f.required ? 'Có' : 'Không'}</td>
                      <td>{notes.length > 0 ? notes.join(' · ') : '—'}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </Tabs.TabPane>
      </Tabs>
    </div>
  );
}
