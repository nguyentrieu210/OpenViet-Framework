import React, {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";
import { Alert, Button, Tag } from "@arco-design/web-react";
import { useWorkbench } from "../WorkbenchContext";
import { principalHasRole } from "../roles";
import { responseJson } from "../dataQuery";
import { fieldInputValue } from "../fieldValues";
import type { TenantUserRecord } from "../types";
import { LinkInput } from "./LinkInput";

interface DataScope {
  key: string;
  user_id: string;
  app: string;
  doctype: string;
  field: string;
  allowed_values: string[];
  enabled: boolean;
  revision: number;
  updated_by: string;
  updated_at: string;
}
interface DocumentShare {
  key: string;
  user_id: string;
  app: string;
  doctype: string;
  document_id: string;
  enabled: boolean;
  expires_at: string | null;
  revision: number;
  created_by: string;
  updated_at: string;
}
export function useTenantDirectory(enabled: boolean, includeInactive = false) {
  const { authToken } = useWorkbench();
  const [users, setUsers] = useState<TenantUserRecord[]>([]);
  const [error, setError] = useState("");
  useEffect(() => {
    if (!enabled) {
      setUsers([]);
      return;
    }
    const controller = new AbortController();
    setError("");
    void fetch("/api/admin/users", {
      headers: { Authorization: "Bearer " + authToken },
      signal: controller.signal,
    })
      .then((res) => responseJson<TenantUserRecord[]>(res))
      .then((rows) => {
        if (!controller.signal.aborted)
          setUsers(
            includeInactive ? rows : rows.filter((row) => row.status === "active"),
          );
      })
      .catch((e) => {
        if (!controller.signal.aborted) setError(String(e));
      });
    return () => controller.abort();
  }, [authToken, enabled, includeInactive]);
  return { users, error };
}
function UserOptions({ users }: { users: TenantUserRecord[] }) {
  return (
    <>
      {users.map((user) => (
        <option key={user.user_id} value={user.user_id}>
          {user.display_name} ({user.user_id})
        </option>
      ))}
    </>
  );
}

export function DataScopesPanel() {
  const { authToken, principal, metadata } = useWorkbench();
  const admin = principalHasRole(principal, "admin");
  const { users, error: directoryError } = useTenantDirectory(admin);
  const docs = useMemo(
    () =>
      metadata
        .getDocTypes()
        .filter(
          (doc) =>
            !doc.is_child &&
            doc.fields.some((field) => field.field_type === "link" && !field.target_doctype?.startsWith("@")),
        ),
    [metadata],
  );
  const [user, setUser] = useState("");
  const [docKey, setDocKey] = useState("");
  const [fieldName, setFieldName] = useState("");
  const [values, setValues] = useState<string[]>([]);
  const [candidate, setCandidate] = useState("");
  const [enabled, setEnabled] = useState(true);
  const [rows, setRows] = useState<DataScope[]>([]);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const request = useRef(0);
  const inputId = useId();
  const doc =
    docs.find((item) => item.app + "." + item.name === docKey) ?? docs[0];
  const fields =
    doc?.fields.filter((field) => field.field_type === "link" && !field.target_doctype?.startsWith("@")) ?? [];
  const field = fields.find((item) => item.name === fieldName) ?? fields[0];
  const target =
    doc && field?.target_doctype
      ? metadata.resolveLinkTarget(doc.app, field.target_doctype)
      : undefined;
  const prior = rows.find(
    (row) =>
      row.user_id === user &&
      row.app === doc?.app &&
      row.doctype === doc?.name &&
      row.field === field?.name,
  );
  const load = useCallback(async () => {
    const run = ++request.current;
    if (!admin || !user) {
      setRows([]);
      return;
    }
    try {
      const result = await responseJson<DataScope[]>(
        await fetch(
          "/api/admin/data-scopes?" + new URLSearchParams({ user_id: user }),
          { headers: { Authorization: "Bearer " + authToken } },
        ),
      );
      if (run === request.current) setRows(result);
    } catch (e) {
      if (run === request.current) setError(String(e));
    }
  }, [admin, authToken, user]);
  useEffect(() => {
    setRows([]);
    setValues([]);
    setCandidate("");
    setError("");
    setNotice("");
    void load();
  }, [load]);
  useEffect(() => {
    setValues(prior?.allowed_values ?? []);
    setEnabled(prior?.enabled ?? true);
    setCandidate("");
  }, [prior]);
  function addValue() {
    const value = candidate.trim();
    if (!value) return;
    setValues((current) => [...new Set([...current, value])].slice(0, 100));
    setCandidate("");
  }
  async function save(scope?: DataScope) {
    if (!doc || !field || !user || !admin) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const payload = scope
        ? {
            user_id: scope.user_id,
            app: scope.app,
            doctype: scope.doctype,
            field: scope.field,
            allowed_values: scope.allowed_values,
            enabled: !scope.enabled,
            expected_revision: scope.revision,
          }
        : {
            user_id: user,
            app: doc.app,
            doctype: doc.name,
            field: field.name,
            allowed_values: values,
            enabled,
            expected_revision: prior?.revision ?? null,
          };
      if (!payload.allowed_values.length)
        throw new Error("Chọn ít nhất một giá trị liên kết.");
      await responseJson(
        await fetch("/api/admin/data-scopes", {
          method: "POST",
          headers: {
            Authorization: "Bearer " + authToken,
            "Content-Type": "application/json",
          },
          body: JSON.stringify(payload),
        }),
      );
      setNotice("Đã lưu phạm vi dữ liệu.");
      await load();
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  }
  if (!admin) return null;
  return (
    <section className="wb-access-panel">
      <h2 className="panel-h2">Phạm vi dữ liệu theo người dùng</h2>
      <p className="field-hint">
        Chọn các giá trị liên kết người dùng được truy cập. Các giá trị trong
        một trường thay thế nhau; khi có nhiều trường, bản ghi phải thỏa tất cả
        phạm vi.
      </p>
      {(error || directoryError) && (
        <Alert type="error" content={error || directoryError} />
      )}
      {notice && <Alert type="success" content={notice} />}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        <fieldset disabled={busy} className="form-fieldset">
          <legend>Cấu hình phạm vi</legend>
          <div className="form-grid">
            <label>
              Người dùng
              <select
                className="control"
                aria-label="Người dùng áp dụng phạm vi"
                value={user}
                required
                onChange={(e) => setUser(e.target.value)}
              >
                <option value="">Chọn người dùng</option>
                <UserOptions users={users} />
              </select>
            </label>
            <label>
              DocType
              <select
                className="control"
                aria-label="DocType áp dụng phạm vi"
                value={doc ? doc.app + "." + doc.name : ""}
                onChange={(e) => {
                  setDocKey(e.target.value);
                  setFieldName("");
                  setValues([]);
                }}
              >
                {docs.map((item) => (
                  <option
                    key={item.app + "." + item.name}
                    value={item.app + "." + item.name}
                  >
                    {item.label} ({item.app}.{item.name})
                  </option>
                ))}
              </select>
            </label>
            <label>
              Trường liên kết
              <select
                className="control"
                aria-label="Trường phạm vi"
                value={field?.name ?? ""}
                onChange={(e) => {
                  setFieldName(e.target.value);
                  setValues([]);
                }}
              >
                {fields.map((item) => (
                  <option key={item.name} value={item.name}>
                    {item.label}
                  </option>
                ))}
              </select>
            </label>
          </div>
          {field && (
            <div className="panel-actions">
              <label htmlFor={inputId}>Giá trị liên kết</label>
              <LinkInput
                id={inputId}
                name="scope-value"
                value={candidate}
                targetDoc={target}
                targetName={field.target_doctype}
                required={false}
                readOnly={busy}
                hasError={false}
                compact
                onChange={setCandidate}
              />
              <Button
                size="small"
                disabled={!candidate.trim() || values.length >= 100}
                onClick={addValue}
              >
                Thêm giá trị
              </Button>
            </div>
          )}
          <div className="panel-actions" aria-label="Giá trị được phép">
            {values.map((value) => (
              <Tag
                key={value}
                closable
                onClose={() =>
                  setValues(values.filter((item) => item !== value))
                }
              >
                {value}
              </Tag>
            ))}
          </div>
          <p className="field-hint">
            Dùng mã lưu trong trường Link từ danh sách gợi ý, tối đa 100 giá
            trị.
          </p>
          <label className="checkbox-row">
            <input
              type="checkbox"
              checked={enabled}
              onChange={(e) => setEnabled(e.target.checked)}
            />
            Áp dụng phạm vi này
          </label>
          <Button
            htmlType="submit"
            type="primary"
            loading={busy}
            disabled={!user || !field || !values.length}
          >
            Lưu phạm vi dữ liệu
          </Button>
        </fieldset>
      </form>
      {!!user && (
        <div className="schema-table-wrap">
          <table className="schema-table">
            <thead>
              <tr>
                <th>DocType / trường</th>
                <th>Giá trị</th>
                <th>Trạng thái</th>
                <th>Thao tác</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.key}>
                  <td>
                    {row.app}.{row.doctype} / {row.field}
                  </td>
                  <td>{row.allowed_values.join(", ")}</td>
                  <td>
                    {row.enabled ? "Đang áp dụng" : "Đã tắt"} · v{row.revision}
                  </td>
                  <td>
                    <Button
                      size="mini"
                      disabled={busy}
                      onClick={() => {
                        setDocKey(row.app + "." + row.doctype);
                        setFieldName(row.field);
                        setValues(row.allowed_values);
                        setEnabled(row.enabled);
                      }}
                    >
                      Sửa
                    </Button>
                    <Button
                      size="mini"
                      disabled={busy}
                      onClick={() => void save(row)}
                    >
                      {row.enabled ? "Tắt" : "Bật"}
                    </Button>
                  </td>
                </tr>
              ))}
              {!rows.length && (
                <tr>
                  <td colSpan={4}>
                    Chưa có phạm vi tùy chỉnh cho người dùng này.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}
      {!docs.length && (
        <p>Thêm trường Link vào DocType để cấu hình phạm vi dữ liệu.</p>
      )}
    </section>
  );
}

export function DocumentSharesPanel({
  owner,
  app,
  doctype,
  id,
}: {
  owner: string;
  app: string;
  doctype: string;
  id: string;
}) {
  const { authToken, principal, permissions } = useWorkbench();
  const admin = principalHasRole(principal, "admin");
  const canShare = admin || (principal?.user_id === owner && principal.user_type !== "website" &&
    permissions.some(rule => rule.app === app && rule.doctype === doctype && rule.allow_read &&
      principal.roles.includes(rule.role) && rule.operation_permissions?.share === true));
  const { users, error: directoryError } = useTenantDirectory(admin);
  const [rows, setRows] = useState<DocumentShare[]>([]);
  const [user, setUser] = useState("");
  const [expires, setExpires] = useState("");
  const [enabled, setEnabled] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const endpoint =
    "/api/docs/" +
    encodeURIComponent(app) +
    "/" +
    encodeURIComponent(doctype) +
    "/" +
    encodeURIComponent(id) +
    "/shares";
  const prior = rows.find((row) => row.user_id === user);
  const load = useCallback(async () => {
    if (!canShare) return;
    try {
      setRows(
        await responseJson<DocumentShare[]>(
          await fetch(endpoint, {
            headers: { Authorization: "Bearer " + authToken },
          }),
        ),
      );
    } catch (e) {
      setError(String(e));
    }
  }, [canShare, endpoint, authToken]);
  useEffect(() => {
    setRows([]);
    setError("");
    setNotice("");
    void load();
  }, [load]);
  useEffect(() => {
    setExpires(
      prior?.expires_at
        ? fieldInputValue(
            {
              name: "expires",
              label: "Expiry",
              field_type: "datetime",
              required: false,
              read_only: false,
              in_list_view: false,
              unique: false,
            },
            prior.expires_at,
          )
        : "",
    );
    setEnabled(prior?.enabled ?? true);
  }, [prior]);
  async function save(revoke?: DocumentShare) {
    if (!canShare || (!user && !revoke)) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const expiry = expires ? new Date(expires) : null;
      if (
        !revoke &&
        expiry &&
        (Number.isNaN(expiry.getTime()) || expiry.getTime() <= Date.now())
      )
        throw new Error("Thời hạn chia sẻ phải ở tương lai.");
      await responseJson(
        await fetch(endpoint, {
          method: "POST",
          headers: {
            Authorization: "Bearer " + authToken,
            "Content-Type": "application/json",
          },
          body: JSON.stringify(
            revoke
              ? {
                  user_id: revoke.user_id,
                  enabled: false,
                  expires_at: revoke.expires_at,
                  expected_revision: revoke.revision,
                }
              : {
                  user_id: user,
                  enabled,
                  expires_at: expiry?.toISOString() ?? null,
                  expected_revision: prior?.revision ?? null,
                },
          ),
        }),
      );
      setNotice(revoke ? "Đã thu hồi chia sẻ." : "Đã lưu chia sẻ chứng từ.");
      await load();
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  }
  if (!canShare) return null;
  return (
    <details className="wb-access-panel">
      <summary>Chia sẻ quyền xem chứng từ</summary>
      <p className="field-hint">
        Chia sẻ cho thành viên có quyền đọc DocType. Quyền xem các trường và
        phạm vi dữ liệu vẫn được áp dụng; chia sẻ không cấp thêm quyền sửa hay
        duyệt.
      </p>
      {(error || directoryError) && (
        <Alert type="error" content={error || directoryError} />
      )}
      {notice && <Alert type="success" content={notice} />}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        <div className="form-grid">
          <label>
            Người nhận
            {admin ? <select
              className="control"
              aria-label="Người nhận chia sẻ"
              value={user}
              required
              disabled={busy}
              onChange={(e) => setUser(e.target.value)}
            >
              <option value="">Chọn thành viên</option>
              <UserOptions users={users} />
            </select> : <input className="control" aria-label="Người nhận chia sẻ" placeholder="Mã người dùng nội bộ"
              value={user} required disabled={busy} onChange={e => setUser(e.target.value)} />}
          </label>
          <label>
            Hết hạn (giờ địa phương)
            <input
              className="control"
              type="datetime-local"
              step="1"
              aria-label="Hết hạn chia sẻ"
              value={expires}
              disabled={busy}
              onChange={(e) => setExpires(e.target.value)}
            />
          </label>
        </div>
        <label className="checkbox-row">
          <input
            type="checkbox"
            disabled={busy}
            checked={enabled}
            onChange={(e) => setEnabled(e.target.checked)}
          />
          Đang chia sẻ
        </label>
        <Button
          htmlType="submit"
          type="primary"
          size="small"
          disabled={!user}
          loading={busy}
        >
          Lưu chia sẻ
        </Button>
      </form>
      <div className="schema-table-wrap">
        <table className="schema-table">
          <thead>
            <tr>
              <th>Người nhận</th>
              <th>Hết hạn</th>
              <th>Trạng thái</th>
              <th>Thao tác</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.key}>
                <td>
                  {users.find((u) => u.user_id === row.user_id)?.display_name ??
                    row.user_id}
                </td>
                <td>
                  {row.expires_at
                    ? new Date(row.expires_at).toLocaleString("vi-VN")
                    : "Không thời hạn"}
                </td>
                <td>
                  {!row.enabled
                    ? "Đã thu hồi"
                    : row.expires_at && Date.parse(row.expires_at) <= Date.now()
                      ? "Đã hết hạn"
                      : "Đang chia sẻ"}
                </td>
                <td>
                  <Button
                    size="mini"
                    onClick={() => setUser(row.user_id)}
                    disabled={busy}
                  >
                    Sửa
                  </Button>
                  {row.enabled && (
                    <Button
                      size="mini"
                      status="danger"
                      disabled={busy}
                      onClick={() => void save(row)}
                    >
                      Thu hồi
                    </Button>
                  )}
                </td>
              </tr>
            ))}
            {!rows.length && (
              <tr>
                <td colSpan={4}>Chứng từ chưa được chia sẻ riêng.</td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </details>
  );
}
