import { principalHasRole } from "../roles";
import React, { useCallback, useEffect, useState } from "react";
import { Alert, Button, Spin, Tabs, Tag } from "@arco-design/web-react";
import { useWorkbench } from "../WorkbenchContext";
import { EcosystemReceiptsPanel } from "./EcosystemReceiptsPanel";
import type {
  BackgroundJobRecord,
  JobRunSummary,
  NotificationRecord,
} from "../types";

export function NotificationsAndJobsPanel() {
  const {
    health,
    authToken,
    principal,
    lastRealtimeEvent,
    openSessionDialog,
    studioMode,
    openDocument,
  } = useWorkbench();
  const canUse = Boolean(health?.documents_enabled && authToken && principal);
  const isAdmin = Boolean(
    studioMode && canUse && principalHasRole(principal, "admin"),
  );

  const [notifications, setNotifications] = useState<NotificationRecord[]>([]);
  const [jobs, setJobs] = useState<BackgroundJobRecord[]>([]);
  const [loading, setLoading] = useState(false);
  const [runningJobs, setRunningJobs] = useState(false);
  const [runSummary, setRunSummary] = useState<JobRunSummary | null>(null);
  const [error, setError] = useState("");

  const [activeTab, setActiveTab] = useState("notifications");
  useEffect(() => {
    if ((!studioMode && activeTab === "jobs") || (!isAdmin && activeTab === "event-receipts")) {
      setActiveTab("notifications");
    }
  }, [studioMode, isAdmin, activeTab]);
  const [jobType, setJobType] = useState("blobs.reconcile");
  const [jobPayload, setJobPayload] = useState("{}");

  const loadAll = useCallback(async () => {
    if (!canUse) return;
    setLoading(true);
    setError("");
    try {
      const headers = { Authorization: `Bearer ${authToken}` };
      const notifRes = await fetch("/api/notifications?limit=50", { headers });
      if (notifRes.ok) {
        setNotifications((await notifRes.json()) as NotificationRecord[]);
      }
      if (isAdmin) {
        const jobRes = await fetch("/api/jobs?limit=50", { headers });
        if (jobRes.ok) {
          setJobs((await jobRes.json()) as BackgroundJobRecord[]);
        }
      }
    } catch (err) {
      setError(String(err));
    } finally {
      setLoading(false);
    }
  }, [authToken, canUse, isAdmin]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  useEffect(() => {
    if (canUse && lastRealtimeEvent) {
      void loadAll();
    }
  }, [canUse, lastRealtimeEvent, loadAll]);

  const handleMarkRead = async (id: string) => {
    if (!canUse) return;
    await fetch(`/api/notifications/${id}/read`, {
      method: "POST",
      headers: { Authorization: `Bearer ${authToken}` },
    });
    await loadAll();
  };

  const handleMarkAllRead = async () => {
    if (!canUse) return;
    await fetch("/api/notifications/read-all", {
      method: "POST",
      headers: { Authorization: `Bearer ${authToken}` },
    });
    await loadAll();
  };

  const handleEnqueueJob = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isAdmin) return;
    setError("");
    try {
      const parsed = JSON.parse(jobPayload || "{}");
      const res = await fetch("/api/jobs", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${authToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          job_type: jobType,
          payload: parsed,
          max_attempts: 3,
        }),
      });
      const body = await res.json();
      if (!res.ok) throw new Error(body.message || `HTTP ${res.status}`);
      await loadAll();
    } catch (err) {
      setError(String(err));
    }
  };

  const handleRunJobs = async () => {
    if (!isAdmin) return;
    setRunningJobs(true);
    setError("");
    setRunSummary(null);
    try {
      const res = await fetch("/api/jobs/run?limit=20", {
        method: "POST",
        headers: { Authorization: `Bearer ${authToken}` },
      });
      const body = await res.json();
      if (!res.ok) throw new Error(body.message || `HTTP ${res.status}`);
      setRunSummary(body as JobRunSummary);
      await loadAll();
    } catch (err) {
      setError(String(err));
    } finally {
      setRunningJobs(false);
    }
  };

  const unreadCount = notifications.filter((n) => !n.is_read).length;

  return (
    <div className="panel">
      <div className="panel-header">
        <div>
          <h1 className="panel-h1">
            {studioMode ? "Notification Center & Background Jobs" : "Thông báo"}
          </h1>
          <p className="panel-subtitle">
            {studioMode
              ? "Thông báo người dùng và hàng đợi tác vụ nền."
              : "Theo dõi các thông báo và yêu cầu phê duyệt của bạn."}
          </p>
        </div>
        {activeTab !== "event-receipts" && <div className="panel-actions">
          <Button
            size="small"
            disabled={!canUse}
            loading={loading}
            onClick={() => void loadAll()}
          >
            Làm mới
          </Button>
        </div>}
      </div>

      {!health?.documents_enabled ? (
        <Alert type="info" content="Document Engine đang tắt." />
      ) : !principal ? (
        <Alert
          type="info"
          content={
            studioMode
              ? "Đăng nhập để xem thông báo và tác vụ nền."
              : "Đăng nhập để xem thông báo cá nhân."
          }
          action={
            <Button size="mini" type="primary" onClick={openSessionDialog}>
              Đăng nhập
            </Button>
          }
        />
      ) : (
        <>
          {error && (
            <Alert type="error" className="panel-alert" content={error} />
          )}
          {runSummary && (
            <Alert
              type="success"
              className="panel-alert"
              content={`Đã nhận ${runSummary.jobs_claimed} job · Hoàn thành: ${runSummary.jobs_completed} · Lỗi: ${runSummary.jobs_failed}.`}
            />
          )}

          <Tabs activeTab={activeTab} onChange={setActiveTab} type="line">
            <Tabs.TabPane
              key="notifications"
              title={`Thông báo (${unreadCount} chưa đọc)`}
            >
              <div className="panel-actions" style={{ marginBottom: 12 }}>
                <Button
                  size="small"
                  disabled={unreadCount === 0}
                  onClick={() => void handleMarkAllRead()}
                >
                  Đánh dấu tất cả đã đọc
                </Button>
              </div>
              {loading && notifications.length === 0 ? (
                <Spin tip="Đang tải thông báo..." />
              ) : (
                <div className="schema-table-wrap">
                  <table className="schema-table">
                    <thead>
                      <tr>
                        <th scope="col">Mức độ</th>
                        <th scope="col">Tiêu đề</th>
                        <th scope="col">Nội dung</th>
                        <th scope="col">Thời điểm</th>
                        <th scope="col">Trạng thái</th>
                      </tr>
                    </thead>
                    <tbody>
                      {notifications.length === 0 ? (
                        <tr>
                          <td colSpan={5} className="table-empty-cell">
                            Chưa có thông báo nào cho {principal.user_id}.
                          </td>
                        </tr>
                      ) : (
                        notifications.map((n) => (
                          <tr key={n.id}>
                            <td>
                              <Tag
                                size="small"
                                color={
                                  n.severity === "success"
                                    ? "green"
                                    : n.severity === "warning"
                                      ? "orange"
                                      : n.severity === "error"
                                        ? "red"
                                        : "arcoblue"
                                }
                              >
                                {n.severity}
                              </Tag>
                            </td>
                            <td>
                              <strong>{n.title}</strong>
                              {n.app &&
                                n.doctype &&
                                n.document_id &&
                                openDocument && (
                                  <div>
                                    <Button
                                      size="mini"
                                      onClick={() => {
                                        openDocument(
                                          n.app!,
                                          n.doctype!,
                                          n.document_id!,
                                        );
                                        if (!n.is_read)
                                          void handleMarkRead(n.id);
                                      }}
                                    >
                                      Mở chứng từ
                                    </Button>
                                  </div>
                                )}
                            </td>
                            <td>{n.body}</td>
                            <td className="mono-muted">
                              {new Date(n.created_at).toLocaleString("vi-VN")}
                            </td>
                            <td>
                              {n.is_read ? (
                                <Tag size="small" color="gray">
                                  Đã đọc
                                </Tag>
                              ) : (
                                <Button
                                  size="mini"
                                  onClick={() => void handleMarkRead(n.id)}
                                >
                                  Đánh dấu đã đọc
                                </Button>
                              )}
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              )}
            </Tabs.TabPane>

            {studioMode && (
              <Tabs.TabPane
                key="jobs"
                title={`Background Jobs (${jobs.length})`}
              >
                {!isAdmin ? (
                  <Alert
                    type="warning"
                    content="Chỉ vai trò admin mới có quyền quản lý Background Jobs."
                  />
                ) : (
                  <>
                    <form
                      className="inline-create-bar"
                      onSubmit={handleEnqueueJob}
                      style={{ marginBottom: 14 }}
                    >
                      <select
                        className="control"
                        value={jobType}
                        onChange={(e) => {
                          setJobType(e.target.value);
                          setJobPayload(
                            e.target.value === "report.snapshot"
                              ? '{"app":"demo","doctype":"Category"}'
                              : "{}",
                          );
                        }}
                      >
                        <option value="blobs.reconcile">
                          blobs.reconcile (Dọn blob rác)
                        </option>
                        <option value="outbox.dispatch">
                          outbox.dispatch (Gửi webhook outbox)
                        </option>
                        <option value="report.snapshot">
                          report.snapshot (Chụp nhanh báo cáo)
                        </option>
                        <option value="backup.snapshot">
                          backup.snapshot (Sao lưu doanh nghiệp)
                        </option>
                      </select>
                      <input
                        className="control control-mono"
                        value={jobPayload}
                        onChange={(e) => setJobPayload(e.target.value)}
                        placeholder="JSON payload"
                      />
                      <Button htmlType="submit" size="small">
                        Đưa vào hàng đợi
                      </Button>
                      <Button
                        size="small"
                        type="primary"
                        loading={runningJobs}
                        onClick={() => void handleRunJobs()}
                      >
                        Chạy hàng đợi ngay
                      </Button>
                    </form>

                    <div className="schema-table-wrap">
                      <table className="schema-table">
                        <thead>
                          <tr>
                            <th scope="col">Loại Job</th>
                            <th scope="col">Trạng thái</th>
                            <th scope="col">Số lần thử</th>
                            <th scope="col">Kết quả / Lỗi</th>
                            <th scope="col">Thời điểm tạo</th>
                          </tr>
                        </thead>
                        <tbody>
                          {jobs.length === 0 ? (
                            <tr>
                              <td colSpan={5} className="table-empty-cell">
                                Chưa có tác vụ nền nào trong hàng đợi.
                              </td>
                            </tr>
                          ) : (
                            jobs.map((j) => (
                              <tr key={j.id}>
                                <td>
                                  <code>{j.job_type}</code>
                                </td>
                                <td>
                                  <Tag
                                    size="small"
                                    color={
                                      j.status === "completed"
                                        ? "green"
                                        : j.status === "failed"
                                          ? "red"
                                          : "orange"
                                    }
                                  >
                                    {j.status}
                                  </Tag>
                                </td>
                                <td>
                                  {j.attempt_count}/{j.max_attempts}
                                </td>
                                <td>
                                  <code className="audit-json">
                                    {j.last_error
                                      ? j.last_error
                                      : j.result
                                        ? JSON.stringify(j.result)
                                        : "—"}
                                  </code>
                                </td>
                                <td className="mono-muted">
                                  {new Date(j.created_at).toLocaleString(
                                    "vi-VN",
                                  )}
                                </td>
                              </tr>
                            ))
                          )}
                        </tbody>
                      </table>
                    </div>
                  </>
                )}
              </Tabs.TabPane>
            )}
            {isAdmin && (
              <Tabs.TabPane key="event-receipts" title="Biên nhận sự kiện">
                {activeTab === "event-receipts" && (
                  <EcosystemReceiptsPanel key={`${principal.tenant_id}:${principal.user_id}`} token={authToken} />
                )}
              </Tabs.TabPane>
            )}
          </Tabs>
        </>
      )}
    </div>
  );
}
