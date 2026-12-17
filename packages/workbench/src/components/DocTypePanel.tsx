import {useDocumentFetch} from '../WorkbenchContext';
import {detailOf, panelEvents, showDetail} from './doctype/recordDetail';
import {moneyCurrency,previewFormula} from '../money';
import {DocumentDialog} from './doctype/DocumentOverlays';
import { OpenPanels, recordNumbers } from './doctype/OpenPanels';
import {canCreate,widget,stateNames} from './doctype/presentation';
import {IconInfoCircle,IconClose,IconLeft,IconUpload,IconHistory,IconSave,IconPrinter,IconCopy,IconDelete,IconRefresh} from '@arco-design/web-react/icon';
import './doctype/documents.css';
import { principalHasRole } from "../roles";
import React, {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";
import { Alert, Button, Spin, Tabs, Tag, Tooltip } from "@arco-design/web-react";
import type { IDockviewPanelProps } from "dockview-react";
import { useWorkbench } from "../WorkbenchContext";
import type {
  AuditEntry,
  AvailableAction,
  DocumentRecord,
  ListResult,
  RegisteredDocType,
  ValidationError,
  ValidationResponse,
} from "../types";
import { SelectionProvider, DialogTableSlot } from "./TableAssistant";
import { ChildTableEditor } from "./ChildTableEditor";
import { AttachmentsSection } from "./AttachmentsSection";
import { DataImportPanel } from "./DataImportPanel";
import { DocumentActivityPanel } from "./DocumentActivityPanel";
import { FormLayoutEditor, formLayoutUrl, type FormLayout } from "./FormLayoutEditor";
import { responseJson } from "../dataQuery";
import { DocumentPrintPreview } from "./DocumentPrintPreview";
import { ScalarFieldControl } from "./ScalarFieldControl";
import {resolveField, conditionsMatch, fieldPayload, fieldInputValue } from "../fieldValues";
import {
  DocTypeAuditView,
  DocTypeSchemaView,
} from "./doctype/DocTypeAuditAndSchemaTabs";
import { DraftTrash } from "./doctype/DraftTrash";
import { draftKey as makeDraftKey } from "../draftKey";
import { DocTypeListTab } from "./doctype/DocTypeListTab";
import { queryParams, readListQuery, type ListQuery } from "../dataQuery";
import {
  buildInitialValues,
  buildSampleValues,
  computeFieldPermissions,
  groupFieldsBySection,
  newIdempotencyKey,
  recordToFormValues,
  statusTagColor,
  toPayload,
  type FormFieldValue,
  type FormValues,
} from "./doctype/formHelpers";

type UnconfirmedSave = {kind:'create';target:string;body:string} | {kind:'update'};
type DraftSnapshot={
  activeRecord:DocumentRecord|null;
  copySource:(DocumentRecord&{operation:'copy'|'amend'})|null;
  values:FormValues;
  idempotencyKey:string;
  unconfirmed?:UnconfirmedSave;
};
// Dock instances belong to a single signed-in workspace. Never serialize drafts.
const pending=new WeakMap<object, Map<string,DraftSnapshot>>();
export function hasDocumentDrafts(dock:object){return !!pending.get(dock)?.size;}
// Compact navigation reads the exact same permitted panes as the desktop strip.
function DocumentSections({children,tools,label,...props}:React.ComponentProps<typeof Tabs> & {tools:React.ReactNode;label:string}) {
  const {businessDocuments}=useWorkbench();
  if (businessDocuments) {
    // Keep the same permissions as Studio, without exposing its tab strip.
    let content: React.ReactNode;
    React.Children.forEach(children,child=>{
      if (React.isValidElement<{children: React.ReactNode}>(child) && child.key===props.activeTab)
        content=child.props.children;
    });
    return <>{tools}{content}</>;
  }
  const choices:React.ReactNode[]=[];
  React.Children.forEach(children,child=>{
    if(React.isValidElement<{title:React.ReactNode}>(child)&&child.key!=null)
      choices.push(<option key={child.key} value={child.key}>{child.key==='list'?label+' · ':''}{child.props.title}</option>);
  });
  return <Tabs {...props} extra={<div className="doc-tools">
    <select className="doc-section-select" aria-label="Chuyển mục" value={props.activeTab}
      onChange={event=>props.onChange?.(event.target.value)}>{choices}</select>
    {tools}
  </div>}>{children}</Tabs>;
}

export interface DocTypePanelParams {
  app: string;
  name: string;
  recordId?: string;
  newRecord?: boolean;
  detailFor?: string;
}

// Contextual drafts must never replace an unrelated draft of the same DocType.
type CreationSource={
  key:string;
  title:string;
  values:Record<string,string>;
  locked?:string[];
  idempotencyKey?:string;
  validate?:(data:Record<string,unknown>,signal:AbortSignal,retryKey?:string)=>Promise<void>;
};
type OpenCreation=(doc:RegisteredDocType,refresh?:(saved:DocumentRecord)=>void,source?:CreationSource)=>void;
const CreationContext=React.createContext<OpenCreation|null>(null);
export const useDocumentCreation=()=>React.useContext(CreationContext);

type Creation={
  source?:CreationSource;
  drafts:Map<string,DraftSnapshot>;
  close:(message?:string)=>void;
  saved:(record:DocumentRecord)=>void;
};

// A single modal serves the overview, work queue and business lists. Its state is
// separate from any open document, including an edited record of the same type.
export function DocumentCreationProvider({children}:React.PropsWithChildren){
  const {principal,permissions,health,authToken,workspaceApp,workspaceActive,documentScope}=useWorkbench();
  const identity=JSON.stringify([principal?.tenant_id,principal?.user_id,documentScope]);
  const drafts=useMemo(()=>new Map<string,DraftSnapshot>(),[identity]);
  const [request,setRequest]=useState<{doc:RegisteredDocType;refresh?:(saved:DocumentRecord)=>void;source?:CreationSource;identity:string;scope?:string}>();
  const [notice,setNotice]=useState('');
  const open=useCallback<OpenCreation>((doc,refresh,source)=>{
    if(!health?.documents_enabled||!authToken||!canCreate(doc,principal,permissions))return;
    setNotice('');
    setRequest({doc,refresh,source,identity,scope:workspaceApp});
  },[identity,workspaceApp,health?.documents_enabled,authToken,principal,permissions]);
  const close=(message='')=>{setRequest(undefined);setNotice(message);};
  useEffect(()=>{
    if(!notice)return;
    const timer=setTimeout(()=>setNotice(''),3400);
    return ()=>clearTimeout(timer);
  },[notice]);
  useEffect(()=>{
    const warn=(e:BeforeUnloadEvent)=>{if(drafts.size){e.preventDefault();e.returnValue=true;}};
    window.addEventListener('beforeunload',warn);
    return ()=>window.removeEventListener('beforeunload',warn);
  },[drafts]);
  const visible=request&&request.identity===identity&&request.scope===workspaceApp&&workspaceActive!==false
    &&!!authToken&&health?.documents_enabled&&canCreate(request.doc,principal,permissions);
  useEffect(()=>{if(request&&!visible)setRequest(undefined);},[request,visible]);
  return <CreationContext.Provider value={open}>
    {children}
    {request&&visible&&<SelectionProvider><DocumentContent params={{app:request.doc.app,name:request.doc.name,newRecord:true}}
      creation={{drafts,source:request.source,close,saved:record=>{
        close('Đã tạo chứng từ mới'+(record.doc_no?' · '+record.doc_no:''));
        request.refresh?.(record);
      }}}/></SelectionProvider>}
    {notice&&<div className="doc-created" role="status">{notice}</div>}
  </CreationContext.Provider>;
}

type PanelProps=IDockviewPanelProps<DocTypePanelParams>;
export function DocTypePanel(props:PanelProps){
  const {principal,documentScope}=useWorkbench();
  return <DocumentContent key={JSON.stringify([principal?.tenant_id,principal?.user_id,documentScope])} {...props}/>;
}
type ContentProps=(PanelProps & {creation?:never}) | {
  creation:Creation;params:DocTypePanelParams;api?:never;containerApi?:never;
};
function DocumentContent(props:ContentProps) {
  const documentFetch = useDocumentFetch();
  const creation=props.creation;
  const source=creation?.source;
  const validation=useRef<AbortController|null>(null);
  useEffect(()=>()=>validation.current?.abort(),[]);
  const openCreation=useDocumentCreation();
  const { app, name, recordId } = props.params;
  const {
    workspace,
    metadata,
    health,
    authToken,
    principal,
    permissions,
    lastRealtimeEvent,
    openSessionDialog,
    documentScope,workspaceApp,workspaceActive=true,studioMode,businessDocuments,
  } = useWorkbench();
  const compactApp = !!businessDocuments && !creation;
  const detailFor = props.params.detailFor;
  const [previewId,setPreviewId] = useState<string>();
  const [,notifyDraft] = React.useReducer((n:number)=>n+1,0);
  const RecordActions = workspace?.recordActions;
  const baseId = useId();
  const errorSummaryRef = useRef<HTMLDivElement | null>(null);
  const editorRef=useRef<HTMLFormElement>(null);
  const draftKey=makeDraftKey(principal?.tenant_id,principal?.user_id,documentScope,app,name,props.api?.id,source?.key);
  const drafts=useMemo(()=>{
    if(creation)return creation.drafts;
    let current=pending.get(props.containerApi);
    if(!current){current=new Map();pending.set(props.containerApi,current);}
    return current;
  },[props.containerApi,creation?.drafts]);
  const [restored]=useState(()=>drafts.get(draftKey));
  const loadedRecordRef = useRef(restored&&recordId?app+":"+name+":"+recordId+":"+authToken:"");

  const canUseDocs = Boolean(
    health?.documents_enabled && authToken && principal,
  );

  const cached = metadata.getDocType(app, name);
  const [doc, setDoc] = useState<RegisteredDocType | undefined>(cached);
  const [loading, setLoading] = useState(!cached);
  const [loadError, setLoadError] = useState("");

  const [activeTab, setActiveTab] = useState<string>(
    restored || recordId || props.params.newRecord ? "form" : canUseDocs ? "list" : "form",
  );
  useEffect(() => {
    if (!studioMode && activeTab === "schema")
      setActiveTab(canUseDocs ? "list" : "form");
  }, [studioMode, activeTab, canUseDocs]);

  // List view state
  const listPreferenceKey =
    "ovf:list:v2:" + (documentScope ? encodeURIComponent(documentScope)+":" : "") +
    (principal?.tenant_id ?? "anonymous") +
    ":" +
    (principal?.user_id ?? "") +
    ":" +
    app +
    ":" +
    name;
  const [listQuery, setListQuery] = useState<ListQuery>(() =>
    readListQuery(listPreferenceKey),
  );
  const listRequestRef = useRef(0);
  const listController = useRef<AbortController | null>(null);
  useEffect(() => () => {
    listRequestRef.current++;
    listController.current?.abort();
  }, [app, name, authToken]);
  const [loadedPreferenceKey, setLoadedPreferenceKey] =
    useState(listPreferenceKey);
  useEffect(() => {
    if (loadedPreferenceKey !== listPreferenceKey) {
      setListQuery(readListQuery(listPreferenceKey));
      setLoadedPreferenceKey(listPreferenceKey);
    }
  }, [listPreferenceKey, loadedPreferenceKey]);
  useEffect(() => {
    if (detailFor || creation || loadedPreferenceKey !== listPreferenceKey) return;
    try {
      localStorage.setItem(listPreferenceKey, JSON.stringify(listQuery));
    } catch {
      /* Storage is optional. */
    }
  }, [listPreferenceKey, loadedPreferenceKey, listQuery, creation, detailFor]);
  const [listLoading, setListLoading] = useState(false);
  const [listError, setListError] = useState("");
  const [listResult, setListResult] = useState<ListResult | null>(null);

  // Selected document & form state
  const [activeRecord, setActiveRecord] = useState<DocumentRecord | null>(restored?.activeRecord??null);
  const [copySource, setCopySource] = useState<(DocumentRecord & { operation: "copy" | "amend" }) | null>(restored?.copySource??null);
  const [printOpen, setPrintOpen] = useState(false);
  const [idempotencyKey, setIdempotencyKey] = useState<string>(() =>
    restored?.idempotencyKey??source?.idempotencyKey??newIdempotencyKey(),
  );
  const [values, setValues] = useState<FormValues>(() =>
    restored?.values??{...(cached ? buildInitialValues(cached) : {}),...source?.values},
  );
  const [unconfirmed,setUnconfirmed]=useState<UnconfirmedSave|undefined>(restored?.unconfirmed);
  const writing=useRef(false);
  const [busy, setBusy] = useState(false);
  const [formLayout, setFormLayout] = useState<FormLayout | null>(null);
  const [formLayoutError, setFormLayoutError] = useState("");
  const [validationErrors, setValidationErrors] = useState<ValidationError[]>(
    [],
  );
  const [feedback, setFeedback] = useState<{
    type: "success" | "error";
    title: string;
    text: string;
  } | null>(null);
  const [lastPayload, setLastPayload] = useState<Record<
    string,
    unknown
  > | null>(null);

  // Audit trail & workflow actions state
  const [audits, setAudits] = useState<AuditEntry[]>([]);
  const [auditLoading, setAuditLoading] = useState(false);
  const [auditError, setAuditError] = useState("");
  const [availableActions, setAvailableActions] = useState<AvailableAction[]>(
    [],
  );
  const [pendingCommentAction, setPendingCommentAction] =
    useState<AvailableAction | null>(null);
  const [workflowComment, setWorkflowComment] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    setLoadError("");
    if (app === "custom" && cached) {
      setDoc(cached);
      setLoading(false);
      setValues((prev) => ({ ...buildInitialValues(cached), ...prev }));
      return;
    }
    if (app === "custom" && !authToken) return;
    const path =
      app === "custom"
        ? "/api/custom-doctypes"
        : `/api/doctypes/${encodeURIComponent(app)}/${encodeURIComponent(name)}`;
    void documentFetch(path, {
      signal: controller.signal,
      ...(authToken
        ? { headers: { Authorization: "Bearer " + authToken } }
        : {}),
    })
      .then(async (res) => {
        if (!res.ok)
          throw new Error(
            `Không tải được metadata ${app}.${name} (HTTP ${res.status})`,
          );
        const body = await res.json();
        const fresh: RegisteredDocType | undefined =
          app === "custom"
            ? (body as RegisteredDocType[]).find((item) => item.name === name)
            : body;
        if (!fresh)
          throw new Error(`DocType ${app}.${name} không còn khả dụng.`);
        return fresh;
      })
      .then((fresh) => {
        if (controller.signal.aborted) return;
        setDoc(fresh);
        setValues((prev) => ({ ...buildInitialValues(fresh), ...prev }));
        setLoading(false);
      })
      .catch((error) => {
        if (!controller.signal.aborted) {
          setLoadError(String(error));
          setLoading(false);
          if (app === "custom") setDoc(undefined);
        }
      });
    return () => controller.abort();
  }, [app, name, authToken, cached]);

  useEffect(() => {
    if (!recordId || !doc || !canUseDocs) return;
    const key = app + ":" + name + ":" + recordId + ":" + authToken;
    if (loadedRecordRef.current === key) return;
    const controller = new AbortController();
    setBusy(true);
    void documentFetch(
      "/api/docs/" +
        encodeURIComponent(app) +
        "/" +
        encodeURIComponent(name) +
        "/" +
        encodeURIComponent(recordId),
      {
        signal: controller.signal,
        headers: { Authorization: "Bearer " + authToken },
      },
    )
      .then(async (res) => {
        const body = await res.json();
        if (!res.ok) throw new Error(body.message || "Không mở được bản ghi.");
        return body as DocumentRecord;
      })
      .then((record) => {
        loadedRecordRef.current = key;
        setActiveRecord(record);
        setCopySource(null);
        setValues(recordToFormValues(doc, record, metadata));
        setActiveTab("form");
        setValidationErrors([]);
      })
      .catch((e) => {
        if (!controller.signal.aborted)
          setFeedback({
            type: "error",
            title: "Không mở được bản ghi",
            text: String(e),
          });
      })
      .finally(() => {
        if (!controller.signal.aborted) setBusy(false);
      });
    return () => controller.abort();
  }, [recordId, doc, canUseDocs, app, name, authToken, metadata]);

  const authHeaders = useCallback((): Record<string, string> => {
    const h: Record<string, string> = { "Content-Type": "application/json" };
    if (authToken) {
      h.Authorization = `Bearer ${authToken}`;
    }
    return h;
  }, [authToken]);

  const fetchList = useCallback(async () => {
    if (!canUseDocs) return;
    const requestId = ++listRequestRef.current;
    listController.current?.abort();
    const controller = new AbortController();
    listController.current = controller;
    setListLoading(true);
    setListError("");
    try {
      const qs = queryParams(listQuery);
      const res = await documentFetch(
        `/api/docs/${encodeURIComponent(app)}/${encodeURIComponent(name)}?${qs.toString()}`,
        { headers: { Authorization: `Bearer ${authToken}` }, signal: controller.signal },
      );
      const body = await res.json();
      if (!res.ok) {
        throw new Error(
          body.message || `Lỗi tải danh sách (HTTP ${res.status})`,
        );
      }
      if (requestId !== listRequestRef.current) return;
      const result = body as ListResult;
      setListResult(result);
      if (result.total > 0 && listQuery.offset >= result.total)
        setListQuery((prev) => ({
          ...prev,
          offset: Math.floor((result.total - 1) / prev.limit) * prev.limit,
        }));
    } catch (err) {
      if (requestId === listRequestRef.current) setListError(String(err));
    } finally {
      if (requestId === listRequestRef.current) {
        listController.current = null;
        setListLoading(false);
      }
    }
  }, [app, name, authToken, canUseDocs, listQuery]);

  // Refresh only while the list is visible. An in-flight save can finish
  // after the user switches tabs, so use the current effect's query and tab.
  const [listRevision, setListRevision] = useState(0);
  const gridLocked = useRef(false);
  const gridRefresh = useRef(false);
  const onGridLock = useCallback((locked: boolean) => {
    gridLocked.current = locked;
    if (!locked && gridRefresh.current) {
      gridRefresh.current = false;
      setListRevision(previous => previous + 1);
    }
  }, []);
  const invalidateList = useCallback(() => {
    if (detailFor) {
      const source = props.containerApi?.getPanel(detailFor);
      if (source) panelEvents.get(source.api)?.refresh();
      return;
    }
    if (gridLocked.current) {
      gridRefresh.current = true;
      return;
    }
    listRequestRef.current++;
    listController.current?.abort();
    setListLoading(false);
    setListResult(null);
    setListRevision(previous => previous + 1);
  }, [detailFor,props.containerApi]);

  useEffect(() => {
    if (
      canUseDocs &&
      lastRealtimeEvent &&
      lastRealtimeEvent.app === app &&
      lastRealtimeEvent.doctype === name
    ) {
      invalidateList();
    }
  }, [app, name, canUseDocs, lastRealtimeEvent, invalidateList]);

  const fetchAudit = useCallback(
    async (recordId: string) => {
      if (!canUseDocs) return;
      setAuditLoading(true);
      setAuditError("");
      try {
        const res = await documentFetch(
          `/api/docs/${encodeURIComponent(app)}/${encodeURIComponent(name)}/${encodeURIComponent(recordId)}/audit`,
          { headers: { Authorization: `Bearer ${authToken}` } },
        );
        const body = await res.json();
        if (!res.ok) {
          throw new Error(
            body.message || `Không tải được lịch sử audit (HTTP ${res.status})`,
          );
        }
        setAudits(Array.isArray(body) ? body : []);
      } catch (err) {
        setAuditError(String(err));
      } finally {
        setAuditLoading(false);
      }
    },
    [app, name, authToken, canUseDocs],
  );

  const fetchAvailableActions = useCallback(
    async (recordId: string) => {
      if (!canUseDocs || !doc?.workflow) {
        setAvailableActions([]);
        return;
      }
      try {
        const res = await documentFetch(
          `/api/docs/${encodeURIComponent(app)}/${encodeURIComponent(name)}/${encodeURIComponent(recordId)}/actions`,
          { headers: { Authorization: `Bearer ${authToken}` } },
        );
        if (!res.ok) {
          setAvailableActions([]);
          return;
        }
        const items = (await res.json()) as AvailableAction[];
        setAvailableActions(items);
      } catch {
        setAvailableActions([]);
      }
    },
    [app, name, authToken, canUseDocs, doc?.workflow],
  );

  useEffect(() => {
    if (canUseDocs && activeTab === "list") {
      void fetchList();
    }
  }, [canUseDocs, activeTab, fetchList, listRevision]);

  useEffect(() => {
    if (canUseDocs && activeTab === "audit" && activeRecord) {
      void fetchAudit(activeRecord.id);
    }
  }, [canUseDocs, activeTab, activeRecord, fetchAudit]);

  useEffect(() => {
    if (canUseDocs && activeRecord && doc?.workflow) {
      void fetchAvailableActions(activeRecord.id);
    } else {
      setAvailableActions([]);
    }
  }, [canUseDocs, activeRecord, doc?.workflow, fetchAvailableActions]);

  const { hiddenFields, readonlyFields } = useMemo(
    () => computeFieldPermissions(app, name, permissions, principal),
    [app, name, permissions, principal],
  );

  const [masked, setMasked] = useState<{
    record: DocumentRecord;
    identity: typeof principal;
    token: typeof authToken;
    values: Record<string, string>;
  } | null>(null);
  useEffect(() => {
    setMasked(null);
    if (!activeRecord || !canUseDocs || activeTab !== "form" ||
        !doc?.fields.some(f => f.mask_preview && hiddenFields.has(f.name))) return;
    const controller = new AbortController();
    const path = [doc.app, doc.name, activeRecord.id].map(encodeURIComponent).join("/");
    void documentFetch("/api/docs/" + path + "/masked-values", {
      headers: { Authorization: "Bearer " + authToken },
      cache: "no-store",
      signal: controller.signal,
    }).then(async response => {
      if (!response.ok) return;
      const body = await response.json();
      if (!controller.signal.aborted && body.version === activeRecord.version) {
        setMasked({ record: activeRecord, identity: principal, token: authToken, values: body.values });
      }
    }).catch(() => { /* Missing permission or an interrupted read leaves the field hidden. */ });
    return () => controller.abort();
  }, [doc, activeRecord, activeTab, canUseDocs, authToken, hiddenFields, principal]);

  const allowCustomize = canUseDocs && studioMode && principalHasRole(principal, "admin");
  useEffect(() => {
    setFormLayout(null);
    setFormLayoutError("");
  }, [app, name, authToken]);
  useEffect(() => {
    if (!canUseDocs || !doc?.version) return;
    const controller = new AbortController();
    void documentFetch(formLayoutUrl(app, name), { headers: { Authorization: "Bearer " + authToken }, signal: controller.signal })
      .then(responseJson<FormLayout>)
      .then(layout => { if (!controller.signal.aborted) { setFormLayout(layout); setFormLayoutError(""); } })
      .catch(error => { if (!controller.signal.aborted) { setFormLayout(null); setFormLayoutError(String(error)); } });
    return () => controller.abort();
  }, [app, name, authToken, canUseDocs, doc?.version]);

  const visibleFields = useMemo(
    () => (doc ? doc.fields.filter((f) => !hiddenFields.has(f.name)) : []),
    [doc, hiddenFields],
  );

  const conditionValues = useMemo(
    () =>
      Object.fromEntries(
        (doc?.fields ?? []).map((field) => {
          const raw = values[field.name];
          if (typeof raw !== "string") return [field.name, raw];
          const original = activeRecord?.data[field.name];
          return [
            field.name,
            original !== undefined && raw === fieldInputValue(field, original)
              ? original
              : fieldPayload(field, raw),
          ];
        }),
      ),
    [doc, values, activeRecord],
  );
  const groups=workspace?.formGroups?.[app+'.'+name];
  const fieldOrder=useMemo(()=>groups?.flatMap(g=>g.fields)??[],[groups]);
  const position=(field:string)=>{
    const index=fieldOrder.indexOf(field);
    return formLayout?.fields[field]?.position ?? (index<0?65536:index);
  };
  const formFields = useMemo(
    () =>
      visibleFields
        .filter(
          (field) =>
            !field.visible_when?.length ||
            conditionsMatch(
              field.visible_when,
              conditionValues,
              doc?.fields ?? [],
            ),
        )
        .map((field) => ({
          ...resolveField(field,conditionValues,doc?.fields??[]),
          label: formLayout?.fields[field.name]?.label ?? field.label,
          section: formLayout?.fields[field.name]?.section ?? groups?.find(g=>g.fields.includes(field.name))?.title ?? field.section,
        })).sort((a,b) => position(a.name) - position(b.name)),
    [visibleFields, conditionValues, doc, formLayout, groups, fieldOrder],
  );
  const sections = useMemo(
    () => groupFieldsBySection(formFields),
    [formFields],
  );

  const listColumns = useMemo(() => {
    if (!doc) return [];
    return visibleFields.filter(f => widget(f).editor !== "children")
      .map(field=>({...field, label:formLayout?.fields[field.name]?.label ?? field.label}))
      .sort((a,b)=>(formLayout?.fields[a.name]?.position ?? 65536) - (formLayout?.fields[b.name]?.position ?? 65536));
  }, [doc, visibleFields,formLayout]);

  const fieldErrorMap = useMemo(() => {
    const map = new Map<string, ValidationError[]>();
    for (const err of validationErrors) {
      if (!err.field) continue;
      const list = map.get(err.field) ?? [];
      list.push(err);
      map.set(err.field, list);
    }
    return map;
  }, [validationErrors]);

  function focusFirstValidationError(errors: ValidationError[]) {
    requestAnimationFrame(() => {
      const firstField = errors.find((err) => err.field)?.field;
      const firstInput = firstField
        ? document.getElementById(`${baseId}-field-${firstField}`)
        : null;
      if (firstInput) {
        firstInput.focus();
      } else {
        errorSummaryRef.current?.focus();
      }
    });
  }

  function updateField(
    fieldName: string,
    nextValue: FormFieldValue,
    clearPath?: string,
  ) {
    if(writing.current || unconfirmed)return;
    setValues(prev => {
      const next = {...prev, [fieldName]: nextValue};
      if (nextValue !== prev[fieldName]) {
        for (const field of doc?.fields ?? []) {
          if (field.target_doctype === "@" + fieldName) next[field.name] = "";
        }
      }
      return next;
    });
    const targetPath = clearPath ?? fieldName;
    setValidationErrors((prev) =>
      prev.filter((e) => e.field !== targetPath && e.field !== fieldName),
    );
  }

  function startNewDraft() {
    if (!doc) return;
    setUnconfirmed(undefined);
    setActiveRecord(null);
    setCopySource(null);
    setIdempotencyKey(newIdempotencyKey());
    setValues(buildInitialValues(doc));
    setValidationErrors([]);
    setFeedback(null);
    setAudits([]);
    setAvailableActions([]);
    setPendingCommentAction(null);
    setWorkflowComment("");
    setActiveTab("form");
  }

  function openExistingRecord(record: DocumentRecord) {
    if (!doc||busy) return;
    if (compactApp && !creation && !recordId && !dirty && showDetail(props.containerApi,props.api,doc,record)) {
      setActiveTab('list');
      return;
    }
    if(activeRecord?.id===record.id&&dirty){setActiveTab('form');return;}
    if(!discard())return;
    setUnconfirmed(undefined);
    setActiveRecord(record);
    setCopySource(null);
    setValues(recordToFormValues(doc, record, metadata));
    setValidationErrors([]);
    setFeedback(null);
    setPendingCommentAction(null);
    setWorkflowComment("");
    setActiveTab("form");
  }

  async function handleStatelessValidate() {
    if (!doc || busy) return;
    const payload = toPayload(doc, values, metadata, hiddenFields);
    setLastPayload(payload);
    setBusy(true);
    setFeedback(null);
    setValidationErrors([]);

    try {
      const res = await documentFetch(
        `/api/doctypes/${encodeURIComponent(doc.app)}/${encodeURIComponent(doc.name)}/validate`,
        {
          method: "POST",
          headers: authHeaders(),
          body: JSON.stringify(payload),
        },
      );
      if (!res.ok && res.status !== 422) {
        throw new Error(`Lỗi máy chủ kiểm định (HTTP ${res.status})`);
      }
      const data = (await res.json()) as ValidationResponse;
      if (data.valid) {
        setFeedback({
          type: "success",
          title: "Hợp lệ theo kiểm định máy chủ",
          text: `Payload thỏa mãn toàn bộ ràng buộc của ${data.app}.${data.doctype} (v${data.version}).`,
        });
      } else {
        setValidationErrors(data.errors);
        focusFirstValidationError(data.errors);
      }
    } catch (err) {
      setFeedback({ type: "error", title: "Lỗi kiểm định", text: String(err) });
    } finally {
      setBusy(false);
    }
  }

  async function reconcileUpdate() {
    if(!doc || !activeRecord || !canUseDocs || busy || writing.current)return;
    writing.current=true;
    setBusy(true);
    setFeedback(null);
    try {
      const path=[doc.app,doc.name,activeRecord.id].map(encodeURIComponent).join('/');
      const res=await documentFetch('/api/docs/'+path,{headers:authHeaders(),cache:'no-store'});
      if(!res.ok)throw Error('Không đọc được bản trên máy chủ (HTTP '+res.status+').');
      const current:DocumentRecord=await res.json();
      if(current.id!==activeRecord.id || current.tenant_id!==activeRecord.tenant_id ||
         current.app!==doc.app || current.doctype!==doc.name || !Number.isSafeInteger(current.version) ||
         current.version<activeRecord.version)throw Error('Không xác định được phiên bản hiện tại.');
      if(current.version===activeRecord.version){
        setUnconfirmed(undefined);
        setFeedback({type:'success',title:'Máy chủ vẫn ở phiên bản '+current.version,
          text:'Nội dung đang nhập được giữ lại. Hãy kiểm tra rồi lưu lại nếu cần.'});
        return;
      }
      const next=recordToFormValues(doc,current,metadata);
      const changed=formFields.filter(field=>!hiddenFields.has(field.name) &&
        JSON.stringify(next[field.name])!==JSON.stringify(values[field.name])).map(field=>field.label);
      const summary=changed.length?'Trường khác nhau gồm '+changed.join(', ')+'.':'Các trường hiển thị trùng khớp.';
      const title='Máy chủ đã có phiên bản '+current.version;
      if(!window.confirm(title+'. '+summary+' Nạp bản này và bỏ nội dung đang nhập?')){
        setFeedback({type:'error',title,text:summary+' Vẫn giữ nội dung đang nhập.'});
        return;
      }
      setActiveRecord(current);
      setValues(next);
      setValidationErrors([]);
      setLastPayload(null);
      setUnconfirmed(undefined);
      setFeedback({type:'success',title:'Đã nạp phiên bản '+current.version,text:summary});
      invalidateList();
    } catch(err) {
      setFeedback({type:'error',title:'Chưa đối chiếu được',text:err instanceof TypeError?'Hãy kiểm tra kết nối.':String(err)});
    } finally {
      writing.current=false;
      setBusy(false);
    }
  }

  async function handleSaveDocument(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!doc || busy || writing.current || (canUseDocs && isFormLocked)) return;
    if(unconfirmed?.kind==='update'){await reconcileUpdate();return;}
    if (!canUseDocs) {
      await handleStatelessValidate();
      return;
    }

    const payload = toPayload(
      doc,
      values,
      metadata,
      hiddenFields,
      activeRecord ?? copySource,
    );
    writing.current=true;
    setLastPayload(payload);
    setBusy(true);
    setFeedback(null);
    setValidationErrors([]);

    // Keep the exact create request only in this workspace. Never replay PATCH.
    let sent:UnconfirmedSave|undefined;
    try {
      const documents = '/api/docs/'+encodeURIComponent(doc.app)+'/'+encodeURIComponent(doc.name);
      const target=activeRecord ? documents+'/'+encodeURIComponent(activeRecord.id)
        : copySource ? documents+'/'+encodeURIComponent(copySource.id)+'/'+copySource.operation : documents;
      const bodyText=JSON.stringify(activeRecord ? {expected_version:activeRecord.version,data:payload}
        : {data:payload,expected_source_version:copySource?.version});
      if(unconfirmed && (unconfirmed.target!==target || unconfirmed.body!==bodyText)){
        throw Error('Nội dung hoặc quyền đã thay đổi. Kiểm tra danh sách trước khi tạo phiếu khác.');
      }
      if(!activeRecord && source?.validate){
        const controller=new AbortController();
        validation.current?.abort();
        validation.current=controller;
        await source.validate(payload,controller.signal,unconfirmed?idempotencyKey:undefined);
        if(controller.signal.aborted)return;
      }
      sent=activeRecord ? {kind:'update'} : {kind:'create',target,body:bodyText};
      const res=await documentFetch(target,{
        method:activeRecord?'PATCH':'POST',
        headers:activeRecord?authHeaders():{...authHeaders(),'Idempotency-Key':idempotencyKey},
        body:bodyText,
      });
      if(res.status>=400 && res.status<500 && res.status!==408){
        sent=undefined;
        if(activeRecord && res.status===409)setUnconfirmed({kind:'update'});
      }
      const body = await res.json();
      if (res.status === 422 && Array.isArray(body.errors)) {
        setValidationErrors(body.errors as ValidationError[]);
        focusFirstValidationError(body.errors as ValidationError[]);
        return;
      }
      if (!res.ok) {
        throw new Error(body.message || `Lưu thất bại (HTTP ${res.status})`);
      }

      const saved = body as DocumentRecord;
      if(!saved?.id || saved.app!==doc.app || saved.doctype!==doc.name || !saved.data ||
         (activeRecord && (saved.id!==activeRecord.id || saved.tenant_id!==activeRecord.tenant_id ||
           saved.version!==activeRecord.version+1)))throw Error('Phản hồi lưu không khớp.');
      sent=undefined;
      setUnconfirmed(undefined);
      if(creation){drafts.delete(draftKey);creation.saved(saved);return;}
      setActiveRecord(saved);
      setCopySource(null);
      setValues(recordToFormValues(doc, saved, metadata));
      setIdempotencyKey(newIdempotencyKey());
      setFeedback({
        type: "success",
        title: activeRecord ? "Đã cập nhật bản nháp" : copySource?.operation === "amend" ? "Đã tạo bản sửa đổi" : copySource ? "Đã nhân bản chứng từ" : "Đã tạo chứng từ mới",
        text: [saved.doc_no,stateNames[saved.status],studioMode?saved.id:null].filter(Boolean).join(" · "),
      });
      invalidateList();
    } catch (err) {
      if(sent){setUnconfirmed(sent);return;}
      setFeedback({
        type: "error",
        title: "Không thể lưu bản ghi",
        text: String(err),
      });
    } finally {
      writing.current=false;
      setBusy(false);
    }
  }

  function deriveDraft(operation: "copy" | "amend") {
    if (!doc || !activeRecord || busy||!discard()) return;
    const source = {
      ...activeRecord, operation,
      data: Object.fromEntries(Object.entries(activeRecord.data).filter(
        ([key]) => !doc.fields.some(field => field.name === key && (field.unique || field.read_only)),
      )),
    };
    startNewDraft();
    setValues(recordToFormValues(doc, source, metadata));
    setCopySource(source);
    setFeedback({
      type: "success",
      title: operation === "amend" ? "Sửa đổi từ bản đã hủy" : "Bản nháp mới",
      text: "Điền mã riêng và kiểm tra trước khi lưu. Bản gốc được giữ nguyên.",
    });
  }

  async function deleteDraft() {
    if (!doc || !activeRecord || busy || !canUseDocs) return;
    if (!window.confirm("Xóa bản nháp " + (activeRecord.doc_no ?? activeRecord.id) + "? Lịch sử vẫn được lưu.")) return;
    setBusy(true);
    try {
      const path = [doc.app, doc.name, activeRecord.id].map(encodeURIComponent).join("/");
      const res = await documentFetch("/api/docs/" + path + "?expected_version=" + activeRecord.version, {
        method: "DELETE", headers: authHeaders(),
      });
      if (!res.ok) {
        const body = await res.json();
        throw new Error(body.message || "HTTP " + res.status);
      }
      if (detailFor) {
        drafts.delete(draftKey);
        invalidateList();
        props.api?.close();
        return;
      }
      startNewDraft();
      setActiveTab("list");
      invalidateList();
    } catch (err) {
      setFeedback({ type: "error", title: "Không thể xóa bản nháp", text: String(err) });
    } finally {
      setBusy(false);
    }
  }

  async function handleLifecycle(action: "submit" | "cancel") {
    if (!doc || !activeRecord || !canUseDocs || busy) return;
    if(dirty){setFeedback({type:"error",title:"Cần lưu trước khi tiếp tục",text:"Lưu thay đổi trên phiếu rồi thực hiện lại."});return;}
    setBusy(true);
    setFeedback(null);
    setValidationErrors([]);
    try {
      const res = await documentFetch(
        `/api/docs/${encodeURIComponent(doc.app)}/${encodeURIComponent(doc.name)}/${encodeURIComponent(activeRecord.id)}/${action}`,
        {
          method: "POST",
          headers: authHeaders(),
          body: JSON.stringify({ expected_version: activeRecord.version }),
        },
      );
      const body = await res.json();
      if (res.status === 422 && Array.isArray(body.errors)) {
        setValidationErrors(body.errors as ValidationError[]);
        focusFirstValidationError(body.errors as ValidationError[]);
        return;
      }
      if (!res.ok) {
        throw new Error(
          body.message || `Thao tác ${action} bị từ chối (HTTP ${res.status})`,
        );
      }
      const updated = body as DocumentRecord;
      setActiveRecord(updated);
      setValues(recordToFormValues(doc, updated, metadata));
      setFeedback({
        type: "success",
        title:
          action === "submit"
            ? "Đã Submit chứng từ"
            : "Đã hủy (Cancel) chứng từ",
        text: `${updated.doc_no ? `${updated.doc_no} · ` : ""}ID ${updated.id} · trạng thái ${updated.status} · v${updated.version}.`,
      });
      invalidateList();
    } catch (err) {
      setFeedback({
        type: "error",
        title: "Chuyển trạng thái thất bại",
        text: String(err),
      });
    } finally {
      setBusy(false);
    }
  }

  async function handleWorkflowAction(
    action: AvailableAction,
    commentText?: string,
  ) {
    if (!doc || !activeRecord || !canUseDocs || busy) return;
    if(dirty){setFeedback({type:"error",title:"Cần lưu trước khi tiếp tục",text:"Lưu thay đổi trên phiếu rồi thực hiện lại."});return;}
    if (action.require_comment && (!commentText || !commentText.trim())) {
      setPendingCommentAction(action);
      setWorkflowComment("");
      return;
    }
    setBusy(true);
    setFeedback(null);
    setValidationErrors([]);
    try {
      const res = await documentFetch(
        `/api/docs/${encodeURIComponent(doc.app)}/${encodeURIComponent(doc.name)}/${encodeURIComponent(activeRecord.id)}/workflow`,
        {
          method: "POST",
          headers: authHeaders(),
          body: JSON.stringify({
            expected_version: activeRecord.version,
            action: action.action,
            comment: commentText?.trim() || undefined,
          }),
        },
      );
      const body = await res.json();
      if (res.status === 422 && Array.isArray(body.errors)) {
        setValidationErrors(body.errors as ValidationError[]);
        focusFirstValidationError(body.errors as ValidationError[]);
        return;
      }
      if (!res.ok) {
        if (res.status === 409) void fetchAvailableActions(activeRecord.id);
        throw new Error(
          body.message || `Thao tác quy trình thất bại (HTTP ${res.status})`,
        );
      }
      const updated = body as DocumentRecord;
      setActiveRecord(updated);
      setValues(recordToFormValues(doc, updated, metadata));
      setPendingCommentAction(null);
      setWorkflowComment("");
      setFeedback({
        type: "success",
        title: action.action === "confirm_direct" ? "Đã xác nhận" : `Đã thực hiện: ${action.label}`,
        text: `${updated.doc_no ? `${updated.doc_no} · ` : ""}${workflowStateLabel(updated.workflow_state ?? updated.status)}${updated.required_role ? ` (cần duyệt: ${updated.required_role})` : ""} · v${updated.version}.`,
      });
      invalidateList();
      void fetchAvailableActions(updated.id);
    } catch (err) {
      setFeedback({
        type: "error",
        title: "Chuyển quy trình thất bại",
        text: String(err),
      });
    } finally {
      setBusy(false);
    }
  }

  const root=useRef<HTMLDivElement>(null);
  const pristine=useMemo(()=>doc
    ? activeRecord?recordToFormValues(doc,activeRecord,metadata):{...buildInitialValues(doc),...source?.values}
    : {},[doc,activeRecord,metadata,source]);
  const dirty=!!doc&&(!!unconfirmed||!!copySource||Object.keys(pristine).some(key=>
    JSON.stringify(pristine[key])!==JSON.stringify(values[key]??pristine[key])));
  const calculated=useMemo(()=>{
    if(activeRecord&&!dirty)return values;
    const result={...values};
    for(const rule of doc?.formulas??[]){
      const f=formFields.find(x=>x.name===rule.target);
      if(!f?.read_only || !moneyCurrency(f)|| !['multiply','add','subtract'].includes(rule.operator))continue;
      if(!formFields.some(x=>x.name===rule.left)||!formFields.some(x=>x.name===rule.right))continue;
      result[rule.target]=previewFormula(result[rule.left],result[rule.right],rule.operator);
    }
    return result;
  },[activeRecord,dirty,values,doc,formFields]);
  const createAllowed=!!doc&&canCreate(doc,principal,permissions);
  const activateForm=()=>{
    setActiveTab('form');
    requestAnimationFrame(()=>root.current?.querySelector<HTMLElement>(
      '.metadata-form :is(input,select,textarea):not([readonly]):not([disabled]):not([type=hidden])'
    )?.focus({preventScroll:true}));
  };
  const discard=()=>!dirty||window.confirm(unconfirmed?'Chưa đối chiếu với máy chủ. Bỏ nội dung trong biểu mẫu và tự kiểm tra danh sách?':'Phiếu có thay đổi chưa lưu. Bỏ các thay đổi này?');
  const createNew=()=>{
    if(busy||!createAllowed)return;
    if(doc&&compactApp&&openCreation){openCreation(doc,invalidateList);return;}
    if(!activeRecord&&dirty&&activeTab!=='form'){activateForm();return;}
    if(!discard())return;
    startNewDraft();
    activateForm();
  };
  React.useLayoutEffect(()=>{
    if(!canUseDocs||!doc||creation)return;
    const command=(e:KeyboardEvent)=>{
      if(gridLocked.current||e.defaultPrevented||e.isComposing||!props.api.isActive||!workspaceActive||
        !root.current?.getClientRects().length||root.current.closest('[hidden],[inert]')||
        document.querySelector('dialog[open],.arco-modal-wrapper:not(.arco-modal-wrapper-hide)')||
        (e.target instanceof Element&&e.target.closest('.ovf-assistant-rail,.tc-panel,[role="dialog"]')))return;
      const ctrl=e.metaKey||e.ctrlKey;
      if(ctrl&&!e.altKey&&e.key.toLowerCase()==='s'&&!e.shiftKey&&activeTab==='form'){
        e.preventDefault();
        const form=root.current.querySelector<HTMLFormElement>('form.metadata-form');
        if(!busy && form && Array.from(form.elements).some(el=>
          el instanceof HTMLButtonElement && el.type==='submit' && !el.disabled)) form.requestSubmit();
      }else if(!ctrl&&!e.shiftKey&&e.altKey&&e.code==='KeyN'&&createAllowed){
        e.preventDefault();createNew();
      }else if(ctrl&&e.shiftKey&&!e.altKey&&e.code==='KeyF'){
        e.preventDefault();
        if (detailFor) {
          const source = props.containerApi.getPanel(detailFor);
          if(source){ source.api.setActive(); panelEvents.get(source.api)?.focusSearch(); }
          return;
        }
        setActiveTab('list');
        const previous=document.activeElement;
        requestAnimationFrame(()=>{
          if(document.activeElement===previous || document.activeElement===document.body)
            root.current?.querySelector<HTMLInputElement>('.wb-grid-search')?.select();
        });
      }
    };
    window.addEventListener('keydown',command);
    return ()=>window.removeEventListener('keydown',command);
  });
  useEffect(()=>{
    if(creation)return;
    if(recordId&&activeRecord?.doc_no)recordNumbers.set(props.api,activeRecord.doc_no);
    return ()=>{recordNumbers.delete(props.api);};
  },[recordId,activeRecord?.doc_no,props.api]);
  React.useLayoutEffect(()=>{
    if(!canUseDocs)return;
    if(dirty)drafts.set(draftKey,{activeRecord,copySource,values,idempotencyKey,unconfirmed});
    else drafts.delete(draftKey);
  },[canUseDocs,dirty,drafts,draftKey,values,activeRecord,copySource,idempotencyKey,unconfirmed]);

  React.useLayoutEffect(()=>{
    if (!compactApp || creation) return;
    const dock = props.containerApi;
    const source = detailFor ? dock.getPanel(detailFor) : undefined;
    panelEvents.set(props.api, {
      refresh: invalidateList,
      writing: busy && !!activeRecord,
      focusSearch: ()=>{
        setActiveTab('list');
        requestAnimationFrame(()=>root.current?.querySelector<HTMLInputElement>('.wb-grid-search')?.select());
      },
      changed: notifyDraft,
      syncRecord: row=>{
        if (!doc || dirty || busy || activeRecord?.id!==row.id || activeRecord.version>=row.version) return;
        setActiveRecord(row);
        setValues(recordToFormValues(doc,row,metadata));
        setFeedback(null);
      },
    });
    if (source) panelEvents.get(source.api)?.changed();
    return ()=>{panelEvents.delete(props.api);};
  },[compactApp,creation,props.api,props.containerApi,detailFor,dirty,busy,activeRecord,doc,metadata,invalidateList]);
  useEffect(()=>{
    if(!compactApp || creation || detailFor) return;
    const sync=()=>setPreviewId(detailOf(props.containerApi,props.api.id)?.params?.recordId as string|undefined);
    sync();
    const sub=props.containerApi.onDidLayoutChange(sync);
    return ()=>sub.dispose();
  },[compactApp,creation,props.api,props.containerApi,detailFor]);

  if (loading) {
    return (
      <div className="panel panel-center">
        <Spin tip={`Đang tải metadata ${app}.${name}...`} />
      </div>
    );
  }

  if (!doc) {
    return (
      <div className="panel">
        <Alert
          type="error"
          content={loadError || `Không tìm thấy DocType ${app}.${name}.`}
        />
      </div>
    );
  }

  const headingId = `${baseId}-heading`;
  const initialWorkflowState = doc.workflow?.states.find(
    (s) => s.is_initial,
  )?.name;
  const rules=permissions.filter(rule=>rule.app===app&&rule.doctype===name&&principalHasRole(principal,rule.role));
  const allowed=(action:'allow_update'|'allow_submit'|'allow_cancel',record=activeRecord)=>
    principalHasRole(principal,'admin') ||
    (principalHasRole(principal,action==='allow_update'?'editor':'approver')&&
      (!rules.length||rules.some(rule=>rule[action]&&(!rule.owner_only||record?.created_by===principal?.user_id))));
  const updateAllowed=allowed('allow_update');
  const readOnly=canUseDocs&&!(activeRecord?updateAllowed:createAllowed);
  const isFormLocked = readOnly || Boolean(
    activeRecord &&
      (activeRecord.status !== "draft" ||
        (initialWorkflowState &&
          activeRecord.workflow_state !== initialWorkflowState)),
  );
  const showDocNoColumn = Boolean(doc.naming_series);
  const showWorkflowColumn = Boolean(doc.workflow);
  const workflowStateLabel = (stateName?: string) => {
    if (!stateName) return "—";
    return (
      doc.workflow?.states.find((s) => s.name === stateName)?.label ?? stateName
    );
  };

  const sideEditor = compactApp && !!detailFor && !!activeRecord;
  function resetEditor() {
    if (!doc || !discard()) return;
    setUnconfirmed(undefined);
    setValues(pristine);
    setCopySource(null);
    setValidationErrors([]);
    setFeedback(null);
    setLastPayload(null);
  }

  const editor=<>
          <div aria-live="polite" className="validation-live">
            {unconfirmed && <div role="alert">
              <strong>Chưa xác nhận kết quả lưu. </strong>
              {unconfirmed.kind==='create'
                ? 'Bấm lưu lại để kiểm tra đúng phiếu vừa gửi. Không tạo phiếu khác khi chưa đối chiếu.'
                : 'Đối chiếu với máy chủ trước khi sửa tiếp. Thao tác này chỉ đọc.'}
            </div>}
            {feedback && (
              <Alert
                type={feedback.type}
                className="panel-alert"
                title={feedback.title}
                content={feedback.text}
              />
            )}

            {validationErrors.length > 0 && (
              <div
                ref={errorSummaryRef}
                tabIndex={-1}
                role="alert"
                className="error-summary"
              >
                <strong>
                  Kiểm tra lại {validationErrors.length} mục trước khi lưu
                </strong>
                <ul>
                  {validationErrors.map((err, idx) => (
                    <li key={`${err.field ?? "root"}-${err.code}-${idx}`}>
                      {err.field?<button type="button" className="doc-jump" onClick={()=>document.getElementById(baseId+'-field-'+err.field?.split(/[.\[]/)[0])?.focus()}>{formFields.find(f=>f.name===err.field)?.label??err.field}</button>:"Phiếu"} ·{" "}
                      {err.message}{" "}
                      {studioMode&&<span className="mono-muted">({err.code})</span>}
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>

          <form
            ref={editorRef} id={baseId+'-editor'} className="metadata-form"
            aria-label={creation?'Tạo '+doc.label:undefined} aria-labelledby={creation?undefined:headingId}
            noValidate
            onSubmit={handleSaveDocument}
          >
            {masked && masked.record === activeRecord && masked.identity === principal && masked.token === authToken &&
              doc.fields.filter(f => f.mask_preview && hiddenFields.has(f.name) && masked.values[f.name]).map(f => (
                <div className="form-fieldset" key={f.name}>
                  <span>{f.label} · Đã che</span>{" "}
                  <output aria-label={f.label + " đã che"}>{masked.values[f.name]}</output>
                </div>
              ))}
            {sections.map((section) => (
              <fieldset key={section.title} className="form-fieldset"
                data-summary={groups?.some(g=>g.title===section.title&&g.summary) || undefined}>
                <legend className={sideEditor && sections.length===1 ? 'visually-hidden':'form-legend'}>{section.title}</legend>
                <div className="form-grid">
                  {section.fields.map((field) => {
                    const inputId = `${baseId}-field-${field.name}`;
                    const descId = field.description
                      ? `${inputId}-desc`
                      : undefined;
                    const errors = fieldErrorMap.get(field.name) ?? [];
                    const errorId =
                      errors.length > 0 ? `${inputId}-err` : undefined;
                    const describedBy =
                      [descId, errorId].filter(Boolean).join(" ") || undefined;
                    const hasError = errors.length > 0;
                    const value=calculated[field.name];
                    const locked =
                      busy || !!unconfirmed || isFormLocked || source?.locked?.includes(field.name) ||
                      field.read_only ||
                      readonlyFields.has(field.name) ||
                      conditionsMatch(
                        field.read_only_when,
                        conditionValues,
                        doc.fields,
                      ) ||
                      conditionsMatch(
                        field.read_only_when,
                        activeRecord?.data ?? {},
                        doc.fields,
                      );

                    if (widget(field).editor === "children") {
                      const childDoc = field.child_doctype
                        ? metadata.resolveLinkTarget(
                            doc.app,
                            field.child_doctype,
                          )
                        : undefined;
                      const rows = Array.isArray(value) ? value : [];
                      return (
                        <div
                          key={field.name}
                          className="field-group field-group-wide"
                        >
                          <div className="field-label-row">
                            <span className="field-label">
                              {field.label}
                              {field.required && (
                                <span
                                  className="required-mark"
                                  aria-hidden="true"
                                >
                                  {" "}
                                  *
                                </span>
                              )}
                            </span>
                            <span className="field-type-badge">
                              table ({field.child_doctype})
                            </span>
                          </div>
                          {field.description && (
                            <p id={descId} className="field-hint">
                              {field.description}
                            </p>
                          )}
                          {childDoc ? (
                            <ChildTableEditor
                              key={activeRecord?.id ?? "new"}
                              panel={props.api?.id??'create:'+app+':'+name}
                              baseId={baseId}
                              parentApp={doc.app}
                              field={field}
                              childDoc={childDoc}
                              attachment={{
                                app: doc.app,
                                doctype: doc.name,
                                documentId: activeRecord?.id,
                              }}
                              rows={rows}
                              locked={locked}
                              fieldErrorMap={fieldErrorMap}
                              onChange={(nextRows, clearedPath) =>
                                updateField(field.name, nextRows, clearedPath)
                              }
                            />
                          ) : (
                            <Alert
                              type="warning"
                              content={`Không tìm thấy child DocType: ${field.child_doctype}`}
                            />
                          )}
                          {hasError && (
                            <p id={errorId} className="field-error">
                              {errors.map((err) => err.message).join("; ")}
                            </p>
                          )}
                        </div>
                      );
                    }

                    if (widget(field).editor === "check") {
                      return (
                        <div
                          key={field.name}
                          className="field-group field-group-checkbox"
                        >
                          <div className="checkbox-row">
                            <input
                              id={inputId}
                              name={field.name}
                              type="checkbox"
                              checked={Boolean(value)}
                              disabled={locked}
                              aria-invalid={hasError || undefined}
                              aria-describedby={describedBy}
                              onChange={(ev) =>
                                updateField(field.name, ev.target.checked)
                              }
                            />
                            <label htmlFor={inputId} className="checkbox-label">
                              {field.label}
                              {field.required && (
                                <span
                                  className="required-mark"
                                  aria-hidden="true"
                                >
                                  {" "}
                                  *
                                </span>
                              )}
                            </label>
                          </div>
                          {field.description && (
                            <p id={descId} className="field-hint">
                              {field.description}
                            </p>
                          )}
                          {hasError && (
                            <p id={errorId} className="field-error">
                              {errors.map((err) => err.message).join("; ")}
                            </p>
                          )}
                        </div>
                      );
                    }

                    return (
                      <div
                        key={field.name}
                        className={
                          widget(field).wide || (sideEditor && ['link','attachment'].includes(widget(field).editor))
                            ? "field-group field-group-wide"
                            : "field-group"
                        }
                      >
                        <div className="field-label-row">
                          <label htmlFor={inputId} className="field-label">
                            {field.label}
                            {field.required && (
                              <span
                                className="required-mark"
                                aria-hidden="true"
                              >
                                {" "}
                                *
                              </span>
                            )}
                          </label>
                          {sideEditor && field.description && <Tooltip content={field.description}>
                            <button type="button" className="doc-field-info" aria-label={'Gợi ý '+field.label}
                              aria-describedby={descId}><IconInfoCircle/></button>
                          </Tooltip>}
                          <span className="field-type-badge">
                            {field.field_type}
                            {field.scale !== undefined
                              ? `(${field.scale})`
                              : ""}
                            {field.unique ? " · unique" : ""}
                            {field.read_only ? " · chỉ đọc" : ""}
                          </span>
                        </div>

                        {field.description && (
                          <p id={descId} className={sideEditor?'visually-hidden':'field-hint'}>
                            {field.description}
                          </p>
                        )}

                        <ScalarFieldControl
                          field={field}
                          id={inputId}
                          value={typeof value === "string" ? value : ""}
                          locked={locked}
                          hasError={hasError}
                          describedBy={describedBy}
                          parentApp={doc.app}
                          attachment={{
                            app: doc.app,
                            doctype: doc.name,
                            documentId: activeRecord?.id,
                          }}
                          onChange={(next) => updateField(field.name, next)}
                        />

                        {hasError && (
                          <p id={errorId} className="field-error">
                            {errors.map((err) => err.message).join("; ")}
                          </p>
                        )}
                      </div>
                    );
                  })}
                </div>
              </fieldset>
            ))}

            <div className="form-actions">
              {creation&&<Button htmlType="button" disabled={busy} onClick={()=>{
                if(!discard())return;
                drafts.delete(draftKey);creation.close();
              }}>Hủy</Button>}
              {canUseDocs && !isFormLocked && !sideEditor && (
                <Button icon={<IconSave/>} htmlType="submit" type="primary" title="Lưu (Ctrl + S)" loading={busy}>
                  {unconfirmed?.kind==='update'?'Đối chiếu':activeRecord ? "Cập nhật bản nháp" : "Lưu bản nháp"}
                </Button>
              )}
              {!creation && (studioMode || !canUseDocs) && (
                <Button
                  htmlType={canUseDocs ? "button" : "submit"}
                  type={canUseDocs ? "secondary" : "primary"}
                  loading={busy}
                  onClick={
                    canUseDocs
                      ? () => void handleStatelessValidate()
                      : undefined
                  }
                >
                  Kiểm định phía máy chủ
                </Button>
              )}
              {!creation && !isFormLocked && !sideEditor && (
                <>
                  {(studioMode || !canUseDocs) && (
                    <Button
                      htmlType="button"
                      disabled={busy || !!unconfirmed}
                      onClick={() => {
                        setValues(buildSampleValues(doc, metadata));
                        setValidationErrors([]);
                        setFeedback(null);
                      }}
                    >
                      Điền dữ liệu mẫu
                    </Button>
                  )}
                  <Button
                    htmlType="button" disabled={busy} icon={<IconRefresh/>}
                    onClick={resetEditor}
                  >
                    Đặt lại biểu mẫu
                  </Button>
                </>
              )}
            </div>
          </form>

  </>;
  if(creation){
    return <DocumentDialog title={source?.title??'Tạo '+doc.label} busy={busy}
      close={()=>creation.close(dirty?'Đã giữ bản nháp trong phiên này':'')}
      save={()=>editorRef.current?.requestSubmit()}>
      <div className="panel document-panel doc-create-form" data-grouped={!!groups||undefined}>
        {loadError&&<Alert type="error" content={loadError}/>}
        {editor}
      </div>
      <DialogTableSlot/>
    </DocumentDialog>;
  }

  const canImport = canUseDocs && (principalHasRole(principal,"admin") || principalHasRole(principal,"editor"));
  const canTrash = canUseDocs && principalHasRole(principal,"admin");
  const canAudit = canUseDocs && !!activeRecord && ['admin','editor','approver'].some(role=>principalHasRole(principal,role));
  const sectionLabels:Record<string,string>={
    trash:'Thùng rác',import:'Nhập CSV / XLSX',
  };
  const utility = activeTab==='trash'||activeTab==='import';
  const goBack = () => {
    if (utility) setActiveTab('list');
    else setActiveTab('form');
  };
  const detailTools = activeTab!=='list' && <header className="doc-detail-header">
    <div className="doc-detail-head">
    {activeTab!=='form' && <button type="button" className="doc-clear" onClick={goBack}
      aria-label={utility?'Về danh sách':'Về phiếu'}><IconLeft/></button>}
    <strong>{sectionLabels[activeTab]??doc.label}</strong>
    {sideEditor && <Tag size="small" color={statusTagColor(activeRecord.status)}>{stateNames[activeRecord.status]}</Tag>}
    {dirty&&<span className="doc-dirty" role="status">Chưa lưu</span>}
    {sideEditor && activeTab==='form' && dirty && !isFormLocked &&
      <button type="button" className="doc-clear" aria-label="Đặt lại biểu mẫu" title="Đặt lại biểu mẫu" disabled={busy} onClick={resetEditor}><IconRefresh/></button>}
    {sideEditor && activeTab==='form' && !isFormLocked &&
      <Button htmlType="submit" type="primary" size="small" form={baseId+'-editor'} disabled={!dirty || busy}
        title="Lưu (Ctrl + S)" icon={<IconSave/>}>{unconfirmed?.kind==='update'?'Đối chiếu':'Lưu'}</Button>}
    {!detailFor && <OpenPanels dock={props.containerApi}/>}
    {activeRecord && activeTab==='form' && <div className="doc-record-tools" role="group" aria-label="Thao tác phiếu">
        <button type="button" title="In chứng từ" aria-label="In chứng từ" onClick={()=>setPrintOpen(true)}><IconPrinter/></button>
        {createAllowed && <button type="button" title="Nhân bản thành bản nháp" aria-label="Nhân bản thành bản nháp" disabled={busy}
          onClick={()=>deriveDraft('copy')}><IconCopy/></button>}
        {createAllowed && activeRecord.status==='cancelled' && <button type="button" disabled={busy}
          onClick={()=>deriveDraft('amend')}>Sửa đổi</button>}
        {!isFormLocked && canTrash && <button type="button" className="doc-trash" title="Xóa bản nháp" aria-label="Xóa bản nháp"
          disabled={busy} onClick={()=>void deleteDraft()}><IconDelete/></button>}
    </div>}
    {!utility && <button type="button" className="doc-clear" disabled={busy} onClick={()=> {
      if(recordId && props.containerApi.panels.length>1) props.api.close();
      else setActiveTab('list');
    }} title="Đóng chi tiết" aria-label="Đóng chi tiết"><IconClose/></button>}
    </div>
  </header>;
  return (
    <div ref={root} data-unsaved={dirty||undefined} data-detail={detailFor || undefined} data-compact-app={compactApp || undefined} className="panel document-panel" data-section={activeTab} aria-labelledby={headingId}>
      <div className={studioMode?"panel-header":"visually-hidden"}>
        <div>
          <div className="panel-title-row">
            <h2 id={headingId} className="panel-h1">
              {doc.label}
            </h2>
            {studioMode && (
              <>
                <Tag color="gray" size="small">
                  {doc.app}.{doc.name} · v{doc.version}
                </Tag>
                <Tag
                  color={doc.is_submittable ? "arcoblue" : "green"}
                  size="small"
                >
                  {doc.is_submittable
                    ? "Submittable (Draft → Submitted → Cancelled)"
                    : "Standard"}
                </Tag>
                {doc.naming_series && (
                  <Tag color="purple" size="small">
                    Series: {doc.naming_series}
                  </Tag>
                )}
              </>
            )}
          </div>
          {studioMode && doc.description && (
            <p className="panel-subtitle">{doc.description}</p>
          )}
        </div>

      </div>

      {loadError && (
        <Alert type="warning" className="panel-alert" content={loadError} />
      )}

      {!canUseDocs && (
        <Alert
          type="info"
          className="panel-alert"
          content={
            health?.documents_enabled
              ? "Document Engine đã sẵn sàng trên máy chủ. Đăng nhập bằng Bearer JWT để xem danh sách và lưu dữ liệu thật."
              : "Đang chạy ở chế độ xem metadata & kiểm định (chưa cấu hình OVF_AUTH_SECRET / DATABASE_URL trên máy chủ)."
          }
          action={
            health?.documents_enabled ? (
              <Button size="mini" type="primary" onClick={openSessionDialog}>
                Đăng nhập JWT
              </Button>
            ) : undefined
          }
        />
      )}

      {printOpen && activeRecord && (
        <DocumentPrintPreview
          doc={doc}
          record={activeRecord}
          fields={visibleFields}
          onClose={() => {
            // Closing the portalled print dialog must return to its source
            // record even if Dockview activated the assistant during relayout.
            setPrintOpen(false);
            setActiveTab("form");
            props.api.setActive();
          }}
        />
      )}
      <DocumentSections label={doc.label} activeTab={activeTab} onChange={tab=>{if(!gridLocked.current)setActiveTab(tab);}} type="line" tools={compactApp?detailTools:<>
          {dirty&&<span className="doc-dirty" role="status" title="Bản nháp chỉ được giữ trong phiên này">Chưa lưu</span>}
          {workspaceApp&&!studioMode&&<OpenPanels dock={props.containerApi}/>}
          {canUseDocs&&createAllowed&&activeTab!=='list'&&<Button size="small" title="Tạo mới (Alt + N)" disabled={busy} onClick={createNew}>+ Tạo mới</Button>}
        </>}>

        {canUseDocs && !detailFor && (
          <Tabs.TabPane
            key="list"
            title={`Danh sách${listResult ? ` (${listResult.total})` : ""}`}
          >
            <DocTypeListTab
              key={listPreferenceKey}
              previewId={previewId}
              openPanels={compactApp && <OpenPanels dock={props.containerApi}/>}
              listMenu={compactApp ? close=><>
                {canImport&&<button type="button" onClick={()=>{close();setActiveTab('import');}}><IconUpload/>{sectionLabels.import}</button>}
                {canTrash&&<button type="button" onClick={()=>{close();setActiveTab('trash');}}><IconDelete/>{sectionLabels.trash}</button>}
              </> : undefined}
              readonlyFields={readonlyFields}
              canUpdateRow={row=>!busy && !doc.is_child && allowed('allow_update',row)
                && (!initialWorkflowState || row.workflow_state===initialWorkflowState)
                && !(dirty && activeRecord?.id===row.id)
                && ![...drafts.values()].some(draft=>draft.activeRecord?.id===row.id)}
              onGridLock={onGridLock}
              onGridSaved={saved=>{
                const updated = new Map(saved.map(row=>[row.id,row]));
                setListResult(prev=>prev && {...prev,items:prev.items.map(row=>updated.get(row.id)??row)});
                const detail = detailOf(props.containerApi,props.api.id);
                if (detail) {
                  const row = updated.get(detail.params?.recordId as string);
                  if (row) panelEvents.get(detail.api)?.syncRecord(row);
                }
                const current = activeRecord && updated.get(activeRecord.id);
                if (current && !dirty) {
                  setActiveRecord(current);
                  setValues(recordToFormValues(doc,current,metadata));
                }
                gridRefresh.current=true;
              }}
              baseId={baseId}
              doc={doc}
              tenantId={principal?.tenant_id}
              studioMode={studioMode}
              query={listQuery}
              onQueryChange={setListQuery}
              preferenceKey={listPreferenceKey}
              listLoading={listLoading}
              listError={listError}
              listResult={listResult}
              listColumns={listColumns}
              showDocNoColumn={showDocNoColumn}
              showWorkflowColumn={showWorkflowColumn}
              workflowStateLabel={workflowStateLabel}
              revision={listRevision}
              onRefresh={invalidateList}
              onCreateNew={createAllowed?createNew:undefined}
              onOpenRecord={openExistingRecord}
            />
          </Tabs.TabPane>
        )}

        {canTrash && !detailFor && (
          <Tabs.TabPane key="trash" title="Thùng rác">
            {activeTab === "trash" && (
              <DraftTrash
                key={listPreferenceKey}
                path={"/api/docs/" + encodeURIComponent(app) + "/" + encodeURIComponent(name)}
                token={authToken}
                onRestored={record => {
                  invalidateList();
                  openExistingRecord(record);
                }}
              />
            )}
          </Tabs.TabPane>
        )}

        {(!canUseDocs || activeRecord || recordId || props.params.newRecord || copySource || (!workspaceApp && createAllowed) || studioMode) && <Tabs.TabPane
          key="form"
          title={
            activeRecord
              ? `${activeRecord.doc_no ?? "Bản ghi"} · v${activeRecord.version}`
              : studioMode
                ? "Biểu mẫu & Kiểm định"
                : "Biểu mẫu"
          }
        >
          {activeRecord && (!sideEditor || RecordActions || activeRecord.doc_no || activeRecord.workflow_state ||
            activeRecord.required_role || doc.workflow || doc.is_submittable) && (
            <div className="record-banner">
              {RecordActions && <RecordActions key={activeRecord.id + ':' + activeRecord.version} record={activeRecord} />}
              {!compactApp && <><Button icon={<IconPrinter/>} size="small" onClick={() => setPrintOpen(true)}>
                In chứng từ
              </Button>
              {createAllowed&&<Button size="small" icon={<IconCopy/>} aria-label="Nhân bản thành bản nháp" disabled={busy} onClick={() => deriveDraft("copy")}>
                Nhân bản
              </Button>}
              {createAllowed && activeRecord.status === "cancelled" && (
                <Button size="small" disabled={busy} onClick={() => deriveDraft("amend")}>
                  Tạo bản sửa đổi
                </Button>
              )}
              {!isFormLocked && principalHasRole(principal, "admin") && (
                <Button className="doc-remove" type="text" size="small" icon={<IconDelete/>} status="danger" aria-label="Xóa bản nháp" title="Xóa bản nháp" disabled={busy} onClick={() => void deleteDraft()}/>
              )}
              </>}
              <div className="record-banner-meta">
                {activeRecord.doc_no && (
                  <Tag color="purple">
                    <strong>{activeRecord.doc_no}</strong>
                  </Tag>
                )}
                {!sideEditor && <Tag color={statusTagColor(activeRecord.status)}>
                  {stateNames[activeRecord.status]}
                </Tag>}
                {activeRecord.workflow_state && (
                  <Tag color="arcoblue">
                    Quy trình: {workflowStateLabel(activeRecord.workflow_state)}
                  </Tag>
                )}
                {activeRecord.approval_chain && <Tag title={'Quy trình v'+activeRecord.approval_chain.version}>
                  {activeRecord.workflow_state==='pending_approval'?'Chờ duyệt cấp '+(activeRecord.approval_chain.completed+1):'Đã duyệt '+activeRecord.approval_chain.completed}/{activeRecord.approval_chain.reviewers.length}
                </Tag>}
                {activeRecord.required_role && (
                  <Tag color="gold">
                    Cấp duyệt: {activeRecord.required_role}
                    {activeRecord.workflow_rule_version
                      ? ` (rule v${activeRecord.workflow_rule_version})`
                      : ""}
                  </Tag>
                )}
                {studioMode && <code>{activeRecord.id}</code>}
                {studioMode&&<span className="mono-muted">v{activeRecord.version} · {activeRecord.updated_by}</span>}
              </div>
              <div className="panel-actions">
                {doc.workflow ? (
                  availableActions.map((act) => (
                    <Button
                      key={act.action}
                      size="small"
                      type={
                        act.target_doc_status === "submitted"
                          ? "primary"
                          : "secondary"
                      }
                      status={
                        act.target_doc_status === "cancelled" ||
                        act.action === "reject"
                          ? "danger"
                          : act.target_doc_status === "submitted"
                            ? "success"
                            : undefined
                      }
                      loading={busy}
                      onClick={() => void handleWorkflowAction(act)}
                    >
                      {act.label}
                    </Button>
                  ))
                ) : (
                  <>
                    {doc.is_submittable && allowed('allow_submit') && activeRecord.status === "draft" && (
                      <Button
                        size="small"
                        type="primary"
                        status="success"
                        loading={busy}
                        onClick={() => void handleLifecycle("submit")}
                      >
                        Submit chứng từ
                      </Button>
                    )}
                    {doc.is_submittable && allowed('allow_cancel') &&
                      activeRecord.status === "submitted" && (
                        <Button
                          size="small"
                          status="danger"
                          loading={busy}
                          onClick={() => void handleLifecycle("cancel")}
                        >
                          Hủy (Cancel)
                        </Button>
                      )}
                  </>
                )}

              </div>
              {pendingCommentAction && (
                <div className="workflow-comment-bar">
                  <label
                    htmlFor={`${baseId}-wf-comment`}
                    className="field-label"
                  >
                    Ghi chú bắt buộc cho &ldquo;{pendingCommentAction.label}
                    &rdquo;:
                  </label>
                  <input
                    id={`${baseId}-wf-comment`}
                    type="text"
                    className="control control-inline workflow-comment-input"
                    value={workflowComment}
                    onChange={(ev) => setWorkflowComment(ev.target.value)}
                    placeholder="Nhập lý do / ý kiến xử lý..."
                  />
                  <Button
                    size="small"
                    type="primary"
                    loading={busy}
                    onClick={() =>
                      void handleWorkflowAction(
                        pendingCommentAction,
                        workflowComment,
                      )
                    }
                  >
                    Xác nhận {pendingCommentAction.label}
                  </Button>
                  <Button
                    size="small"
                    onClick={() => {
                      setPendingCommentAction(null);
                      setWorkflowComment("");
                    }}
                  >
                    Đóng
                  </Button>
                </div>
              )}
            </div>
          )}

          {isFormLocked && (
            <Alert
              type="warning"
              className="panel-alert"
              content={readOnly?"Bạn có quyền xem. Liên hệ quản trị viên nếu cần chỉnh sửa.":"Phiếu đang chờ duyệt, đã duyệt hoặc đã hủy nên không thể sửa trực tiếp."}
            />
          )}

          {compactApp && activeRecord && canUseDocs ?
            <DocumentActivityPanel key={activeRecord.id} owner={activeRecord.created_by}
              app={doc.app} doctype={doc.name} id={activeRecord.id} version={activeRecord.version}
              form={editor}
              history={canAudit && <details className="doc-version-log" key={activeRecord.version}
                onToggle={event=>{if(event.currentTarget.open)void fetchAudit(activeRecord.id);}}>
                <summary><IconHistory/>Lịch sử thay đổi</summary>
                {auditLoading ? <Spin/> : auditError ? <Alert type="error" content={auditError}/> :
                  audits.map(entry=><details key={entry.version}>
                    <summary>v{entry.version} · {new Date(entry.created_at).toLocaleString('vi-VN')}</summary>
                    <div>{entry.actor_id} · {entry.action}</div>
                    {entry.comment && <p>{entry.comment}</p>}
                    <pre>{JSON.stringify(entry.data_snapshot,null,2)}</pre>
                  </details>)}
              </details>}/>
            : editor}
          {studioMode && lastPayload && (
            <details className="payload-preview">
              <summary>JSON payload gửi gần nhất</summary>
              <pre>{JSON.stringify(lastPayload, null, 2)}</pre>
            </details>
          )}
        </Tabs.TabPane>}

        {canImport && !detailFor && (
            <Tabs.TabPane key="import" title="Nhập CSV / XLSX">
              <DataImportPanel
                doc={doc}
                fields={visibleFields}
                listQuery={listQuery}
                onApplied={() => void fetchList()}
              />
            </Tabs.TabPane>
          )}
        {!compactApp && canUseDocs && activeRecord && (
          <Tabs.TabPane key="activity" title="Trao đổi & Giao việc">
            <DocumentActivityPanel
              owner={activeRecord.created_by}
              key={activeRecord.id}
              app={doc.app}
              doctype={doc.name}
              id={activeRecord.id}
            />
          </Tabs.TabPane>
        )}
        {!compactApp && canAudit && activeRecord && (
          <Tabs.TabPane key="audit" title="Lịch sử Audit">
            <DocTypeAuditView
              activeRecord={activeRecord}
              audits={audits}
              auditLoading={auditLoading}
              auditError={auditError}
            />
          </Tabs.TabPane>
        )}

        {studioMode && (
          <Tabs.TabPane
            key="schema"
            title={`Metadata (${doc.fields.length} trường)`}
          >
            <DocTypeSchemaView doc={doc} />
          </Tabs.TabPane>
        )}
        {allowCustomize && (
          <Tabs.TabPane key="form-layout" title="Tùy biến biểu mẫu">
            {formLayout ? <FormLayoutEditor doc={doc} layout={formLayout} token={authToken} onSaved={layout => {
              setFormLayout(layout);
              const added = layout.custom_fields?.filter(f => !doc.fields.some(old => old.name === f.name)) ?? [];
              if (added.length) setDoc({...doc, fields: [...doc.fields, ...added.map(f => ({...f, required: false, unique: false, in_list_view: false, read_only: false}))]});
            }} />
              : formLayoutError ? <Alert type="error" content={formLayoutError} /> : <Spin />}
          </Tabs.TabPane>
        )}
        {!compactApp && canUseDocs && activeRecord && (
          <Tabs.TabPane key="attachments" title="Tệp đính kèm">
            <AttachmentsSection
              app={doc.app}
              doctype={doc.name}
              documentId={activeRecord.id}
              authToken={authToken}
            />
          </Tabs.TabPane>
        )}
      </DocumentSections>
    </div>
  );
}
