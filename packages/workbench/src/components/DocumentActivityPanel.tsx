import React, { useCallback, useEffect, useId, useRef, useState } from "react";
import { Alert, Button, Tag } from "@arco-design/web-react";
import { useWorkbench } from "../WorkbenchContext";
import { principalHasRole } from "../roles";
import { responseJson } from "../dataQuery";
import type { TenantUserRecord } from "../types";
import { DocumentSharesPanel } from "./RecordAccessPanels";
interface Activity {
  id: string;
  kind: string;
  body: string | null;
  assignee_user_id?: string | null;
  created_by: string;
  created_at: string;
}
const timelineLabels: Record<string, string> = {
  "audit:create": "Tạo hồ sơ",
  "audit:update": "Cập nhật hồ sơ",
  "audit:submit": "Nộp hồ sơ",
  "audit:cancel": "Hủy hồ sơ",
};
export function DocumentActivityPanel({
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
  const { authToken, principal, lastRealtimeEvent } = useWorkbench();
  const [items, setItems] = useState<Activity[]>([]);
  const [body, setBody] = useState("");
  const [kind, setKind] = useState<"comment" | "assignment">("comment");
  const [assignee, setAssignee] = useState("");
  const [users, setUsers] = useState<TenantUserRecord[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const loadRequest = useRef(0);
  const datalist = useId();
  const endpoint =
    "/api/docs/" +
    encodeURIComponent(app) +
    "/" +
    encodeURIComponent(doctype) +
    "/" +
    encodeURIComponent(id);
  const canAssign =
    principalHasRole(principal, "editor") ||
    principalHasRole(principal, "admin");
  const load = useCallback(async () => {
    const requestId = ++loadRequest.current;
    setItems([]);
    setError("");
    try {
      const entries = await responseJson<Activity[]>(
        await fetch(endpoint + "/timeline", {
          headers: { Authorization: "Bearer " + authToken },
        }),
      );
      if (requestId === loadRequest.current) setItems(entries);
    } catch (e) {
      if (requestId === loadRequest.current) setError(String(e));
    }
  }, [endpoint, authToken]);
  useEffect(() => {
    void load();
  }, [load]);
  useEffect(() => {
    if (
      lastRealtimeEvent?.app === app &&
      lastRealtimeEvent.doctype === doctype &&
      (!lastRealtimeEvent.document_id || lastRealtimeEvent.document_id === id)
    )
      void load();
  }, [load, lastRealtimeEvent, app, doctype, id]);
  useEffect(() => {
    if (!principalHasRole(principal, "admin")) return;
    const controller = new AbortController();
    void fetch("/api/admin/users", {
      headers: { Authorization: "Bearer " + authToken },
      signal: controller.signal,
    })
      .then((res) => responseJson<TenantUserRecord[]>(res))
      .then((rows) => setUsers(rows.filter((row) => row.status === "active")))
      .catch(() => {});
    return () => controller.abort();
  }, [authToken, principal]);
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await responseJson(
        await fetch(endpoint + "/activity", {
          method: "POST",
          headers: {
            Authorization: "Bearer " + authToken,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            kind,
            body: body.trim(),
            assignee_user_id:
              kind === "assignment" ? assignee.trim() : undefined,
          }),
        }),
      );
      setBody("");
      setAssignee("");
      setNotice(
        kind === "assignment"
          ? "Đã giao việc và tạo thông báo cho người nhận."
          : "Đã lưu bình luận.",
      );
      await load();
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="wb-activity-panel">
      <div className="panel-title-row">
        <h2 className="panel-h2">Trao đổi & Giao việc</h2>
        <Button size="small" onClick={() => void load()}>
          Làm mới
        </Button>
      </div>
      {error && <Alert type="error" content={error} />}{" "}
      {notice && <Alert type="success" content={notice} />}
      <form onSubmit={submit}>
        <div className="panel-actions">
          <select
            className="control control-inline"
            aria-label="Loại hoạt động"
            value={kind}
            onChange={(e) => setKind(e.target.value as typeof kind)}
          >
            <option value="comment">Bình luận</option>
            {canAssign && <option value="assignment">Giao việc</option>}
          </select>
          {kind === "assignment" && (
            <>
              <input
                className="control"
                list={datalist}
                aria-label="Người nhận việc"
                placeholder="Mã người nhận"
                required
                value={assignee}
                onChange={(e) => setAssignee(e.target.value)}
              />
              <datalist id={datalist}>
                {users.map((u) => (
                  <option key={u.user_id} value={u.user_id}>
                    {u.display_name}
                  </option>
                ))}
              </datalist>
            </>
          )}
        </div>
        <textarea
          className="control"
          aria-label="Nội dung trao đổi"
          required
          rows={3}
          maxLength={4000}
          value={body}
          onChange={(e) => setBody(e.target.value)}
          placeholder={
            kind === "assignment"
              ? "Nội dung và yêu cầu công việc"
              : "Viết bình luận..."
          }
        />
        <Button
          type="primary"
          htmlType="submit"
          loading={busy}
          disabled={!body.trim()}
        >
          {kind === "assignment" ? "Giao việc" : "Gửi bình luận"}
        </Button>
      </form>
      <h3>Dòng thời gian</h3>
      <ol className="wb-activity-feed">
        {items.map((item) => (
          <li key={item.id}>
            <header>
              <strong>
                {users.find((u) => u.user_id === item.created_by)
                  ?.display_name ?? item.created_by}
              </strong>
              <time dateTime={item.created_at}>{new Date(item.created_at).toLocaleString("vi-VN")}</time>
              {item.kind.startsWith("audit:") && <Tag>{timelineLabels[item.kind] || item.kind.slice(6)}</Tag>}
              {item.kind === "assignment" && (
                <Tag>
                  Giao cho{" "}
                  {users.find((u) => u.user_id === item.assignee_user_id)
                    ?.display_name ?? item.assignee_user_id}
                </Tag>
              )}
            </header>
            {item.body && <p>{item.body}</p>}
          </li>
        ))}
      </ol>
      <DocumentSharesPanel owner={owner} app={app} doctype={doctype} id={id} />
      {!items.length && (
        <p className="mono-muted">Chưa có hoạt động trên chứng từ này.</p>
      )}
      {items.length === 200 && (
        <p className="field-hint">
          Đang hiển thị tối đa 200 hoạt động gần nhất.
        </p>
      )}
    </div>
  );
}
