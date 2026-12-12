import React, { useEffect, useState } from "react";
import { request, useResource } from "./websiteContent";

export const serviceApps = [
  { id: "openviet_erp", title: "OpenViet ERP", description: "Kế toán, nhân sự và duyệt chi", badge: "ERP" },
  { id: "openviet_gis", title: "OpenViet GIS", description: "Bản đồ, dự án và khảo sát", badge: "GIS" },
];
export const isServiceApp = (id: string) => serviceApps.some(app => app.id === id);
type Release = {app_id: string; version: number; digest: string; capabilities: string[]};
export type Runtime = {
  app_id: string; enabled: boolean; digest: string; origin: string | null;
  status: "pending" | "starting" | "ready" | "stopped" | "stopping" | "failed" | "setup";
};
const phases = {
  pending: "Đang chờ máy chủ xác nhận",
  starting: "Đang khởi động dịch vụ",
  ready: "Đã sẵn sàng",
  setup: "Cần quản trị viên xác nhận chủ sở hữu GIS lần đầu.",
  stopping: "Đang chờ xác nhận dừng",
  stopped: "Đã dừng",
  failed: "Máy chủ chưa hoàn tất thao tác. Hệ thống sẽ tự thử lại.",
};
type Props = {
  token: string;
  catalog?: Release[]; admin?: boolean; installed?: string[];
  query?: string; refresh?: () => void;
};

// The docked App Manager can be hosted outside ApplicationShell. Use the active
// Workbench session there and keep both views on the same signed installation path.
export function ServiceAppManager({token, onChange}: {token:string; onChange:()=>void}) {
  const catalog = useResource<Release[]>("/api/marketplace/catalog");
  const status = useResource<{installed:{app_id:string}[]}>("/api/marketplace/status", token);
  if (catalog.error || status.error) return <p role="alert">{catalog.error || status.error}</p>;
  return <div className="ovf-entry" style={{minHeight:0}}>
    <ServiceApps token={token} admin catalog={catalog.data || []}
      installed={status.data?.installed.map(a => a.app_id)}
      refresh={() => { status.refresh(); onChange(); }} />
  </div>;
}


export function serviceOrigin(row: Runtime) {
  if (!row.enabled || row.status !== 'ready' || !row.origin) return;
  try {
    const url = new URL(row.origin);
    if (['https:', 'http:'].includes(url.protocol) && !url.username && !url.password &&
        url.pathname === '/' && !url.search && !url.hash) return url.origin;
  } catch { /* Invalid origins cannot become navigation targets. */ }
}

export function useServiceApps(token: string, revision = 0) {
  const [rows, setRows] = useState<Runtime[]>([]);
  const [offline, setOffline] = useState(false);
  useEffect(() => {
    if (!token) { setRows([]); return; }
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    async function load() {
      let interval = 15000;
      try {
        const data = await request<Runtime[]>("/api/marketplace/service-apps", token, {signal: controller.signal});
        if (controller.signal.aborted) return;
        if (!Array.isArray(data)) throw new Error();
        setRows(data); setOffline(false);
        if (data.some(r => r.status !== "ready" && r.status !== "stopped")) interval = 4000;
        if (!data.length) interval = 30000;
      } catch {
        if (!controller.signal.aborted) { setRows([]); setOffline(true); }
      }
      if (!controller.signal.aborted) timer = setTimeout(load, interval);
    }
    void load();
    return () => { clearTimeout(timer); controller.abort(); };
  }, [revision, token]);

  return { rows, offline };
}

export function ServiceLinks({rows, query}: { rows: Runtime[]; query: string }) {
  const visible = serviceApps.filter(a => (a.title + " " + a.id).toLowerCase().includes(query));
  return <>{visible.map(app => {
    const row = rows.find(r => r.app_id === app.id);
    if (!row?.enabled) return null;
    const origin = serviceOrigin(row);
    if (!origin)
      return <div className="sidebar-status" title={phases[row.status]} key={app.id}>{app.title} · {phases[row.status]}</div>;
    return <a key={app.id} className="wb-app-heading wh-service" href={origin} target="_blank" rel="noopener noreferrer">
      <small>{app.badge}</small><span className="nav-btn-label">{app.title}</span>↗
    </a>;
  })}</>;
}

export function ServiceApps({token, catalog, admin, installed, query, refresh}: Props) {
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [revision, setRevision] = useState(0);
  const { rows, offline } = useServiceApps(token, revision);

  async function change(release: Release, disable: boolean) {
    if (busy) return;
    setBusy(release.app_id); setError("");
    try {
      if (disable) {
        if (!window.confirm("Dừng ứng dụng cho tổ chức này? Dữ liệu được giữ lại.")) return;
        await request("/api/admin/apps/" + release.app_id, token, { method: "DELETE" });
      } else {
        const input = {app_id:release.app_id, version:release.version, digest:release.digest, accept_capabilities:["metadata"]};
        const options = { method: "POST", body: JSON.stringify(input) };
        const check = await request<{ready:boolean}>("/api/marketplace/install/preview", token, options);
        if (!check.ready) throw new Error("Gói chưa đủ điều kiện cài đặt. Kiểm tra phiên bản và quyền.");
        await request("/api/marketplace/install", token, options);
      }
      setRevision(n => n + 1); refresh?.();
    } catch (e) { setError(String(e)); }
    finally { setBusy(""); }
  }
  async function setup() {
    try {
      const grant = await request<{url:string}>("/api/marketplace/service-apps/gis-setup",token,{method:"POST"});
      window.location.assign(grant.url);
    } catch(e) { setError(String(e)); }
  }
  const visible = serviceApps.filter(a => admin || (rows.some(r => r.app_id === a.id && r.enabled)
    && (!query || (a.title + " " + a.id).toLowerCase().includes(query))));
  if (!visible.length) return null;
  return <section className="ovf-entry-app-section" aria-label="Ứng dụng OpenViet">
    <div className="ovf-entry-section-heading"><h2>Ứng dụng OpenViet</h2>
      {admin && <button onClick={() => setRevision(n => n + 1)}>Kiểm tra dịch vụ</button>}</div>
    {admin && <p>Cài cho tổ chức hiện tại. Mỗi ứng dụng sử dụng dịch vụ và vùng dữ liệu riêng.</p>}
    {(error || offline) && <p role="alert" className="ovf-site-error">{error || "Không đọc được trạng thái dịch vụ."}</p>}
    <div className="ovf-entry-app-grid">{visible.map((app,index) => {
      const release = catalog?.find(r => r.app_id === app.id);
      const row = rows.find(r => r.app_id === app.id);
      const origin = row && serviceOrigin(row);
      const available = release && row && row.digest === release.digest && release.capabilities.join() === "metadata";
      return <article className="ovf-entry-app-card" key={app.id} data-ovf-service={app.id}>
        <span className={"ovf-entry-app-icon tone-" + index}>{app.badge}</span>
        <h3>{app.title}</h3><p>{app.description}</p>
        <p role="status">{row ? (!row.enabled && row.status === "stopped" && !installed?.includes(app.id) ? "Chưa cài" : phases[row.status]) :
          "Chưa có cấu hình dịch vụ cho tổ chức này."}</p>
        {admin && release && <details><summary>Gói đã ký · v{release.version}</summary>
          <p>Cho phép đăng ký ứng dụng và khởi động dịch vụ đã duyệt trên máy chủ.</p>
          <p className="ovf-package-digest">SHA-256: {release.digest}</p></details>}
        <div className="ovf-site-actions">
          {admin && row?.enabled && row.status === "setup" && <button className="ovf-entry-button" onClick={() => void setup()}>Khởi tạo GIS</button>}
          {origin &&
            <a className="ovf-entry-button" href={origin} rel="noopener noreferrer" target="_blank">Mở {app.badge}</a>}
          {admin && available && release && <button className={row.enabled ? "" : "ovf-entry-button"}
            disabled={!!busy} onClick={() => void change(release, row.enabled)}>
            {busy === app.id ? "Đang xử lý…" : row.enabled ? "Tắt ứng dụng" : installed?.includes(app.id) ? "Bật ứng dụng" : "Cài ứng dụng"}
          </button>}
        </div>
      </article>;
    })}</div>
  </section>;
}
