import React, { useCallback, useEffect, useState } from "react";
import { Alert, Button, Tag } from "@arco-design/web-react";
import { useWorkbench } from "../WorkbenchContext";
import { BASE_ROLES, type RoleDefinition } from "../roles";
import { responseJson } from "../dataQuery";

export function RolesPanel({ onChanged }: { onChanged?: () => void }) {
  const { authToken } = useWorkbench();
  const [roles, setRoles] = useState<RoleDefinition[]>([]);
  const [draft, setDraft] = useState<RoleDefinition>({
    name: "",
    label: "",
    capability_roles: ["viewer"],
    enabled: true,
    revision: 0,
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const load = useCallback(async () => {
    try {
      setRoles(
        await responseJson<RoleDefinition[]>(
          await fetch("/api/admin/roles", {
            headers: { Authorization: "Bearer " + authToken },
          }),
        ),
      );
    } catch (e) {
      setError(String(e));
    }
  }, [authToken]);
  useEffect(() => {
    void load();
  }, [load]);
  async function save(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await responseJson(
        await fetch("/api/admin/roles", {
          method: "POST",
          headers: {
            Authorization: "Bearer " + authToken,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            ...draft,
            expected_revision: draft.revision || null,
          }),
        }),
      );
      await load();
      window.dispatchEvent(new Event("ovf:roles-changed"));
      onChanged?.();
      setNotice("Đã lưu vai trò " + draft.label);
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <section>
      <h2 className="panel-h2">Vai trò tùy chỉnh</h2>
      <p>
        Mỗi vai trò tập hợp các năng lực cơ bản. Quyền theo DocType và chủ sở
        hữu được cấu hình ở Phân quyền RBAC.
      </p>
      {error && <Alert type="error" content={error} />}{" "}
      {notice && <Alert type="success" content={notice} />}
      <form onSubmit={save}>
        <div className="form-grid">
          <label>
            Mã vai trò
            <input
              className="control"
              aria-label="Mã vai trò"
              required
              pattern="[a-z][a-z0-9_-]{0,63}"
              maxLength={64}
              readOnly={draft.revision > 0}
              value={draft.name}
              onChange={(e) => setDraft({ ...draft, name: e.target.value })}
            />
          </label>
          <label>
            Tên vai trò
            <input
              className="control"
              aria-label="Tên vai trò"
              required
              value={draft.label}
              onChange={(e) => setDraft({ ...draft, label: e.target.value })}
            />
          </label>
        </div>
        <div className="wb-role-picker">
          {BASE_ROLES.map((role) => (
            <label key={role}>
              <input
                type="checkbox"
                checked={draft.capability_roles.includes(role)}
                onChange={(e) =>
                  setDraft({
                    ...draft,
                    capability_roles: e.target.checked
                      ? [...draft.capability_roles, role]
                      : draft.capability_roles.filter((r) => r !== role),
                  })
                }
              />
              {role}
            </label>
          ))}
        </div>
        <label className="checkbox-row">
          <input
            type="checkbox"
            checked={draft.enabled}
            onChange={(e) => setDraft({ ...draft, enabled: e.target.checked })}
          />
          Đang hoạt động
        </label>
        <div className="panel-actions">
          <Button
            htmlType="submit"
            type="primary"
            loading={busy}
            disabled={!draft.capability_roles.length}
          >
            Lưu vai trò
          </Button>
          <Button
            onClick={() =>
              setDraft({
                name: "",
                label: "",
                capability_roles: ["viewer"],
                enabled: true,
                revision: 0,
              })
            }
          >
            Vai trò mới
          </Button>
          <Button onClick={() => void load()}>Làm mới</Button>
        </div>
      </form>
      <div className="schema-table-wrap">
        <table className="schema-table">
          <thead>
            <tr>
              <th>Vai trò</th>
              <th>Năng lực</th>
              <th>Trạng thái</th>
              <th>Thao tác</th>
            </tr>
          </thead>
          <tbody>
            {roles.map((role) => (
              <tr key={role.name}>
                <td>
                  <strong>{role.label}</strong>
                  <br />
                  <code>{role.name}</code>
                </td>
                <td>{role.capability_roles.join(", ")}</td>
                <td>
                  <Tag color={role.enabled ? "green" : "gray"}>
                    {role.enabled ? "Hoạt động" : "Đã tắt"}
                  </Tag>
                </td>
                <td>
                  <Button
                    size="mini"
                    disabled={BASE_ROLES.includes(role.name)}
                    onClick={() => setDraft(structuredClone(role))}
                  >
                    Sửa
                  </Button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
interface Schedule {
  id?: string;
  name: string;
  job_type: string;
  payload: Record<string, unknown>;
  interval_seconds: number;
  enabled: boolean;
  next_run_at?: string;
  revision: number;
  last_job_id?: string;
}
const emptySchedule = (): Schedule => ({
  name: "",
  job_type: "backup.snapshot",
  payload: {},
  interval_seconds: 86400,
  enabled: true,
  revision: 0,
});
export function SchedulesPanel() {
  const { authToken } = useWorkbench();
  const [items, setItems] = useState<Schedule[]>([]);
  const [draft, setDraft] = useState<Schedule>(emptySchedule);
  const [payload, setPayload] = useState("{}");
  const [start, setStart] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const load = useCallback(async () => {
    try {
      setItems(
        await responseJson<Schedule[]>(
          await fetch("/api/schedules", {
            headers: { Authorization: "Bearer " + authToken },
          }),
        ),
      );
    } catch (e) {
      setError(String(e));
    }
  }, [authToken]);
  useEffect(() => {
    void load();
  }, [load]);
  function edit(item: Schedule) {
    setDraft(structuredClone(item));
    setPayload(JSON.stringify(item.payload, null, 2));
    setStart("");
    setNotice("");
  }
  async function save(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const data = JSON.parse(payload);
      if (!data || typeof data !== "object" || Array.isArray(data))
        throw new Error("Tham số phải là đối tượng JSON.");
      await responseJson(
        await fetch("/api/schedules", {
          method: "POST",
          headers: {
            Authorization: "Bearer " + authToken,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            ...draft,
            payload: data,
            next_run_at: start
              ? new Date(start).toISOString()
              : draft.next_run_at,
            expected_revision: draft.id ? draft.revision : null,
          }),
        }),
      );
      await load();
      setNotice("Đã lưu lịch tác vụ.");
      setDraft(emptySchedule());
      setPayload("{}");
      setStart("");
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <section>
      <h2 className="panel-h2">Tác vụ định kỳ</h2>
      <p>Lịch chạy theo khoảng thời gian cố định, do máy chủ thực thi.</p>
      {error && <Alert type="error" content={error} />}{" "}
      {notice && <Alert type="success" content={notice} />}
      <form onSubmit={save}>
        <div className="form-grid">
          <label>
            Tên lịch
            <input
              className="control"
              aria-label="Tên lịch tác vụ"
              required
              value={draft.name}
              onChange={(e) => setDraft({ ...draft, name: e.target.value })}
            />
          </label>
          <label>
            Tác vụ
            <select
              className="control"
              value={draft.job_type}
              onChange={(e) => setDraft({ ...draft, job_type: e.target.value })}
            >
              <option value="backup.snapshot">Sao lưu dữ liệu</option>
              <option value="report.snapshot">Chụp báo cáo</option>
              <option value="outbox.dispatch">Gửi webhook</option>
              <option value="blobs.reconcile">Đối soát tệp</option>
            </select>
          </label>
          <label>
            Lặp mỗi (phút)
            <input
              className="control"
              aria-label="Chu kỳ phút"
              type="number"
              required
              min={1}
              max={525600}
              step={1}
              value={draft.interval_seconds / 60}
              onChange={(e) =>
                setDraft({
                  ...draft,
                  interval_seconds: Number(e.target.value) * 60,
                })
              }
            />
          </label>
          <label>
            Lần chạy đầu (giờ máy của bạn)
            <input
              className="control"
              type="datetime-local"
              value={start}
              onChange={(e) => setStart(e.target.value)}
            />
          </label>
        </div>
        <label>
          Tham số tác vụ (JSON)
          <textarea
            className="control control-mono"
            rows={4}
            value={payload}
            onChange={(e) => setPayload(e.target.value)}
          />
        </label>
        <label className="checkbox-row">
          <input
            type="checkbox"
            checked={draft.enabled}
            onChange={(e) => setDraft({ ...draft, enabled: e.target.checked })}
          />
          Kích hoạt lịch
        </label>
        <div className="panel-actions">
          <Button type="primary" htmlType="submit" loading={busy}>
            Lưu lịch
          </Button>
          <Button
            onClick={() => {
              setDraft(emptySchedule());
              setPayload("{}");
              setStart("");
            }}
          >
            Lịch mới
          </Button>
          <Button onClick={() => void load()}>Làm mới</Button>
        </div>
      </form>
      <div className="schema-table-wrap">
        <table className="schema-table">
          <thead>
            <tr>
              <th>Lịch</th>
              <th>Tác vụ</th>
              <th>Chu kỳ</th>
              <th>Lần chạy tiếp</th>
              <th>Trạng thái</th>
              <th>Thao tác</th>
            </tr>
          </thead>
          <tbody>
            {items.map((item) => (
              <tr key={item.id}>
                <td>{item.name}</td>
                <td>{item.job_type}</td>
                <td>{item.interval_seconds / 60} phút</td>
                <td>
                  {item.next_run_at
                    ? new Date(item.next_run_at).toLocaleString("vi-VN")
                    : "—"}
                </td>
                <td>{item.enabled ? "Hoạt động" : "Tạm dừng"}</td>
                <td>
                  <Button size="mini" onClick={() => edit(item)}>
                    Sửa / tạm dừng
                  </Button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
