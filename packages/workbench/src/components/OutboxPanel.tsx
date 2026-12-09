import { principalHasRole } from "../roles";
import React, { useCallback, useEffect, useState } from "react";
import { Alert, Button, Spin, Tabs, Tag } from "@arco-design/web-react";
import { useWorkbench } from "../WorkbenchContext";
import type {
  DispatchSummary,
  OutboxDeliveryRecord,
  OutboxEvent,
  WebhookSubscription,
} from "../types";

export function OutboxPanel() {
  const { health, authToken, principal, lastRealtimeEvent, openSessionDialog } =
    useWorkbench();
  const [events, setEvents] = useState<OutboxEvent[]>([]);
  const [webhooks, setWebhooks] = useState<WebhookSubscription[]>([]);
  const [deliveries, setDeliveries] = useState<OutboxDeliveryRecord[]>([]);
  const [loading, setLoading] = useState(false);
  const [dispatching, setDispatching] = useState(false);
  const [dispatchResult, setDispatchResult] = useState<DispatchSummary | null>(
    null,
  );
  const [error, setError] = useState("");

  const [hookName, setHookName] = useState("External Sync");
  const [hookUrl, setHookUrl] = useState("https://hooks.example.com/ovf");
  const [hookEvents, setHookEvents] = useState("*");
  const [hookSecret, setHookSecret] = useState("");
  const [creatingHook, setCreatingHook] = useState(false);

  const isAdmin = Boolean(
    health?.documents_enabled &&
      authToken &&
      principalHasRole(principal, "admin"),
  );

  const loadAll = useCallback(async () => {
    if (!isAdmin) return;
    setLoading(true);
    setError("");
    try {
      const headers = { Authorization: `Bearer ${authToken}` };
      const [evRes, hookRes, delRes] = await Promise.all([
        fetch("/api/outbox?limit=50", { headers }),
        fetch("/api/webhooks", { headers }),
        fetch("/api/outbox/deliveries?limit=50", { headers }),
      ]);
      const [evBody, hookBody, delBody] = await Promise.all([
        evRes.json(),
        hookRes.json(),
        delRes.json(),
      ]);
      if (!evRes.ok) throw new Error(evBody.message || `HTTP ${evRes.status}`);
      if (!hookRes.ok)
        throw new Error(hookBody.message || `HTTP ${hookRes.status}`);
      if (!delRes.ok)
        throw new Error(delBody.message || `HTTP ${delRes.status}`);
      setEvents(evBody as OutboxEvent[]);
      setWebhooks(hookBody as WebhookSubscription[]);
      setDeliveries(delBody as OutboxDeliveryRecord[]);
    } catch (err) {
      setError(String(err));
    } finally {
      setLoading(false);
    }
  }, [authToken, isAdmin]);

  useEffect(() => {
    if (isAdmin) {
      void loadAll();
    } else {
      setEvents([]);
      setWebhooks([]);
      setDeliveries([]);
    }
  }, [isAdmin, loadAll]);

  useEffect(() => {
    if (isAdmin && lastRealtimeEvent) {
      void loadAll();
    }
  }, [isAdmin, lastRealtimeEvent, loadAll]);

  const handleDispatch = async () => {
    if (!isAdmin) return;
    setDispatching(true);
    setError("");
    setDispatchResult(null);
    try {
      const res = await fetch("/api/outbox/dispatch?limit=50", {
        method: "POST",
        headers: { Authorization: `Bearer ${authToken}` },
      });
      const body = await res.json();
      if (!res.ok) throw new Error(body.message || `HTTP ${res.status}`);
      setDispatchResult(body as DispatchSummary);
      await loadAll();
    } catch (err) {
      setError(String(err));
    } finally {
      setDispatching(false);
    }
  };

  const handleCreateWebhook = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isAdmin) return;
    setCreatingHook(true);
    setError("");
    try {
      const res = await fetch("/api/webhooks", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${authToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          name: hookName.trim(),
          target_url: hookUrl.trim(),
          event_types: hookEvents
            .split(",")
            .map((s) => s.trim())
            .filter(Boolean),
          signing_secret: hookSecret.trim(),
        }),
      });
      const body = await res.json();
      if (!res.ok) throw new Error(body.message || `HTTP ${res.status}`);
      setHookSecret("");
      await loadAll();
    } catch (err) {
      setError(String(err));
    } finally {
      setCreatingHook(false);
    }
  };

  const handleDeleteWebhook = async (id: string) => {
    if (!isAdmin) return;
    setError("");
    try {
      const res = await fetch(`/api/webhooks/${id}`, {
        method: "DELETE",
        headers: { Authorization: `Bearer ${authToken}` },
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      await loadAll();
    } catch (err) {
      setError(String(err));
    }
  };

  return (
    <div className="panel">
      <div className="panel-header">
        <div>
          <h1 className="panel-h1">Transactional Outbox &amp; Webhooks</h1>
          <p className="panel-subtitle">
            Nhật ký sự kiện bền vững (SPEC 003 / 008), quản lý webhook ký
            HMAC-SHA256 và chạy Outbox Dispatcher cách ly theo tenant (chỉ vai
            trò <code>admin</code>).
          </p>
        </div>
        <div className="panel-actions">
          <Button
            size="small"
            disabled={!isAdmin}
            loading={dispatching}
            onClick={() => void handleDispatch()}
          >
            Dispatch Pending
          </Button>
          <Button
            type="primary"
            size="small"
            disabled={!isAdmin}
            loading={loading}
            onClick={() => void loadAll()}
          >
            Làm mới
          </Button>
        </div>
      </div>

      {!health?.documents_enabled ? (
        <Alert
          type="info"
          content="Document Engine chưa bật trên máy chủ. Cấu hình OVF_OIDC_JWKS_URL (hoặc OVF_AUTH_SECRET) và DATABASE_URL để kích hoạt outbox."
        />
      ) : !isAdmin ? (
        <Alert
          type="warning"
          content="Cần đăng nhập bằng Bearer JWT có vai trò admin để xem sự kiện outbox và quản lý webhook."
          action={
            <Button size="mini" type="primary" onClick={openSessionDialog}>
              Đăng nhập JWT
            </Button>
          }
        />
      ) : (
        <>
          {error && (
            <Alert type="error" className="panel-alert" content={error} />
          )}
          {dispatchResult && (
            <Alert
              type="success"
              className="panel-alert"
              content={`Đã claim ${dispatchResult.events_claimed} sự kiện · Thành công: ${dispatchResult.deliveries_succeeded} · Lỗi: ${dispatchResult.deliveries_failed}.`}
            />
          )}

          <Tabs defaultActiveTab="events" type="line">
            <Tabs.TabPane
              key="events"
              title={`Outbox Events (${events.length})`}
            >
              {loading && events.length === 0 ? (
                <div className="panel-center">
                  <Spin tip="Đang tải sự kiện outbox..." />
                </div>
              ) : (
                <div className="schema-table-wrap">
                  <table className="schema-table">
                    <caption>
                      50 sự kiện outbox gần nhất (Tenant: {principal?.tenant_id}
                      )
                    </caption>
                    <thead>
                      <tr>
                        <th scope="col">Loại sự kiện</th>
                        <th scope="col">DocType</th>
                        <th scope="col">Phiên bản</th>
                        <th scope="col">Trạng thái gửi</th>
                        <th scope="col">Thời điểm</th>
                        <th scope="col">Payload</th>
                      </tr>
                    </thead>
                    <tbody>
                      {events.length === 0 ? (
                        <tr>
                          <td colSpan={6} className="table-empty-cell">
                            Chưa có sự kiện outbox nào trong tenant này.
                          </td>
                        </tr>
                      ) : (
                        events.map((ev) => (
                          <tr key={ev.id}>
                            <td>
                              <Tag color="arcoblue" size="small">
                                {ev.event_type}
                              </Tag>
                            </td>
                            <td>
                              <code>
                                {ev.app}.{ev.doctype}
                              </code>
                            </td>
                            <td>
                              <code>v{ev.version}</code>
                            </td>
                            <td>
                              <Tag
                                color={
                                  ev.status === "dead_letter"
                                    ? "red"
                                    : ev.dispatched_at ||
                                        ev.status === "dispatched"
                                      ? "green"
                                      : "orange"
                                }
                                size="small"
                              >
                                {ev.status ??
                                  (ev.dispatched_at ? "dispatched" : "pending")}
                                {ev.attempt_count && ev.attempt_count > 0
                                  ? ` (${ev.attempt_count}x)`
                                  : ""}
                              </Tag>
                              {ev.last_error && (
                                <div
                                  className="mono-muted"
                                  style={{ fontSize: 11, marginTop: 2 }}
                                >
                                  {ev.last_error}
                                </div>
                              )}
                            </td>
                            <td className="mono-muted">
                              {new Date(ev.created_at).toLocaleString("vi-VN")}
                            </td>
                            <td>
                              <code className="audit-json">
                                {JSON.stringify(ev.payload)}
                              </code>
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              )}
            </Tabs.TabPane>

            <Tabs.TabPane
              key="webhooks"
              title={`Webhooks (${webhooks.length})`}
            >
              <form
                className="inline-create-bar"
                onSubmit={handleCreateWebhook}
              >
                <input
                  className="control control-inline"
                  value={hookName}
                  onChange={(e) => setHookName(e.target.value)}
                  placeholder="Tên webhook"
                  required
                />
                <input
                  className="control control-inline"
                  style={{ minWidth: 240 }}
                  value={hookUrl}
                  onChange={(e) => setHookUrl(e.target.value)}
                  placeholder="https://hooks.example.com/ovf"
                  required
                />
                <input
                  className="control control-inline"
                  value={hookEvents}
                  onChange={(e) => setHookEvents(e.target.value)}
                  placeholder="* hoặc document.submitted"
                  required
                />
                <input
                  className="control control-inline"
                  type="password"
                  value={hookSecret}
                  onChange={(e) => setHookSecret(e.target.value)}
                  placeholder="Signing secret (>= 16 ký tự)"
                  required
                />
                <Button
                  type="primary"
                  size="small"
                  htmlType="submit"
                  loading={creatingHook}
                >
                  + Thêm Webhook
                </Button>
              </form>

              <div className="schema-table-wrap">
                <table className="schema-table">
                  <caption>
                    Webhook subscriptions ký HMAC-SHA256 (X-OVF-Signature)
                  </caption>
                  <thead>
                    <tr>
                      <th scope="col">Tên</th>
                      <th scope="col">Target URL</th>
                      <th scope="col">Sự kiện</th>
                      <th scope="col">Trạng thái</th>
                      <th scope="col">Thao tác</th>
                    </tr>
                  </thead>
                  <tbody>
                    {webhooks.length === 0 ? (
                      <tr>
                        <td colSpan={5} className="table-empty-cell">
                          Chưa có webhook subscription nào.
                        </td>
                      </tr>
                    ) : (
                      webhooks.map((w) => (
                        <tr key={w.id}>
                          <td>
                            <strong>{w.name}</strong>
                          </td>
                          <td>
                            <code>{w.target_url}</code>
                          </td>
                          <td>{w.event_types.join(", ")}</td>
                          <td>
                            <Tag
                              color={w.is_active ? "green" : "gray"}
                              size="small"
                            >
                              {w.is_active ? "active" : "disabled"}
                            </Tag>
                          </td>
                          <td>
                            <Button
                              size="mini"
                              status="danger"
                              onClick={() => void handleDeleteWebhook(w.id)}
                            >
                              Xóa
                            </Button>
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </Tabs.TabPane>

            <Tabs.TabPane
              key="deliveries"
              title={`Deliveries (${deliveries.length})`}
            >
              <div className="schema-table-wrap">
                <table className="schema-table">
                  <caption>Lịch sử gửi webhook gần nhất</caption>
                  <thead>
                    <tr>
                      <th scope="col">Trạng thái</th>
                      <th scope="col">HTTP</th>
                      <th scope="col">Outbox ID</th>
                      <th scope="col">Thời điểm</th>
                      <th scope="col">Lỗi</th>
                    </tr>
                  </thead>
                  <tbody>
                    {deliveries.length === 0 ? (
                      <tr>
                        <td colSpan={5} className="table-empty-cell">
                          Chưa có bản ghi gửi webhook nào.
                        </td>
                      </tr>
                    ) : (
                      deliveries.map((d) => (
                        <tr key={d.id}>
                          <td>
                            <Tag
                              color={d.status === "delivered" ? "green" : "red"}
                              size="small"
                            >
                              {d.status}
                            </Tag>
                          </td>
                          <td>{d.http_status ?? "—"}</td>
                          <td>
                            <code>{d.outbox_id.slice(0, 8)}…</code>
                          </td>
                          <td className="mono-muted">
                            {new Date(d.delivered_at).toLocaleString("vi-VN")}
                          </td>
                          <td>{d.last_error ?? "—"}</td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </Tabs.TabPane>
          </Tabs>
        </>
      )}
    </div>
  );
}
