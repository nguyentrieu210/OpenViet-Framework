import type { DataFilter, ReportAggregate } from "./dataQuery";

export type FieldType =
  | "text"
  | "textarea"
  | "integer"
  | "decimal"
  | "boolean"
  | "date"
  | "datetime"
  | "time"
  | "email"
  | "url"
  | "phone"
  | "color"
  | "json"
  | "rich_text"
  | "attach"
  | "image"
  | "geolocation"
  | "select"
  | "link"
  | "table";

export type DocumentState = "draft" | "submitted" | "cancelled";

export interface FieldCondition {
  field: string;
  op:
    | "eq"
    | "ne"
    | "gt"
    | "gte"
    | "lt"
    | "lte"
    | "in"
    | "not_in"
    | "is_set"
    | "is_not_set";
  value?: unknown;
}

export interface FieldMetadata {
  name: string;
  label: string;
  field_type: FieldType;
  required: boolean;
  description?: string;
  default?: unknown;
  read_only: boolean;
  in_list_view: boolean;
  unique: boolean;
  section?: string;
  options?: string[];
  target_doctype?: string;
  dynamic_link?: boolean;
  child_doctype?: string;
  scale?: number;
  mask_preview?: { suffix: number; roles: string[] };
  visible_when?: FieldCondition[];
  required_when?: FieldCondition[];
  read_only_when?: FieldCondition[];
}

export interface WorkflowStateSpec {
  name: string;
  label: string;
  doc_status: DocumentState;
  is_initial: boolean;
  is_terminal: boolean;
}

export interface WorkflowTransitionSpec {
  action: string;
  label: string;
  from_state: string;
  to_state: string;
  allowed_roles: string[];
  forbid_creator: boolean;
  enforce_required_role: boolean;
  require_comment: boolean;
  conditions?: FieldCondition[];
  after_actions?: "notify_creator"[];
}

export interface WorkflowSpec {
  version: number;
  routing_rule?: string;
  routing_rules?: { conditions: FieldCondition[]; required_role: string }[];
  states: WorkflowStateSpec[];
  transitions: WorkflowTransitionSpec[];
}

export interface DocTypeMetadata {
  business_rules?: {when: FieldCondition[]; action: "reject" | "naming_series"; value: string}[];
  is_single?: boolean;
  unique_together?: string[][];
  formulas?: { target: string; left: string; operator: 'add' | 'subtract' | 'multiply' | 'sum' | 'sum_product'; right: string }[];
  name: string;
  label: string;
  version: number;
  description?: string;
  is_submittable: boolean;
  is_child: boolean;
  naming_series?: string;
  title_field?: string;
  workflow?: WorkflowSpec;
  fields: FieldMetadata[];
}

export interface RegisteredDocType extends DocTypeMetadata {
  app: string;
}

export interface AppManifest {
  id: string;
  label: string;
  version: number;
  description?: string;
  dependencies: string[];
  doctypes: DocTypeMetadata[];
}

export interface HealthInfo {
  status: string;
  mode: string;
  platform: string;
  apps: number;
  doctypes: number;
  plugins?: number;
  documents_enabled: boolean;
  storage_backend: "postgres" | "memory" | "disabled";
  auth_mode?: "oidc_jwks" | "hs256_dev" | "disabled";
}

export interface AuthConfig {
  auth_mode: "oidc_jwks" | "hs256_dev" | "disabled" | string;
  oidc_pkce_enabled: boolean;
  organizations_enabled?: boolean;
  google_provider_id?: string | null;
  profile_lookup_configured?: boolean;
  diagnostics?: { code: string; ready: boolean; message: string }[];
  issuer?: string | null;
  client_id?: string | null;
  authorize_url?: string | null;
  token_url?: string | null;
  scopes?: string;
  provider_name?: string;
  registration_url?: string | null;
  password_reset_url?: string | null;
  account_url?: string | null;
  end_session_url?: string | null;
  allow_developer_login?: boolean;
}

export interface PrincipalInfo {
  tenant_id: string;
  user_id: string;
  roles: string[];
  capability_roles?: string[];
  user_type?: "system" | "website";
  can_access_workbench?: boolean;
}

export interface DocumentRecord {
  tenant_id: string;
  id: string;
  doc_no?: string;
  app: string;
  doctype: string;
  doctype_version: number;
  data: Record<string, unknown>;
  status: DocumentState;
  workflow_state?: string;
  required_role?: string;
  workflow_rule_version?: number;
  approval_chain?: {version:number;reviewers:string[];completed:number};
  version: number;
  idempotency_key?: string;
  created_by: string;
  updated_by: string;
  created_at: string;
  updated_at: string;
  submitted_at?: string;
  cancelled_at?: string;
}

export interface AvailableAction {
  action: string;
  label: string;
  to_state: string;
  to_state_label: string;
  target_doc_status: DocumentState;
  require_comment: boolean;
}

export interface LinkOption {
  id: string;
  value: string;
  label: string;
  status: DocumentState;
}

export interface ListResult {
  items: DocumentRecord[];
  total: number;
  limit: number;
  offset: number;
}

export interface AuditEntry {
  tenant_id: string;
  document_id: string;
  version: number;
  actor_id: string;
  action: string;
  comment?: string;
  data_snapshot: Record<string, unknown>;
  created_at: string;
}

export interface OutboxEvent {
  tenant_id: string;
  id: string;
  document_id: string;
  app: string;
  doctype: string;
  version: number;
  event_type: string;
  payload: Record<string, unknown>;
  created_at: string;
  dispatched_at?: string;
  status?: "pending" | "dispatched" | "dead_letter" | string;
  attempt_count?: number;
  next_retry_at?: string;
  last_error?: string;
}

export interface AttachmentRecord {
  tenant_id: string;
  id: string;
  app: string;
  doctype: string;
  document_id: string;
  filename: string;
  content_type: string;
  size_bytes: number;
  sha256_hex: string;
  created_by: string;
  created_at: string;
}

export interface WebhookSubscription {
  tenant_id: string;
  id: string;
  name: string;
  target_url: string;
  event_types: string[];
  is_active: boolean;
  created_by: string;
  created_at: string;
}

export interface OutboxDeliveryRecord {
  tenant_id: string;
  id: string;
  outbox_id: string;
  subscription_id: string;
  status: "delivered" | "failed" | string;
  http_status?: number;
  last_error?: string;
  delivered_at: string;
}

export interface DispatchSummary {
  events_claimed: number;
  deliveries_succeeded: number;
  deliveries_failed: number;
}

export interface RealtimeEvent {
  tenant_id: string;
  app: string;
  doctype: string;
  document_id: string;
  version: number;
  event_type: string;
  actor_id: string;
  timestamp: string;
}

export interface FrappeImportReport {
  permission_plan?: {
    required_capability?: string;
    role: string;
    allow_read: boolean;
    allow_create: boolean;
    allow_update: boolean;
    allow_submit: boolean;
    allow_cancel: boolean;
    owner_only: boolean;
    hidden_fields: string[];
    readonly_fields: string[];
    print: boolean;
    report: boolean;
    export: boolean;
    import: boolean;
  }[];
  doctype: DocTypeMetadata;
  warnings: string[];
  conflicts: string[];
  dry_run_valid: boolean;
}

export interface SchemaVersionEntry {
  tenant_id: string;
  name: string;
  version: number;
  definition: DocTypeMetadata;
  actor_id: string;
  change_note?: string;
  created_at: string;
}

export type DataAction = 'import' | 'export' | 'print' | 'report' | 'amend' | 'copy' | 'share';
export type OperationPermissions = Partial<Record<DataAction, boolean>>;

export interface DocTypePermissionRule {
  tenant_id: string;
  id: string;
  app: string;
  doctype: string;
  role: "viewer" | "editor" | "approver" | "admin" | string;
  allow_read: boolean;
  allow_create: boolean;
  allow_update: boolean;
  allow_submit: boolean;
  allow_cancel: boolean;
  hidden_fields: string[];
  readonly_fields: string[];
  owner_only?: boolean;
  operation_permissions?: OperationPermissions;
  created_by: string;
  updated_at: string;
}

export interface PluginManifestInfo {
  id: string;
  label: string;
  version: number;
  description?: string;
  capabilities: string[];
  hooks: string[];
  fuel_limit?: number;
}

export interface PluginExecutionReport {
  plugin_id: string;
  hook: string;
  result: Record<string, unknown>;
  logs: string[];
  fuel_consumed: number;
}

export interface SavedReport {
  tenant_id: string;
  id: string;
  name: string;
  label: string;
  app: string;
  doctype: string;
  columns: string[];
  group_by?: string;
  aggregate_field?: string;
  aggregate_op?: "count" | "sum" | "avg" | "min" | "max" | string;
  status_filter?: string;
  chart_type: "table" | "bar" | "kpi" | string;
  query_options?: {
    q?: string;
    filters?: DataFilter[];
    aggregates?: ReportAggregate[];
    sort_by?: string;
    sort_dir?: "asc" | "desc";
  };
  created_by: string;
  updated_at: string;
}

export interface ReportChartPoint {
  label: string;
  value: string;
  count: number;
}

export interface ReportResult {
  app: string;
  doctype: string;
  columns: string[];
  rows: Array<Record<string, unknown>>;
  total_records: number;
  chart_series: ReportChartPoint[];
  generated_at: string;
  total_rows?: number;
  offset?: number;
  limit?: number;
  has_more?: boolean;
  aggregates_complete?: boolean;
}

export interface NotificationRecord {
  tenant_id: string;
  id: string;
  recipient_user_id: string;
  title: string;
  body: string;
  severity: "info" | "success" | "warning" | "error" | string;
  app?: string;
  doctype?: string;
  document_id?: string;
  is_read: boolean;
  created_at: string;
}

export interface BackgroundJobRecord {
  tenant_id: string;
  id: string;
  job_type: string;
  payload: Record<string, unknown>;
  status: "queued" | "running" | "completed" | "failed" | string;
  attempt_count: number;
  max_attempts: number;
  last_error?: string;
  result?: Record<string, unknown>;
  created_by: string;
  created_at: string;
  started_at?: string;
  completed_at?: string;
}

export interface JobRunSummary {
  jobs_claimed: number;
  jobs_completed: number;
  jobs_failed: number;
}

export interface TenantUserRecord {
  tenant_id: string;
  user_id: string;
  display_name: string;
  email?: string;
  roles: string[];
  status: "active" | "suspended" | string;
  user_type?: "system" | "website";
  updated_by: string;
  updated_at: string;
}

export interface AppCatalogStatus {
  app_id: string;
  name: string;
  available_version: string;
  doctype_count: number;
  installed: boolean;
  installed_version?: string;
  upgrade_available: boolean;
  enabled: boolean;
  settings: Record<string, unknown>;
  upgraded_at?: string;
}

export interface BackupSnapshotSummary {
  tenant_id: string;
  id: string;
  label: string;
  status: "completed" | "restored" | "failed" | string;
  checksum_sha256: string;
  document_count: number;
  custom_doctype_count: number;
  created_by: string;
  created_at: string;
}

export interface RestoreSnapshotReport {
  snapshot_id: string;
  checksum_verified: boolean;
  custom_doctypes_restored: number;
  saved_reports_restored: number;
  permissions_restored: number;
  tenant_users_restored: number;
  installed_apps_restored: number;
  restored_at: string;
}

export interface ValidationError {
  field?: string;
  code: string;
  message: string;
}

export interface ValidationResponse {
  valid: boolean;
  app: string;
  doctype: string;
  version: number;
  errors: ValidationError[];
}
