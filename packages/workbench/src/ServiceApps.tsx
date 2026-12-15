import { useEffect, useState } from "react";
import { IconApps, IconBook, IconCodeSandbox, IconCompass, IconStorage, IconTool } from '@arco-design/web-react/icon';
import { navigate } from './identity/navigation';
import { request, useResource } from "./websiteContent";

export const isWorkspaceService = (id?: string) => id === 'openviet_erp' || id === 'openviet_gis' || id === 'openviet_cad';
// A Framework-only host can still show the catalog without loading a retired service UI.
const disabledWorkspaces = typeof document !== 'undefined' &&
  !!document.querySelector('meta[name="openviet-workspaces"][content="disabled"]');
export const isWorkspaceFrontendDisabled = (id: string) => disabledWorkspaces && isWorkspaceService(id);
export const gisServerId = "openviet_gis_server";
const serviceIcons: Record<string, typeof IconApps> = {
  openviet_erp: IconBook, openviet_gis: IconCompass, openviet_cad: IconTool, openviet_3d: IconCodeSandbox,
  [gisServerId]: IconStorage,
};
export const serviceApps = [
  { id: "openviet_erp", title: "OpenViet ERP", description: "Quản trị doanh nghiệp", badge: "ERP" },
  { id: "openviet_gis", title: "OpenViet GIS", description: "Bản đồ, dự án và khảo sát", badge: "GIS" },
  { id: "openviet_cad", title: "OpenViet CAD", description: "Bản vẽ kỹ thuật và thiết kế CAD", badge: "CAD" },
  { id: "openviet_3d", title: "OpenViet 3D", description: "Mô hình và đám mây điểm từ khảo sát, flycam", badge: "3D" },
  { id: gisServerId, title: "OpenViet GIS Server", description: "Xuất bản ảnh flycam, quản lý lớp bản đồ và đường dẫn XYZ", badge: "GIS Server" },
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
  check?:number; query?: string; refresh?: () => void; storeAppId?: string;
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
  if (isWorkspaceFrontendDisabled(row.app_id) || !row.enabled || row.status !== 'ready' || !row.origin) return;
  try {
    const url = new URL(row.origin);
    if (['https:', 'http:'].includes(url.protocol) && !url.username && !url.password &&
        url.pathname === '/' && !url.search && !url.hash) return url.origin;
  } catch { /* Invalid origins cannot become navigation targets. */ }
}

export function useServiceApps(token: string, revision = 0) {
  const [rows, setRows] = useState<Runtime[]>([]);
  const [loading, setLoading] = useState(Boolean(token));
  const [verified,setVerified]=useState(false);
  const [offline, setOffline] = useState(false);
  useEffect(() => {
    if (!token) { setVerified(false); setRows([]); setLoading(false); return; }
    setLoading(true);
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    async function load() {
      let interval = 15000;
      try {
        const data = await request<Runtime[]>("/api/marketplace/service-apps", token, {signal: controller.signal});
        if (controller.signal.aborted) return;
        if (!Array.isArray(data)) throw new Error();
        setVerified(true); setRows(data); setOffline(false);
        if (data.some(r => r.status !== "ready" && r.status !== "stopped")) interval = 4000;
        if (!data.length) interval = 30000;
      } catch {
        if (!controller.signal.aborted) setOffline(true);
      }
      if (!controller.signal.aborted) { setLoading(false); timer = setTimeout(load, interval); }
    }
    void load();
    return () => { clearTimeout(timer); controller.abort(); };
  }, [revision, token]);

  return { rows: offline ? [] : rows, retained: rows, offline, loading, verified };
}

export function ServiceApps({token, catalog, admin, installed, query, refresh, storeAppId, check}: Props) {
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [revision, setRevision] = useState(0);
  const { rows, offline } = useServiceApps(token, revision+(check??0));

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
  async function setup(id: string) {
    try {
      const grant = await request<{url:string}>("/api/marketplace/service-apps/gis-setup" + (id === gisServerId ? "?app=" + id : ""),token,{method:"POST"});
      window.location.assign(grant.url);
    } catch(e) { setError(String(e)); }
  }
  if (storeAppId && admin) {
    const release = catalog?.find(item => item.app_id === storeAppId);
    const row = rows.find(item => item.app_id === storeAppId);
    const available = row && release && row.digest === release.digest && release.capabilities.join() === 'metadata';
    return <div className="ovf-install-web">
      {error && <p role="alert">{error}</p>}
      {offline ? <p role="alert">Không đọc được trạng thái dịch vụ.</p>
        : row?.enabled ? <p role="status">{phases[row.status] || 'Đã bật bản web'}</p>
        : available && release ? <button type="button" disabled={!!busy} onClick={() => void change(release, false)}>
          {busy ? 'Đang xử lý…' : 'Cài bản web cho tổ chức'}
        </button> : <p>Chưa có cấu hình cài đặt phù hợp cho tổ chức.</p>}
    </div>;
  }
  const visible = serviceApps.filter(a => admin || (rows.some(r => r.app_id === a.id && r.enabled)
    && (!query || (a.title + " " + a.id).toLowerCase().includes(query))));
  if (!visible.length) return null;
  return <section className="ovf-entry-app-section" aria-label="Ứng dụng OpenViet">
    <div className="ovf-entry-section-heading"><h2>Ứng dụng OpenViệt</h2>
      {admin && check===undefined && <button onClick={() => setRevision(n => n + 1)}>Kiểm tra dịch vụ</button>}</div>
    {(error || offline) && <p role="alert" className="ovf-site-error">{error || "Không đọc được trạng thái dịch vụ."}</p>}
    <div className="ovf-entry-app-grid">{visible.map(app => {
      const Icon = serviceIcons[app.id] || IconApps;
      const release = catalog?.find(r => r.app_id === app.id);
      const row = rows.find(r => r.app_id === app.id);
      const origin = row && serviceOrigin(row);
      const available = release && row && row.digest === release.digest && release.capabilities.join() === "metadata";
      return <article className="ovf-entry-app-card" key={app.id} data-ovf-service={app.id}>
        <span className="ovf-entry-app-icon" data-product={app.id} aria-hidden="true"><Icon /></span>
        <h3>{app.title}</h3><p>{app.description}</p>
        <p role="status" data-ready={row?.enabled && row.status==='ready'}>{row ? (!row.enabled && row.status === "stopped" && !installed?.includes(app.id) ? "Chưa cài" : phases[row.status]) :
          "Chưa cấu hình"}</p>
        {admin && release && <details><summary>Gói đã ký · v{release.version}</summary>
          <p>Cho phép đăng ký ứng dụng và khởi động dịch vụ đã duyệt trên máy chủ.</p>
          <p className="ovf-package-digest">SHA-256: {release.digest}</p></details>}
        <div className="ovf-site-actions">
          {admin && (app.id === "openviet_gis" || app.id === gisServerId) && row?.enabled && row.status === "setup" && <button className="ovf-entry-button" onClick={() => void setup(app.id)}>Khởi tạo GIS</button>}
          {origin && (isWorkspaceService(app.id) ?
            <a className="ovf-entry-button" href={'/app?app=' + app.id}
              onClick={event => {
                if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey || event.button) return;
                event.preventDefault(); navigate('/app?app=' + app.id);
              }}>Mở {app.badge}</a> :
            <a className="ovf-entry-button" href={origin} rel="noopener noreferrer" target="_blank">Mở {app.badge}</a>)}
          {admin && available && release && <button className={row.enabled ? "" : "ovf-entry-button"}
            disabled={!!busy} onClick={() => void change(release, row.enabled)}>
            {busy === app.id ? "Đang xử lý…" : row.enabled ? "Tắt ứng dụng" : installed?.includes(app.id) ? "Bật ứng dụng" : "Cài ứng dụng"}
          </button>}
        </div>
      </article>;
    })}</div>
  </section>;
}
