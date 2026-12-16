import {isErpApp} from './components/ErpModules';
import {useStoreCompany} from './companyDirectory';
import {useModuleSettings,moduleAllowsDocument} from './moduleSettings';
import {useHostedErp, type LoadErp} from './HostedErp';
import {navigate} from './identity/navigation';
import {erpFetch} from './api';
import { useAssistantRail } from "./components/AssistantRail";
import type { FrameworkPage } from "./identity/navigation";
import { displayBrand } from "./components/ProductMark";
import { DataOperationsPanel } from "./components/DataOperationsPanel";
import "./advanced.css";
import { CloudPanel } from "./components/CloudPanel";
import { showDetail } from "./components/doctype/recordDetail";
import { initializeSurface, type Surface, type BusinessWorkspace, type WorkspacePanel } from "./WorkspaceDock";
import { AssistantPanel } from "./components/AssistantPanel";
import { registerPanelCommands } from "./panelCommands";
import { appExamples } from "./navigationModel";
import { loginInWorkspace } from "./oidc";
import { useServiceWorkspaces, useWorkspaceParent } from "./ServiceWorkspace";
import { isWorkspaceService, isServiceApp, serviceApps, serviceOrigin, useServiceApps } from "./ServiceApps";
import { principalHasRole } from "./roles";
import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  type DockviewApi,
  type IDockviewPanelProps,
} from "dockview-react";
import {
  detectTauriDefaultApiUrl,
  getApiBaseUrl,
  installApiBaseUrlInterceptor,
  setApiBaseUrl,
} from "./api";
import { completeOidcPkceCallback, startOidcPkceLogin } from "./oidc";
import { WorkbenchContext } from "./WorkbenchContext";
import { DocTypeBuilderPanel } from "./components/DocTypeBuilderPanel";
import { DocTypePanel } from "./components/DocTypePanel";
import { NotificationsAndJobsPanel } from "./components/NotificationsAndJobsPanel";
import { OutboxPanel } from "./components/OutboxPanel";
import { HomeProvider, HomePanel, type HomePage } from "./components/WorkHome";
import { PermissionsPanel } from "./components/PermissionsPanel";
import { PlatformAdminPanel } from "./components/PlatformAdminPanel";
import { PluginManagerPanel } from "./components/PluginManagerPanel";
import { ReportBuilderPanel } from "./components/ReportBuilderPanel";
import { SessionDialog } from "./components/SessionDialog";
import { WorkflowDesignerPanel } from "./components/WorkflowDesignerPanel";
import { WorkbenchFrame } from "./WorkbenchFrame";
import { useWorkbenchFrame } from "./useWorkbenchFrame";
import type { WorkbenchMode } from "./preferences";
import { clearPersistedLayout } from "./layout";
import {
  CommandRegistry,
  MetadataRegistry,
  normalizeSearchText,
  panelIdForDocType,
  panelKey,
} from "./registries";
import type {
  AppManifest,
  AuthConfig,
  DocTypePermissionRule,
  HealthInfo,
  PrincipalInfo,
  RealtimeEvent,
  RegisteredDocType,
} from "./types";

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

export interface ManagedWorkbenchSession {
  token: string;
  principal: PrincipalInfo;
  config: AuthConfig | null;
  health: HealthInfo | null;
}

export interface WorkbenchAppProps {
  brandName?: string;
  organizationName?: string;
  displayName?: string;
  brandSubtitle?: string;
  overviewTitle?: string;
  overviewSubtitle?: string;
  apiBaseUrl?: string;
  extensions?: WorkbenchModuleExtension[];
  /** Domain UI provided by a standalone product, or by app id in a managed shell. */
  workspaces?: readonly BusinessWorkspace[];
  productHome?: React.FunctionComponent;
  productBoundary?: React.ComponentType<React.PropsWithChildren<{onScope:(key:string)=>void}>>;
  productTools?: React.FunctionComponent;
  productRoute?: { id?: string; navigate: (id?: string) => void };
  applicationWorkspaces?: Readonly<Record<string, readonly BusinessWorkspace[]>>;
  /** Supplied by ApplicationShell after server-side identity verification. */
  managedSession?: ManagedWorkbenchSession;
  onWorkspace?: (app?: string, doc?: string, record?: string) => void;
  showAssistant?: boolean;
  onOpenApps?: () => void;
  onOpenOrganization?: () => void;
  storefront?: boolean;
  storePaused?: boolean;
  storeTitle?: string;
  onChangePage?: (store: boolean, target?: FrameworkPage | 'marketplace') => void;
  onOpenAccount?: () => void;
  entryMode?: WorkbenchMode;
  loadErp?: LoadErp;
  initialModule?: string;
  initialAppId?: string;
  frameworkPage?: Exclude<FrameworkPage, 'assistant'>;
  initialDocType?: string;
  initialRecordId?: string;
  active?: boolean;
}

type Selection = { id: string; panel?: string; doc?: string; app?: string; record?: string };
const NO_WORKSPACES: BusinessWorkspace[] = [];
const NO_EXTENSIONS: WorkbenchModuleExtension[] = [];

const SESSION_TOKEN_KEY = "ovf:session:token";

function readStoredToken(): string {
  try {
    return window.sessionStorage.getItem(SESSION_TOKEN_KEY) ?? "";
  } catch {
    return "";
  }
}

function primaryGroup(dock: DockviewApi) {
  const owner = dock.activePanel?.params?.detailFor;
  if (typeof owner === 'string' && dock.getPanel(owner))
    return {referencePanel: owner, direction: 'within' as const};
  return dock.getPanel("assistant") && dock.getPanel("overview")
    ? { referencePanel: "overview", direction: "within" as const } : undefined;
}

export function WorkbenchApp({
  brandName = "OpenVietFramework",
  brandSubtitle = "Universal Workbench",
  overviewTitle = "Không gian làm việc",
  overviewSubtitle = "",
  apiBaseUrl,
  extensions = NO_EXTENSIONS,
  workspaces: productWorkspaces = NO_WORKSPACES,
  productHome,
  productBoundary: ProductBoundary,
  productTools: ProductTools,
  productRoute,
  applicationWorkspaces,
  organizationName,
  displayName,
  managedSession,
  onWorkspace,
  showAssistant,
  onOpenApps,
  onOpenOrganization,
  storefront = false,
  storePaused = false, storeTitle,
  onChangePage,
  onOpenAccount,
  entryMode,
  loadErp, initialModule, initialAppId,
  frameworkPage,
  initialDocType,
  initialRecordId,
  active = true,
}: WorkbenchAppProps) {
  installApiBaseUrlInterceptor(apiBaseUrl);

  const dockRef = useRef<DockviewApi | null>(null);
  const showNotifications = useRef<(() => void) | null>(null);
  const pendingDockCommand = useRef<string | undefined>(undefined);
  const chooseLayout = useRef<((layout: HomePage) => void) | null>(null);
  const [focused, setFocused] = useState<{ key: string; api: DockviewApi }>();
  const [selections, setSelections] = useState<Record<string, Selection | undefined>>({});
  const [lastDocument, setLastDocument] = useState<Record<string, string>>({});
  const isManaged = Boolean(managedSession);
  const embedded = useWorkspaceParent();
  const scope = isManaged && onWorkspace ? initialAppId : undefined;

  const [baseApps, setBaseApps] = useState<AppManifest[]>([]);
  const [baseDoctypes, setBaseDoctypes] = useState<RegisteredDocType[]>([]);
  const [tenantApps, setTenantApps] = useState<{ owner: string; apps: AppManifest[] } | null>(null);
  const [customDoctypes, setCustomDoctypes] = useState<RegisteredDocType[]>([]);
  const [loadedHealth, setHealth] = useState<HealthInfo | null>(null);
  const health = managedSession?.health ?? loadedHealth;
  const [loadedAuthConfig, setAuthConfig] = useState<AuthConfig | null>(null);
  const authConfig = managedSession?.config ?? loadedAuthConfig;
  const [currentApiBase, setCurrentApiBase] = useState<string>(() =>
    getApiBaseUrl(),
  );
  const [bootError, setBootError] = useState("");
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    void detectTauriDefaultApiUrl().then((detected) => {
      if (detected) {
        setCurrentApiBase(detected);
      }
    });
  }, []);

  const [standaloneToken, setAuthToken] = useState<string>(() =>
    embedded ? "" : readStoredToken(),
  );
  const authToken = managedSession ? managedSession.token : standaloneToken;
  const [standalonePrincipal, setPrincipal] = useState<PrincipalInfo | null>(
    null,
  );
  const principal = managedSession
    ? managedSession.principal
    : standalonePrincipal;
  const [storageKey,setStorageKey]=useState('');
  const scopeReady=!ProductBoundary || !!storageKey;
  const [permissions, setPermissions] = useState<DocTypePermissionRule[]>([]);
  const [authError, setAuthError] = useState("");
  const layoutUserId = principal
    ? `${principal.tenant_id}:${principal.user_id}`
    : "anonymous";
  const layoutUserIdRef = useRef<string>(layoutUserId);
  layoutUserIdRef.current = layoutUserId;
  const [realtimeConnected, setRealtimeConnected] = useState(false);
  const [lastRealtimeEvent, setLastRealtimeEvent] =
    useState<RealtimeEvent | null>(null);

  const [activePanelId, setActivePanelId] = useState<string | null>("overview");
  const erp=useHostedErp(loadErp,scope,authToken,principal);
  const namespace = scope || '';
  const catalogOwner = currentApiBase + '/' + layoutUserId + (storageKey ? '/'+storageKey : '');
  const catalog = tenantApps?.owner === catalogOwner ? tenantApps.apps : baseApps;
  const installed = erp.active ? erp.product?.workspaces ?? NO_WORKSPACES : !isManaged ? productWorkspaces : scope && catalog.some(app => app.id === scope)
    ? applicationWorkspaces?.[scope] ?? NO_WORKSPACES : NO_WORKSPACES;
  const companyErp=erp.active || !!(ProductBoundary && productRoute && productHome);
  const storeActive=active && storefront && !frameworkPage && erp.available;
  const storeCompany=useStoreCompany(principal,authToken,erp.company,storeActive);
  const company=erp.company || (companyErp?storageKey:storeActive?storeCompany.catalog?.company?.code??'':'');
  const modules=useModuleSettings(erp.product?.workspaces ?? installed,company,layoutUserId,authToken,active && (companyErp || storeActive));
  const moduleSettings=companyErp?modules.settings:undefined;
  const workspaces=companyErp && authToken ? modules.visible : installed;
  const selected=selections[namespace];
  const business=erp.active ? (initialModule ? selected?.id===initialModule ? selected : {id:initialModule} : undefined) : selected;
  const lastModule=useRef<string|undefined>(undefined);
  useEffect(()=>{ if(erp.active) lastModule.current=initialModule },[erp.active,initialModule]);
  const sharedAssistant = isManaged && !!onChangePage;
  const assistantRail = useAssistantRail(sharedAssistant && principal ? currentApiBase + '/' + layoutUserId : '');
  const openRail = assistantRail.open;
  const handled = useRef(new WeakSet<Selection>());
  const selectBusiness = useCallback((item?: Selection) => {
    setSelections(prev => ({ ...prev, [namespace]: item }));
    if (erp.active) {
      const params=new URLSearchParams({app:'openviet_erp'});
      if(item)params.set('module',item.id);
      navigate('/app?'+params);
    } else if (!isManaged) productRoute?.navigate(item?.id);
    setMobileNavOpen(false);
    if (!erp.active && scope && initialDocType && onWorkspace) onWorkspace(scope);
  }, [namespace, scope, initialDocType, onWorkspace, isManaged, productRoute,erp.active]);
  useEffect(() => {
    if (isManaged || !productRoute || loading) return;
    const id = productRoute.id;
    setSelections(prev => prev['']?.id === id ? prev : { ...prev, '': id ? { id } : undefined });
  }, [isManaged, productRoute, loading]);
  const requested=workspaces.find(item=>item.id===business?.id);
  const definition = initialDocType && !erp.active ? undefined : requested ?? (moduleSettings && workspaces.length===1 ? workspaces[0] : undefined);
  useEffect(()=>{
    if (!moduleSettings || !business?.id || requested) return;
    if (erp.active)navigate('/app?app=openviet_erp',{replace:true});
    else productRoute?.navigate();
  },[moduleSettings,business?.id,requested,erp.active,productRoute]);
  const inBusiness = Boolean(definition || scope);
  const preferenceScope = isManaged ? brandName + ":" + layoutUserId : brandName;
  const frame = useWorkbenchFrame({
    preferenceScope,
    navKey: isManaged && storefront ? ':storefront' : scope || (productWorkspaces.length ? 'business' : undefined),
    active, isManaged, lightDefault: isManaged || productWorkspaces.length > 0, entryMode,
  });
  const { preferences, sidebarQuery, setSidebarQuery, setMobileNavOpen, setPaletteOpen, sessionOpen, setSessionOpen } = frame;
  const openSession = useCallback(() => {
    if (onOpenAccount) onOpenAccount();
    else setSessionOpen(true);
  }, [isManaged, onOpenAccount]);
  const canUseStudio = Boolean(
    principalHasRole(principal, "admin") || health?.documents_enabled === false,
  );
  const mode: WorkbenchMode =
    preferences.mode === "studio" && canUseStudio ? "studio" : "business";
  const businessDocuments = mode === 'business' && !!(isManaged || productHome || definition?.splitDocuments);
  const home = isManaged && !inBusiness && mode === "business";
  const { rows: services, retained, offline, verified, loading: checkingServices } = useServiceApps(isManaged ? authToken : "");
  const showPalette = useCallback(() => setPaletteOpen(true), []);
  const hosted = useServiceWorkspaces(retained, erp.active ? undefined : scope, active, preferences.theme, showPalette, offline, checkingServices, verified, principal?.tenant_id);
  const { current: serviceId, menu: serviceMenu, run: sendService, fileTool } = hosted;
  const productTitle=fileTool?.title ?? serviceApps.find(item=>item.id===serviceId)?.title;
  const panelComponents = useMemo(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const map: Record<
      string,
      React.FunctionComponent<IDockviewPanelProps<any>>
    > = {
      overview: !isManaged && mode === 'business' && productHome ? productHome : HomePanel,
      cloud: () => <CloudPanel />,
      assistant: () => <AssistantPanel />,
      doctype: DocTypePanel,
      outbox: OutboxPanel,
      "doctype-builder": DocTypeBuilderPanel,
      permissions: PermissionsPanel,
      reports: ReportBuilderPanel,
      "data-operations": DataOperationsPanel,
      "workflow-designer": WorkflowDesignerPanel,
      "notifications-jobs": NotificationsAndJobsPanel,
      plugins: PluginManagerPanel,
      "platform-admin": PlatformAdminPanel,
    };
    for (const ext of extensions) {
      map[ext.id] = ext.component;
    }
    return map;
  }, [extensions, isManaged, mode, productHome]);

  const popup = useRef<AbortController | null>(null);
  useEffect(() => () => popup.current?.abort(), []);
  const applyToken = useCallback((token: string) => {
    setAuthToken(token);
    setAuthError("");
    if (embedded) return;
    try {
      if (token) {
        window.sessionStorage.setItem(SESSION_TOKEN_KEY, token);
      } else {
        window.sessionStorage.removeItem(SESSION_TOKEN_KEY);
      }
    } catch {
      // Ignore storage errors gracefully.
    }
  }, [embedded]);

  const clearToken = useCallback(() => {
    applyToken("");
    setPrincipal(null);
    setCustomDoctypes([]);
    setPermissions([]);
    setAuthError("");
  }, [applyToken]);

  const metadataVersion = useRef(0);
  const changeStorage = useCallback((key:string)=>{
    metadataVersion.current++;
    setPermissions([]);
    setCustomDoctypes([]);
    setLastRealtimeEvent(null);
    setStorageKey(key);
  },[]);
  const refreshPermissions = useCallback(async () => {
    const owner = metadataVersion.current;
    if (!health?.documents_enabled || !authToken) {
      setPermissions([]);
      return;
    }
    try {
      const res = await fetch("/api/permissions", {
        headers: { Authorization: `Bearer ${authToken}` },
      });
      if (res.ok) {
        const list = (await res.json()) as DocTypePermissionRule[];
        if(owner === metadataVersion.current) setPermissions(list);
      } else {
        if(owner === metadataVersion.current) setPermissions([]);
      }
    } catch {
      // Non-fatal if permissions fail to refresh
    }
  }, [health?.documents_enabled, authToken]);

  const refreshCustomDocTypes = useCallback(async () => {
    const owner = metadataVersion.current;
    if (!health?.documents_enabled || !authToken) {
      setCustomDoctypes([]);
      return;
    }
    try {
      const res = await fetch("/api/custom-doctypes", {
        headers: { Authorization: `Bearer ${authToken}` },
      });
      if (res.ok) {
        const list = (await res.json()) as RegisteredDocType[];
        if(owner === metadataVersion.current) setCustomDoctypes(list);
      } else {
        if(owner === metadataVersion.current) setCustomDoctypes([]);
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
      setAuthError("");
      return;
    }
    if (isManaged) {
      void refreshCustomDocTypes();
      void refreshPermissions();
      return;
    }
    const controller = new AbortController();
    fetch("/api/auth/me", {
      signal: controller.signal,
      headers: { Authorization: `Bearer ${authToken}` },
    })
      .then(async (res) => {
        const body = await res.json();
        if (!res.ok) {
          throw new Error(
            body.message || `Xác thực token thất bại (HTTP ${res.status})`,
          );
        }
        return body as PrincipalInfo;
      })
      .then((info) => {
        setPrincipal(info);
        setAuthError("");
        if (!ProductBoundary) {
          void refreshCustomDocTypes();
          void refreshPermissions();
        }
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
  }, [
    health?.documents_enabled,
    authToken,
    isManaged,
    ProductBoundary,
    refreshCustomDocTypes,
    refreshPermissions,
  ]);

  useEffect(() => {
    if (!ProductBoundary || !storageKey) return;
    void refreshCustomDocTypes();
    void refreshPermissions();
  },[ProductBoundary, storageKey, refreshCustomDocTypes, refreshPermissions]);

  useEffect(() => {
    if (!scopeReady || (erp.active && !erp.ready) || !active || !health?.documents_enabled || !authToken || !principal) {
      setRealtimeConnected(false);
      return;
    }
    const controller = new AbortController();
    let stopped = false;
    let retry = 0;
    let timer: number | undefined;
    const connect = async () => {
      try {
        const res = await (erp.active?erpFetch:fetch)("/api/events", {
          signal: controller.signal,
          headers: {
            Authorization: "Bearer " + authToken,
            Accept: "text/event-stream",
          },
        });
        if (res.status === 401 || res.status === 403) {
          stopped = true;
          return;
        }
        if (!res.ok || !res.body) throw new Error("Realtime unavailable");
        setRealtimeConnected(true);
        retry = 0;
        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = "";
        while (!stopped) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          if (buffer.length > 1048576)
            throw new Error("Realtime frame too large");
          const frames = buffer.replace(/\r\n/g, "\n").split("\n\n");
          buffer = frames.pop() ?? "";
          for (const frame of frames) {
            const data = frame
              .split("\n")
              .filter((line) => line.startsWith("data:"))
              .map((line) => line.slice(5).trimStart())
              .join("\n");
            if (!data) continue;
            try {
              setLastRealtimeEvent(JSON.parse(data) as RealtimeEvent);
            } catch {
              /* Keepalive or unsupported event. */
            }
          }
        }
      } catch {
        /* Reconnect transient network failures with a bounded delay. */
      } finally {
        if (!controller.signal.aborted) setRealtimeConnected(false);
        if (!stopped && !controller.signal.aborted) {
          const delay = Math.min(30000, 1000 * 2 ** Math.min(retry++, 5));
          timer = window.setTimeout(() => void connect(), delay);
        }
      }
    };
    void connect();
    return () => {
      stopped = true;
      controller.abort();
      window.clearTimeout(timer);
      setRealtimeConnected(false);
    };
  }, [active, health?.documents_enabled, authToken, principal, scopeReady, storageKey,erp.active,erp.ready,erp.company]);

  const openPanel = useCallback(
    (id: string, title: string, component: string) => {
      const dock = dockRef.current;
      if (!dock) return;
      const existing = dock.getPanel(id);
      if (existing) {
        existing.api.setActive();
      } else {
        dock.addPanel({ id, title, component, position: primaryGroup(dock) });
      }
      setActivePanelId(id);
      setMobileNavOpen(false);
    },
    [],
  );

  const openOverview = useCallback(
    () => openPanel("overview", "Tổng quan", "overview"),
    [openPanel],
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
        component: "doctype", position: primaryGroup(dock),
        params: { app: doc.app, name: doc.name },
      });
    }
    setActivePanelId(id);
    setMobileNavOpen(false);
  }, []);

  // Load metadata catalog, health & auth config from server (and complete OIDC PKCE callback if present)
  useEffect(() => {
    const controller = new AbortController();
    Promise.all([
      fetch("/api/health", { signal: controller.signal }).then((r) => {
        if (!r.ok) throw new Error(`API health lỗi (HTTP ${r.status})`);
        return r.json() as Promise<HealthInfo>;
      }),
      fetch("/api/apps", { signal: controller.signal }).then((r) => {
        if (!r.ok)
          throw new Error(
            `Không tải được danh sách ứng dụng (HTTP ${r.status})`,
          );
        return r.json() as Promise<AppManifest[]>;
      }),
      fetch("/api/doctypes", { signal: controller.signal }).then((r) => {
        if (!r.ok)
          throw new Error(
            `Không tải được danh sách DocType (HTTP ${r.status})`,
          );
        return r.json() as Promise<RegisteredDocType[]>;
      }),
      fetch("/api/auth/config", { signal: controller.signal })
        .then((r) => (r.ok ? (r.json() as Promise<AuthConfig>) : null))
        .catch(() => null),
    ])
      .then(([healthData, appsData, doctypesData, cfgData]) => {
        setHealth(healthData);
        setBaseApps(appsData);
        setBaseDoctypes(doctypesData);
        setAuthConfig(cfgData);
        setLoading(false);
        if (!isManaged && cfgData?.oidc_pkce_enabled) {
          void completeOidcPkceCallback(cfgData)
            .then((token) => {
              if (token) {
                applyToken(token.token);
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
  }, [applyToken, currentApiBase, isManaged]);

  const canLoadTenantApps = Boolean(scopeReady && authToken && principal && health?.documents_enabled);
  useEffect(() => {
    if (!canLoadTenantApps) {
      setTenantApps(null);
      return;
    }
    const controller = new AbortController();
    void fetch("/api/apps", {
      headers: { Authorization: "Bearer " + authToken },
      signal: controller.signal,
    })
      .then(async (response) => {
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        return (await response.json()) as AppManifest[];
      })
      .then((apps) => {
        if (!controller.signal.aborted) setTenantApps({ owner: catalogOwner, apps });
      })
      .catch(() => {});
    return () => controller.abort();
  }, [authToken, canLoadTenantApps, catalogOwner]);

  const scopedApps = canLoadTenantApps && tenantApps?.owner === catalogOwner ? tenantApps.apps : null;

  const frameworkApps = useMemo<AppManifest[]>(() => {
    const catalog = scopedApps ?? baseApps;
    if (customDoctypes.length === 0) return catalog;
    return [
      ...catalog,
      {
        id: "custom",
        label: "Custom DocTypes",
        version: 1,
        description: "Các DocType tùy chỉnh tạo động thuộc tenant hiện tại.",
        dependencies: [],
        doctypes: customDoctypes,
      },
    ];
  }, [baseApps, customDoctypes, scopedApps]);

  const frameworkDocs = useMemo<RegisteredDocType[]>(
    () => [...(scopedApps?.flatMap((app) => app.doctypes.map((doc) => ({ ...doc, app: app.id }))) ?? baseDoctypes), ...customDoctypes],
    [baseDoctypes, customDoctypes, scopedApps],
  );

  const frameworkMetadata=useMemo(()=>new MetadataRegistry(frameworkApps,frameworkDocs),[frameworkApps,frameworkDocs]);
  const metadata=erp.active?erp.metadata:frameworkMetadata;
  const apps=erp.active?erp.apps:frameworkApps;
  const doctypes=erp.active?erp.docs:frameworkDocs;
  const surface = useMemo<Surface>(() => {
    if (definition) {
      const doc = definition.documents?.map(row => metadata.getDocType(row.app, row.name)).find(row => row && !row.is_child);
      return { key: (scope ? 'app:' + scope + ':' : '') + 'business:' + definition.id, app: scope, definition, document: doc };
    }
    if (!scope) return { key: 'default' };
    const doc = !erp.active && initialDocType && metadata.getDocType(scope, initialDocType);
    if (doc && !doc.is_child) return { key: panelIdForDocType(scope, doc.name), app: scope, document: doc };
    return { key: 'app:' + scope, app: scope };
  }, [definition, scope, initialDocType, metadata]);
  const workspaceId = surface.key;
  const dockReady = (!erp.active || erp.ready) && focused?.key === workspaceId ? focused.api : null;
  useEffect(()=>{if(erp.active && !erp.ready){dockRef.current=null;setFocused(undefined);setActivePanelId(null)}},[erp.active,erp.ready]);
  // Only an explicit Overview command should override the tab restored for this app.
  const pendingOverview = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (!scope || pendingOverview.current !== scope) {
      pendingOverview.current = undefined;
      return;
    }
    if (!dockReady || surface.document || definition) return;
    pendingOverview.current = undefined;
    openOverview();
  }, [scope, dockReady, surface, definition, openOverview]);
  const focusDock = useCallback((key: string, api: DockviewApi) => {
    dockRef.current = api;
    setFocused(old => old?.api === api ? old : { key, api });
    const panel = api.activePanel;
    setActivePanelId(panel?.params?.transient ? panel.params.detailFor : panel?.id ?? null);
  }, []);
  useEffect(() => {
    setSidebarQuery('');
    setMobileNavOpen(false);
    if (scope && surface.document && !definition) {
      const name = surface.document.name;
      setLastDocument(prev => prev[scope] === name ? prev : { ...prev, [scope]: name });
    }
  }, [workspaceId, scope, surface.document, definition]);

  const resetLayout = useCallback(() => {
    if (!dockReady) return;
    clearPersistedLayout(workspaceId, layoutUserIdRef.current+(erp.active?'/'+erp.company:''));
    if (home) {
      chooseLayout.current?.("work");
    } else {
      dockReady.clear();
      initializeSurface(dockReady, surface);
    }
    setMobileNavOpen(false);
  }, [home, dockReady, openOverview, surface, workspaceId,erp.active,erp.company]);

  const ownerOf = useCallback((app: string, name: string) => workspaces.find(item =>
    item.documents?.some(doc => doc.app === app && doc.name === name)), [workspaces]);
  const openDocument = useCallback(
    (app: string, name: string, recordId: string) => {
      if (companyErp && (!moduleSettings || !moduleAllowsDocument(moduleSettings,app,name))) return;
      const owner = initialDocType === name && scope === app ? undefined : ownerOf(app, name);
      if (owner && owner !== definition) {
        selectBusiness({ id: owner.id, app, doc: name, record: recordId });
        return;
      }
      // A list opened from the global palette already owns this record's tab.
      // Keep its unsaved draft in place instead of creating a second list in a new dock.
      const hasList = !storefront && dockRef.current?.getPanel(panelIdForDocType(app, name));
      if (!erp.active && !owner && !hasList && (scope !== app || initialDocType !== name) && onWorkspace) {
        onWorkspace(app, name, recordId);
        return;
      }
      const doc = metadata.getDocType(app, name);
      const dock = dockRef.current;
      if (!doc || !dock) return;
      if (businessDocuments) {
        openDocType(doc);
        const list = dock.getPanel(panelIdForDocType(app,name));
        if (list && showDetail(dock,list.api,doc,{id:recordId})) return;
      }
      const id = "record:" + app + ":" + name + ":" + recordId;
      const existing = dock.getPanel(id);
      if (existing) existing.api.setActive();
      else
        dock.addPanel({
          id,
          title: doc.label,
          component: "doctype", position: primaryGroup(dock),
          params: { app, name, recordId },
        });
      setActivePanelId(id);
      setMobileNavOpen(false);
    },
    [scope, initialDocType, ownerOf, definition, onWorkspace, metadata, selectBusiness, storefront, businessDocuments, openDocType,companyErp,moduleSettings],
  );

  const openAssistant = useCallback(() => {
    setMobileNavOpen(false);
    if (sharedAssistant) {
      openRail();
      return;
    }
    const dock = dockRef.current;
    if (!dock) return;
    if (dock.hasMaximizedGroup()) dock.exitMaximizedGroup();
    const existing = dock.getPanel("assistant");
    if (existing) existing.api.setActive();
    else {
      const anchor = dock.getPanel("overview") ?? dock.activePanel;
      const split = dock.width >= 645 && window.innerWidth > 768;
      dock.addPanel({
        id: "assistant", title: "OpenViet AI", component: "assistant",
        position: anchor ? { referencePanel: anchor, direction: split ? "right" : "within" } : undefined,
        initialWidth: split ? Math.min(420, Math.round(dock.width * .4)) : undefined,
      });
    }
    requestAnimationFrame(() => document.getElementById("ovf-ai-command")?.focus());
  }, [sharedAssistant, openRail]);

  useEffect(() => {
    if (active && showAssistant) openAssistant();
  }, [active, showAssistant, openAssistant]);

  const showWorkspace = useCallback((item: BusinessWorkspace, panel?: WorkspacePanel) => {
    if (item === definition && dockReady) {
      if (panel) openPanel(panelKey(item.id, panel.id), panel.title, panelKey(item.id, panel.id));
      else if (!dockReady.panels.length) initializeSurface(dockReady, surface);
    } else {
      selectBusiness({ id: item.id, panel: panel?.id });
    }
    setMobileNavOpen(false);
  }, [definition, dockReady, openPanel, surface, selectBusiness]);
  useEffect(() => {
    // Returning to a mounted dock must preserve its active tab after a previously targeted command.
    if (!dockReady || !definition || !business || handled.current.has(business)) return;
    if (business.app && business.doc && !metadata.getDocType(business.app, business.doc)) return;
    handled.current.add(business);
    const panel = definition.panels?.find(row => row.id === business.panel);
    if (panel) openPanel(panelKey(definition.id, panel.id), panel.title, panelKey(definition.id, panel.id));
    if (business.app && business.doc) {
      const doc = metadata.getDocType(business.app, business.doc);
      if (doc && !doc.is_child) {
        if (business.record) openDocument(doc.app, doc.name, business.record);
        else openDocType(doc);
      }
    }
  }, [business, dockReady, definition, metadata, openDocument, openDocType, openPanel]);

  const commands = useMemo(() => {
    const reg = new CommandRegistry();
    const showPage = (page: FrameworkPage | 'marketplace') => {
      setMobileNavOpen(false);
      if (page !== frameworkPage) onChangePage?.(true, page);
    };
    if (!home) reg.register({
      id: "nav:overview",
      title: "Tổng quan Workbench",
      navigation: { label: "Tổng quan", examples: scope ? ["tổng quan ứng dụng"] : ["trang chủ", "home", "framework"] },
      subtitle: "Trang chủ hệ thống và danh mục phân hệ",
      group: "Điều hướng",
      keywords: ["overview", "tong quan", "dashboard"],
      run: () => {
        if (scope && (definition || initialDocType) && onWorkspace) {
          pendingOverview.current = scope;
          selectBusiness(undefined);
        } else if (definition) selectBusiness(undefined);
        else openOverview();
      },
    });
    if (home) reg.register({
      id: "nav:home", title: "Trang chủ", group: "Điều hướng",
      keywords: ["home", "marketplace", "ứng dụng"], navigation: { label: "Trang chủ", examples: ["home", "chợ ứng dụng", "trang chủ"] },
      run: () => chooseLayout.current?.("home"),
    });
    if (home || (scope && onChangePage)) reg.register({
      id: "nav:work", title: "Việc của tôi", group: "Điều hướng",
      keywords: ["công việc", "phân công"], navigation: { label: "Việc của tôi", examples: ["công việc", "việc cần làm", "phân công"] },
      run: () => onChangePage ? showPage("work") : chooseLayout.current?.("work"),
    });
    if (isManaged || workspaces.length) {
      reg.register({ id: "nav:assistant", title: "OpenViet AI", group: "Điều hướng",
        keywords: ["trợ lý", "copilot", "AI"], run: openAssistant });
    }
    if (isManaged) {
      if (scope && onWorkspace) reg.register({
        id: "nav:framework", title: "Trang chủ", group: "Điều hướng",
        keywords: ["framework", "về framework", "home"], navigation: { label: "OpenViet Framework", examples: ["framework", "về framework", "trang chủ", "home"] },
        run: () => {
          setMobileNavOpen(false);
          if (onChangePage) chooseLayout.current?.('home');
          else onWorkspace();
        },
      });
      reg.register({
        id: "nav:cloud", title: "OpenVietCloud", group: "Điều hướng", keywords: ["cloud", "kho tệp", "drive"],
        navigation: { label: "OpenViệt Cloud", examples: ["openviet cloud", "cloud", "cloud drive", "kho tệp", "kho tệp dùng chung", "tệp của tôi", "tài liệu", "kho tài liệu", "tệp chung", "kho file", "ổ đĩa đám mây"] },
        run: () => onChangePage ? showPage("cloud") : openPanel("cloud", "OpenVietCloud", "cloud"),
      });
      if (home && onChangePage && canUseStudio) reg.register({
        id: 'application:marketplace', title: 'Quản lý ứng dụng', group: 'Điều hướng',
        keywords: ['marketplace', 'kho ứng dụng'], run: () => showPage('marketplace'),
      });
      for (const tool of hosted.local) {
        if (!onWorkspace) continue;
        reg.register({
          id:'app:'+tool.id, title:tool.title, group:'Ứng dụng', keywords:[tool.badge],
          navigation:{label:tool.title,external:false,examples:appExamples(tool.title,tool.id)},
          run:()=>{setMobileNavOpen(false);onWorkspace(tool.id);},
        });
      }
      for (const service of serviceApps) {
        if (hosted.local.some(tool=>tool.id===service.id)) continue;
        const row = services.find(item => item.app_id === service.id);
        const origin = row && serviceOrigin(row);
        const internal = isWorkspaceService(service.id) && !!onWorkspace;
        if (!(erp.available && service.id==='openviet_erp') && !origin && !(internal && checkingServices && storefront)) continue;
        reg.register({
          id: "app:" + service.id, title: service.title, group: "Ứng dụng", keywords: [service.badge],
          navigation: { label: service.title, external: !internal, examples: appExamples(service.title, service.id) },
          run: () => {
            if (internal) {
              setMobileNavOpen(false);
              if (erp.available && service.id==='openviet_erp' && lastModule.current)
                navigate('/app?'+new URLSearchParams({app:service.id,module:lastModule.current}));
              else onWorkspace(service.id);
            }
            else window.open(origin, "_blank", "noopener,noreferrer");
          },
        });
      }
      if (serviceId) {
        const local = new CommandRegistry();
        for (const cmd of reg.list()) {
          if (cmd.id === 'nav:framework' || cmd.id === 'nav:work' || cmd.id.startsWith('app:')) local.register(cmd);
          if (onChangePage && (cmd.id === 'nav:assistant' || cmd.id === 'nav:cloud')) local.register(cmd);
        }
        const group = productTitle ?? 'Ứng dụng';
        for (const item of serviceMenu.items) local.register({
          id: 'service:' + item.id, title: item.title, group, keywords: [serviceId, item.id],
          navigation: /^(workspace:|domain:|doctype:|workbench:reports$)/.test(item.id)
            ? { label:item.title, examples:[] } : undefined,
          run: () => { setMobileNavOpen(false); sendService(item.id); },
        });
        if (serviceMenu.reset) local.register({id:'workbench:reset-layout', title:'Đặt lại bố cục', group,
          keywords:['layout'], run:()=>sendService('workbench:reset-layout')});
        return local;
      }
      for (const app of frameworkApps) {
        if (hosted.local.some(tool=>tool.id===app.id) || isServiceApp(app.id) || (erp.available && isErpApp(app.id))) continue;
        const first = frameworkDocs.find(doc => doc.app === app.id && !doc.is_child);
        if (!first || serviceApps.some(service => service.title === app.label && services.some(row => row.app_id === service.id))) continue;
        reg.register({
          id: "app:" + app.id, title: app.label, group: "Ứng dụng", keywords: [app.id],
          navigation: { label: app.label, examples: appExamples(app.label, app.id) },
          run: () => {
            if (scope === app.id && definition) { selectBusiness(undefined); return; }
            if (onWorkspace) onWorkspace(app.id, scope === app.id || selections[app.id] ? undefined : lastDocument[app.id]);
            else if (scope === app.id) openOverview();
            else openDocType(first);
          },
        });
      }
    }
    for (const item of workspaces) {
      reg.register({ id: 'workspace:' + item.id, title: item.title, keywords: item.keywords ?? [],
        group: 'Phân hệ', navigation: { label: item.title, examples: item.keywords ?? [] },
        run: () => showWorkspace(item) });
      for (const panel of item.panels ?? []) {
        reg.register({ id: panelKey(item.id, panel.id), title: panel.title, group: item.title,
          keywords: panel.keywords ?? [], navigation: { label: panel.title, examples: panel.keywords ?? [] },
          run: () => showWorkspace(item, panel) });
      }
    }
    for (const doc of doctypes) {
      if (doc.is_child || (companyErp && (!moduleSettings || !moduleAllowsDocument(moduleSettings,doc.app,doc.name)))) continue;
      const appInfo = apps.find((a) => a.id === doc.app);
      reg.register({
        id: panelIdForDocType(doc.app, doc.name),
        title: doc.label,
        navigation: { label: doc.label, examples: [doc.name] },
        subtitle: `${doc.app}.${doc.name}${doc.description ? ` — ${doc.description}` : ""}`,
        group: appInfo?.label ?? doc.app,
        keywords: [
          doc.app,
          doc.name,
          doc.label,
          appInfo?.label ?? "",
          doc.is_submittable ? "submittable" : "standard",
        ],
        run: () => {
          const owner = ownerOf(doc.app, doc.name);
          if (owner && owner !== definition) selectBusiness({ id: owner.id, app: doc.app, doc: doc.name });
          else if (!erp.active && !owner && (scope || frameworkPage) && (scope !== doc.app || initialDocType !== doc.name) && onWorkspace)
            onWorkspace(doc.app, doc.name);
          else openDocType(doc);
        },
      });
    }
    for (const ext of extensions) {
      reg.register({
        id: `ext:${ext.id}`,
        title: ext.commandTitle ?? ext.title,
        subtitle: ext.commandSubtitle,
        group: ext.commandGroup ?? "Phân hệ chuyên sâu",
        keywords: ext.keywords ?? [ext.id, ext.title],
        run: () => openPanel(ext.id, ext.title, ext.id),
      });
    }
    registerPanelCommands(reg, openPanel);
    if (home || (scope && onChangePage)) {
      reg.register({
        id: "workbench:notifications-jobs",
        title: "Thông báo",
        navigation: { label: "Thông báo", examples: ["thông báo mới", "tin nhắn", "notification"] },
        group: "Workbench",
        keywords: ["notification", "thong bao"],
        run: () => showNotifications.current?.(),
      });
    }
    reg.register({
      id: "workbench:session",
      navigation: { label: "Tài khoản", examples: ["hồ sơ cá nhân", "profile"] },
      title: isManaged ? "Tài khoản của tôi" : "Phiên xác thực (Bearer JWT)",
      subtitle: isManaged
        ? "Thông tin tài khoản và không gian làm việc"
        : "Đăng nhập hoặc thay đổi token để dùng Document Engine",
      group: "Workbench",
      keywords: ["auth", "jwt", "token", "login", "session", "dang nhap"],
      run: openSession,
    });
    if (onOpenApps)
      reg.register({
        id: "application:apps",
        title: "Ứng dụng của tôi",
        group: "Điều hướng",
        keywords: ["apps", "launcher", "thư viện", "ung dung"],
        run: onOpenApps,
      });
    reg.register({
      id: "workbench:reset-layout",
      title: "Đặt lại bố cục Workbench",
      subtitle: "Xóa trạng thái tab đã lưu và quay về bố cục mặc định",
      group: "Workbench",
      keywords: ["reset", "layout", "bo cuc", "mac dinh"],
      run: resetLayout,
    });
    // Framework pages do not mount a dock. Replay only actual workspace commands once it is ready.
    if (storefront && onChangePage) {
      for (const command of reg.list()) {
        if (command.id.startsWith('app:') || command.id.startsWith('application:') ||
            command.id.startsWith('nav:') || ['workbench:session', 'workbench:notifications-jobs'].includes(command.id)) continue;
        reg.register({ ...command, run: () => {
          pendingDockCommand.current = command.id;
          setMobileNavOpen(false);
          onChangePage(false);
        } });
      }
    }
    return reg;
  }, [
    apps,
    doctypes,
    extensions,
    openDocType,
    openOverview,
    openPanel,
    resetLayout,
    isManaged,
    openSession,
    workspaces, showWorkspace, definition, ownerOf, lastDocument, initialDocType, selectBusiness, selections,
    home, scope, onWorkspace, onOpenApps, openAssistant, onChangePage, storefront, frameworkPage, canUseStudio, services,
    serviceId, productTitle, hosted.local, serviceMenu, sendService, checkingServices, erp.available,frameworkApps,frameworkDocs,companyErp,moduleSettings,
  ]);

  useEffect(() => {
    if (!active || scope) pendingDockCommand.current = undefined;
    const id = pendingDockCommand.current;
    if (!id || storefront || !dockReady) return;
    pendingDockCommand.current = undefined;
    commands.execute(id);
  }, [active, scope, storefront, dockReady, commands]);

  useEffect(() => {
    if (!active || (erp.active && !erp.ready)) return;
    const openDataOperations = () => commands.execute("workbench:data-operations");
    window.addEventListener("ovf:open-data-operations", openDataOperations);
    return () => window.removeEventListener("ovf:open-data-operations", openDataOperations);
  }, [active, commands, erp.active,erp.ready]);

  // Keep page <title> synchronized with active tab
  useEffect(() => {
    if (!active) return;
    const productName = (erp.active?'OpenViệt ERP':displayBrand(brandName)) + (productHome ? ' · ' + brandSubtitle : '');
    if (storefront) { document.title = (storeTitle || "Trang chủ") + " | " + productName; return; }
    if(productTitle){document.title=displayBrand(productTitle)+' | '+productName;return;}
    if (definition && activePanelId?.startsWith('domain:')) {
      const panel = definition.panels?.find(item => panelKey(definition.id, item.id) === activePanelId);
      document.title = (panel?.title ?? definition.title) + " | " + productName;
      return;
    }
    if (!activePanelId || activePanelId === "overview") {
      const overview = home && dockReady?.getPanel("overview");
      if (overview) {
        const syncTitle = () => { document.title = (overview.title || "Việc của tôi") + " | " + productName; };
        syncTitle();
        const subscription = overview.api.onDidTitleChange(syncTitle);
        return () => subscription.dispose();
      }
      document.title = (scope ? metadata.getApps().find(item => item.id === scope)?.label ?? "Nghiệp vụ" : "Trang chủ") + " | " + productName;
      return;
    }
    if (activePanelId === "cloud") { document.title = "OpenViệt Cloud | " + productName; return; }
    if (activePanelId === "assistant") { document.title = "OpenViệt AI | " + productName; return; }
    if (activePanelId === "outbox") {
      document.title = `Outbox Events | ${productName}`;
      return;
    }
    if (activePanelId === "doctype-builder") {
      document.title = `DocType Builder | ${productName}`;
      return;
    }
    if (activePanelId === "permissions") {
      document.title = `Phân quyền RBAC | ${productName}`;
      return;
    }
    if (activePanelId === "data-operations") {
      document.title = "Tác vụ dữ liệu | " + productName;
      return;
    }
    if (activePanelId === "reports") {
      document.title = `Báo cáo & Dashboard | ${productName}`;
      return;
    }
    if (activePanelId === "workflow-designer") {
      document.title = `Workflow Designer | ${productName}`;
      return;
    }
    if (activePanelId === "notifications-jobs") {
      document.title = `Thông báo & Jobs | ${productName}`;
      return;
    }
    if (activePanelId === "plugins") {
      document.title = `Plugin Manager | ${productName}`;
      return;
    }
    if (activePanelId === "platform-admin") {
      document.title = `Quản trị nền tảng | ${productName}`;
      return;
    }
    const ext = extensions.find((e) => e.id === activePanelId);
    if (ext) {
      document.title = `${ext.title} | ${productName}`;
      return;
    }
    const parts = activePanelId.split(":");
    if (parts[0] === "doctype" && parts.length === 3) {
      const found = metadata.getDocType(parts[1], parts[2]);
      document.title = `${found?.label ?? parts[2]} | ${productName}`;
    }
  }, [active, activePanelId, brandName, brandSubtitle, productHome, extensions, metadata, scope, definition, home, dockReady, storefront, storeTitle,productTitle]);

  const entrySelectionRef = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (!initialAppId || definition || (scope && !initialDocType)) {
      entrySelectionRef.current = undefined;
      return;
    }
    const selection = JSON.stringify([initialAppId, initialDocType, initialRecordId]);
    if (
      !active ||
      !dockReady ||
      loading ||
      entrySelectionRef.current === selection
    )
      return;
    const app = apps.find((item) => item.id === initialAppId);
    if (!app) return;
    const target = initialDocType
      ? metadata.getDocType(app.id, initialDocType)
      : metadata.getDocTypesByApp(app.id).find((doc) => !doc.is_child);
    if (initialDocType && (!target || target.is_child)) return;
    entrySelectionRef.current = selection;
    if (!scope) setSidebarQuery(app.label);
    if (initialDocType && initialRecordId && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(initialRecordId)) {
      openDocument(app.id, initialDocType, initialRecordId);
      return;
    }
    if (target) openDocType(target);
  }, [active, scope, definition, initialAppId, initialDocType, initialRecordId, dockReady, loading, apps, metadata, openDocType, openDocument]);

  const filteredApps = useMemo(() => {
    const needle = normalizeSearchText(sidebarQuery);
    if(companyErp && !workspaces.length)return [];
    return apps.filter(app => !scope || !!definition || scope === app.id)
      .map((app) => {
        const docs = metadata
          .getDocTypesByApp(app.id)
          .filter((doc) => !doc.is_child)
          .filter((doc) => {
            if (!needle) return true;
            const hay = normalizeSearchText(
              `${app.label} ${app.id} ${doc.label} ${doc.name}`,
            );
            return hay.includes(needle);
          });
        return { app, docs };
      })
      .map(entry => workspaces.length && mode === 'business'
        ? { ...entry, docs: entry.docs.filter(doc => ownerOf(doc.app, doc.name) === definition) } : entry)
      .filter(entry => entry.docs.length > 0 || (!needle && !workspaces.length));
  }, [scope, definition, ownerOf, workspaces, mode, apps, metadata, sidebarQuery,companyErp]);

  const workspaceTitle = erp.active ? 'ERP' : scope ? metadata.getApps().find(app => app.id === scope)?.label : undefined;
  const contextValue = useMemo(
    () => ({
      queryMap: (!fileTool || hosted.online) && serviceId==="openviet_gis"?hosted.queryMap:undefined,
      moduleSettings,documentScope:companyErp ? "erp/"+company : undefined,
      workspaceApp: scope, workspace: definition, workspaces, workspaceActive: active, organizationName, displayName,
      metadata,
      commands,
      health,
      activePanelId,
      authToken,
      principal,
      authError,
      permissions:erp.active ? erp.permissions : permissions,
      extensions,
      overviewTitle,
      overviewSubtitle,
      studioMode: mode === "studio",
      realtimeConnected,
      lastRealtimeEvent,
      openDocument,
      openPalette: () => setPaletteOpen(true),
      openSessionDialog: openSession,
      refreshCustomDocTypes,
      refreshPermissions,
    }),
    [
      active, definition, scope, workspaces, organizationName, displayName, serviceId, fileTool, hosted.online, hosted.queryMap,erp.active,erp.permissions,erp.company,companyErp,company,moduleSettings,
      metadata,
      commands,
      health,
      activePanelId,
      authToken,
      principal,
      authError,
      permissions,
      extensions,
      overviewTitle,
      overviewSubtitle,
      mode,
      realtimeConnected,
      lastRealtimeEvent,
      refreshCustomDocTypes,
      refreshPermissions,
      openDocument,
      openSession,
    ],
  );

  const content = (
      <WorkbenchFrame storeCompany={storeCompany} erp={erp} modules={modules} companyErp={companyErp} baseMetadata={frameworkMetadata} basePermissions={permissions}
        toolbar={ProductTools && principal && !(companyErp && definition?.id==='accounting') ? <ProductTools/> : undefined}
        showNotifications={showNotifications}
        assistantRail={sharedAssistant ? assistantRail : undefined}
        frame={frame} active={active} home={home} mode={mode} storePaused={storePaused} frameworkPage={frameworkPage}
        hosted={isManaged ? hosted : undefined} resetDisabled={!!serviceId && !serviceMenu.reset}
        brandName={brandName} brandSubtitle={scope ? productTitle || workspaceTitle || scope : brandSubtitle}
        sessionLabel={principal ? principal.user_id + " (" + principal.roles[0] + ")"
          : health?.documents_enabled ? "Đăng nhập" : "Phiên làm việc"}
        authenticated={Boolean(principal)} onOpenApps={onOpenApps} onOpenOrganization={onOpenOrganization}
        canUseStudio={canUseStudio && !inBusiness} services={erp.available?services.filter(row=>row.app_id!=='openviet_erp'):services}
        filteredApps={serviceId ? [] : filteredApps} loading={loading} bootError={bootError}
        online={health?.status === "ok"}
        status={bootError ? "Mất kết nối" : loading ? "Đang kết nối" : health?.status === "ok" ? "Đã kết nối" : "Chưa sẵn sàng"}
        summary={!home && (definition ? definition.title : <>
          {!scope && (!isManaged && productHome ? workspaces.length : apps.length) + " ứng dụng · "}
          {doctypes.filter(doc => !doc.is_child && (!scope || doc.app === scope)).length} danh mục
        </>)}
        detail={<>
          {mode === "studio" && health ? "Engine: " + health.storage_backend + " · " : ""}
          {realtimeConnected ? "Đồng bộ trực tiếp" : principal ? "Đã đăng nhập" : "Chưa đăng nhập"}
        </>}
        aiScope={currentApiBase + '/' + layoutUserId}
        dock={{ businessDocuments, user: layoutUserId + (storageKey ? "/"+storageKey : ""), surface, components: panelComponents, onFocus: focusDock }}
      >
        {!isManaged && (
          <SessionDialog
            open={sessionOpen}
            onClose={() => setSessionOpen(false)}
            documentsEnabled={Boolean(health?.documents_enabled)}
            storageBackend={health?.storage_backend ?? "disabled"}
            authConfig={authConfig}
            apiBaseUrl={currentApiBase}
            currentToken={authToken}
            principal={principal}
            authError={authError}
            onApplyToken={applyToken}
            onClearToken={clearToken}
            onStartOidcLogin={() => {
              if (!authConfig) return;
              if (embedded) {
                if (popup.current) return;
                const controller = popup.current = new AbortController();
                void loginInWorkspace(authConfig, controller.signal).then(session => {
                  if (controller.signal.aborted) return;
                  applyToken(session.token);
                  setSessionOpen(false);
                }).catch(error => setAuthError(String(error))).finally(() => { popup.current = null; });
                return;
              }
              void startOidcPkceLogin(authConfig).catch((err) =>
                setAuthError(String(err)),
              );
            }}
            onChangeApiBaseUrl={(nextUrl) => {
              const normalized = setApiBaseUrl(nextUrl);
              setCurrentApiBase(normalized);
              setBootError("");
              setLoading(true);
            }}
          />
        )}
      </WorkbenchFrame>
  );
  return (
    <WorkbenchContext.Provider value={contextValue}>
      <HomeProvider storefront={storefront} changePage={onChangePage} chooseLayout={chooseLayout} enabled={home} active={active} dock={dockReady}>
        {ProductBoundary && principal && authToken ?
          <ProductBoundary key={layoutUserId} onScope={changeStorage}>{content}</ProductBoundary> : content}
      </HomeProvider>
    </WorkbenchContext.Provider>
  );
}
