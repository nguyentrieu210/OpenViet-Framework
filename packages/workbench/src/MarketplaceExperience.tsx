import React, { useEffect, useRef, useState } from "react";
import { useIdentity } from "./identity/IdentityContext";
import { request, useResource } from "./websiteContent";
import { ServiceApps, isServiceApp } from "./ServiceApps";
interface CatalogItem {
  app_id: string; title: string; description?: string; version: number; publisher_id: string; digest: string;
  license: string; homepage: string; capabilities: string[]; dependencies: string[]; doctype_count: number;
  requires_subscription: boolean; versions: number[];
}
interface Installed { app_id: string; installed_version: string; enabled: boolean; settings: { marketplace_digest?: string } }
interface Entitlement { app_id: string; status: string; expires_at: string }
interface Status { installed: Installed[]; entitlements: Entitlement[]; billing_configured: boolean }
interface NativeApp { app_id: string; name: string; available_version: string; installed_version?: string; enabled: boolean; installed?: boolean; upgrade_available?: boolean }
const CAPABILITIES: Record<string, string> = { metadata: "Tạo loại dữ liệu, biểu mẫu và quy trình đã khai báo", read_input: "Đọc dữ liệu đầu vào của hook", validate_hook: "Kiểm tra và có thể từ chối thao tác trên dữ liệu của ứng dụng", emit_log: "Ghi nhật ký giới hạn của hook" };
const blockers = {
  runtime_unavailable: "Máy chủ chưa có phiên bản chạy tương ứng.",
  downgrade: "Phiên bản đích thấp hơn phiên bản đã cài.",
  installed_release_unverified: "Phiên bản hoặc mã SHA-256 đã cài không khớp chuỗi phát hành đã xác minh.",
  missing_capabilities: "Cần chấp nhận các quyền ứng dụng yêu cầu.",
  entitlement_required: "Doanh nghiệp cần thuê bao còn hiệu lực.",
  dependency_unavailable: "Cần xử lý các ứng dụng phụ thuộc bên dưới.",
};
const dependencyState = {
  ready: "Sẵn sàng",
  unavailable: "Máy chủ chưa cung cấp",
  not_installed: "Chưa cài",
  disabled: "Đã tắt",
  release_mismatch: "Phiên bản hoặc mã SHA-256 không khớp",
  consent_required: "Chưa có đủ quyền đã chấp nhận cho phiên bản cài đặt",
  entitlement_required: "Thiếu thuê bao còn hiệu lực",
};
interface InstallPreview {
  app_id: string;
  installed_version: string | null;
  installed_digest: string | null;
  target_version: number;
  target_digest: string;
  verified_chain: number[];
  missing_capabilities: string[];
  dependencies: {
    app_id: string;
    installed_version: string | null;
    runtime_version: number | null;
    state: keyof typeof dependencyState;
  }[];
  blockers: (keyof typeof blockers)[];
  ready: boolean;
}
interface ReviewedPreview {
  report: InstallPreview;
  accepted: string[];
}

function marketplaceRequest(app: CatalogItem, accepted: string[]): RequestInit {
  return {
    method: "POST",
    body: JSON.stringify({
      app_id: app.app_id,
      version: app.version,
      digest: app.digest,
      accept_capabilities: accepted,
    }),
  };
}

function PreviewSummary({ report }: { report: InstallPreview }) {
  return <section aria-label="Kết quả kiểm tra cài đặt">
    <p role="status">{report.ready ? "Đủ điều kiện cài đặt tại thời điểm kiểm tra." : "Chưa đủ điều kiện cài đặt."}</p>
    <p>Đã cài {report.installed_version ? `v${report.installed_version}` : "—"} · Đích v{report.target_version}</p>
    {report.installed_digest && <p className="ovf-package-digest">SHA-256 đã cài: {report.installed_digest}</p>}
    <p className="ovf-package-digest">SHA-256 đích: {report.target_digest}</p>
    {report.verified_chain.length > 0 && <p>Chuỗi đã xác minh: {report.verified_chain.map(version => `v${version}`).join(" → ")}</p>}
    {report.blockers.length > 0 && <ul>{report.blockers.map(reason => <li key={reason}>{blockers[reason]}</li>)}</ul>}
    {report.missing_capabilities.length > 0 && <ul>{report.missing_capabilities.map(capability => <li key={capability}>{CAPABILITIES[capability] || capability}</li>)}</ul>}
    {report.dependencies.length > 0 && <ul>{report.dependencies.map(dependency => <li key={dependency.app_id}>
      {dependency.app_id} · {dependencyState[dependency.state]}
      {dependency.installed_version && ` · đã cài v${dependency.installed_version}`}
      {dependency.runtime_version && ` · máy chủ v${dependency.runtime_version}`}
    </li>)}</ul>}
  </section>;
}

function CatalogCards({ items, status, appAvailability, onInstall, onPreview, preview, onDisable, onCheckout, onPortal, busy }: { items: CatalogItem[]; status?: Status; appAvailability?: NativeApp[]; onInstall?: (app: CatalogItem, accepted: string[]) => void; onPreview?: (app: CatalogItem, accepted: string[]) => void; preview?: ReviewedPreview; onDisable?: (app: string) => void; onCheckout?: (app: string) => void; onPortal?: (app: string) => void; busy?: string }) {
  const [accepted, setAccepted] = useState<Record<string, string[]>>({});
  return <div className="ovf-entry-app-grid">{items.map(app => {
    const installed = status?.installed.find(row => row.app_id === app.app_id);
    const entitlement = status?.entitlements.find(row => row.app_id === app.app_id);
    const entitled = !app.requires_subscription || Boolean(entitlement && ["active", "trialing"].includes(entitlement.status) && new Date(entitlement.expires_at).getTime() > Date.now());
    const current = installed?.installed_version === String(app.version) && installed.settings.marketplace_digest === app.digest;
    const availability = appAvailability?.find((candidate) => candidate.app_id === app.app_id);
    const active = Boolean(availability?.enabled && availability.installed_version === installed?.installed_version);
    const consent = accepted[app.app_id] || [];
    const matchingPreview = preview?.report.app_id === app.app_id &&
      preview.report.target_digest === app.digest &&
      preview.accepted.length === consent.length &&
      preview.accepted.every(value => consent.includes(value));
    return <article className="ovf-entry-app-card ovf-package-card" key={app.app_id}><p className="ovf-entry-eyebrow">GÓI ĐÃ XÁC MINH CHỮ KÝ</p><h2>{app.title}</h2><p>{app.description}</p><dl><div><dt>Nhà phát hành</dt><dd>{app.publisher_id}</dd></div><div><dt>Phiên bản</dt><dd>{app.version} · {app.doctype_count} loại dữ liệu</dd></div><div><dt>Giấy phép</dt><dd>{app.license}</dd></div><div><dt>Gói sử dụng</dt><dd>{app.requires_subscription ? "Đăng ký qua nhà cung cấp thanh toán" : "Không yêu cầu thuê bao"}</dd></div></dl>
      <details><summary>Định danh và phiên bản phân phối</summary><p className="ovf-package-digest">SHA-256: {app.digest}</p><p>Phụ thuộc: {app.dependencies.join(", ") || "Không có"}</p>{app.versions.map(version => <a key={version} className="ovf-package-download" href={"/api/marketplace/packages/" + encodeURIComponent(app.app_id) + "/" + version}>Tải gói đã ký v{version}</a>)}</details>
      <fieldset><legend>Quyền ứng dụng yêu cầu</legend>{app.capabilities.map(capability => <label className="ovf-site-check" key={capability}>{onInstall && <input type="checkbox" checked={consent.includes(capability)} onChange={event => setAccepted(old => ({ ...old, [app.app_id]: event.target.checked ? [...consent, capability] : consent.filter(value => value !== capability) }))} />}{CAPABILITIES[capability] || capability}</label>)}</fieldset>
      {status && <p>{installed ? "Đã cài v" + installed.installed_version + (active ? " · Đang bật" : " · Chưa khả dụng") : "Chưa cài cho doanh nghiệp"}{installed && !current && " · Có phiên bản mới cần duyệt"}</p>}
      {entitlement && <p>Thuê bao: {entitlement.status} · đến {new Date(entitlement.expires_at).toLocaleString("vi-VN")}</p>}
      {onInstall ? <div className="ovf-site-actions">
        {onPreview && <button disabled={Boolean(busy)} onClick={() => onPreview(app, consent)}>Kiểm tra điều kiện cài đặt</button>}
        {(!current || !active) && <button className="ovf-entry-button"
          disabled={Boolean(busy) || !entitled || app.capabilities.some(cap => !consent.includes(cap)) || Boolean(matchingPreview && !preview?.report.ready)}
          onClick={() => onInstall(app, consent)}>
          {busy === app.app_id ? "Đang xử lý…" : installed ? current ? "Bật ứng dụng" : "Cập nhật phiên bản" : "Cài ứng dụng"}
        </button>}
        {installed?.enabled && <button disabled={Boolean(busy)} onClick={() => onDisable?.(app.app_id)}>Tắt ứng dụng</button>}
        {app.requires_subscription && !entitled && <button disabled={Boolean(busy) || !status?.billing_configured} onClick={() => onCheckout?.(app.app_id)}>Xem giá và đăng ký</button>}
        {entitlement && <button disabled={Boolean(busy) || !status?.billing_configured} onClick={() => onPortal?.(app.app_id)}>Quản lý thuê bao</button>}
      </div> : <a className="ovf-entry-button" href="/marketplace">Mở quản trị để cài</a>}
      {preview && matchingPreview && <PreviewSummary report={preview.report} />}
      {onInstall && app.requires_subscription && !status?.billing_configured && <p>Nhà cung cấp thanh toán chưa được cấu hình trên máy chủ này.</p>}
    </article>;
  })}</div>;
}
export function PublicMarketplaceExperience() {
  const catalog = useResource<CatalogItem[]>("/api/marketplace/catalog");
  return <div className="ovf-entry-dashboard"><header className="ovf-entry-page-heading"><div><p className="ovf-entry-eyebrow">OPENVIET MARKETPLACE</p><h1>Danh mục ứng dụng</h1><p>Các gói được nhà phát hành ký và được quản trị máy chủ chấp nhận phân phối.</p></div><a href="/apps">Về ứng dụng</a></header>
    {catalog.loading && <p role="status">Đang tải danh mục…</p>}{catalog.error && <p role="alert" className="ovf-site-error">{catalog.error}</p>}
    <CatalogCards items={catalog.data || []} />{!catalog.loading && !catalog.data?.length && <p>Máy chủ chưa phân phối gói ứng dụng đã ký.</p>}
  </div>;
}
export function MarketplaceExperience() {
  const identity = useIdentity(); const catalog = useResource<CatalogItem[]>("/api/marketplace/catalog"); const status = useResource<Status>("/api/marketplace/status", identity.token);
  const native = useResource<NativeApp[]>("/api/admin/apps", identity.token);
  const requests = useRef<Record<string, string>>({});
  const previewRequest = useRef<AbortController | null>(null);
  const [busy, setBusy] = useState(""); const [error, setError] = useState(""); const [notice, setNotice] = useState("");
  const [preview, setPreview] = useState<ReviewedPreview>();
  useEffect(() => {
    setPreview(undefined);
    return () => previewRequest.current?.abort();
  }, [identity.token]);
  const refresh = () => { setPreview(undefined); catalog.refresh(); status.refresh(); native.refresh(); };
  async function perform(app: string, action: () => Promise<unknown>, text: string) {
    setBusy(app); setError(""); setNotice("");
    try { await action(); refresh(); setNotice(text); } catch (error) { setError(String(error)); } finally { setBusy(""); }
  }
  async function hosted(app: string, portal: boolean) {
    setBusy(app); setError("");
    try {
      requests.current[app] ||= crypto.randomUUID();
      const session = await request<{ url: string }>("/api/marketplace/billing/" + (portal ? "portal" : "checkout"), identity.token, { method: "POST", body: JSON.stringify(portal ? { app_id: app } : { app_id: app, request_id: requests.current[app] }) });
      const url = new URL(session.url); if (url.protocol !== "https:" || !["checkout.stripe.com", "billing.stripe.com"].includes(url.hostname)) throw new Error("Đường dẫn thanh toán không hợp lệ.");
      window.location.assign(session.url);
    } catch (error) { setError(String(error)); setBusy(""); }
  }
  async function previewInstall(app: CatalogItem, accepted: string[]) {
    const controller = new AbortController();
    previewRequest.current?.abort();
    previewRequest.current = controller;
    setBusy(app.app_id); setPreview(undefined); setError(""); setNotice("");
    try {
      const report = await request<InstallPreview>("/api/marketplace/install/preview", identity.token, {
        ...marketplaceRequest(app, accepted), signal: controller.signal,
      });
      if (!controller.signal.aborted) setPreview({ report, accepted });
    } catch (failure) {
      if (!controller.signal.aborted) setError(String(failure));
    } finally {
      if (previewRequest.current === controller) setBusy("");
    }
  }
  const signedIds = new Set(catalog.data?.map(app => app.app_id));
  return <div className="ovf-entry-dashboard"><header className="ovf-entry-page-heading"><div><p className="ovf-entry-eyebrow">OPENVIET MARKETPLACE</p><h1>Kho ứng dụng</h1><p>Xem nhà phát hành, phiên bản và quyền trước khi cài cho doanh nghiệp.</p></div><div className="ovf-site-actions"><a href="/catalog">Danh mục công khai</a><button onClick={refresh}>Kiểm tra trạng thái</button><a href="/website">Liên kết ứng dụng khác</a></div></header>
    {(error || catalog.error || status.error || native.error) && <p role="alert" className="ovf-site-error">{error || catalog.error || status.error || native.error}</p>}{notice && <p role="status" className="ovf-site-success">{notice}</p>}
    <ServiceApps key={identity.principal?.tenant_id} token={identity.token} admin catalog={catalog.data || []} installed={status.data?.installed.map(a=>a.app_id)} refresh={refresh} />
    <h2>Gói phân phối có chữ ký</h2><CatalogCards items={(catalog.data || []).filter(app => !isServiceApp(app.app_id))} status={status.data || undefined} appAvailability={native.data || undefined} busy={busy}
      preview={preview} onPreview={(app, accepted) => void previewInstall(app, accepted)}
      onInstall={(app, accepted) => void perform(app.app_id, () => request("/api/marketplace/install", identity.token, marketplaceRequest(app, accepted)), "Đã cài phiên bản được xác minh. Mở lại Workbench để tải danh mục loại dữ liệu.")}
      onDisable={app => void perform(app, () => request("/api/admin/apps/" + encodeURIComponent(app), identity.token, { method: "DELETE" }), "Đã tắt ứng dụng. Dữ liệu được giữ nguyên.")}
      onCheckout={app => void hosted(app, false)} onPortal={app => void hosted(app, true)} />
    {!catalog.loading && !catalog.data?.some(a=>!isServiceApp(a.app_id)) && <p>Chưa có gói bổ sung.</p>}
    <h2>Ứng dụng tích hợp trên máy chủ</h2><div className="ovf-entry-app-grid">{native.data?.filter(app => !signedIds.has(app.app_id)).map(app => <article className="ovf-entry-app-card" key={app.app_id}><h3>{app.name}</h3><p>Phiên bản khả dụng: {app.available_version}</p><p>{app.installed_version ? "Đã cài " + app.installed_version : "Được máy chủ cung cấp"} · {app.enabled ? "Đang bật" : "Đã tắt"}</p><div className="ovf-site-actions"><button disabled={Boolean(busy)} onClick={() => void perform(app.app_id, () => request("/api/admin/apps", identity.token, { method: "POST", body: JSON.stringify({ app_id: app.app_id, enabled: true, settings: {} }) }), "Đã bật ứng dụng tích hợp.")}>Bật / cập nhật</button>{app.installed_version && app.enabled && <button disabled={Boolean(busy)} onClick={() => void perform(app.app_id, () => request("/api/admin/apps/" + encodeURIComponent(app.app_id), identity.token, { method: "DELETE" }), "Đã tắt ứng dụng; dữ liệu được giữ.")}>Tắt</button>}</div></article>)}</div>
  </div>;
}
