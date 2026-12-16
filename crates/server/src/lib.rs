mod archives;
pub mod cors;
mod data_operations;
mod document_plugins;
mod ecosystem;
pub use ecosystem::EcosystemBindings;
mod form_layout;
mod identity;
mod import_files;
mod marketplace;
pub mod mcp;
mod ai_artifacts;
mod table_ai;
pub mod openapi;
mod organizations;
mod platform;
mod print_pdf;
pub mod rate_limit;
mod realtime;
mod service_apps;
mod cloud;
mod personal_drive;
mod team_chat;
pub use service_apps::start_service_apps;
mod website;

use axum::{
    body::Bytes,
    extract::{DefaultBodyLimit, Path, Query, State},
    http::{header, HeaderMap, HeaderValue, StatusCode},
    response::{IntoResponse, Response},
    routing::{delete, get, post, put},
    Json, Router,
};
use ovf_core::{
    AppManifest, AppRegistry, DocType, DocumentState, FrappeDocTypeInput, FrappeImportReport,
    RegisteredDocType,
};
use ovf_engine::{
    spawn_outbox_worker, AppCatalogStatus, AttachmentRecord, BackgroundJobRecord,
    BackupSnapshotRecord, BackupSnapshotSummary, BlobReconcileReport, BlobStore, CedarAuthorizer,
    CreateBackupInput, CreateNotificationInput, CreateWebhookInput, DispatchSummary,
    DocTypePermissionRule, DocumentQuery, DocumentService, EngineError, EnqueueJobInput,
    Hs256JwtVerifier, InstallAppInput, InstalledAppRecord, JobRunSummary, LocalFsBlobStore,
    MemoryBlobStore, MemoryDocumentStore, NotificationRecord, OidcJwksVerifier,
    OutboxDeliveryRecord, PermissionReadDiagnosisInput, PgDocumentStore, Principal, ReportQuery,
    ReportResult,
    RestoreSnapshotReport, S3BlobConfig, S3BlobStore, SavedReport, SchemaVersionEntry,
    SortDirection, TenantUserRecord, TokenVerifier, UpsertPermissionInput, UpsertSavedReportInput,
    UpsertTenantUserInput, WebhookSubscription, DEFAULT_AUDIENCE, DEFAULT_ISSUER,
    MAX_ATTACHMENT_BYTES,
};
use ovf_plugins::{sample_plugin_manifest, PluginError, PluginRuntime, SAMPLE_AUDIT_TAGGER_WAT};
use serde::Deserialize;
use serde_json::{json, Value};
use std::{env, path::PathBuf, sync::Arc, time::Duration};
use uuid::Uuid;

pub const WRITE_BODY_LIMIT: usize = 256 * 1024;
pub const VALIDATE_BODY_LIMIT: usize = 64 * 1024;

#[derive(Clone)]
pub struct DocumentRuntime {
    pub service: Arc<DocumentService>,
    pub verifier: Arc<dyn TokenVerifier>,
    pub backend: &'static str,
    pub auth_mode: &'static str,
}

#[derive(Clone)]
pub struct AppState {
    pub platform: &'static str,
    pub registry: Arc<AppRegistry>,
    pub plugins: Arc<PluginRuntime>,
    pub documents: Option<DocumentRuntime>,
}

pub struct ApiError(pub StatusCode, pub Value);

impl IntoResponse for ApiError {
    fn into_response(self) -> Response {
        (self.0, Json(self.1)).into_response()
    }
}

impl From<EngineError> for ApiError {
    fn from(err: EngineError) -> Self {
        match err {
            EngineError::Unauthorized(msg) => Self(
                StatusCode::UNAUTHORIZED,
                json!({"error": "unauthorized", "message": msg}),
            ),
            EngineError::IdentityAccessPending => Self(
                StatusCode::FORBIDDEN,
                json!({"error": "identity_access_pending", "message": "Identity verified; ask your administrator for workspace access."}),
            ),
            EngineError::Denied => Self(
                StatusCode::FORBIDDEN,
                json!({"error": "forbidden", "message": "access denied"}),
            ),
            EngineError::DocTypeNotFound { app, doctype } => Self(
                StatusCode::NOT_FOUND,
                json!({"error": "doctype_not_found", "app": app, "doctype": doctype}),
            ),
            EngineError::NotFound => Self(
                StatusCode::NOT_FOUND,
                json!({"error": "not_found", "message": "document not found"}),
            ),
            EngineError::Validation(errors) => Self(
                StatusCode::UNPROCESSABLE_ENTITY,
                json!({"error": "validation_failed", "errors": errors}),
            ),
            EngineError::Conflict(msg) => Self(
                StatusCode::CONFLICT,
                json!({"error": "conflict", "message": msg}),
            ),
            EngineError::BadRequest(msg) => Self(
                StatusCode::BAD_REQUEST,
                json!({"error": "bad_request", "message": msg}),
            ),
            EngineError::Internal(_) | EngineError::Db(_) | EngineError::Migration(_) => Self(
                StatusCode::INTERNAL_SERVER_ERROR,
                json!({"error": "internal_error", "message": "internal server error"}),
            ),
        }
    }
}

impl From<PluginError> for ApiError {
    fn from(err: PluginError) -> Self {
        match err {
            PluginError::NotFound(id) => Self(
                StatusCode::NOT_FOUND,
                json!({"error": "plugin_not_found", "plugin_id": id}),
            ),
            PluginError::CapabilityDenied(msg) => Self(
                StatusCode::FORBIDDEN,
                json!({"error": "capability_denied", "message": msg}),
            ),
            PluginError::PayloadTooLarge => Self(
                StatusCode::PAYLOAD_TOO_LARGE,
                json!({"error": "payload_too_large", "message": err.to_string()}),
            ),
            PluginError::FuelExhausted => Self(
                StatusCode::REQUEST_TIMEOUT,
                json!({"error": "fuel_exhausted", "message": err.to_string()}),
            ),
            PluginError::InvalidManifest(msg) | PluginError::Execution(msg) => Self(
                StatusCode::BAD_REQUEST,
                json!({"error": "plugin_error", "message": msg}),
            ),
        }
    }
}

pub fn require_runtime(state: &AppState) -> Result<&DocumentRuntime, ApiError> {
    state.documents.as_ref().ok_or_else(|| {
        ApiError(
            StatusCode::SERVICE_UNAVAILABLE,
            json!({
                "error": "document_engine_unavailable",
                "message": "Configure OVF_OIDC_JWKS_URL (or OVF_AUTH_SECRET) and DATABASE_URL (or OVF_DEV_MEMORY_STORE=1) to enable authenticated APIs."
            }),
        )
    })
}

pub async fn verify_bearer_header(
    verifier: &dyn TokenVerifier,
    headers: &HeaderMap,
) -> Result<Principal, ApiError> {
    let raw = headers
        .get(header::AUTHORIZATION)
        .and_then(|v| v.to_str().ok())
        .ok_or_else(|| {
            ApiError(
                StatusCode::UNAUTHORIZED,
                json!({"error": "unauthorized", "message": "missing Authorization Bearer token"}),
            )
        })?;
    let token = raw.strip_prefix("Bearer ").ok_or_else(|| {
        ApiError(
            StatusCode::UNAUTHORIZED,
            json!({"error": "unauthorized", "message": "Authorization header must use Bearer scheme"}),
        )
    })?;
    verifier
        .verify_bearer(token.trim())
        .await
        .map_err(ApiError::from)
}

type ScopeResult = Result<Principal, ApiError>;
type DocumentScope = Arc<dyn Fn(Principal) -> std::pin::Pin<Box<dyn std::future::Future<Output = ScopeResult> + Send>> + Send + Sync>;
tokio::task_local! {
    static DOCUMENT_SCOPE: DocumentScope;
}

/// An embedded product can narrow access after normal issuer, session and membership
/// checks. Scope lives only for this request and cannot be supplied in a bearer claim.
pub async fn with_document_scope<F, R, T>(resolve: F, request: T) -> T::Output
where
    F: Fn(Principal) -> R + Send + Sync + 'static,
    R: std::future::Future<Output = ScopeResult> + Send + 'static,
    T: std::future::Future,
{
    DOCUMENT_SCOPE.scope(Arc::new(move |actor| Box::pin(resolve(actor))), request).await
}

pub async fn authenticate(
    runtime: &DocumentRuntime,
    headers: &HeaderMap,
) -> Result<Principal, ApiError> {
    let actor = authenticate_member(runtime, headers).await?;
    match DOCUMENT_SCOPE.try_with(Arc::clone) {
        Ok(scope) => scope(actor).await,
        Err(_) => Ok(actor),
    }
}

async fn authenticate_member(
    runtime: &DocumentRuntime,
    headers: &HeaderMap,
) -> Result<Principal, ApiError> {
    let token = organizations::bearer(headers)?;
    if token.starts_with(ovf_engine::organizations::SESSION_PREFIX) {
        return runtime
            .service
            .resolve_organization_session_for_issuer(token, runtime.verifier.expected_issuer())
            .await
            .map_err(ApiError::from);
    }
    let identity = runtime.verifier.verify_identity(token).await?;
    runtime
        .service
        .resolve_identity_tenant(&identity)
        .await
        .map_err(ApiError::from)
}

async fn readiness(State(state): State<AppState>) -> impl IntoResponse {
    let ready = match &state.documents {
        Some(rt) => tokio::time::timeout(
            std::time::Duration::from_secs(2),
            rt.service.ready_for_writes(),
        ).await.unwrap_or(false),
        None => false,
    };
    let status = if ready { StatusCode::OK } else { StatusCode::SERVICE_UNAVAILABLE };
    (status, [(header::CACHE_CONTROL, "no-store")], Json(json!({ "ready": ready })))
}

async fn health(State(state): State<AppState>) -> Json<Value> {
    let (documents_enabled, storage_backend, auth_mode) = match &state.documents {
        Some(rt) => (true, rt.backend, rt.auth_mode),
        None => (false, "disabled", "disabled"),
    };
    Json(json!({
        "status": "ok",
        "mode": runtime_mode_from_env(),
        "platform": state.platform,
        "apps": state.registry.applications().len(),
        "doctypes": state.registry.doctypes().len(),
        "plugins": state.plugins.list_plugins().len(),
        "documents_enabled": documents_enabled,
        "storage_backend": storage_backend,
        "auth_mode": auth_mode
    }))
}

async fn apps(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> Result<impl IntoResponse, ApiError> {
    let mut applications = if headers.contains_key(header::AUTHORIZATION) {
        let runtime = require_runtime(&state)?;
        let actor = authenticate(runtime, &headers).await?;
        runtime.service.enabled_app_manifests(actor.tenant_id()).await?
    } else {
        state.registry.applications()
    };
    // Service workspaces have their own readiness gate. Never open them as DocTypes.
    applications.retain(|app| !service_apps::IDS.contains(&app.id.as_str()));
    Ok(([(header::CACHE_CONTROL, "no-store"), (header::VARY, "Authorization")], Json(applications)))
}

async fn metadata(State(state): State<AppState>, headers: HeaderMap) -> Result<impl IntoResponse, ApiError> {
    let doctypes = if headers.contains_key(header::AUTHORIZATION) {
        let runtime = require_runtime(&state)?;
        let actor = authenticate(runtime, &headers).await?;
        runtime.service.enabled_doctypes(actor.tenant_id()).await?
    } else {
        state.registry.doctypes()
    };
    Ok(([(header::CACHE_CONTROL, "no-store"), (header::VARY, "Authorization")], Json(doctypes)))
}

async fn doctype(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path((app, name)): Path<(String, String)>,
) -> Result<impl IntoResponse, ApiError> {
    let doc = if headers.contains_key(header::AUTHORIZATION) {
        let runtime = require_runtime(&state)?;
        let actor = authenticate(runtime, &headers).await?;
        runtime.service.enabled_doctypes(actor.tenant_id()).await?.into_iter().find(|doc| doc.app == app && doc.metadata.name == name)
    } else { state.registry.doctype(&app, &name) };
    let doc = doc.ok_or(EngineError::DocTypeNotFound { app, doctype: name })?;
    Ok(([(header::CACHE_CONTROL, "no-store"), (header::VARY,"Authorization")],Json(doc)))
}


async fn openapi_spec(State(state): State<AppState>) -> Json<Value> {
    Json(openapi::generate_openapi(state.platform, &state.registry))
}

async fn validate_document(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path((app, name)): Path<(String, String)>,
    Json(payload): Json<Value>,
) -> (StatusCode, Json<Value>) {
    if let Some(doc) = state.registry.doctype(&app, &name).filter(|_| !headers.contains_key(header::AUTHORIZATION)) {
        return match state.registry.validate_document(&app, &name, &payload) {
            Ok(()) => (
                StatusCode::OK,
                Json(json!({
                    "valid": true,
                    "app": doc.app,
                    "doctype": doc.metadata.name,
                    "version": doc.metadata.version,
                    "errors": []
                })),
            ),
            Err(errors) => (
                StatusCode::UNPROCESSABLE_ENTITY,
                Json(json!({
                    "valid": false,
                    "app": doc.app,
                    "doctype": doc.metadata.name,
                    "version": doc.metadata.version,
                    "errors": errors
                })),
            ),
        };
    }

    if headers.contains_key(header::AUTHORIZATION) {
        if let Some(runtime) = &state.documents {
            if let Ok(actor) = authenticate(runtime, &headers).await {
                return match runtime
                    .service
                    .validate_document_for_actor(&actor, &app, &name, &payload)
                    .await
                {
                    Ok(doc) => (
                        StatusCode::OK,
                        Json(json!({
                            "valid": true,
                            "app": doc.app,
                            "doctype": doc.metadata.name,
                            "version": doc.metadata.version,
                            "errors": []
                        })),
                    ),
                    Err(EngineError::Validation(errors)) => (
                        StatusCode::UNPROCESSABLE_ENTITY,
                        Json(json!({
                            "valid": false,
                            "app": app,
                            "doctype": name,
                            "errors": errors
                        })),
                    ),
                    Err(_) => (
                        StatusCode::NOT_FOUND,
                        Json(json!({
                            "valid": false,
                            "error": "doctype_not_found",
                            "app": app,
                            "doctype": name
                        })),
                    ),
                };
            }
        }
    }

    (
        StatusCode::NOT_FOUND,
        Json(json!({
            "valid": false,
            "error": "doctype_not_found",
            "app": app,
            "doctype": name
        })),
    )
}

async fn list_custom_doctypes(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> Result<Json<Vec<RegisteredDocType>>, ApiError> {
    let runtime = require_runtime(&state)?;
    let actor = authenticate(runtime, &headers).await?;
    let docs = runtime.service.list_custom_doctypes(&actor).await?;
    Ok(Json(docs))
}

async fn create_custom_doctype(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(doc): Json<DocType>,
) -> Result<(StatusCode, Json<RegisteredDocType>), ApiError> {
    let runtime = require_runtime(&state)?;
    let actor = authenticate(runtime, &headers).await?;
    let created = runtime.service.create_custom_doctype(&actor, doc).await?;
    Ok((StatusCode::CREATED, Json(created)))
}

#[derive(Debug, Deserialize)]
struct UpdateCustomDocTypeRequest {
    doctype: DocType,
    #[serde(default)]
    expected_version: Option<u32>,
    change_note: Option<String>,
}

async fn update_custom_doctype(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(name): Path<String>,
    Json(body): Json<UpdateCustomDocTypeRequest>,
) -> Result<Json<RegisteredDocType>, ApiError> {
    let runtime = require_runtime(&state)?;
    let actor = authenticate(runtime, &headers).await?;
    let expected_version = body.expected_version.unwrap_or(body.doctype.version);
    let updated = runtime
        .service
        .update_custom_doctype_at(&actor, &name, body.doctype, expected_version, body.change_note)
        .await?;
    Ok(Json(updated))
}

#[derive(Debug, Deserialize)]
struct DeleteCustomDocTypeQuery {
    expected_version: u32,
}

async fn delete_custom_doctype(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(name): Path<String>,
    Query(query): Query<DeleteCustomDocTypeQuery>,
) -> Result<StatusCode, ApiError> {
    let runtime = require_runtime(&state)?;
    let actor = authenticate(runtime, &headers).await?;
    runtime
        .service
        .delete_custom_doctype(&actor, &name, query.expected_version)
        .await?;
    Ok(StatusCode::NO_CONTENT)
}

async fn list_custom_doctype_history(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(name): Path<String>,
) -> Result<Json<Vec<SchemaVersionEntry>>, ApiError> {
    let runtime = require_runtime(&state)?;
    let actor = authenticate(runtime, &headers).await?;
    let history = runtime
        .service
        .list_custom_doctype_history(&actor, &name)
        .await?;
    Ok(Json(history))
}

async fn list_permissions(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> Result<Json<Vec<DocTypePermissionRule>>, ApiError> {
    let runtime = require_runtime(&state)?;
    let actor = authenticate(runtime, &headers).await?;
    let list = runtime.service.list_permissions(&actor).await?;
    Ok(Json(list))
}

async fn upsert_permission(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(input): Json<UpsertPermissionInput>,
) -> Result<Json<DocTypePermissionRule>, ApiError> {
    let runtime = require_runtime(&state)?;
    let actor = authenticate(runtime, &headers).await?;
    let saved = runtime.service.upsert_permission(&actor, input).await?;
    Ok(Json(saved))
}

async fn delete_permission(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(id): Path<Uuid>,
) -> Result<StatusCode, ApiError> {
    let runtime = require_runtime(&state)?;
    let actor = authenticate(runtime, &headers).await?;
    runtime.service.delete_permission(&actor, id).await?;
    Ok(StatusCode::NO_CONTENT)
}

async fn diagnose_document_read(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(input): Json<PermissionReadDiagnosisInput>,
) -> Result<impl IntoResponse, ApiError> {
    let runtime = require_runtime(&state)?;
    let actor = authenticate(runtime, &headers).await?;
    let diagnosis = runtime.service.diagnose_document_read(&actor, input).await?;
    Ok(([(header::CACHE_CONTROL, "no-store")], Json(diagnosis)))
}

async fn auth_me(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> Result<Json<Value>, ApiError> {
    let runtime = require_runtime(&state)?;
    let principal = authenticate(runtime, &headers).await?;
    Ok(Json(
        json!({"tenant_id":principal.tenant_id(),"user_id":principal.user_id(),"roles":principal.role_names(),"capability_roles":principal.capability_role_names(),"user_type":principal.user_type(),"can_access_workbench":principal.can_access_workbench()}),
    ))
}

#[derive(Debug, Deserialize)]
struct ListParams {
    status: Option<DocumentState>,
    limit: Option<u32>,
    offset: Option<u32>,
    q: Option<String>,
    sort_by: Option<String>,
    sort_dir: Option<SortDirection>,
    filters: Option<String>,
}

async fn list_docs(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path((app, doctype)): Path<(String, String)>,
    Query(params): Query<ListParams>,
) -> Result<Json<ovf_engine::ListResult>, ApiError> {
    let runtime = require_runtime(&state)?;
    let actor = authenticate(runtime, &headers).await?;
    let filters = params
        .filters
        .as_deref()
        .map(|text| {
            serde_json::from_str(text).map_err(|_| {
                EngineError::BadRequest("filters must be a JSON array of typed predicates".into())
            })
        })
        .transpose()?
        .unwrap_or_default();
    let query = DocumentQuery {
        status: params.status,
        limit: params.limit,
        offset: params.offset,
        q: params.q,
        sort_by: params.sort_by,
        sort_dir: params.sort_dir,
        filters,
    };
    let result = runtime
        .service
        .query_documents(&actor, &app, &doctype, query)
        .await?;
    Ok(Json(result))
}

async fn copy_doc_handler(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path((app, doctype, id)): Path<(String, String, Uuid)>,
    Json(input): Json<ovf_engine::DeriveDocumentInput>,
) -> Result<(StatusCode, Json<ovf_engine::DocumentRecord>), ApiError> {
    let runtime = require_runtime(&state)?;
    let actor = authenticate(runtime, &headers).await?;
    let key = headers
        .get("idempotency-key")
        .and_then(|v| v.to_str().ok())
        .map(str::to_owned);
    Ok((
        StatusCode::CREATED,
        Json(
            runtime
                .service
                .copy_document(&actor, &app, &doctype, id, input, key)
                .await?,
        ),
    ))
}

async fn amend_doc_handler(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path((app, doctype, id)): Path<(String, String, Uuid)>,
    Json(input): Json<ovf_engine::DeriveDocumentInput>,
) -> Result<(StatusCode, Json<ovf_engine::DocumentRecord>), ApiError> {
    let runtime = require_runtime(&state)?;
    let actor = authenticate(runtime, &headers).await?;
    let key = headers
        .get("idempotency-key")
        .and_then(|v| v.to_str().ok())
        .map(str::to_owned);
    Ok((
        StatusCode::CREATED,
        Json(
            runtime
                .service
                .amend_document(&actor, &app, &doctype, id, input, key)
                .await?,
        ),
    ))
}

async fn global_search_handler(
    State(state): State<AppState>,
    headers: HeaderMap,
    Query(input): Query<ovf_engine::GlobalSearchInput>,
) -> Result<Json<ovf_engine::GlobalSearchResult>, ApiError> {
    let runtime = require_runtime(&state)?;
    let actor = authenticate(runtime, &headers).await?;
    Ok(Json(runtime.service.global_search(&actor, input).await?))
}

async fn preview_import_handler(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path((app, doctype)): Path<(String, String)>,
    Json(input): Json<ovf_engine::ImportInput>,
) -> Result<Json<ovf_engine::ImportResult>, ApiError> {
    let runtime = require_runtime(&state)?;
    let actor = authenticate(runtime, &headers).await?;
    Ok(Json(
        runtime
            .service
            .preview_import(&actor, &app, &doctype, input)
            .await?,
    ))
}

async fn apply_import_handler(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path((app, doctype)): Path<(String, String)>,
    Json(input): Json<ovf_engine::ImportInput>,
) -> Result<Json<ovf_engine::ImportResult>, ApiError> {
    let runtime = require_runtime(&state)?;
    let actor = authenticate(runtime, &headers).await?;
    Ok(Json(
        runtime
            .service
            .apply_import(&actor, &app, &doctype, input)
            .await?,
    ))
}

#[derive(Debug, Deserialize)]
struct LookupParams {
    q: Option<String>,
    limit: Option<u32>,
}

async fn lookup_docs(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path((app, doctype)): Path<(String, String)>,
    Query(params): Query<LookupParams>,
) -> Result<Json<Vec<ovf_engine::LinkOption>>, ApiError> {
    let runtime = require_runtime(&state)?;
    let actor = authenticate(runtime, &headers).await?;
    let options = runtime
        .service
        .lookup(&actor, &app, &doctype, params.q.as_deref(), params.limit)
        .await?;
    Ok(Json(options))
}

#[derive(Debug, Deserialize)]
struct CreateDocRequest {
    data: Value,
}

async fn create_drafts(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(drafts): Json<Vec<ovf_engine::service::batch::DraftInput>>,
) -> Result<Json<ovf_engine::service::batch::BatchReceipt>, ApiError> {
    let runtime = require_runtime(&state)?;
    let actor = authenticate(runtime, &headers).await?;
    let key = headers.get("idempotency-key").and_then(|v| v.to_str().ok()).unwrap_or_default();
    Ok(Json(runtime.service.create_drafts(&actor, key, drafts).await?))
}

async fn create_doc(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path((app, doctype)): Path<(String, String)>,
    Json(body): Json<CreateDocRequest>,
) -> Result<(StatusCode, Json<ovf_engine::DocumentRecord>), ApiError> {
    let runtime = require_runtime(&state)?;
    let actor = authenticate(runtime, &headers).await?;
    let idempotency_key = headers
        .get("idempotency-key")
        .and_then(|v| v.to_str().ok())
        .map(str::to_string);
    let record = runtime
        .service
        .create(&actor, &app, &doctype, body.data, idempotency_key)
        .await?;
    Ok((StatusCode::CREATED, Json(record)))
}

async fn read_doc(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path((app, doctype, id)): Path<(String, String, Uuid)>,
) -> Result<Json<ovf_engine::DocumentRecord>, ApiError> {
    let runtime = require_runtime(&state)?;
    let actor = authenticate(runtime, &headers).await?;
    let record = runtime.service.read(&actor, &app, &doctype, id).await?;
    Ok(Json(record))
}

#[derive(Debug, Deserialize)]
struct UpdateDocRequest {
    expected_version: i64,
    data: Value,
}

#[derive(Deserialize)]
struct TrashQuery {
    after: Option<Uuid>,
}

async fn migrate_drafts(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path((app, doctype)): Path<(String, String)>,
    Json(input): Json<ovf_engine::service::draft_migration::DraftMigration>,
) -> Result<Json<Value>, ApiError> {
    let runtime = require_runtime(&state)?;
    let actor = authenticate(runtime, &headers).await?;
    let migrated = runtime.service.migrate_drafts(&actor, &app, &doctype, input).await?;
    Ok(Json(json!({ "migrated": migrated })))
}

async fn list_deleted_drafts(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path((app, doctype)): Path<(String, String)>,
    Query(request): Query<TrashQuery>,
) -> Result<Json<Value>, ApiError> {
    let runtime = require_runtime(&state)?;
    let actor = authenticate(runtime, &headers).await?;
    Ok(Json(runtime.service.list_deleted_drafts(&actor, &app, &doctype, request.after).await?))
}

async fn restore_draft(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path((app, doctype, id)): Path<(String, String, Uuid)>,
    Json(request): Json<TransitionRequest>,
) -> Result<Json<ovf_engine::DocumentRecord>, ApiError> {
    let runtime = require_runtime(&state)?;
    let actor = authenticate(runtime, &headers).await?;
    Ok(Json(runtime.service.restore_draft(&actor, &app, &doctype, id, request.expected_version).await?))
}

async fn delete_draft(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path((app, doctype, id)): Path<(String, String, Uuid)>,
    Query(request): Query<TransitionRequest>,
) -> Result<StatusCode, ApiError> {
    let runtime = require_runtime(&state)?;
    let actor = authenticate(runtime, &headers).await?;
    runtime.service.delete_draft(&actor, &app, &doctype, id, request.expected_version).await?;
    Ok(StatusCode::NO_CONTENT)
}

async fn update_doc(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path((app, doctype, id)): Path<(String, String, Uuid)>,
    Json(body): Json<UpdateDocRequest>,
) -> Result<Json<ovf_engine::DocumentRecord>, ApiError> {
    let runtime = require_runtime(&state)?;
    let actor = authenticate(runtime, &headers).await?;
    let record = runtime
        .service
        .update(&actor, &app, &doctype, id, body.expected_version, body.data)
        .await?;
    Ok(Json(record))
}

#[derive(Debug, Deserialize)]
struct TransitionRequest {
    expected_version: i64,
}

async fn submit_doc(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path((app, doctype, id)): Path<(String, String, Uuid)>,
    Json(body): Json<TransitionRequest>,
) -> Result<Json<ovf_engine::DocumentRecord>, ApiError> {
    let runtime = require_runtime(&state)?;
    let actor = authenticate(runtime, &headers).await?;
    let record = runtime
        .service
        .submit(&actor, &app, &doctype, id, body.expected_version)
        .await?;
    Ok(Json(record))
}

async fn cancel_doc(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path((app, doctype, id)): Path<(String, String, Uuid)>,
    Json(body): Json<TransitionRequest>,
) -> Result<Json<ovf_engine::DocumentRecord>, ApiError> {
    let runtime = require_runtime(&state)?;
    let actor = authenticate(runtime, &headers).await?;
    let record = runtime
        .service
        .cancel(&actor, &app, &doctype, id, body.expected_version)
        .await?;
    Ok(Json(record))
}

#[derive(Debug, Deserialize)]
struct WorkflowActionRequest {
    expected_version: i64,
    action: String,
    comment: Option<String>,
}

async fn available_actions(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path((app, doctype, id)): Path<(String, String, Uuid)>,
) -> Result<Json<Vec<ovf_engine::AvailableAction>>, ApiError> {
    let runtime = require_runtime(&state)?;
    let actor = authenticate(runtime, &headers).await?;
    let actions = runtime
        .service
        .available_actions(&actor, &app, &doctype, id)
        .await?;
    Ok(Json(actions))
}

async fn execute_workflow(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path((app, doctype, id)): Path<(String, String, Uuid)>,
    Json(body): Json<WorkflowActionRequest>,
) -> Result<Json<ovf_engine::DocumentRecord>, ApiError> {
    let runtime = require_runtime(&state)?;
    let actor = authenticate(runtime, &headers).await?;
    let record = runtime
        .service
        .execute_workflow(
            &actor,
            &app,
            &doctype,
            id,
            body.expected_version,
            &body.action,
            body.comment,
        )
        .await?;
    Ok(Json(record))
}

#[derive(Debug, Deserialize)]
struct OutboxParams {
    limit: Option<u32>,
}

async fn list_outbox(
    State(state): State<AppState>,
    headers: HeaderMap,
    Query(params): Query<OutboxParams>,
) -> Result<Json<Vec<ovf_engine::OutboxEvent>>, ApiError> {
    let runtime = require_runtime(&state)?;
    let actor = authenticate(runtime, &headers).await?;
    let events = runtime.service.list_outbox(&actor, params.limit).await?;
    Ok(Json(events))
}

async fn masked_values(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path((app, doctype, id)): Path<(String, String, Uuid)>,
) -> Result<Json<serde_json::Value>, ApiError> {
    let runtime = require_runtime(&state)?;
    let actor = authenticate(runtime, &headers).await?;
    Ok(Json(runtime.service.masked_values(&actor,&app,&doctype,id).await?))
}

async fn audit_doc(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path((app, doctype, id)): Path<(String, String, Uuid)>,
) -> Result<Json<Vec<ovf_engine::AuditEntry>>, ApiError> {
    let runtime = require_runtime(&state)?;
    let actor = authenticate(runtime, &headers).await?;
    let entries = runtime.service.audit(&actor, &app, &doctype, id).await?;
    Ok(Json(entries))
}

// --- Attachments (SPEC 003) ---

#[derive(Deserialize)]
struct CloudQuery {
    #[serde(default)]
    q: String,
    before: Option<Uuid>,
}

async fn cloud_files(
    State(state): State<AppState>,
    headers: HeaderMap,
    Query(params): Query<CloudQuery>,
) -> Result<Json<serde_json::Value>, ApiError> {
    let runtime = require_runtime(&state)?;
    let actor = authenticate(runtime, &headers).await?;
    let (items, next) = runtime.service.cloud_files(&actor, &params.q, params.before).await?;
    let items: Vec<_> = items.into_iter().map(|item| {
        let mut row = json!(item);
        row["provider"] = json!(ovf_engine::providers::provider_id(&item.storage_key));
        row
    }).collect();
    Ok(Json(json!({ "items": items, "next": next })))
}

async fn list_attachments(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path((app, doctype, id)): Path<(String, String, Uuid)>,
) -> Result<Json<Vec<AttachmentRecord>>, ApiError> {
    let runtime = require_runtime(&state)?;
    let actor = authenticate(runtime, &headers).await?;
    let rows = runtime
        .service
        .list_attachments(&actor, &app, &doctype, id)
        .await?;
    Ok(Json(rows))
}

async fn upload_attachment(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path((app, doctype, id)): Path<(String, String, Uuid)>,
    body: Bytes,
) -> Result<(StatusCode, Json<AttachmentRecord>), ApiError> {
    let runtime = require_runtime(&state)?;
    let actor = authenticate(runtime, &headers).await?;
    // Header values are ASCII. Decode a single percent-encoded UTF-8 component
    // before applying the same filename validation used for legacy clients.
    let encoded = headers.get("x-filename-utf8").and_then(|v| v.to_str().ok());
    let decoded = encoded.and_then(|raw| {
        url::form_urlencoded::parse(format!("name={raw}").as_bytes())
            .next()
            .map(|(_, value)| value.into_owned())
    });
    let filename = decoded.as_deref()
        .or_else(|| headers.get("x-filename").and_then(|v| v.to_str().ok()))
        .ok_or_else(|| {
            ApiError(
                StatusCode::BAD_REQUEST,
                json!({"error": "bad_request", "message": "missing x-filename header"}),
            )
        })?;
    let content_type = headers
        .get(header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok());
    let provider = headers.get("x-cloud-provider").map(|h|h.to_str()).transpose()
        .map_err(|_|ApiError(StatusCode::BAD_REQUEST,json!({"message":"Invalid provider"})))?;
    let rec = runtime
        .service
        .upload_to_provider(
            &actor,
            &app,
            &doctype,
            id,
            filename,
            content_type,
            body.to_vec(),
            provider,
        )
        .await?;
    Ok((StatusCode::CREATED, Json(rec)))
}

async fn download_attachment(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(id): Path<Uuid>,
) -> Result<Response, ApiError> {
    let runtime = require_runtime(&state)?;
    let actor = authenticate(runtime, &headers).await?;
    let (rec, bytes) = runtime.service.download_attachment(&actor, id).await?;
    let mut resp = (StatusCode::OK, bytes).into_response();
    if let Ok(ct) = HeaderValue::from_str(&rec.content_type) {
        resp.headers_mut().insert(header::CONTENT_TYPE, ct);
    }
    let safe_name = rec.filename.replace('"', "_");
    if let Ok(cd) = HeaderValue::from_str(&format!("attachment; filename=\"{safe_name}\"")) {
        resp.headers_mut().insert(header::CONTENT_DISPOSITION, cd);
    }
    resp.headers_mut().insert(
        header::X_CONTENT_TYPE_OPTIONS,
        HeaderValue::from_static("nosniff"),
    );
    Ok(resp)
}

async fn delete_attachment(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(id): Path<Uuid>,
) -> Result<Json<AttachmentRecord>, ApiError> {
    let runtime = require_runtime(&state)?;
    let actor = authenticate(runtime, &headers).await?;
    let deleted = runtime.service.delete_attachment(&actor, id).await?;
    Ok(Json(deleted))
}

// --- Webhooks & Outbox Dispatch (SPEC 008) ---

async fn list_webhooks(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> Result<Json<Vec<WebhookSubscription>>, ApiError> {
    let runtime = require_runtime(&state)?;
    let actor = authenticate(runtime, &headers).await?;
    let list = runtime.service.list_webhooks(&actor).await?;
    Ok(Json(list))
}

async fn create_webhook(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(input): Json<CreateWebhookInput>,
) -> Result<(StatusCode, Json<WebhookSubscription>), ApiError> {
    let runtime = require_runtime(&state)?;
    let actor = authenticate(runtime, &headers).await?;
    let created = runtime.service.create_webhook(&actor, input).await?;
    Ok((StatusCode::CREATED, Json(created)))
}

async fn delete_webhook(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(id): Path<Uuid>,
) -> Result<StatusCode, ApiError> {
    let runtime = require_runtime(&state)?;
    let actor = authenticate(runtime, &headers).await?;
    runtime.service.delete_webhook(&actor, id).await?;
    Ok(StatusCode::NO_CONTENT)
}

async fn dispatch_outbox(
    State(state): State<AppState>,
    headers: HeaderMap,
    Query(params): Query<OutboxParams>,
) -> Result<Json<DispatchSummary>, ApiError> {
    let runtime = require_runtime(&state)?;
    let actor = authenticate(runtime, &headers).await?;
    let summary = runtime
        .service
        .dispatch_outbox(&actor, params.limit)
        .await?;
    Ok(Json(summary))
}

async fn auth_config(State(state): State<AppState>) -> Json<Value> {
    let auth_mode = state
        .documents
        .as_ref()
        .map_or("disabled", |rt| rt.auth_mode);
    Json(identity::public_auth_config(
        auth_mode,
        &runtime_mode_from_env(),
        env_non_empty,
    ))
}

async fn reconcile_blobs(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> Result<Json<BlobReconcileReport>, ApiError> {
    let runtime = require_runtime(&state)?;
    let actor = authenticate(runtime, &headers).await?;
    let report = runtime.service.reconcile_orphan_blobs(&actor).await?;
    Ok(Json(report))
}

// --- v1.1.0: Dynamic Report & Dashboard Builder (SPEC 009) ---

async fn run_report_handler(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(query): Json<ReportQuery>,
) -> Result<Json<ReportResult>, ApiError> {
    let runtime = require_runtime(&state)?;
    let actor = authenticate(runtime, &headers).await?;
    let result = runtime.service.run_report(&actor, query).await?;
    Ok(Json(result))
}

async fn export_report_csv_handler(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(query): Json<ReportQuery>,
) -> Result<Response, ApiError> {
    let runtime = require_runtime(&state)?;
    let actor = authenticate(runtime, &headers).await?;
    let filename = format!("{}_{}_report.csv", query.app, query.doctype)
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '-') {
                c
            } else {
                '_'
            }
        })
        .collect::<String>();
    let csv = runtime.service.export_report_csv(&actor, query).await?;
    let mut resp = (StatusCode::OK, csv).into_response();
    resp.headers_mut().insert(
        header::CONTENT_TYPE,
        HeaderValue::from_static("text/csv; charset=utf-8"),
    );
    resp.headers_mut().insert(
        header::X_CONTENT_TYPE_OPTIONS,
        HeaderValue::from_static("nosniff"),
    );
    if let Ok(val) = HeaderValue::from_str(&format!("attachment; filename=\"{filename}\"")) {
        resp.headers_mut().insert(header::CONTENT_DISPOSITION, val);
    }
    Ok(resp)
}

async fn export_page_handler(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path((app, doctype)): Path<(String, String)>,
    Json(ids): Json<Vec<Uuid>>,
) -> Result<Response, ApiError> {
    let runtime = require_runtime(&state)?;
    let actor = authenticate(runtime, &headers).await?;
    let rows = runtime.service.read_export_page(&actor, &app, &doctype, ids).await?;
    Ok(([(header::CACHE_CONTROL, "no-store")], Json(rows)).into_response())
}

async fn list_saved_reports_handler(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> Result<Json<Vec<SavedReport>>, ApiError> {
    let runtime = require_runtime(&state)?;
    let actor = authenticate(runtime, &headers).await?;
    let list = runtime.service.list_saved_reports(&actor).await?;
    Ok(Json(list))
}

async fn upsert_saved_report_handler(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(input): Json<UpsertSavedReportInput>,
) -> Result<Json<SavedReport>, ApiError> {
    let runtime = require_runtime(&state)?;
    let actor = authenticate(runtime, &headers).await?;
    let saved = runtime.service.upsert_saved_report(&actor, input).await?;
    Ok(Json(saved))
}

async fn delete_saved_report_handler(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(id): Path<Uuid>,
) -> Result<StatusCode, ApiError> {
    let runtime = require_runtime(&state)?;
    let actor = authenticate(runtime, &headers).await?;
    runtime.service.delete_saved_report(&actor, id).await?;
    Ok(StatusCode::NO_CONTENT)
}

// --- v1.1.0: Notification Center ---

#[derive(Debug, Deserialize)]
struct NotificationQuery {
    #[serde(default)]
    unread_only: bool,
    limit: Option<u32>,
}

async fn list_notifications_handler(
    State(state): State<AppState>,
    headers: HeaderMap,
    Query(q): Query<NotificationQuery>,
) -> Result<Json<Vec<NotificationRecord>>, ApiError> {
    let runtime = require_runtime(&state)?;
    let actor = authenticate(runtime, &headers).await?;
    let list = runtime
        .service
        .list_notifications(&actor, q.unread_only, q.limit)
        .await?;
    Ok(Json(list))
}

async fn create_notification_handler(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(input): Json<CreateNotificationInput>,
) -> Result<(StatusCode, Json<NotificationRecord>), ApiError> {
    let runtime = require_runtime(&state)?;
    let actor = authenticate(runtime, &headers).await?;
    let created = runtime.service.create_notification(&actor, input).await?;
    Ok((StatusCode::CREATED, Json(created)))
}

async fn mark_notification_read_handler(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(id): Path<Uuid>,
) -> Result<StatusCode, ApiError> {
    let runtime = require_runtime(&state)?;
    let actor = authenticate(runtime, &headers).await?;
    runtime.service.mark_notification_read(&actor, id).await?;
    Ok(StatusCode::NO_CONTENT)
}

async fn mark_all_notifications_read_handler(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> Result<Json<Value>, ApiError> {
    let runtime = require_runtime(&state)?;
    let actor = authenticate(runtime, &headers).await?;
    let updated = runtime.service.mark_all_notifications_read(&actor).await?;
    Ok(Json(json!({ "marked_read": updated })))
}

// --- v1.1.0: Background Job Engine ---

async fn list_jobs_handler(
    State(state): State<AppState>,
    headers: HeaderMap,
    Query(params): Query<OutboxParams>,
) -> Result<Json<Vec<BackgroundJobRecord>>, ApiError> {
    let runtime = require_runtime(&state)?;
    let actor = authenticate(runtime, &headers).await?;
    let jobs = runtime.service.list_jobs(&actor, params.limit).await?;
    Ok(Json(jobs))
}

async fn enqueue_job_handler(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(input): Json<EnqueueJobInput>,
) -> Result<(StatusCode, Json<BackgroundJobRecord>), ApiError> {
    let runtime = require_runtime(&state)?;
    let actor = authenticate(runtime, &headers).await?;
    let job = runtime.service.enqueue_job(&actor, input).await?;
    Ok((StatusCode::CREATED, Json(job)))
}

async fn run_jobs_handler(
    State(state): State<AppState>,
    headers: HeaderMap,
    Query(params): Query<OutboxParams>,
) -> Result<Json<JobRunSummary>, ApiError> {
    let runtime = require_runtime(&state)?;
    let actor = authenticate(runtime, &headers).await?;
    let summary = runtime
        .service
        .run_pending_jobs(&actor, params.limit)
        .await?;
    Ok(Json(summary))
}

async fn list_outbox_deliveries(
    State(state): State<AppState>,
    headers: HeaderMap,
    Query(params): Query<OutboxParams>,
) -> Result<Json<Vec<OutboxDeliveryRecord>>, ApiError> {
    let runtime = require_runtime(&state)?;
    let actor = authenticate(runtime, &headers).await?;
    let list = runtime
        .service
        .list_outbox_deliveries(&actor, params.limit)
        .await?;
    Ok(Json(list))
}

// --- SPEC 018 Frappe DocType Importer ---

#[derive(Debug, Deserialize)]
struct ImportApplyQuery {
    #[serde(default)]
    apply: bool,
}

async fn import_frappe(
    State(state): State<AppState>,
    headers: HeaderMap,
    Query(q): Query<ImportApplyQuery>,
    Json(input): Json<FrappeDocTypeInput>,
) -> Result<(StatusCode, Json<FrappeImportReport>), ApiError> {
    let runtime = require_runtime(&state)?;
    let actor = authenticate(runtime, &headers).await?;
    let report = runtime
        .service
        .import_frappe_doctype(&actor, &input, q.apply)
        .await?;
    if q.apply && !report.dry_run_valid {
        return Ok((StatusCode::UNPROCESSABLE_ENTITY, Json(report)));
    }
    let status = if q.apply {
        StatusCode::CREATED
    } else {
        StatusCode::OK
    };
    Ok((status, Json(report)))
}

async fn update_import(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path((app, doctype)): Path<(String, String)>,
    Query(query): Query<ImportApplyQuery>,
    Json(input): Json<ovf_engine::ImportInput>,
) -> Result<Json<ovf_engine::ImportResult>, ApiError> {
    let runtime = require_runtime(&state)?;
    let actor = authenticate(runtime, &headers).await?;
    Ok(Json(runtime.service.update_import(&actor, &app, &doctype, input, query.apply).await?))
}

// --- v1.2.0: Identity & User/Role Management, App Installer/Upgrader, Backup & Restore ---

async fn list_tenant_users_handler(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> Result<Json<Vec<TenantUserRecord>>, ApiError> {
    let runtime = require_runtime(&state)?;
    let actor = authenticate(runtime, &headers).await?;
    let users = runtime.service.list_tenant_users(&actor).await?;
    Ok(Json(users))
}

async fn upsert_tenant_user_handler(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(input): Json<UpsertTenantUserInput>,
) -> Result<Json<TenantUserRecord>, ApiError> {
    let runtime = require_runtime(&state)?;
    let actor = authenticate(runtime, &headers).await?;
    let user = runtime.service.upsert_tenant_user(&actor, input).await?;
    Ok(Json(user))
}

async fn delete_tenant_user_handler(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(user_id): Path<String>,
) -> Result<StatusCode, ApiError> {
    let runtime = require_runtime(&state)?;
    let actor = authenticate(runtime, &headers).await?;
    runtime.service.delete_tenant_user(&actor, &user_id).await?;
    Ok(StatusCode::NO_CONTENT)
}

async fn list_app_catalog_handler(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> Result<Json<Vec<AppCatalogStatus>>, ApiError> {
    let runtime = require_runtime(&state)?;
    let actor = authenticate(runtime, &headers).await?;
    let catalog = runtime.service.list_app_catalog(&actor).await?;
    Ok(Json(catalog))
}

async fn install_or_upgrade_app_handler(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(input): Json<InstallAppInput>,
) -> Result<Json<InstalledAppRecord>, ApiError> {
    let runtime = require_runtime(&state)?;
    let actor = authenticate(runtime, &headers).await?;
    if input.enabled.unwrap_or(true) {
        service_apps::require_binding(actor.tenant_id(), &input.app_id,
            input.settings["marketplace_digest"].as_str().unwrap_or_default())?;
    }
    let rec = runtime
        .service
        .install_or_upgrade_app(&actor, input)
        .await?;
    Ok(Json(rec))
}

async fn uninstall_app_handler(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(app_id): Path<String>,
) -> Result<StatusCode, ApiError> {
    let runtime = require_runtime(&state)?;
    let actor = authenticate(runtime, &headers).await?;
    runtime.service.uninstall_app(&actor, &app_id).await?;
    Ok(StatusCode::NO_CONTENT)
}

#[derive(Deserialize)]
struct BackupListParams {
    limit: Option<u32>,
}

async fn list_backups_handler(
    State(state): State<AppState>,
    headers: HeaderMap,
    Query(q): Query<BackupListParams>,
) -> Result<Json<Vec<BackupSnapshotSummary>>, ApiError> {
    let runtime = require_runtime(&state)?;
    let actor = authenticate(runtime, &headers).await?;
    let list = runtime
        .service
        .list_backup_snapshots(&actor, q.limit)
        .await?;
    Ok(Json(list))
}

async fn create_backup_handler(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(input): Json<CreateBackupInput>,
) -> Result<(StatusCode, Json<BackupSnapshotSummary>), ApiError> {
    let runtime = require_runtime(&state)?;
    let actor = authenticate(runtime, &headers).await?;
    let snap = runtime
        .service
        .create_backup_snapshot(&actor, input)
        .await?;
    Ok((StatusCode::CREATED, Json(snap)))
}

async fn read_backup_handler(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(id): Path<Uuid>,
) -> Result<Json<BackupSnapshotRecord>, ApiError> {
    let runtime = require_runtime(&state)?;
    let actor = authenticate(runtime, &headers).await?;
    let snap = runtime.service.read_backup_snapshot(&actor, id).await?;
    Ok(Json(snap))
}

async fn restore_backup_handler(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(id): Path<Uuid>,
) -> Result<Json<RestoreSnapshotReport>, ApiError> {
    let runtime = require_runtime(&state)?;
    let actor = authenticate(runtime, &headers).await?;
    let report = runtime.service.restore_backup_snapshot(&actor, id).await?;
    Ok(Json(report))
}

async fn delete_backup_handler(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(id): Path<Uuid>,
) -> Result<StatusCode, ApiError> {
    let runtime = require_runtime(&state)?;
    let actor = authenticate(runtime, &headers).await?;
    runtime.service.delete_backup_snapshot(&actor, id).await?;
    Ok(StatusCode::NO_CONTENT)
}

// --- SPEC 019 Wasmtime Plugin SDK ---

async fn list_plugins(State(state): State<AppState>, headers: HeaderMap) -> Result<impl IntoResponse, ApiError> {
    let mut plugins = state.plugins.list_plugins();
    if headers.contains_key(header::AUTHORIZATION) {
        let runtime = require_runtime(&state)?;
        let actor = authenticate(runtime, &headers).await?;
        let signed = signed_plugin_runtimes()?;
        for app in runtime.service.marketplace.packages.keys() {
            if let Some(package) = runtime.service.active_marketplace_release(actor.tenant_id(), app).await? {
                if let Some(package_plugins) = signed.get(&package.digest)? {
                    plugins.extend(package_plugins.list_plugins());
                }
            }
        }
    }
    Ok(([(header::CACHE_CONTROL, "no-store"), (header::VARY, "Authorization")], Json(plugins)))
}

fn signed_plugin_runtimes() -> Result<Arc<document_plugins::SignedPluginRuntimes>, ApiError> {
    document_plugins::configured_signed_runtimes().map_err(|_| {
        ApiError(StatusCode::SERVICE_UNAVAILABLE, json!({"error": "signed_plugin_runtime_unavailable"}))
    })
}

async fn run_plugin_validate(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(id): Path<String>,
    Json(payload): Json<Value>,
) -> Result<Json<ovf_plugins::PluginExecutionReport>, ApiError> {
    let runtime = require_runtime(&state)?;
    let actor = authenticate(runtime, &headers).await?;
    let has_id = |package: &ovf_engine::marketplace::VerifiedPackage| {
        package.payload.plugins.iter().any(|plugin| plugin.manifest["id"].as_str() == Some(id.as_str()))
    };
    let mut known = false;
    let mut selected = None;
    for (app, versions) in &runtime.service.marketplace.packages {
        if !versions.iter().any(&has_id) {
            continue;
        }
        known = true;
        let Some(package) = runtime.service.active_marketplace_release(actor.tenant_id(), app).await? else {
            continue;
        };
        if has_id(package) && selected.replace(&package.digest).is_some() {
            return Err(EngineError::Conflict("multiple active packages declare this plugin ID".into()).into());
        }
    }
    let plugins = match selected {
        Some(digest) => signed_plugin_runtimes()?.get(digest)?.ok_or(EngineError::NotFound)?,
        None if known => return Err(EngineError::Denied.into()),
        None => state.plugins.clone(),
    };
    let report = tokio::task::spawn_blocking(move || plugins.run_validate_hook(&id, &payload))
        .await
        .map_err(|_| {
            ApiError(
                StatusCode::INTERNAL_SERVER_ERROR,
                json!({"error": "internal_error", "message": "plugin worker task panicked"}),
            )
        })??;
    Ok(Json(report))
}

pub fn build_registry_with_manifests(
    mut manifests: Vec<AppManifest>,
) -> Result<AppRegistry, Box<dyn std::error::Error>> {
    if let Ok(dir) = env::var("OVF_MODULES_DIR") {
        let from_dir = AppRegistry::load_manifests_from_dir(&PathBuf::from(dir))
            .map_err(std::io::Error::other)?;
        manifests.extend(from_dir);
    } else {
        let default_dir = PathBuf::from("modules");
        if default_dir.is_dir() {
            let from_dir = AppRegistry::load_manifests_from_dir(&default_dir)
                .map_err(std::io::Error::other)?;
            manifests.extend(from_dir);
        }
    }

    manifests.extend(
        marketplace::configured_catalog()?
            .packages
            .values()
            .filter_map(|versions| versions.last().map(|package| package.payload.app.clone())),
    );
    let mut registry = AppRegistry::default();
    registry
        .register_all(manifests)
        .map_err(std::io::Error::other)?;
    Ok(registry)
}

pub fn build_demo_registry() -> Result<AppRegistry, Box<dyn std::error::Error>> {
    let demo: AppManifest =
        serde_json::from_str(include_str!("../../../examples/demo-app/app.json"))?;
    build_registry_with_manifests(vec![demo])
}

pub fn build_plugin_runtime() -> Result<PluginRuntime, Box<dyn std::error::Error>> {
    let mut rt = PluginRuntime::new()?;
    rt.register(sample_plugin_manifest(), SAMPLE_AUDIT_TAGGER_WAT.as_bytes())?;
    if let Some(dir) = env_non_empty("OVF_PLUGINS_DIR") {
        document_plugins::load_packages(&mut rt, std::path::Path::new(&dir))?;
    }
    document_plugins::configured_signed_runtimes()?;
    Ok(rt)
}

/// Checks the operator's package set using the same catalog and Wasm loaders as startup.
pub fn check_marketplace_configuration() -> Result<Value, Box<dyn std::error::Error>> {
    let catalog = marketplace::configured_catalog()?;
    if catalog.packages.is_empty() {
        return Err("no signed packages configured in OVF_MARKETPLACE_DIR".into());
    }
    build_demo_registry()?;
    build_plugin_runtime()?;
    let packages = catalog
        .packages
        .values()
        .flatten()
        .map(|package| {
            json!({
                "app_id": package.payload.app.id,
                "version": package.payload.app.version,
                "publisher_id": package.publisher_id,
                "digest": package.digest,
                "runtime_supported": catalog.shares_runtime_schema(package),
            })
        })
        .collect::<Vec<_>>();
    Ok(Value::Array(packages))
}

pub fn build_router(state: AppState) -> Router {
    build_router_with_ecosystem(state, EcosystemBindings::default())
}

pub fn build_router_with_ecosystem(state: AppState, bindings: EcosystemBindings) -> Router {
    build_router_with_limiter(state, rate_limit::RateLimiter::from_env(), bindings)
}

pub fn build_router_with_rate_limit(state: AppState, max_per_minute: u32) -> Router {
    build_router_with_limiter(state, rate_limit::RateLimiter::new(max_per_minute), EcosystemBindings::default())
}

fn build_router_with_limiter(state: AppState, limiter: rate_limit::RateLimiter, bindings: EcosystemBindings) -> Router {
    Router::new()
        .merge(archives::routes())
        .merge(table_ai::routes())
        .merge(ai_artifacts::routes())
        .merge(data_operations::routes())
        .merge(ecosystem::routes(bindings))
        .route("/api/health", get(health))
        .route("/api/ready", get(readiness))
        .route("/api/openapi.json", get(openapi_spec))
        .route("/api/apps", get(apps))
        .route("/api/doctypes", get(metadata))
        .route("/api/doctypes/{app}/{name}", get(doctype))
        .route(
            "/api/doctypes/{app}/{name}/validate",
            post(validate_document).layer(DefaultBodyLimit::max(VALIDATE_BODY_LIMIT)),
        )
        .route(
            "/api/custom-doctypes",
            get(list_custom_doctypes)
                .post(create_custom_doctype)
                .layer(DefaultBodyLimit::max(VALIDATE_BODY_LIMIT)),
        )
        .route(
            "/api/custom-doctypes/{name}",
            put(update_custom_doctype)
                .delete(delete_custom_doctype)
                .layer(DefaultBodyLimit::max(VALIDATE_BODY_LIMIT)),
        )
        .route(
            "/api/custom-doctypes/{name}/history",
            get(list_custom_doctype_history),
        )
        .route(
            "/api/permissions",
            get(list_permissions)
                .put(upsert_permission)
                .layer(DefaultBodyLimit::max(VALIDATE_BODY_LIMIT)),
        )
        .route("/api/permissions/{id}", delete(delete_permission))
        .route(
            "/api/admin/permissions/read-diagnosis",
            post(diagnose_document_read).layer(DefaultBodyLimit::max(VALIDATE_BODY_LIMIT)),
        )
        .route("/api/auth/config", get(auth_config))
        .route("/api/auth/me", get(auth_me))
        .route("/api/identity", get(organizations::me))
        .route("/api/identity/appearance", post(organizations::save_appearance).layer(DefaultBodyLimit::max(1024)))
        .route("/api/identity/name", post(organizations::save_name).layer(DefaultBodyLimit::max(4096)))
        .route(
            "/api/identity/avatar",
            put(organizations::update_avatar)
                .post(organizations::upload_photo)
                .layer(DefaultBodyLimit::max(192 * 1024)),
        )
        .route(
            "/api/organizations",
            get(organizations::list)
                .post(organizations::create)
                .layer(DefaultBodyLimit::max(VALIDATE_BODY_LIMIT)),
        )
        .route(
            "/api/organizations/{tenant}/session",
            post(organizations::switch),
        )
        .route(
            "/api/organization/invitations",
            get(organizations::invitations)
                .post(organizations::invite)
                .layer(DefaultBodyLimit::max(VALIDATE_BODY_LIMIT)),
        )
        .route(
            "/api/organization/invitations/{id}",
            delete(organizations::revoke_invitation),
        )
        .route(
            "/api/invitations/accept",
            post(organizations::accept).layer(DefaultBodyLimit::max(VALIDATE_BODY_LIMIT)),
        )
        .route(
            "/api/organization/structure",
            get(organizations::structure)
                .put(organizations::save_structure)
                .layer(DefaultBodyLimit::max(VALIDATE_BODY_LIMIT)),
        )
        .route(
            "/api/organization/members",
            get(organizations::members)
                .put(organizations::update_member)
                .layer(DefaultBodyLimit::max(VALIDATE_BODY_LIMIT)),
        )
        .route(
            "/api/organization/members/{user}",
            delete(organizations::revoke_member),
        )
        .route("/api/auth/session/logout", post(organizations::logout))
        .route("/api/admin/blobs/reconcile", post(reconcile_blobs))
        .route(
            "/api/reports",
            get(list_saved_reports_handler)
                .put(upsert_saved_report_handler)
                .layer(DefaultBodyLimit::max(VALIDATE_BODY_LIMIT)),
        )
        .route("/api/reports/{id}", delete(delete_saved_report_handler))
        .route(
            "/api/reports/run",
            post(run_report_handler).layer(DefaultBodyLimit::max(VALIDATE_BODY_LIMIT)),
        )
        .route(
            "/api/reports/export.csv",
            post(export_report_csv_handler).layer(DefaultBodyLimit::max(VALIDATE_BODY_LIMIT)),
        )
        .route(
            "/api/form-layouts/{app}/{doctype}",
            get(form_layout::read).put(form_layout::save).layer(DefaultBodyLimit::max(VALIDATE_BODY_LIMIT)),
        )
        .route("/api/team-chat", get(team_chat::read).post(team_chat::write).layer(DefaultBodyLimit::max(32768)))
        .route("/api/cloud/drive", get(personal_drive::list).post(personal_drive::upload).layer(DefaultBodyLimit::max(MAX_ATTACHMENT_BYTES)))
        .route("/api/cloud/drive/actions", post(personal_drive::edit).layer(DefaultBodyLimit::max(32768)))
        .route("/api/cloud/drive/uploads/{id}", post(personal_drive::start).delete(personal_drive::cancel).layer(DefaultBodyLimit::max(32768)))
        .route("/api/cloud/drive/uploads/{id}/parts/{part}", axum::routing::put(personal_drive::part).layer(DefaultBodyLimit::max(ovf_engine::store::objects::PART)))
        .route("/api/cloud/drive/uploads/{id}/finish", post(personal_drive::finish))
        .route("/api/cloud/drive/{id}/download", get(personal_drive::download))
        .route("/api/cloud/files", get(cloud_files))
        .route("/api/cloud/providers", get(cloud::list))
        .route("/api/work-queue", get(platform::work_queue))
        .route("/api/work-inbox", get(platform::work_inbox))
        .route(
            "/api/notifications",
            get(list_notifications_handler)
                .post(create_notification_handler)
                .layer(DefaultBodyLimit::max(VALIDATE_BODY_LIMIT)),
        )
        .route(
            "/api/notifications/read-all",
            post(mark_all_notifications_read_handler),
        )
        .route(
            "/api/notifications/{id}/read",
            post(mark_notification_read_handler),
        )
        .route(
            "/api/jobs",
            get(list_jobs_handler)
                .post(enqueue_job_handler)
                .layer(DefaultBodyLimit::max(VALIDATE_BODY_LIMIT)),
        )
        .route("/api/jobs/run", post(run_jobs_handler))
        .route(
            "/api/admin/users",
            get(list_tenant_users_handler)
                .put(upsert_tenant_user_handler)
                .layer(DefaultBodyLimit::max(VALIDATE_BODY_LIMIT)),
        )
        .route(
            "/api/admin/users/{user_id}",
            delete(delete_tenant_user_handler),
        )
        .route(
            "/api/admin/roles",
            get(platform::roles)
                .post(platform::save_role)
                .layer(DefaultBodyLimit::max(VALIDATE_BODY_LIMIT)),
        )
        .route(
            "/api/admin/data-scopes",
            get(platform::data_scopes)
                .post(platform::save_data_scope)
                .layer(DefaultBodyLimit::max(VALIDATE_BODY_LIMIT)),
        )
        .route(
            "/api/docs/{app}/{doctype}/{id}/shares",
            get(platform::shares)
                .post(platform::save_share)
                .layer(DefaultBodyLimit::max(VALIDATE_BODY_LIMIT)),
        )
        .route(
            "/api/schedules",
            get(platform::schedules)
                .post(platform::save_schedule)
                .layer(DefaultBodyLimit::max(VALIDATE_BODY_LIMIT)),
        )
        .route(
            "/api/docs/{app}/{doctype}/{id}/timeline",
            get(platform::document_timeline),
        )
        .route(
            "/api/docs/{app}/{doctype}/{id}/activity",
            get(platform::activity)
                .post(platform::add_activity)
                .layer(DefaultBodyLimit::max(VALIDATE_BODY_LIMIT)),
        )
        .route(
            "/api/admin/backups/import",
            post(platform::import_backup).layer(DefaultBodyLimit::max(64 * 1024 * 1024)),
        )
        .route(
            "/api/admin/apps",
            get(list_app_catalog_handler)
                .post(install_or_upgrade_app_handler)
                .layer(DefaultBodyLimit::max(VALIDATE_BODY_LIMIT)),
        )
        .route("/api/admin/apps/{app_id}", delete(uninstall_app_handler))
        .route("/api/marketplace/catalog", get(marketplace::catalog))
        .route("/api/marketplace/service-apps", get(service_apps::list))
        .route("/api/marketplace/service-apps/gis-setup", post(service_apps::setup))
        .route(
            "/api/marketplace/packages/{app}/{version}",
            get(marketplace::package_download),
        )
        .route("/api/marketplace/status", get(marketplace::status))
        .route(
            "/api/marketplace/install",
            post(marketplace::install).layer(DefaultBodyLimit::max(VALIDATE_BODY_LIMIT)),
        )
        .route(
            "/api/marketplace/install/preview",
            post(marketplace::preview_install).layer(DefaultBodyLimit::max(VALIDATE_BODY_LIMIT)),
        )
        .route(
            "/api/marketplace/rollout/plan",
            post(marketplace::plan_rollout).layer(DefaultBodyLimit::max(VALIDATE_BODY_LIMIT)),
        )
        .route(
            "/api/marketplace/rollout/apply",
            post(marketplace::apply_rollout).layer(DefaultBodyLimit::max(VALIDATE_BODY_LIMIT)),
        )
        .route(
            "/api/marketplace/billing/checkout",
            post(marketplace::checkout).layer(DefaultBodyLimit::max(VALIDATE_BODY_LIMIT)),
        )
        .route(
            "/api/marketplace/billing/portal",
            post(marketplace::billing_portal).layer(DefaultBodyLimit::max(VALIDATE_BODY_LIMIT)),
        )
        .route(
            "/api/marketplace/billing/webhook",
            post(marketplace::webhook).layer(DefaultBodyLimit::max(512 * 1024)),
        )
        .route(
            "/api/admin/backups",
            get(list_backups_handler)
                .post(create_backup_handler)
                .layer(DefaultBodyLimit::max(VALIDATE_BODY_LIMIT)),
        )
        .route(
            "/api/admin/backups/{id}",
            get(read_backup_handler).delete(delete_backup_handler),
        )
        .route(
            "/api/admin/backups/{id}/restore",
            post(restore_backup_handler),
        )
        .route(
            "/api/docs/{app}/{doctype}",
            get(list_docs)
                .post(create_doc)
                .layer(DefaultBodyLimit::max(WRITE_BODY_LIMIT)),
        )
        .route("/api/search", get(global_search_handler))
        .route("/api/document-batches", post(create_drafts).layer(DefaultBodyLimit::max(WRITE_BODY_LIMIT)))
        .route("/api/docs/{app}/{doctype}/lookup", get(lookup_docs))
        .route("/api/site-content/{kind}", get(website::list_content))
        .route(
            "/api/site-content/{kind}/{key}",
            put(website::save_content).layer(DefaultBodyLimit::max(WRITE_BODY_LIMIT)),
        )
        .route("/api/member-content/{kind}", get(website::member_content))
        .route("/api/public/{tenant}/pages/{key}", get(website::page))
        .route("/api/public/{tenant}/site", get(website::site_context))
        .route("/api/public/{tenant}/blog", get(website::blog_index))
        .route("/api/public/{tenant}/blog/{key}", get(website::blog_post))
        .route(
            "/api/docs/{app}/{doctype}/{id}/print.pdf",
            post(print_pdf::document_pdf).layer(DefaultBodyLimit::max(WRITE_BODY_LIMIT)),
        )
        .route("/api/docs/{app}/{doctype}/{id}/print-source", get(print_pdf::print_source))
        .route("/api/docs/{app}/{doctype}/export/page", post(export_page_handler).layer(DefaultBodyLimit::max(8 * 1024)))
        .route(
            "/api/public/{tenant}/forms/{key}",
            get(website::form)
                .post(website::submit)
                .layer(DefaultBodyLimit::max(WRITE_BODY_LIMIT)),
        )
        .route(
            "/api/docs/{app}/{doctype}/import/parse",
            post(import_files::parse_file)
                .layer(DefaultBodyLimit::max(import_files::IMPORT_FILE_BYTES)),
        )
        .route(
            "/api/docs/{app}/{doctype}/import/preview",
            post(preview_import_handler).layer(DefaultBodyLimit::max(5 * 1024 * 1024)),
        )
        .route(
            "/api/docs/{app}/{doctype}/import/apply",
            post(apply_import_handler).layer(DefaultBodyLimit::max(5 * 1024 * 1024)),
        )
        .route(
            "/api/docs/{app}/{doctype}/{id}",
            get(read_doc)
                .patch(update_doc)
                .delete(delete_draft)
                .layer(DefaultBodyLimit::max(WRITE_BODY_LIMIT)),
        )
        .route(
            "/api/docs/{app}/{doctype}/migrate-drafts",
            post(migrate_drafts).layer(DefaultBodyLimit::max(WRITE_BODY_LIMIT)),
        )
        .route("/api/docs/{app}/{doctype}/trash", get(list_deleted_drafts))
        .route(
            "/api/docs/{app}/{doctype}/{id}/restore",
            post(restore_draft).layer(DefaultBodyLimit::max(VALIDATE_BODY_LIMIT)),
        )
        .route(
            "/api/docs/{app}/{doctype}/{id}/submit",
            post(submit_doc).layer(DefaultBodyLimit::max(VALIDATE_BODY_LIMIT)),
        )
        .route(
            "/api/docs/{app}/{doctype}/{id}/cancel",
            post(cancel_doc).layer(DefaultBodyLimit::max(VALIDATE_BODY_LIMIT)),
        )
        .route(
            "/api/docs/{app}/{doctype}/{id}/actions",
            get(available_actions),
        )
        .route(
            "/api/docs/{app}/{doctype}/{id}/workflow",
            post(execute_workflow).layer(DefaultBodyLimit::max(VALIDATE_BODY_LIMIT)),
        )
        .route("/api/docs/{app}/{doctype}/{id}/masked-values", get(masked_values))
        .route("/api/docs/{app}/{doctype}/{id}/audit", get(audit_doc))
        .route(
            "/api/docs/{app}/{doctype}/{id}/copy",
            post(copy_doc_handler).layer(DefaultBodyLimit::max(WRITE_BODY_LIMIT)),
        )
        .route(
            "/api/docs/{app}/{doctype}/{id}/amend",
            post(amend_doc_handler).layer(DefaultBodyLimit::max(WRITE_BODY_LIMIT)),
        )
        .route(
            "/api/docs/{app}/{doctype}/{id}/attachments",
            get(list_attachments)
                .post(upload_attachment)
                .layer(DefaultBodyLimit::max(MAX_ATTACHMENT_BYTES)),
        )
        .route("/api/attachments/{id}/download", get(download_attachment))
        .route("/api/attachments/{id}", delete(delete_attachment))
        .route("/api/outbox", get(list_outbox))
        .route("/api/outbox/dispatch", post(dispatch_outbox))
        .route("/api/outbox/deliveries", get(list_outbox_deliveries))
        .route(
            "/api/webhooks",
            get(list_webhooks)
                .post(create_webhook)
                .layer(DefaultBodyLimit::max(VALIDATE_BODY_LIMIT)),
        )
        .route("/api/webhooks/{id}", delete(delete_webhook))
        .route(
            "/api/import/frappe",
            post(import_frappe).layer(DefaultBodyLimit::max(WRITE_BODY_LIMIT)),
        )
        .route(
            "/api/docs/{app}/{doctype}/import/update",
            post(update_import).layer(DefaultBodyLimit::max(5 * 1024 * 1024)),
        )
        .route("/api/events", get(realtime::events))
        .route(
            "/api/mcp",
            post(mcp::handle_mcp).layer(DefaultBodyLimit::max(WRITE_BODY_LIMIT)),
        )
        .route("/api/plugins", get(list_plugins))
        .route(
            "/api/plugins/{id}/validate",
            post(run_plugin_validate).layer(DefaultBodyLimit::max(VALIDATE_BODY_LIMIT)),
        )
        .layer(axum::middleware::from_fn_with_state(
            limiter,
            rate_limit::rate_limit_middleware,
        ))
        .layer(axum::middleware::from_fn_with_state(
            cors::CorsConfig::from_env(),
            cors::cors_middleware,
        ))
        .with_state(state)
}

pub type ConfiguredVerifier = (Arc<dyn TokenVerifier>, &'static str);

fn env_non_empty(key: &str) -> Option<String> {
    env::var(key)
        .ok()
        .map(|v| v.trim().to_string())
        .filter(|v| !v.is_empty())
}

pub fn init_verifier() -> Result<Option<ConfiguredVerifier>, Box<dyn std::error::Error>> {
    if let Some(jwks_url) = env_non_empty("OVF_OIDC_JWKS_URL") {
        let issuer = env_non_empty("OVF_OIDC_ISSUER")
            .ok_or("OVF_OIDC_ISSUER must be set when OVF_OIDC_JWKS_URL is configured")?;
        let audience =
            env_non_empty("OVF_OIDC_AUDIENCE").unwrap_or_else(|| DEFAULT_AUDIENCE.into());
        let mut verifier = OidcJwksVerifier::new(jwks_url, issuer, audience)?;
        if let Some(endpoint) = env_non_empty("OVF_OIDC_USERINFO_URL") {
            verifier = verifier
                .with_userinfo_endpoint(endpoint, runtime_mode_from_env() == "development")?;
        }
        let verifier = Arc::new(verifier);
        return Ok(Some((verifier, "oidc_jwks")));
    }
    if let Some(secret) = env_non_empty("OVF_AUTH_SECRET") {
        let issuer = env_non_empty("OVF_AUTH_ISSUER").unwrap_or_else(|| DEFAULT_ISSUER.into());
        let audience =
            env_non_empty("OVF_AUTH_AUDIENCE").unwrap_or_else(|| DEFAULT_AUDIENCE.into());
        let verifier = Arc::new(Hs256JwtVerifier::new(
            secret.into_bytes(),
            issuer,
            audience,
        )?);
        return Ok(Some((verifier, "hs256_dev")));
    }
    Ok(None)
}

pub fn bind_addr_from_env() -> String {
    env::var("OVF_BIND_ADDR")
        .ok()
        .filter(|s| !s.trim().is_empty())
        .unwrap_or_else(|| "127.0.0.1:8080".into())
}

pub fn runtime_mode_from_env() -> String {
    env::var("OVF_ENV")
        .ok()
        .filter(|s| !s.trim().is_empty())
        .unwrap_or_else(|| "development".into())
}

/// P0-05: Guardrails preventing insecure development fallbacks when `OVF_ENV=production`.
pub fn validate_production_config(
    mode: &str,
    auth_mode: &str,
    storage_backend: &str,
    blob_backend: &str,
    allow_hs256_in_prod: bool,
) -> Result<(), String> {
    if !mode.eq_ignore_ascii_case("production") {
        return Ok(());
    }
    if storage_backend == "memory" {
        return Err(
            "OVF_DEV_MEMORY_STORE=1 is forbidden when OVF_ENV=production; configure DATABASE_URL"
                .into(),
        );
    }
    if auth_mode == "hs256_dev" && !allow_hs256_in_prod {
        return Err(
            "HS256 dev tokens (OVF_AUTH_SECRET) are forbidden when OVF_ENV=production; configure OVF_OIDC_JWKS_URL or set OVF_ALLOW_HS256_IN_PROD=1 for staging"
                .into(),
        );
    }
    if storage_backend == "postgres" && blob_backend == "memory" {
        return Err(
            "MemoryBlobStore is forbidden when OVF_ENV=production; configure OVF_S3_ENDPOINT or OVF_BLOB_DIR"
                .into(),
        );
    }
    Ok(())
}

pub type ConfiguredBlobStore = (Arc<dyn BlobStore>, &'static str);

pub fn init_blob_store() -> Result<ConfiguredBlobStore, Box<dyn std::error::Error>> {
    let primary = init_primary_blob_store()?;
    match env::var_os("OVF_CLOUD_PROVIDERS_FILE") {
        Some(file) => cloud::configure(primary, &std::fs::read(file)?),
        None => Ok(primary),
    }
}

fn init_primary_blob_store() -> Result<ConfiguredBlobStore, Box<dyn std::error::Error>> {
    if let Ok(endpoint) = env::var("OVF_S3_ENDPOINT") {
        if !endpoint.trim().is_empty() {
            let bucket = env::var("OVF_S3_BUCKET")
                .map_err(|_| "OVF_S3_BUCKET is required when OVF_S3_ENDPOINT is set")?;
            let region = env::var("OVF_S3_REGION").unwrap_or_else(|_| "us-east-1".into());
            let access_key_id = env::var("OVF_S3_ACCESS_KEY_ID")
                .map_err(|_| "OVF_S3_ACCESS_KEY_ID is required when OVF_S3_ENDPOINT is set")?;
            let secret_access_key = env::var("OVF_S3_SECRET_ACCESS_KEY")
                .map_err(|_| "OVF_S3_SECRET_ACCESS_KEY is required when OVF_S3_ENDPOINT is set")?;
            let store = S3BlobStore::new(S3BlobConfig {
                endpoint,
                bucket,
                region,
                access_key_id,
                secret_access_key,
            })?;
            return Ok((Arc::new(store), "s3"));
        }
    }
    if let Ok(dir) = env::var("OVF_BLOB_DIR") {
        if !dir.trim().is_empty() {
            return Ok((
                Arc::new(LocalFsBlobStore::new(PathBuf::from(dir))),
                "local_fs",
            ));
        }
    }
    Ok((Arc::new(MemoryBlobStore::new()), "memory"))
}

pub fn maybe_spawn_data_operation_worker(
    service: Arc<DocumentService>,
    shutdown: tokio::sync::watch::Receiver<bool>,
) -> Option<tokio::task::JoinHandle<()>> {
    if env::var("OVF_OUTBOX_WORKER").as_deref() != Ok("1") {
        return None;
    }
    let tenants = env::var("OVF_OUTBOX_TENANTS")
        .unwrap_or_default()
        .split(',')
        .filter_map(|id| Uuid::parse_str(id.trim()).ok())
        .collect();
    Some(ovf_engine::worker::spawn_data_operation_worker(
        service,
        Duration::from_secs(1),
        tenants,
        shutdown,
    ))
}

pub fn maybe_spawn_outbox_worker(
    service: Arc<DocumentService>,
    shutdown_rx: tokio::sync::watch::Receiver<bool>,
) -> Option<tokio::task::JoinHandle<()>> {
    if env::var("OVF_OUTBOX_WORKER").as_deref() != Ok("1") {
        return None;
    }
    let poll_secs = env::var("OVF_OUTBOX_POLL_SECS")
        .ok()
        .and_then(|s| s.parse::<u64>().ok())
        .unwrap_or(5)
        .clamp(1, 300);
    let seed_tenants: Vec<Uuid> = env::var("OVF_OUTBOX_TENANTS")
        .unwrap_or_default()
        .split(',')
        .filter_map(|raw| Uuid::parse_str(raw.trim()).ok())
        .collect();
    println!(
        "Background outbox worker enabled (poll: {poll_secs}s, seed tenants: {})",
        seed_tenants.len()
    );
    Some(spawn_outbox_worker(
        service,
        Duration::from_secs(poll_secs),
        seed_tenants,
        shutdown_rx,
    ))
}

pub async fn shutdown_signal() {
    let ctrl_c = async {
        let _ = tokio::signal::ctrl_c().await;
    };

    #[cfg(unix)]
    let terminate = async {
        if let Ok(mut sig) =
            tokio::signal::unix::signal(tokio::signal::unix::SignalKind::terminate())
        {
            sig.recv().await;
        }
    };

    #[cfg(not(unix))]
    let terminate = std::future::pending::<()>();

    tokio::select! {
        _ = ctrl_c => {},
        _ = terminate => {},
    }
}

pub async fn init_document_runtime(
    registry: Arc<AppRegistry>,
) -> Result<Option<DocumentRuntime>, Box<dyn std::error::Error>> {
    let Some((verifier, auth_mode)) = init_verifier()? else {
        return Ok(None);
    };
    let mode = runtime_mode_from_env();
    let allow_hs256 = env::var("OVF_ALLOW_HS256_IN_PROD").as_deref() == Ok("1");
    let doc_authz = Arc::new(CedarAuthorizer::new()?);
    let (blobs, blob_backend) = init_blob_store()?;
    let mail_sender = ovf_engine::mail::mailer_from_env()?;
    let validation_hooks = Arc::new(document_plugins::WasmDocumentHooks {
        operator: Arc::new(build_plugin_runtime()?),
        signed: document_plugins::configured_signed_runtimes()?,
    });

    if let Some(db_url) = env_non_empty("DATABASE_URL") {
        validate_production_config(&mode, auth_mode, "postgres", blob_backend, allow_hs256)
            .map_err(std::io::Error::other)?;
        let doc_store = Arc::new(PgDocumentStore::connect(&db_url).await?);
        if env::var("OVF_AUTO_MIGRATE").as_deref() == Ok("1") {
            doc_store.migrate().await?;
        }
        let mut service = DocumentService::new(registry, doc_authz, doc_store.clone())
                    .with_all_declared_workflows()
                    .with_data_operation_limits(
                        ovf_engine::data_operations::DataOperationLimits::from_env()?,
                    )
                    .with_blobs(blobs)
                    .with_validation_hooks(validation_hooks)
                    .with_mail_sender(mail_sender)
                    .with_marketplace(
                        marketplace::configured_catalog()?,
                        marketplace::configured_billing()?,
                    );
        service.team_chat = Some(ovf_engine::store::team_chat::TeamChat(doc_store.clone()));
        service.object_drive = personal_drive::configured(doc_store)?;
        let service = Arc::new(service);
        if service.object_drive.is_some() {
            personal_drive::maintenance(Arc::downgrade(&service));
        }
        return Ok(Some(DocumentRuntime {
            service,
            verifier,
            backend: "postgres",
            auth_mode,
        }));
    }

    if env::var("OVF_DEV_MEMORY_STORE").as_deref() == Ok("1") {
        validate_production_config(&mode, auth_mode, "memory", blob_backend, allow_hs256)
            .map_err(std::io::Error::other)?;
        eprintln!(
            "WARNING: OVF_DEV_MEMORY_STORE=1 enabled — documents are stored in ephemeral memory only."
        );
        return Ok(Some(DocumentRuntime {
            service: Arc::new(
                DocumentService::new(registry, doc_authz, Arc::new(MemoryDocumentStore::new()))
                    .with_all_declared_workflows()
                    .with_data_operation_limits(
                        ovf_engine::data_operations::DataOperationLimits::from_env()?,
                    )
                    .with_blobs(blobs)
                    .with_validation_hooks(validation_hooks)
                    .with_mail_sender(mail_sender)
                    .with_marketplace(
                        marketplace::configured_catalog()?,
                        marketplace::configured_billing()?,
                    ),
            ),
            verifier,
            backend: "memory",
            auth_mode,
        }));
    }

    Ok(None)
}
