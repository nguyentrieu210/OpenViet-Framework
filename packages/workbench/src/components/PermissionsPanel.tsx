import { useRoleCatalog } from "../roles";
import { principalHasRole } from "../roles";
import React, { useCallback, useEffect, useMemo, useState } from "react";
import { Alert, Button, Spin, Tag } from "@arco-design/web-react";
import { useWorkbench } from "../WorkbenchContext";
import type { DocTypePermissionRule, OperationPermissions } from "../types";
import { OrganizationTree } from "./OrganizationTree";
import { DataScopesPanel } from "./RecordAccessPanels";
import { ReadPermissionDiagnosis } from "./ReadPermissionDiagnosis";

const dataActions = ['import', 'export', 'print', 'report', 'copy', 'amend', 'share'] as const;

export function PermissionsPanel() {
  const {
    metadata,
    health,
    authToken,
    principal,
    openSessionDialog,
    refreshPermissions,
  } = useWorkbench();
  const standaloneDocTypes = useMemo(
    () => metadata.getDocTypes().filter((d) => !d.is_child),
    [metadata],
  );

  const [rules, setRules] = useState<DocTypePermissionRule[]>([]);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const [selectedKey, setSelectedKey] = useState<string>(() =>
    standaloneDocTypes[0]
      ? `${standaloneDocTypes[0].app}.${standaloneDocTypes[0].name}`
      : "",
  );
  const [role, setRole] = useState<string>("viewer");
  const [allowRead, setAllowRead] = useState(true);
  const [allowCreate, setAllowCreate] = useState(false);
  const [allowUpdate, setAllowUpdate] = useState(false);
  const [allowSubmit, setAllowSubmit] = useState(false);
  const [allowCancel, setAllowCancel] = useState(false);
  const [hiddenFields, setHiddenFields] = useState<string[]>([]);
  const [readonlyFields, setReadonlyFields] = useState<string[]>([]);
  const [ownerOnly, setOwnerOnly] = useState(false);
  const [operationPermissions, setOperationPermissions] = useState<OperationPermissions>({});
  const { roles: roleCatalog, error: roleError } = useRoleCatalog(authToken);

  const isAdmin = Boolean(
    health?.documents_enabled &&
      authToken &&
      principalHasRole(principal, "admin"),
  );

  const selectedDoc = useMemo(() => {
    const [app, name] = selectedKey.split(".");
    return (
      standaloneDocTypes.find((d) => d.app === app && d.name === name) ??
      standaloneDocTypes[0]
    );
  }, [selectedKey, standaloneDocTypes]);

  useEffect(() => {
    const rule = selectedDoc ? rules.find(rule => rule.app === selectedDoc.app && rule.doctype === selectedDoc.name && rule.role === role) : undefined;
    setAllowRead(rule?.allow_read ?? true);
    setAllowCreate(rule?.allow_create ?? false);
    setAllowUpdate(rule?.allow_update ?? false);
    setAllowSubmit(rule?.allow_submit ?? false);
    setAllowCancel(rule?.allow_cancel ?? false);
    setOwnerOnly(rule?.owner_only ?? false);
    setHiddenFields(rule?.hidden_fields ?? []);
    setReadonlyFields(rule?.readonly_fields ?? []);
    setOperationPermissions(rule?.operation_permissions ?? {});
  }, [rules, selectedDoc, role]);

  useEffect(() => {
    if (!selectedKey && standaloneDocTypes[0]) {
      setSelectedKey(
        `${standaloneDocTypes[0].app}.${standaloneDocTypes[0].name}`,
      );
    }
  }, [selectedKey, standaloneDocTypes]);

  const loadRules = useCallback(async () => {
    if (!health?.documents_enabled || !authToken || !principal) return;
    setLoading(true);
    setError("");
    try {
      const res = await fetch("/api/permissions", {
        headers: { Authorization: `Bearer ${authToken}` },
      });
      const body = await res.json();
      if (!res.ok) throw new Error(body.message || `HTTP ${res.status}`);
      setRules(body as DocTypePermissionRule[]);
    } catch (err) {
      setError(String(err));
    } finally {
      setLoading(false);
    }
  }, [authToken, health?.documents_enabled, principal]);

  useEffect(() => {
    void loadRules();
  }, [loadRules]);

  const toggleField = (
    list: string[],
    setter: (v: string[]) => void,
    field: string,
  ) => {
    setter(
      list.includes(field) ? list.filter((f) => f !== field) : [...list, field],
    );
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedDoc || !isAdmin) return;
    setSaving(true);
    setError("");
    setNotice("");
    try {
      const res = await fetch("/api/permissions", {
        method: "PUT",
        headers: {
          Authorization: `Bearer ${authToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          app: selectedDoc.app,
          doctype: selectedDoc.name,
          role,
          allow_read: allowRead,
          allow_create: allowCreate,
          allow_update: allowUpdate,
          allow_submit: allowSubmit,
          allow_cancel: allowCancel,
          hidden_fields: hiddenFields,
          readonly_fields: readonlyFields,
          owner_only: ownerOnly,
          operation_permissions: operationPermissions,
        }),
      });
      const body = await res.json();
      if (!res.ok) throw new Error(body.message || `HTTP ${res.status}`);
      setNotice(
        `Đã lưu luật phân quyền cho ${selectedDoc.app}.${selectedDoc.name} (${role}).`,
      );
      await loadRules();
      await refreshPermissions();
    } catch (err) {
      setError(String(err));
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (id: string) => {
    if (!isAdmin) return;
    setError("");
    try {
      const res = await fetch(`/api/permissions/${id}`, {
        method: "DELETE",
        headers: { Authorization: `Bearer ${authToken}` },
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      await loadRules();
      await refreshPermissions();
    } catch (err) {
      setError(String(err));
    }
  };

  return (
    <div className="panel">
      <div className="panel-header">
        <div>
          <h1 className="panel-h1">
            Phân quyền DocType &amp; Trường dữ liệu (RBAC)
          </h1>
          <p className="panel-subtitle">
            Cấu hình quyền đọc/ghi và ẩn/chỉ-đọc từng trường (
            <code>hidden_fields</code>, <code>readonly_fields</code>) lưu trong{" "}
            <code>ovf.doctype_permission</code> có PostgreSQL RLS, áp dụng đồng
            nhất cho cả REST API và MCP.
          </p>
        </div>
        <div className="panel-actions">
          <Button
            size="small"
            onClick={() => void loadRules()}
            loading={loading}
          >
            Làm mới
          </Button>
        </div>
      </div>

      {!health?.documents_enabled ? (
        <Alert
          type="info"
          className="panel-alert"
          content="Document Engine đang tắt. Bật xác thực và lưu trữ để cấu hình phân quyền theo tenant."
        />
      ) : !principal ? (
        <Alert
          type="info"
          className="panel-alert"
          content="Đăng nhập Bearer JWT để xem hoặc cấu hình phân quyền của tenant."
          action={
            <Button size="mini" type="primary" onClick={openSessionDialog}>
              Đăng nhập JWT
            </Button>
          }
        />
      ) : (
        <>
          {(error || roleError) && (
            <Alert
              type="error"
              className="panel-alert"
              content={error || roleError}
            />
          )}
          {notice && (
            <Alert type="success" className="panel-alert" content={notice} />
          )}

          {isAdmin && <OrganizationTree key={principal.tenant_id} docs={standaloneDocTypes} roles={roleCatalog.filter(r => r.enabled && r.name !== "admin")} />}
          {isAdmin && selectedDoc && (
            <form
              className="doc-form"
              onSubmit={handleSave}
              style={{ marginBottom: 20 }}
            >
              <fieldset className="form-section">
                <legend className="form-section-title">
                  Thêm / Cập nhật luật phân quyền
                </legend>
                <div className="form-grid">
                  <div className="field-group">
                    <label className="field-label" htmlFor="perm-doctype">
                      DocType
                    </label>
                    <select
                      id="perm-doctype"
                      className="control"
                      value={`${selectedDoc.app}.${selectedDoc.name}`}
                      onChange={(e) => setSelectedKey(e.target.value)}
                    >
                      {standaloneDocTypes.map((d) => (
                        <option
                          key={`${d.app}.${d.name}`}
                          value={`${d.app}.${d.name}`}
                        >
                          {d.label} ({d.app}.{d.name})
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="field-group">
                    <label className="field-label" htmlFor="perm-role">
                      Vai trò (Role)
                    </label>
                    <select
                      id="perm-role"
                      className="control"
                      value={role}
                      onChange={(e) => setRole(e.target.value)}
                    >
                      {roleCatalog
                        .filter((role) => role.enabled)
                        .map((role) => (
                          <option key={role.name} value={role.name}>
                            {role.label}
                          </option>
                        ))}
                    </select>
                  </div>
                </div>

                <div className="schema-table-wrap">
                  <table className="schema-table">
                    <caption>Quyền theo vai trò · {selectedDoc.label}</caption>
                    <thead><tr>{["Vai trò", "Đọc", "Tạo", "Sửa", "Duyệt", "Hủy", "Chỉ chủ", ...dataActions].map(label => <th key={label}>{label}</th>)}</tr></thead>
                    <tbody>{roleCatalog.filter(r => r.enabled).map(r => {
                      const rule = rules.find(item => item.role === r.name && item.app === selectedDoc.app && item.doctype === selectedDoc.name);
                      return <tr key={r.name}><th><Button size="mini" type={role === r.name ? "primary" : "text"} onClick={() => setRole(r.name)}>{r.label}</Button></th>
                        {[rule?.allow_read, rule?.allow_create, rule?.allow_update, rule?.allow_submit, rule?.allow_cancel, rule?.owner_only,
                          ...dataActions.map(action => rule?.operation_permissions?.[action])].map((v, i) =>
                          <td key={i}>{v === undefined ? "—" : v ? "Có" : "Không"}</td>)}</tr>;
                    })}</tbody>
                  </table>
                  <p className="field-hint">Chọn vai trò để sửa. Dấu — là mặc định. Ngoài quản trị viên, chỉ chủ chứng từ được cấp Share mới có thể chia sẻ. Các giới hạn dữ liệu vẫn áp dụng.</p>
                </div>
                <div className="inline-create-bar" style={{ marginTop: 12 }}>
                  <label className="checkbox-row">
                    <input
                      type="checkbox"
                      checked={ownerOnly}
                      onChange={(e) => setOwnerOnly(e.target.checked)}
                    />
                    Chỉ bản ghi do người dùng tạo
                  </label>
                  <label className="checkbox-row">
                    <input
                      type="checkbox"
                      checked={allowRead}
                      onChange={(e) => setAllowRead(e.target.checked)}
                    />
                    <span>Read / List</span>
                  </label>
                  <label className="checkbox-row">
                    <input
                      type="checkbox"
                      checked={allowCreate}
                      onChange={(e) => setAllowCreate(e.target.checked)}
                    />
                    <span>Create</span>
                  </label>
                  <label className="checkbox-row">
                    <input
                      type="checkbox"
                      checked={allowUpdate}
                      onChange={(e) => setAllowUpdate(e.target.checked)}
                    />
                    <span>Update</span>
                  </label>
                  <label className="checkbox-row">
                    <input
                      type="checkbox"
                      checked={allowSubmit}
                      onChange={(e) => setAllowSubmit(e.target.checked)}
                    />
                    <span>Submit</span>
                  </label>
                  <label className="checkbox-row">
                    <input
                      type="checkbox"
                      checked={allowCancel}
                      onChange={(e) => setAllowCancel(e.target.checked)}
                    />
                    <span>Cancel</span>
                  </label>
                </div>

                <div className="form-grid">
                  {dataActions.map(action => <label className="field-group" key={action}>
                    <span className="field-label">{action[0].toUpperCase() + action.slice(1)}</span>
                    <select className="control" value={operationPermissions[action] === undefined ? 'inherit' : String(operationPermissions[action])}
                      onChange={event => {
                        const value = event.target.value;
                        setOperationPermissions(previous => {
                          const next = { ...previous };
                          if (value === 'inherit') delete next[action];
                          else next[action] = value === 'true';
                          return next;
                        });
                      }}>
                      <option value="inherit">{action === "share" ? "Mặc định chỉ quản trị viên" : "Kế thừa quyền hiện tại"}</option>
                      <option value="true">Cho phép thao tác</option>
                      <option value="false">Từ chối thao tác</option>
                    </select>
                  </label>)}
                </div>

                <div className="schema-table-wrap" style={{ marginTop: 10 }}>
                  <table className="schema-table">
                    <caption>
                      Quyền cấp trường cho {selectedDoc.app}.{selectedDoc.name}
                    </caption>
                    <thead>
                      <tr>
                        <th>Trường</th>
                        <th>Nhãn</th>
                        <th>Ẩn (Hidden on Read)</th>
                        <th>Chỉ đọc (Read-only on Write)</th>
                      </tr>
                    </thead>
                    <tbody>
                      {selectedDoc.fields.map((f) => (
                        <tr key={f.name}>
                          <td>
                            <code>{f.name}</code>
                          </td>
                          <td>{f.label}</td>
                          <td>
                            <input
                              type="checkbox"
                              checked={hiddenFields.includes(f.name)}
                              onChange={() =>
                                toggleField(
                                  hiddenFields,
                                  setHiddenFields,
                                  f.name,
                                )
                              }
                            />
                          </td>
                          <td>
                            <input
                              type="checkbox"
                              checked={readonlyFields.includes(f.name)}
                              onChange={() =>
                                toggleField(
                                  readonlyFields,
                                  setReadonlyFields,
                                  f.name,
                                )
                              }
                            />
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                <div className="form-actions" style={{ marginTop: 12 }}>
                  <Button type="primary" htmlType="submit" loading={saving}>
                    Lưu luật phân quyền
                  </Button>
                </div>
              </fieldset>
            </form>
          )}

          {loading && rules.length === 0 ? (
            <div className="panel-center">
              <Spin tip="Đang tải danh sách phân quyền..." />
            </div>
          ) : (
            <div className="schema-table-wrap">
              <table className="schema-table">
                <caption>
                  Các luật phân quyền đang hiệu lực ({rules.length})
                </caption>
                <thead>
                  <tr>
                    <th>DocType</th>
                    <th>Vai trò</th>
                    <th>Quyền hành động</th>
                    <th>Trường bị ẩn</th>
                    <th>Trường chỉ đọc</th>
                    {isAdmin && <th>Thao tác</th>}
                  </tr>
                </thead>
                <tbody>
                  {rules.length === 0 ? (
                    <tr>
                      <td
                        colSpan={isAdmin ? 6 : 5}
                        className="table-empty-cell"
                      >
                        Chưa có luật phân quyền tùy chỉnh (đang dùng mặc định
                        Cedar policy).
                      </td>
                    </tr>
                  ) : (
                    rules.map((r) => {
                      const actions = [
                        r.allow_read && "read",
                        r.allow_create && "create",
                        r.allow_update && "update",
                        r.allow_submit && "submit",
                        r.allow_cancel && "cancel",
                      ].filter(Boolean);
                      return (
                        <tr key={r.id}>
                          <td>
                            <code>
                              {r.app}.{r.doctype}
                            </code>
                          </td>
                          <td>
                            <Tag color="arcoblue" size="small">
                              {r.role}
                            </Tag>
                          </td>
                          <td>
                            {actions.join(", ") || "none"}
                            {r.owner_only && (
                              <div>
                                <Tag size="small">Chỉ chủ sở hữu</Tag>
                              </div>
                            )}
                          </td>
                          <td>
                            {r.hidden_fields.length > 0
                              ? r.hidden_fields.join(", ")
                              : "—"}
                          </td>
                          <td>
                            {r.readonly_fields.length > 0
                              ? r.readonly_fields.join(", ")
                              : "—"}
                          </td>
                          {isAdmin && (
                            <td>
                              <Button
                                size="mini"
                                onClick={() => {
                                  setSelectedKey(r.app + "." + r.doctype);
                                  setRole(r.role);
                                  setAllowRead(r.allow_read);
                                  setAllowCreate(r.allow_create);
                                  setAllowUpdate(r.allow_update);
                                  setAllowSubmit(r.allow_submit);
                                  setAllowCancel(r.allow_cancel);
                                  setHiddenFields(r.hidden_fields);
                                  setReadonlyFields(r.readonly_fields);
                                  setOwnerOnly(Boolean(r.owner_only));
                                  setOperationPermissions(r.operation_permissions ?? {});
                                }}
                              >
                                Sửa
                              </Button>
                              <Button
                                size="mini"
                                status="danger"
                                onClick={() => void handleDelete(r.id)}
                              >
                                Xóa
                              </Button>
                            </td>
                          )}
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          )}
          {isAdmin && (
            <>
              <ReadPermissionDiagnosis docTypes={standaloneDocTypes} />
              <DataScopesPanel />
            </>
          )}
        </>
      )}
    </div>
  );
}
