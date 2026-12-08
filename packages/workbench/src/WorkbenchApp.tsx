import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Alert, Button, Spin } from '@arco-design/web-react';
import {
  DockviewReact,
  type DockviewApi,
  type DockviewReadyEvent,
  type IDockviewPanelProps,
} from 'dockview-react';
import {
  detectTauriDefaultApiUrl,
  getApiBaseUrl,
  installApiBaseUrlInterceptor,
  setApiBaseUrl,
} from './api';
import { completeOidcPkceCallback, startOidcPkceLogin } from './oidc';
import { WorkbenchContext } from './WorkbenchContext';
import { CommandPalette } from './components/CommandPalette';
import { DocTypeBuilderPanel } from './components/DocTypeBuilderPanel';
import { DocTypePanel } from './components/DocTypePanel';
import { NotificationsAndJobsPanel } from './components/NotificationsAndJobsPanel';
import { OutboxPanel } from './components/OutboxPanel';
import { OverviewPanel } from './components/OverviewPanel';
import { PermissionsPanel } from './components/PermissionsPanel';
import { PlatformAdminPanel } from './components/PlatformAdminPanel';
import { PluginManagerPanel } from './components/PluginManagerPanel';
import { ReportBuilderPanel } from './components/ReportBuilderPanel';
import { SessionDialog } from './components/SessionDialog';
import { WorkflowDesignerPanel } from './components/WorkflowDesignerPanel';
import { clearPersistedLayout, loadPersistedLayout, savePersistedLayout } from './layout';
import {
  CommandRegistry,
  MetadataRegistry,
  normalizeSearchText,
  panelIdForDocType,
} from './registries';
import type {
  AppManifest,
  AuthConfig,
  DocTypePermissionRule,
  HealthInfo,
  PrincipalInfo,
  RealtimeEvent,
  RegisteredDocType,
} from './types';

export interface WorkbenchModuleExtension {
  id: string;
  title: string;
  commandTitle?: string;
  commandSubtitle?: string;
  commandGroup?: string;
  keywords?: string[];
  badge?: string;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  component: React.FunctionComponent<IDockviewPanelProps<any>>;
}

export interface WorkbenchAppProps {
  brandName?: string;
  brandSubtitle?: string;
  overviewTitle?: string;
  overviewSubtitle?: string;
  apiBaseUrl?: string;
  extensions?: WorkbenchModuleExtension[];
}

const WORKSPACE_ID = 'default';
const SESSION_TOKEN_KEY = 'ovf:session:token';

function readStoredToken(): string {
  try {
    return window.sessionStorage.getItem(SESSION_TOKEN_KEY) ?? '';
  } catch {
    return '';
  }
}

export function WorkbenchApp({
  brandName = 'OpenVietFramework',
  brandSubtitle = 'Universal Workbench',
  overviewTitle = 'OpenVietFramework Workbench',
  overviewSubtitle = 'Nền tảng ứng dụng điều khiển bằng metadata (Rust / Axum + Cedar + PostgreSQL RLS + React / Dockview). Mọi phân hệ, DocType, danh sách và biểu mẫu được nạp động từ máy chủ.',
  apiBaseUrl,
  extensions = [],
}: WorkbenchAppProps) {
  installApiBaseUrlInterceptor(apiBaseUrl);

  const dockRef = useRef<DockviewApi | null>(null);
  const [baseApps, setBaseApps] = useState<AppManifest[]>([]);
  const [baseDoctypes, setBaseDoctypes] = useState<RegisteredDocType[]>([]);
  const [customDoctypes, setCustomDoctypes] = useState<RegisteredDocType[]>([]);
  const [health, setHealth] = useState<HealthInfo | null>(null);
  const [authConfig, setAuthConfig] = useState<AuthConfig | null>(null);
  const [currentApiBase, setCurrentApiBase] = useState<string>(() => getApiBaseUrl());
  const [bootError, setBootError] = useState('');
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    void detectTauriDefaultApiUrl().then((detected) => {
      if (detected) {
        setCurrentApiBase(detected);
      }
    });
  }, []);

  const [authToken, setAuthToken] = useState<string>(() => readStoredToken());
  const [principal, setPrincipal] = useState<PrincipalInfo | null>(null);
  const [permissions, setPermissions] = useState<DocTypePermissionRule[]>([]);
  const [authError, setAuthError] = useState('');
  const layoutUserId = principal ? `${principal.tenant_id}:${principal.user_id}` : 'anonymous';
  const layoutUserIdRef = useRef<string>(layoutUserId);
  layoutUserIdRef.current = layoutUserId;
  const [realtimeConnected, setRealtimeConnected] = useState(false);
  const [lastRealtimeEvent, setLastRealtimeEvent] = useState<RealtimeEvent | null>(null);

  const [activePanelId, setActivePanelId] = useState<string | null>('overview');
  const [sidebarQuery, setSidebarQuery] = useState('');
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [sessionOpen, setSessionOpen] = useState(false);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);

  const knownComponents = useMemo(() => {
    const ids = new Set([
      'overview',
      'doctype',
      'outbox',
      'doctype-builder',
      'permissions',
      'reports',
      'workflow-designer',
      'notifications-jobs',
      'plugins',
      'platform-admin',
    ]);
    for (const ext of extensions) {
      ids.add(ext.id);
    }
    return ids;
  }, [extensions]);

  const panelComponents = useMemo(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const map: Record<string, React.FunctionComponent<IDockviewPanelProps<any>>> = {
      overview: OverviewPanel,
      doctype: DocTypePanel,
      outbox: OutboxPanel,
      'doctype-builder': DocTypeBuilderPanel,
      permissions: PermissionsPanel,
      reports: ReportBuilderPanel,
      'workflow-designer': WorkflowDesignerPanel,
      'notifications-jobs': NotificationsAndJobsPanel,
      plugins: PluginManagerPanel,
      'platform-admin': PlatformAdminPanel,
    };
    for (const ext of extensions) {
      map[ext.id] = ext.component;
    }
    return map;
  }, [extensions]);

  const applyToken = useCallback((token: string) => {
    setAuthToken(token);
    setAuthError('');
    try {
      if (token) {
        window.sessionStorage.setItem(SESSION_TOKEN_KEY, token);
      } else {
        window.sessionStorage.removeItem(SESSION_TOKEN_KEY);
      }
    } catch {
      // Ignore storage errors gracefully.
    }
  }, []);

  const clearToken = useCallback(() => {
    applyToken('');
    setPrincipal(null);
    setCustomDoctypes([]);
    setPermissions([]);
    setAuthError('');
  }, [applyToken]);

  const refreshPermissions = useCallback(async () => {
    if (!health?.documents_enabled || !authToken) {
      setPermissions([]);
      return;
    }
    try {
      const res = await fetch('/api/permissions', {
        headers: { Authorization: `Bearer ${authToken}` },
      });
      if (res.ok) {
        const list = (await res.json()) as DocTypePermissionRule[];
        setPermissions(list);
      } else {
        setPermissions([]);
      }
    } catch {
      // Non-fatal if permissions fail to refresh
    }
  }, [health?.documents_enabled, authToken]);

  const refreshCustomDocTypes = useCallback(async () => {
    if (!health?.documents_enabled || !authToken) {
      setCustomDoctypes([]);
      return;
    }
    try {
      const res = await fetch('/api/custom-doctypes', {
        headers: { Authorization: `Bearer ${authToken}` },
      });
      if (res.ok) {
        const list = (await res.json()) as RegisteredDocType[];
        setCustomDoctypes(list);
      } else {
        setCustomDoctypes([]);
      }
    } catch {
      // Non-fatal if custom doctypes fail to refresh
    }
  }, [health?.documents_enabled, authToken]);

  // Verify Bearer token with /api/auth/me and fetch tenant custom DocTypes & permissions
  useEffect(() => {
    if (!health?.documents_enabled || !authToken) {
      setPrincipal(null);
      setCustomDoctypes([]);
      setPermissions([]);
      setAuthError('');
      return;
    }
    const controller = new AbortController();
    fetch('/api/auth/me', {
      signal: controller.signal,
      headers: { Authorization: `Bearer ${authToken}` },
    })
      .then(async (res) => {
        const body = await res.json();
        if (!res.ok) {
          throw new Error(body.message || `Xác thực token thất bại (HTTP ${res.status})`);
        }
        return body as PrincipalInfo;
      })
      .then((info) => {
        setPrincipal(info);
        setAuthError('');
        void refreshCustomDocTypes();
        void refreshPermissions();
      })
      .catch((err) => {
        if (!controller.signal.aborted) {
          setPrincipal(null);
          setCustomDoctypes([]);
          setPermissions([]);
          setAuthError(String(err));
        }
      });
    return () => controller.abort();
  }, [health?.documents_enabled, authToken, refreshCustomDocTypes, refreshPermissions]);

  // Authenticated tenant-scoped SSE realtime stream (Bearer token in header, never in URL)
  useEffect(() => {
    if (!health?.documents_enabled || !authToken || !principal) {
      setRealtimeConnected(false);
      return;
    }
    const controller = new AbortController();
    let cancelled = false;

    const connect = async () => {
      try {
        const res = await fetch('/api/events', {
          signal: controller.signal,
          headers: {
            Authorization: `Bearer ${authToken}`,
            Accept: 'text/event-stream',
          },
        });
        if (!res.ok || !res.body) {
          setRealtimeConnected(false);
          return;
        }
        setRealtimeConnected(true);
        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';
        while (!cancelled) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const lines = buffer.split('\n');
          buffer = lines.pop() ?? '';
          for (const rawLine of lines) {
            const line = rawLine.trim();
            if (line.startsWith('data:')) {
              const jsonText = line.slice(5).trim();
              if (jsonText) {
                try {
                  const ev = JSON.parse(jsonText) as RealtimeEvent;
                  setLastRealtimeEvent(ev);
                } catch {
                  // Ignore non-JSON keep-alive frames
                }
              }
            }
          }
        }
      } catch {
        // Ignore abort/network drops
      } finally {
        if (!cancelled) {
          setRealtimeConnected(false);
        }
      }
    };

    void connect();
    return () => {
      cancelled = true;
      controller.abort();
      setRealtimeConnected(false);
    };
  }, [health?.documents_enabled, authToken, principal]);

  const openPanel = useCallback((id: string, title: string, component: string) => {
    const dock = dockRef.current;
    if (!dock) return;
    const existing = dock.getPanel(id);
    if (existing) {
      existing.api.setActive();
    } else {
      dock.addPanel({ id, title, component });
    }
    setActivePanelId(id);
    setMobileNavOpen(false);
  }, []);

  const openOverview = useCallback(
    () => openPanel('overview', 'Tổng quan', 'overview'),
    [openPanel]
  );

  const openOutbox = useCallback(
    () => openPanel('outbox', 'Outbox Events', 'outbox'),
    [openPanel]
  );

  const openDocTypeBuilder = useCallback(
    () => openPanel('doctype-builder', 'DocType Builder', 'doctype-builder'),
    [openPanel]
  );

  const openPermissions = useCallback(
    () => openPanel('permissions', 'Phân quyền RBAC', 'permissions'),
    [openPanel]
  );

  const openReports = useCallback(
    () => openPanel('reports', 'Báo cáo & Dashboard', 'reports'),
    [openPanel]
  );

  const openWorkflowDesigner = useCallback(
    () => openPanel('workflow-designer', 'Workflow Designer', 'workflow-designer'),
    [openPanel]
  );

  const openNotificationsJobs = useCallback(
    () => openPanel('notifications-jobs', 'Thông báo & Jobs', 'notifications-jobs'),
    [openPanel]
  );

  const openPlugins = useCallback(
    () => openPanel('plugins', 'Plugin Manager', 'plugins'),
    [openPanel]
  );

  const openPlatformAdmin = useCallback(
    () => openPanel('platform-admin', 'Quản trị nền tảng', 'platform-admin'),
    [openPanel]
  );

  const openDocType = useCallback((doc: RegisteredDocType) => {
    const dock = dockRef.current;
    if (!dock) return;
    const id = panelIdForDocType(doc.app, doc.name);
    const existing = dock.getPanel(id);
    if (existing) {
      existing.api.setActive();
    } else {
      dock.addPanel({
        id,
        title: doc.label,
        component: 'doctype',
        params: { app: doc.app, name: doc.name },
      });
    }
    setActivePanelId(id);
    setMobileNavOpen(false);
  }, []);

  const resetLayout = useCallback(() => {
    clearPersistedLayout(WORKSPACE_ID, layoutUserIdRef.current);
    const dock = dockRef.current;
    if (!dock) return;
    dock.clear();
    dock.addPanel({
      id: 'overview',
      title: 'Tổng quan',
      component: 'overview',
    });
    setActivePanelId('overview');
    setMobileNavOpen(false);
  }, []);

  // Load metadata catalog, health & auth config from server (and complete OIDC PKCE callback if present)
  useEffect(() => {
    const controller = new AbortController();
    Promise.all([
      fetch('/api/health', { signal: controller.signal }).then((r) => {
        if (!r.ok) throw new Error(`API health lỗi (HTTP ${r.status})`);
        return r.json() as Promise<HealthInfo>;
      }),
      fetch('/api/apps', { signal: controller.signal }).then((r) => {
        if (!r.ok) throw new Error(`Không tải được danh sách ứng dụng (HTTP ${r.status})`);
        return r.json() as Promise<AppManifest[]>;
      }),
      fetch('/api/doctypes', { signal: controller.signal }).then((r) => {
        if (!r.ok) throw new Error(`Không tải được danh sách DocType (HTTP ${r.status})`);
        return r.json() as Promise<RegisteredDocType[]>;
      }),
      fetch('/api/auth/config', { signal: controller.signal })
        .then((r) => (r.ok ? (r.json() as Promise<AuthConfig>) : null))
        .catch(() => null),
    ])
      .then(([healthData, appsData, doctypesData, cfgData]) => {
        setHealth(healthData);
        setBaseApps(appsData);
        setBaseDoctypes(doctypesData);
        setAuthConfig(cfgData);
        setLoading(false);
        if (cfgData?.oidc_pkce_enabled) {
          void completeOidcPkceCallback(cfgData)
            .then((token) => {
              if (token) {
                applyToken(token);
              }
            })
            .catch((err) => {
              if (!controller.signal.aborted) {
                setAuthError(String(err));
              }
            });
        }
      })
      .catch((err) => {
        if (!controller.signal.aborted) {
          setBootError(String(err));
          setLoading(false);
        }
      });
    return () => controller.abort();
  }, [applyToken, currentApiBase]);

  const apps = useMemo<AppManifest[]>(() => {
    if (customDoctypes.length === 0) return baseApps;
    return [
      ...baseApps,
      {
        id: 'custom',
        label: 'Custom DocTypes',
        version: 1,
        description: 'Các DocType tùy chỉnh tạo động thuộc tenant hiện tại.',
        dependencies: [],
        doctypes: customDoctypes,
      },
    ];
  }, [baseApps, customDoctypes]);

  const doctypes = useMemo<RegisteredDocType[]>(
    () => [...baseDoctypes, ...customDoctypes],
    [baseDoctypes, customDoctypes]
  );

  const metadata = useMemo(() => new MetadataRegistry(apps, doctypes), [apps, doctypes]);

  const commands = useMemo(() => {
    const reg = new CommandRegistry();
    reg.register({
      id: 'nav:overview',
      title: 'Tổng quan Workbench',
      subtitle: 'Trang chủ hệ thống và danh mục phân hệ',
      group: 'Điều hướng',
      keywords: ['overview', 'home', 'tong quan', 'dashboard'],
      run: openOverview,
    });
    for (const doc of doctypes) {
      if (doc.is_child) continue;
      const appInfo = apps.find((a) => a.id === doc.app);
      reg.register({
        id: panelIdForDocType(doc.app, doc.name),
        title: doc.label,
        subtitle: `${doc.app}.${doc.name}${doc.description ? ` — ${doc.description}` : ''}`,
        group: appInfo?.label ?? doc.app,
        keywords: [
          doc.app,
          doc.name,
          doc.label,
          appInfo?.label ?? '',
          doc.is_submittable ? 'submittable' : 'standard',
        ],
        run: () => openDocType(doc),
      });
    }
    for (const ext of extensions) {
      reg.register({
        id: `ext:${ext.id}`,
        title: ext.commandTitle ?? ext.title,
        subtitle: ext.commandSubtitle,
        group: ext.commandGroup ?? 'Phân hệ chuyên sâu',
        keywords: ext.keywords ?? [ext.id, ext.title],
        run: () => openPanel(ext.id, ext.title, ext.id),
      });
    }
    reg.register({
      id: 'workbench:doctype-builder',
      title: 'DocType Builder (Runtime Schema)',
      subtitle: 'Tạo/Sửa DocType tùy chỉnh theo tenant (Admin) và import Frappe JSON',
      group: 'Workbench',
      keywords: ['builder', 'schema', 'doctype', 'custom', 'openapi', 'studio', 'frappe'],
      run: openDocTypeBuilder,
    });
    reg.register({
      id: 'workbench:permissions',
      title: 'Phân quyền RBAC & Field-Level',
      subtitle: 'Quản trị quyền theo DocType, ẩn trường và chỉ đọc theo vai trò',
      group: 'Workbench',
      keywords: ['rbac', 'permission', 'phan quyen', 'field', 'security', 'cedar'],
      run: openPermissions,
    });
    reg.register({
      id: 'workbench:reports',
      title: 'Report & Dashboard Builder (SPEC 009)',
      subtitle: 'Truy vấn động, nhóm/tổng hợp Decimal, biểu đồ và xuất CSV theo DocType',
      group: 'Workbench',
      keywords: ['report', 'dashboard', 'bao cao', 'csv', 'chart', 'analytics'],
      run: openReports,
    });
    reg.register({
      id: 'workbench:workflow-designer',
      title: 'Visual Workflow Designer (SPEC 008)',
      subtitle: 'Thiết kế trực quan trạng thái, chuyển bước và vai trò phê duyệt',
      group: 'Workbench',
      keywords: ['workflow', 'designer', 'quy trinh', 'state', 'transition', 'approval'],
      run: openWorkflowDesigner,
    });
    reg.register({
      id: 'workbench:notifications-jobs',
      title: 'Notification Center & Background Jobs',
      subtitle: 'Xem thông báo cá nhân và quản lý hàng đợi tác vụ nền của tenant',
      group: 'Workbench',
      keywords: ['notification', 'thong bao', 'job', 'queue', 'worker', 'background'],
      run: openNotificationsJobs,
    });
    reg.register({
      id: 'workbench:plugins',
      title: 'Wasmtime Plugin Manager (SPEC 019)',
      subtitle: 'Xem capability và chạy thử hook plugin WebAssembly trong sandbox',
      group: 'Workbench',
      keywords: ['plugin', 'wasm', 'wasmtime', 'sandbox', 'extension'],
      run: openPlugins,
    });
    reg.register({
      id: 'workbench:platform-admin',
      title: 'Quản trị nền tảng (Identity, Apps & Backup)',
      subtitle: 'Quản lý người dùng & vai trò, cài đặt/nâng cấp ứng dụng và sao lưu/khôi phục SHA-256',
      group: 'Workbench',
      keywords: ['admin', 'user', 'identity', 'app', 'install', 'upgrade', 'backup', 'restore'],
      run: openPlatformAdmin,
    });
    reg.register({
      id: 'workbench:outbox',
      title: 'Outbox Events Inspector',
      subtitle: 'Xem các sự kiện transactional outbox của tenant (yêu cầu admin)',
      group: 'Workbench',
      keywords: ['outbox', 'events', 'su kien', 'queue', 'audit'],
      run: openOutbox,
    });
    reg.register({
      id: 'workbench:session',
      title: 'Phiên xác thực (Bearer JWT)',
      subtitle: 'Đăng nhập hoặc thay đổi token để dùng Document Engine',
      group: 'Workbench',
      keywords: ['auth', 'jwt', 'token', 'login', 'session', 'dang nhap'],
      run: () => setSessionOpen(true),
    });
    reg.register({
      id: 'workbench:reset-layout',
      title: 'Đặt lại bố cục Workbench',
      subtitle: 'Xóa trạng thái tab đã lưu và quay về bố cục mặc định',
      group: 'Workbench',
      keywords: ['reset', 'layout', 'bo cuc', 'mac dinh'],
      run: resetLayout,
    });
    return reg;
  }, [
    apps,
    doctypes,
    extensions,
    openDocType,
    openDocTypeBuilder,
    openNotificationsJobs,
    openOutbox,
    openOverview,
    openPanel,
    openPermissions,
    openPlatformAdmin,
    openPlugins,
    openReports,
    openWorkflowDesigner,
    resetLayout,
  ]);

  // Global Ctrl+K / Cmd+K shortcut for command palette
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setPaletteOpen((prev) => !prev);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  // Keep page <title> synchronized with active tab
  useEffect(() => {
    if (!activePanelId || activePanelId === 'overview') {
      document.title = `Tổng quan | ${brandName}`;
      return;
    }
    if (activePanelId === 'outbox') {
      document.title = `Outbox Events | ${brandName}`;
      return;
    }
    if (activePanelId === 'doctype-builder') {
      document.title = `DocType Builder | ${brandName}`;
      return;
    }
    if (activePanelId === 'permissions') {
      document.title = `Phân quyền RBAC | ${brandName}`;
      return;
    }
    if (activePanelId === 'reports') {
      document.title = `Báo cáo & Dashboard | ${brandName}`;
      return;
    }
    if (activePanelId === 'workflow-designer') {
      document.title = `Workflow Designer | ${brandName}`;
      return;
    }
    if (activePanelId === 'notifications-jobs') {
      document.title = `Thông báo & Jobs | ${brandName}`;
      return;
    }
    if (activePanelId === 'plugins') {
      document.title = `Plugin Manager | ${brandName}`;
      return;
    }
    if (activePanelId === 'platform-admin') {
      document.title = `Quản trị nền tảng | ${brandName}`;
      return;
    }
    const ext = extensions.find((e) => e.id === activePanelId);
    if (ext) {
      document.title = `${ext.title} | ${brandName}`;
      return;
    }
    const parts = activePanelId.split(':');
    if (parts[0] === 'doctype' && parts.length === 3) {
      const found = metadata.getDocType(parts[1], parts[2]);
      document.title = `${found?.label ?? parts[2]} | ${brandName}`;
    }
  }, [activePanelId, brandName, extensions, metadata]);

  const disposablesRef = useRef<Array<{ dispose: () => void }>>([]);

  useEffect(() => {
    return () => {
      for (const d of disposablesRef.current) {
        d.dispose();
      }
      disposablesRef.current = [];
    };
  }, []);

  const handleDockReady = useCallback(
    (event: DockviewReadyEvent) => {
      const dock = event.api;
      dockRef.current = dock;

      let restored = false;
      const saved = loadPersistedLayout(WORKSPACE_ID, layoutUserIdRef.current, knownComponents);
      if (saved) {
        try {
          dock.fromJSON(saved);
          restored = dock.panels.length > 0;
        } catch {
          clearPersistedLayout(WORKSPACE_ID, layoutUserIdRef.current);
          dock.clear();
        }
      }

      if (!restored) {
        dock.addPanel({
          id: 'overview',
          title: 'Tổng quan',
          component: 'overview',
        });
      }

      setActivePanelId(dock.activePanel?.id ?? 'overview');

      let timer: number | undefined;
      const layoutDisposable = dock.onDidLayoutChange(() => {
        window.clearTimeout(timer);
        timer = window.setTimeout(() => {
          if (dock.panels.length > 0) {
            savePersistedLayout(WORKSPACE_ID, layoutUserIdRef.current, dock.toJSON());
          }
        }, 150);
      });

      const activeDisposable = dock.onDidActivePanelChange(() => {
        setActivePanelId(dock.activePanel?.id ?? null);
      });

      disposablesRef.current = [
        layoutDisposable,
        activeDisposable,
        { dispose: () => window.clearTimeout(timer) },
      ];
    },
    [knownComponents]
  );

  const filteredApps = useMemo(() => {
    const needle = normalizeSearchText(sidebarQuery);
    return apps
      .map((app) => {
        const docs = metadata
          .getDocTypesByApp(app.id)
          .filter((doc) => !doc.is_child)
          .filter((doc) => {
            if (!needle) return true;
            const hay = normalizeSearchText(`${app.label} ${app.id} ${doc.label} ${doc.name}`);
            return hay.includes(needle);
          });
        return { app, docs };
      })
      .filter((entry) => entry.docs.length > 0 || !needle);
  }, [apps, metadata, sidebarQuery]);

  const contextValue = useMemo(
    () => ({
      metadata,
      commands,
      health,
      activePanelId,
      authToken,
      principal,
      authError,
      permissions,
      overviewTitle,
      overviewSubtitle,
      realtimeConnected,
      lastRealtimeEvent,
      openPalette: () => setPaletteOpen(true),
      openSessionDialog: () => setSessionOpen(true),
      refreshCustomDocTypes,
      refreshPermissions,
    }),
    [
      metadata,
      commands,
      health,
      activePanelId,
      authToken,
      principal,
      authError,
      permissions,
      overviewTitle,
      overviewSubtitle,
      realtimeConnected,
      lastRealtimeEvent,
      refreshCustomDocTypes,
      refreshPermissions,
    ]
  );

  return (
    <WorkbenchContext.Provider value={contextValue}>
      <div className="shell">
        <a href="#workbench-main" className="skip-link visually-hidden">
          Chuyển tới không gian làm việc
        </a>

        <header className="topbar">
          <div className="topbar-left">
            <button
              type="button"
              className="mobile-nav-toggle"
              aria-expanded={mobileNavOpen}
              aria-controls="workbench-nav"
              onClick={() => setMobileNavOpen((prev) => !prev)}
            >
              Menu
            </button>
            <strong className="brand">{brandName}</strong>
            <span className="brand-meta">
              {brandSubtitle} · {health ? health.mode.toUpperCase() : 'DEV'}
            </span>
          </div>

          <div className="topbar-actions">
            <button
              type="button"
              className="palette-trigger"
              onClick={() => setPaletteOpen(true)}
            >
              <span>Tìm DocType hoặc lệnh...</span>
              <kbd className="kbd kbd-dark">Ctrl+K</kbd>
            </button>
            <button
              type="button"
              className={principal ? 'session-pill is-authenticated' : 'session-pill'}
              onClick={() => setSessionOpen(true)}
            >
              {principal
                ? `${principal.user_id} (${principal.roles[0]})`
                : health?.documents_enabled
                  ? 'Đăng nhập JWT'
                  : 'Metadata Only'}
            </button>
            <Button
              size="small"
              type="outline"
              className="topbar-reset-btn"
              onClick={() => commands.execute('workbench:reset-layout')}
            >
              Đặt lại bố cục
            </Button>
          </div>
        </header>

        <div className="body">
          <nav
            id="workbench-nav"
            aria-label="Phân hệ và DocType"
            className={mobileNavOpen ? 'sidebar is-open' : 'sidebar'}
          >
            <search className="sidebar-search">
              <label htmlFor="sidebar-filter" className="visually-hidden">
                Lọc DocType trong thanh điều hướng
              </label>
              <input
                id="sidebar-filter"
                type="search"
                className="sidebar-filter-input"
                value={sidebarQuery}
                onChange={(e) => setSidebarQuery(e.target.value)}
                placeholder="Lọc nhanh..."
                autoComplete="off"
                spellCheck={false}
              />
            </search>

            <div className="nav-section">
              <div className="caption">KHÔNG GIAN</div>
              <button
                type="button"
                className={activePanelId === 'overview' ? 'nav-btn is-active' : 'nav-btn'}
                aria-current={activePanelId === 'overview' ? 'page' : undefined}
                onClick={() => commands.execute('nav:overview')}
              >
                Tổng quan
              </button>
              {extensions.map((ext) => (
                <button
                  key={ext.id}
                  type="button"
                  className={activePanelId === ext.id ? 'nav-btn is-active' : 'nav-btn'}
                  aria-current={activePanelId === ext.id ? 'page' : undefined}
                  onClick={() => commands.execute(`ext:${ext.id}`)}
                >
                  <span className="nav-btn-label">{ext.title}</span>
                  {ext.badge && <span className="nav-badge">{ext.badge}</span>}
                </button>
              ))}
              <button
                type="button"
                className={activePanelId === 'doctype-builder' ? 'nav-btn is-active' : 'nav-btn'}
                aria-current={activePanelId === 'doctype-builder' ? 'page' : undefined}
                onClick={() => commands.execute('workbench:doctype-builder')}
              >
                <span className="nav-btn-label">DocType Builder</span>
                <span className="nav-badge">Schema</span>
              </button>
              <button
                type="button"
                className={activePanelId === 'permissions' ? 'nav-btn is-active' : 'nav-btn'}
                aria-current={activePanelId === 'permissions' ? 'page' : undefined}
                onClick={() => commands.execute('workbench:permissions')}
              >
                <span className="nav-btn-label">Phân quyền RBAC</span>
                <span className="nav-badge">RBAC</span>
              </button>
              <button
                type="button"
                className={activePanelId === 'reports' ? 'nav-btn is-active' : 'nav-btn'}
                aria-current={activePanelId === 'reports' ? 'page' : undefined}
                onClick={() => commands.execute('workbench:reports')}
              >
                <span className="nav-btn-label">Báo cáo &amp; Dashboard</span>
                <span className="nav-badge">BI</span>
              </button>
              <button
                type="button"
                className={activePanelId === 'workflow-designer' ? 'nav-btn is-active' : 'nav-btn'}
                aria-current={activePanelId === 'workflow-designer' ? 'page' : undefined}
                onClick={() => commands.execute('workbench:workflow-designer')}
              >
                <span className="nav-btn-label">Workflow Designer</span>
                <span className="nav-badge">Flow</span>
              </button>
              <button
                type="button"
                className={activePanelId === 'notifications-jobs' ? 'nav-btn is-active' : 'nav-btn'}
                aria-current={activePanelId === 'notifications-jobs' ? 'page' : undefined}
                onClick={() => commands.execute('workbench:notifications-jobs')}
              >
                <span className="nav-btn-label">Thông báo &amp; Jobs</span>
                <span className="nav-badge">Jobs</span>
              </button>
              <button
                type="button"
                className={activePanelId === 'plugins' ? 'nav-btn is-active' : 'nav-btn'}
                aria-current={activePanelId === 'plugins' ? 'page' : undefined}
                onClick={() => commands.execute('workbench:plugins')}
              >
                <span className="nav-btn-label">Plugin Manager</span>
                <span className="nav-badge">Wasm</span>
              </button>
              <button
                type="button"
                className={activePanelId === 'platform-admin' ? 'nav-btn is-active' : 'nav-btn'}
                aria-current={activePanelId === 'platform-admin' ? 'page' : undefined}
                onClick={() => commands.execute('workbench:platform-admin')}
              >
                <span className="nav-btn-label">Quản trị nền tảng</span>
                <span className="nav-badge">Ops</span>
              </button>
              <button
                type="button"
                className={activePanelId === 'outbox' ? 'nav-btn is-active' : 'nav-btn'}
                aria-current={activePanelId === 'outbox' ? 'page' : undefined}
                onClick={() => commands.execute('workbench:outbox')}
              >
                <span className="nav-btn-label">Outbox Events</span>
                <span className="nav-badge">Admin</span>
              </button>
            </div>

            {loading && (
              <div className="sidebar-status">
                <Spin size={16} /> <span>Đang nạp metadata...</span>
              </div>
            )}

            {bootError && (
              <div className="sidebar-status">
                <Alert type="error" content={bootError} />
              </div>
            )}

            {filteredApps.map(({ app, docs }) => (
              <div key={app.id} className="nav-section">
                <div className="caption">
                  {app.label} <span className="caption-meta">({docs.length})</span>
                </div>
                <ul className="nav-list">
                  {docs.map((doc) => {
                    const id = panelIdForDocType(doc.app, doc.name);
                    const isActive = activePanelId === id;
                    return (
                      <li key={id}>
                        <button
                          type="button"
                          className={isActive ? 'nav-btn is-active' : 'nav-btn'}
                          aria-current={isActive ? 'page' : undefined}
                          onClick={() => commands.execute(id)}
                        >
                          <span className="nav-btn-label">{doc.label}</span>
                          {doc.is_submittable && (
                            <span className="nav-badge" title="Chứng từ có quy trình Submit">
                              Sub
                            </span>
                          )}
                        </button>
                      </li>
                    );
                  })}
                </ul>
              </div>
            ))}
          </nav>

          <main id="workbench-main" className="workspace" tabIndex={-1}>
            <DockviewReact
              className="dockview-theme-light"
              components={panelComponents}
              onReady={handleDockReady}
            />
          </main>
        </div>

        <footer className="statusbar">
          <span>
            {brandName} · {apps.length} ứng dụng · {doctypes.length} DocType
          </span>
          <span>
            Document Engine: {health ? health.storage_backend : '...'}
            {principal ? ` · ${principal.user_id} @ ${principal.tenant_id.slice(0, 8)}` : ''}
            {realtimeConnected ? ' · ● Live' : ''}
          </span>
        </footer>

        <CommandPalette
          open={paletteOpen}
          onClose={() => setPaletteOpen(false)}
          commands={commands}
        />

        <SessionDialog
          open={sessionOpen}
          onClose={() => setSessionOpen(false)}
          documentsEnabled={Boolean(health?.documents_enabled)}
          storageBackend={health?.storage_backend ?? 'disabled'}
          authConfig={authConfig}
          apiBaseUrl={currentApiBase}
          currentToken={authToken}
          principal={principal}
          authError={authError}
          onApplyToken={applyToken}
          onClearToken={clearToken}
          onStartOidcLogin={() => {
            if (!authConfig) return;
            void startOidcPkceLogin(authConfig).catch((err) => setAuthError(String(err)));
          }}
          onChangeApiBaseUrl={(nextUrl) => {
            const normalized = setApiBaseUrl(nextUrl);
            setCurrentApiBase(normalized);
            setBootError('');
            setLoading(true);
          }}
        />
      </div>
    </WorkbenchContext.Provider>
  );
}
