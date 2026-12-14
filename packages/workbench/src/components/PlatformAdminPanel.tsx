import { useRoleCatalog } from "../roles";
import { DISPLAY_NAME_LIMIT, validNameLength } from "../identity/organizations";
import { BackupArchivesPanel } from "./BackupArchivesPanel";
import { responseJson } from "../dataQuery";
import { RolesPanel, SchedulesPanel } from "./PlatformAutomationPanels";
import { principalHasRole } from "../roles";
import { useCallback, useEffect, useState } from "react";
import {
  Alert,
  Button,
  Card,
  Input,
  Select,
  Switch,
  Tabs,
  Tag,
} from "@arco-design/web-react";
import type { IDockviewPanelProps } from "dockview-react";
import { useWorkbench } from "../WorkbenchContext";
import { ServiceAppManager, isServiceApp } from "../ServiceApps";
import type {
  AppCatalogStatus,
  BackupSnapshotSummary,
  RestoreSnapshotReport,
  TenantUserRecord,
} from "../types";

export function PlatformAdminPanel(_props: IDockviewPanelProps) {
  const { authToken, principal, openSessionDialog } = useWorkbench();

  const [activeTab, setActiveTab] = useState("users");
  const appsRequest = _props.params?.appsRequest;
  useEffect(() => { if (appsRequest) setActiveTab("apps"); }, [appsRequest]);
  const [users, setUsers] = useState<TenantUserRecord[]>([]);
  const [apps, setApps] = useState<AppCatalogStatus[]>([]);
  const [backups, setBackups] = useState<BackupSnapshotSummary[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  // User form
  const [userId, setUserId] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [email, setEmail] = useState("");
  const [roles, setRoles] = useState<string[]>(["editor"]);
  const [userStatus, setUserStatus] = useState<"active" | "suspended">(
    "active",
  );
  const [userType, setUserType] = useState<"system" | "website">("system");
  const { roles: roleCatalog } = useRoleCatalog(authToken);
  const [importingBackup, setImportingBackup] = useState(false);

  // Backup form
  const [backupLabel, setBackupLabel] = useState("");
  const [lastRestore, setLastRestore] = useState<RestoreSnapshotReport | null>(
    null,
  );

  const isAdmin = Boolean(principalHasRole(principal, "admin"));

  const refreshAll = useCallback(async () => {
    if (!authToken) return;
    setLoading(true);
    setError("");
    try {
      const headers = { Authorization: `Bearer ${authToken}` };
      const [appsRes, usersRes, backupsRes] = await Promise.all([
        fetch("/api/admin/apps", { headers }),
        isAdmin
          ? fetch("/api/admin/users", { headers })
          : Promise.resolve(null),
        isAdmin
          ? fetch("/api/admin/backups?limit=30", { headers })
          : Promise.resolve(null),
      ]);
      if (appsRes.ok) {
        setApps((await appsRes.json()) as AppCatalogStatus[]);
      }
      if (usersRes && usersRes.ok) {
        setUsers((await usersRes.json()) as TenantUserRecord[]);
      }
      if (backupsRes && backupsRes.ok) {
        setBackups((await backupsRes.json()) as BackupSnapshotSummary[]);
      }
    } catch (e) {
      setError(String(e));
    } finally {
      setLoading(false);
    }
  }, [authToken, isAdmin]);

  useEffect(() => {
    void refreshAll();
  }, [refreshAll]);

  const handleSaveUser = async () => {
    if (!authToken) return;
    setError("");
    setNotice("");
    try {
      if (!validNameLength(displayName)) throw new Error(`Tên hiển thị tối đa ${DISPLAY_NAME_LIMIT} ký tự.`);
      const res = await fetch("/api/admin/users", {
        method: "PUT",
        headers: {
          Authorization: `Bearer ${authToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          user_id: userId.trim(),
          display_name: displayName.trim(),
          email: email.trim() || null,
          roles,
          status: userStatus,
          user_type: userType,
        }),
      });
      const body = await res.json();
      if (!res.ok) {
        throw new Error(
          body.message || `Lưu người dùng lỗi (HTTP ${res.status})`,
        );
      }
      setNotice(
        `Đã lưu người dùng ${body.user_id} với vai trò: ${(body.roles as string[]).join(", ")}`,
      );
      setUserId("");
      setDisplayName("");
      setEmail("");
      await refreshAll();
    } catch (e) {
      setError(String(e));
    }
  };

  const handleDeleteUser = async (uid: string) => {
    if (!authToken) return;
    setError("");
    setNotice("");
    try {
      const res = await fetch(`/api/admin/users/${encodeURIComponent(uid)}`, {
        method: "DELETE",
        headers: { Authorization: `Bearer ${authToken}` },
      });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(
          body.message || `Xóa người dùng lỗi (HTTP ${res.status})`,
        );
      }
      setNotice(`Đã xóa người dùng ${uid} khỏi danh bạ tenant.`);
      await refreshAll();
    } catch (e) {
      setError(String(e));
    }
  };

  const handleInstallOrUpgradeApp = async (
    appId: string,
    enabled: boolean,
    settings: Record<string, unknown>,
  ) => {
    if (!authToken) return;
    setError("");
    setNotice("");
    try {
      const res = await fetch("/api/admin/apps", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${authToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ app_id: appId, enabled, settings }),
      });
      const body = await res.json();
      if (!res.ok) {
        throw new Error(
          body.message || `Cài đặt/nâng cấp ứng dụng lỗi (HTTP ${res.status})`,
        );
      }
      setNotice(
        `Đã cài đặt/đồng bộ ứng dụng ${body.app_id} phiên bản ${body.installed_version}.`,
      );
      await refreshAll();
    } catch (e) {
      setError(String(e));
    }
  };

  const handleUninstallApp = async (appId: string) => {
    if (!authToken) return;
    setError("");
    setNotice("");
    try {
      const res = await fetch(`/api/admin/apps/${encodeURIComponent(appId)}`, {
        method: "DELETE",
        headers: { Authorization: `Bearer ${authToken}` },
      });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body.message || `Gỡ cài đặt lỗi (HTTP ${res.status})`);
      }
      setNotice(`Đã gỡ cài đặt ứng dụng ${appId} khỏi tenant.`);
      await refreshAll();
    } catch (e) {
      setError(String(e));
    }
  };

  const handleCreateBackup = async () => {
    if (!authToken) return;
    setError("");
    setNotice("");
    try {
      const res = await fetch("/api/admin/backups", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${authToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ label: backupLabel.trim() || null }),
      });
      const body = await res.json();
      if (!res.ok) {
        throw new Error(
          body.message || `Tạo bản sao lưu lỗi (HTTP ${res.status})`,
        );
      }
      setNotice(
        `Đã tạo bản sao lưu "${body.label}" (SHA-256: ${String(body.checksum_sha256).slice(0, 12)}...).`,
      );
      setBackupLabel("");
      await refreshAll();
    } catch (e) {
      setError(String(e));
    }
  };

  const handleRestoreBackup = async (id: string) => {
    if (!authToken) return;
    setError("");
    setNotice("");
    try {
      const res = await fetch(`/api/admin/backups/${id}/restore`, {
        method: "POST",
        headers: { Authorization: `Bearer ${authToken}` },
      });
      const body = await res.json();
      if (!res.ok) {
        throw new Error(
          body.message || `Khôi phục bản sao lưu lỗi (HTTP ${res.status})`,
        );
      }
      setLastRestore(body as RestoreSnapshotReport);
      setNotice(
        `Khôi phục thành công (SHA-256 đã xác minh): ${body.custom_doctypes_restored} DocType, ${body.tenant_users_restored} người dùng, ${body.installed_apps_restored} ứng dụng.`,
      );
      await refreshAll();
    } catch (e) {
      setError(String(e));
    }
  };

  const handleDownloadBackup = async (snap: BackupSnapshotSummary) => {
    if (!authToken) return;
    try {
      const res = await fetch(`/api/admin/backups/${snap.id}`, {
        headers: { Authorization: `Bearer ${authToken}` },
      });
      if (!res.ok) throw new Error(`Tải bản sao lưu lỗi (HTTP ${res.status})`);
      const data = await res.json();
      const blob = new Blob([JSON.stringify(data, null, 2)], {
        type: "application/json",
      });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = `ovf-backup-${snap.id.slice(0, 8)}.json`;
      link.click();
      URL.revokeObjectURL(url);
    } catch (e) {
      setError(String(e));
    }
  };

  async function importBackup(file: File | undefined) {
    if (!file) return;
    setImportingBackup(true);
    setError("");
    setNotice("");
    try {
      if (file.size > 64 * 1024 * 1024)
        throw new Error("Bản sao lưu vượt quá 64 MiB.");
      const parsed = JSON.parse(await file.text());
      if (!parsed.payload || typeof parsed.checksum_sha256 !== "string")
        throw new Error("Chọn bản sao lưu JSON đầy đủ được xuất từ hệ thống.");
      await responseJson(
        await fetch("/api/admin/backups/import", {
          method: "POST",
          headers: {
            Authorization: "Bearer " + authToken,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            label: parsed.label,
            checksum_sha256: parsed.checksum_sha256,
            payload: parsed.payload,
          }),
        }),
      );
      await refreshAll();
      setNotice(
        "Đã kiểm tra và nhập bản sao lưu. Chọn Khôi phục khi bạn sẵn sàng áp dụng dữ liệu.",
      );
    } catch (e) {
      setError(String(e));
    } finally {
      setImportingBackup(false);
    }
  }

  const handleDeleteBackup = async (id: string) => {
    if (!authToken) return;
    setError("");
    setNotice("");
    try {
      const res = await fetch(`/api/admin/backups/${id}`, {
        method: "DELETE",
        headers: { Authorization: `Bearer ${authToken}` },
      });
      if (!res.ok) throw new Error(`Xóa bản sao lưu lỗi (HTTP ${res.status})`);
      setNotice("Đã xóa bản sao lưu.");
      await refreshAll();
    } catch (e) {
      setError(String(e));
    }
  };

  if (!authToken || !principal) {
    return (
      <div className="panel-body">
        <Alert
          type="info"
          content="Cần đăng nhập tài khoản quản trị (Admin) để quản lý người dùng, ứng dụng và sao lưu/khôi phục."
          action={
            <Button size="small" type="primary" onClick={openSessionDialog}>
              Đăng nhập
            </Button>
          }
        />
      </div>
    );
  }

  return (
    <div className="panel-body">
      <div className="panel-header">
        <div>
          <h2>Quản trị nền tảng (Identity, App Manager &amp; Backup)</h2>
          <p className="muted">
            Quản trị danh bạ người dùng &amp; vai trò RBAC, vòng đời cài
            đặt/nâng cấp ứng dụng và sao lưu/khôi phục có xác minh SHA-256 theo
            từng tenant.
          </p>
        </div>
        <Button
          size="small"
          onClick={() => void refreshAll()}
          loading={loading}
        >
          Làm mới
        </Button>
      </div>

      {error && (
        <Alert type="error" content={error} style={{ marginBottom: 12 }} />
      )}
      {notice && (
        <Alert type="success" content={notice} style={{ marginBottom: 12 }} />
      )}
      {!isAdmin && (
        <Alert
          type="warning"
          content="Bạn đang đăng nhập không có vai trò admin — chỉ có thể xem danh mục ứng dụng."
          style={{ marginBottom: 12 }}
        />
      )}

      <Tabs activeTab={activeTab} onChange={setActiveTab}>
        {isAdmin && (
          <Tabs.TabPane key="roles" title="Vai trò tùy chỉnh">
            <RolesPanel />
          </Tabs.TabPane>
        )}
        {isAdmin && (
          <Tabs.TabPane key="schedules" title="Tác vụ định kỳ">
            <SchedulesPanel />
          </Tabs.TabPane>
        )}
        <Tabs.TabPane
          key="users"
          title={`Người dùng & Vai trò (${users.length})`}
        >
          {isAdmin && (
            <Card
              title="Thêm / Cập nhật người dùng trong tenant"
              style={{ marginBottom: 16 }}
            >
              <div
                style={{
                  display: "grid",
                  gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))",
                  gap: 10,
                }}
              >
                <Input
                  placeholder="User ID (vd: bob)"
                  value={userId}
                  onChange={setUserId}
                  aria-label="User ID"
                />
                <Input
                  placeholder="Họ và tên"
                  value={displayName}
                  onChange={setDisplayName}
                  aria-label="Họ và tên"
                />
                <Input
                  placeholder="Email (tùy chọn)"
                  value={email}
                  onChange={setEmail}
                  aria-label="Email"
                />
                <Select
                  mode="multiple"
                  placeholder="Vai trò"
                  value={roles}
                  onChange={(v) => setRoles(v as string[])}
                  options={roleCatalog
                    .filter((role) => role.enabled || roles.includes(role.name))
                    .map((role) => ({ label: role.label, value: role.name }))}
                />
                <Select
                  aria-label="Loại người dùng"
                  value={userType}
                  onChange={(value) =>
                    setUserType(value as "system" | "website")
                  }
                  options={[
                    { label: "Nhân viên nội bộ", value: "system" },
                    { label: "Người dùng Portal", value: "website" },
                  ]}
                />
                <Select
                  value={userStatus}
                  onChange={(v) => setUserStatus(v as "active" | "suspended")}
                  options={[
                    { label: "Hoạt động (active)", value: "active" },
                    { label: "Tạm khóa (suspended)", value: "suspended" },
                  ]}
                />
              </div>
              <div style={{ marginTop: 12 }}>
                <Button
                  type="primary"
                  size="small"
                  disabled={!userId.trim() || !displayName.trim()}
                  onClick={() => void handleSaveUser()}
                >
                  Lưu người dùng
                </Button>
              </div>
            </Card>
          )}

          <Card title="Danh sách người dùng tenant">
            {users.length === 0 ? (
              <p className="muted">
                Chưa có người dùng nào trong danh bạ tenant.
              </p>
            ) : (
              <table className="data-table">
                <thead>
                  <tr>
                    <th>User ID</th>
                    <th>Tên hiển thị</th>
                    <th>Email</th>
                    <th>Vai trò</th>
                    <th>Trạng thái</th>
                    <th>Thao tác</th>
                  </tr>
                </thead>
                <tbody>
                  {users.map((u) => (
                    <tr key={u.user_id}>
                      <td>
                        <code>{u.user_id}</code>
                      </td>
                      <td>{u.display_name}</td>
                      <td>{u.email ?? "—"}</td>
                      <td>
                        {u.roles.map((r) => (
                          <Tag
                            key={r}
                            color="arcoblue"
                            style={{ marginRight: 4 }}
                          >
                            {r}
                          </Tag>
                        ))}
                      </td>
                      <td>
                        <Tag color={u.status === "active" ? "green" : "red"}>
                          {u.status}
                        </Tag>
                      </td>
                      <td>
                        {isAdmin && (
                          <Button
                            size="mini"
                            onClick={() => {
                              setUserId(u.user_id);
                              setDisplayName(u.display_name);
                              setEmail(u.email ?? "");
                              setRoles(u.roles);
                              setUserStatus(
                                u.status === "suspended"
                                  ? "suspended"
                                  : "active",
                              );
                              setUserType(u.user_type ?? "system");
                            }}
                          >
                            Sửa
                          </Button>
                        )}
                        {isAdmin && u.user_id !== principal.user_id && (
                          <Button
                            size="mini"
                            status="danger"
                            onClick={() => void handleDeleteUser(u.user_id)}
                          >
                            Xóa
                          </Button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </Card>
        </Tabs.TabPane>

        <Tabs.TabPane key="apps" title={`Ứng dụng & Nâng cấp (${apps.length})`}>
          <div style={{ display: "grid", gap: 12 }}>
            {activeTab === "apps" && isAdmin && authToken && (
              <ServiceAppManager key={principal?.tenant_id} token={authToken} onChange={refreshAll} />
            )}
            {apps.filter(app => !isServiceApp(app.app_id)).map((app) => (
              <Card
                key={app.app_id}
                title={
                  <span>
                    <strong>{app.name}</strong> <code>({app.app_id})</code>
                  </span>
                }
                extra={
                  <div
                    style={{ display: "flex", gap: 8, alignItems: "center" }}
                  >
                    {app.installed ? (
                      <Tag color={app.upgrade_available ? "orange" : "green"}>
                        {app.upgrade_available
                          ? `Có bản nâng cấp (${app.installed_version} → ${app.available_version})`
                          : `Đã cài v${app.installed_version}`}
                      </Tag>
                    ) : (
                      <Tag>Chưa cài đặt (v{app.available_version})</Tag>
                    )}
                  </div>
                }
              >
                <div
                  style={{
                    display: "flex",
                    justifyContent: "space-between",
                    alignItems: "center",
                    flexWrap: "wrap",
                    gap: 12,
                  }}
                >
                  <div className="muted">
                    Số DocType: <strong>{app.doctype_count}</strong>
                    {app.upgraded_at
                      ? ` · Cập nhật: ${new Date(app.upgraded_at).toLocaleString()}`
                      : ""}
                  </div>
                  {isAdmin && (
                    <div
                      style={{ display: "flex", gap: 8, alignItems: "center" }}
                    >
                      {app.installed && (
                        <Switch
                          checked={app.enabled}
                          checkedText="Bật"
                          uncheckedText="Tắt"
                          onChange={(checked) =>
                            void handleInstallOrUpgradeApp(
                              app.app_id,
                              checked,
                              app.settings,
                            )
                          }
                        />
                      )}
                      <Button
                        type="primary"
                        size="small"
                        onClick={() =>
                          void handleInstallOrUpgradeApp(
                            app.app_id,
                            true,
                            app.settings,
                          )
                        }
                      >
                        {!app.installed
                          ? "Cài đặt ứng dụng"
                          : app.upgrade_available
                            ? "Nâng cấp ngay"
                            : "Đồng bộ lại"}
                      </Button>
                      {app.installed && (
                        <Button
                          size="small"
                          status="danger"
                          onClick={() => void handleUninstallApp(app.app_id)}
                        >
                          Gỡ cài đặt
                        </Button>
                      )}
                    </div>
                  )}
                </div>
              </Card>
            ))}
          </div>
        </Tabs.TabPane>

        <Tabs.TabPane
          key="backups"
          title={`Sao lưu & Khôi phục (${backups.length})`}
        >
          {isAdmin && <BackupArchivesPanel />}
          {isAdmin && (
            <Card
              title="Tạo bản sao lưu tenant (Logical Snapshot + SHA-256)"
              style={{ marginBottom: 16 }}
            >
              <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                <Input
                  style={{ maxWidth: 360 }}
                  placeholder="Nhãn bản sao lưu (vd: Trước nâng cấp v1.2)"
                  value={backupLabel}
                  onChange={setBackupLabel}
                  aria-label="Nhãn bản sao lưu"
                />
                <Button
                  type="primary"
                  onClick={() => void handleCreateBackup()}
                >
                  Tạo bản sao lưu
                </Button>
                <label className="wb-file-button">
                  {importingBackup ? "Đang nhập..." : "Nhập bản sao lưu JSON"}
                  <input
                    type="file"
                    accept=".json,application/json"
                    disabled={importingBackup}
                    onChange={(e) => {
                      void importBackup(e.target.files?.[0]);
                      e.target.value = "";
                    }}
                  />
                </label>
              </div>
              {lastRestore && (
                <p className="muted" style={{ marginTop: 10 }}>
                  Lần khôi phục gần nhất: Snapshot{" "}
                  <code>{lastRestore.snapshot_id.slice(0, 8)}</code> · SHA-256
                  hợp lệ:{" "}
                  <strong>{String(lastRestore.checksum_verified)}</strong> ·
                  DocType: {lastRestore.custom_doctypes_restored}, Người dùng:{" "}
                  {lastRestore.tenant_users_restored}, Ứng dụng:{" "}
                  {lastRestore.installed_apps_restored}.
                </p>
              )}
            </Card>
          )}

          <Card title="Lịch sử bản sao lưu">
            {backups.length === 0 ? (
              <p className="muted">Chưa có bản sao lưu nào.</p>
            ) : (
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Nhãn</th>
                    <th>Trạng thái</th>
                    <th>Chứng từ / Custom DocType</th>
                    <th>SHA-256</th>
                    <th>Thời gian</th>
                    <th>Thao tác</th>
                  </tr>
                </thead>
                <tbody>
                  {backups.map((b) => (
                    <tr key={b.id}>
                      <td>{b.label}</td>
                      <td>
                        <Tag
                          color={b.status === "restored" ? "arcoblue" : "green"}
                        >
                          {b.status}
                        </Tag>
                      </td>
                      <td>
                        {b.document_count} / {b.custom_doctype_count}
                      </td>
                      <td>
                        <code>{b.checksum_sha256.slice(0, 14)}…</code>
                      </td>
                      <td>{new Date(b.created_at).toLocaleString()}</td>
                      <td style={{ display: "flex", gap: 6 }}>
                        <Button
                          size="mini"
                          onClick={() => void handleDownloadBackup(b)}
                        >
                          Tải JSON
                        </Button>
                        <Button
                          size="mini"
                          type="primary"
                          onClick={() => void handleRestoreBackup(b.id)}
                        >
                          Khôi phục
                        </Button>
                        <Button
                          size="mini"
                          status="danger"
                          onClick={() => void handleDeleteBackup(b.id)}
                        >
                          Xóa
                        </Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </Card>
        </Tabs.TabPane>
      </Tabs>
    </div>
  );
}
