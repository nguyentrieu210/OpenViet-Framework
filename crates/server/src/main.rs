use axum::{
    extract::{DefaultBodyLimit, Path, Query, State},
    http::{header, HeaderMap, HeaderValue, StatusCode},
    response::{IntoResponse, Response},
    routing::{get, post},
    Json, Router,
};
use chrono::NaiveDate;
use ovf_accounting::{
    account_ledger_to_csv, trial_balance_to_csv, AccountingAuthorizer, AccountingError,
    AccountingService, CreateAccountInput, CreateJournalInput, MemoryAccountingStore,
    PgAccountingStore,
};
use ovf_core::{AppManifest, AppRegistry, DocumentState, RegisteredDocType};
use ovf_engine::{
    CedarAuthorizer, DocumentService, EngineError, Hs256JwtVerifier, ListQuery,
    MemoryDocumentStore, OidcJwksVerifier, PgDocumentStore, Principal, TokenVerifier,
    DEFAULT_AUDIENCE, DEFAULT_ISSUER,
};
use ovf_plugins::{
    sample_plugin_manifest, PluginError, PluginManifest, PluginRuntime, SAMPLE_AUDIT_TAGGER_WAT,
};
use serde::Deserialize;
use serde_json::{json, Value};
use std::{env, path::PathBuf, sync::Arc};
use uuid::Uuid;

const WRITE_BODY_LIMIT: usize = 256 * 1024;
const VALIDATE_BODY_LIMIT: usize = 64 * 1024;

#[derive(Clone)]
pub struct DocumentRuntime {
    pub service: Arc<DocumentService>,
    pub accounting: Arc<AccountingService>,
    pub verifier: Arc<dyn TokenVerifier>,
    pub backend: &'static str,
    pub auth_mode: &'static str,
}

#[derive(Clone)]
pub struct AppState {
    pub registry: Arc<AppRegistry>,
    pub plugins: Arc<PluginRuntime>,
    pub documents: Option<DocumentRuntime>,
}

struct ApiError(StatusCode, Value);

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

impl From<AccountingError> for ApiError {
    fn from(err: AccountingError) -> Self {
        match err {
            AccountingError::Denied => Self(
                StatusCode::FORBIDDEN,
                json!({"error": "forbidden", "message": "access denied"}),
            ),
            AccountingError::NotFound => Self(
                StatusCode::NOT_FOUND,
                json!({"error": "not_found", "message": "accounting resource not found"}),
            ),
            AccountingError::Validation(msg) => Self(
                StatusCode::UNPROCESSABLE_ENTITY,
                json!({"error": "validation_failed", "message": msg}),
            ),
            AccountingError::Conflict(msg) => Self(
                StatusCode::CONFLICT,
                json!({"error": "conflict", "message": msg}),
            ),
            AccountingError::BadRequest(msg) => Self(
                StatusCode::BAD_REQUEST,
                json!({"error": "bad_request", "message": msg}),
            ),
            AccountingError::Internal(_)
            | AccountingError::Db(_)
            | AccountingError::Migration(_) => Self(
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

fn require_runtime(state: &AppState) -> Result<&DocumentRuntime, ApiError> {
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

async fn authenticate(
    runtime: &DocumentRuntime,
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
    runtime
        .verifier
        .verify_bearer(token.trim())
        .await
        .map_err(ApiError::from)
}

async fn health(State(state): State<AppState>) -> Json<Value> {
    let (documents_enabled, storage_backend, auth_mode) = match &state.documents {
        Some(rt) => (true, rt.backend, rt.auth_mode),
        None => (false, "disabled", "disabled"),
    };
    Json(json!({
        "status": "ok",
        "mode": "development",
        "platform": "OpenVietFramework",
        "apps": state.registry.applications().len(),
        "doctypes": state.registry.doctypes().len(),
        "plugins": state.plugins.list_plugins().len(),
        "documents_enabled": documents_enabled,
        "storage_backend": storage_backend,
        "auth_mode": auth_mode
    }))
}

async fn apps(State(state): State<AppState>) -> Json<Vec<AppManifest>> {
    Json(state.registry.applications())
}

async fn metadata(State(state): State<AppState>) -> Json<Vec<RegisteredDocType>> {
    Json(state.registry.doctypes())
}

async fn doctype(
    State(state): State<AppState>,
    Path((app, name)): Path<(String, String)>,
) -> Result<Json<RegisteredDocType>, StatusCode> {
    state
        .registry
        .doctype(&app, &name)
        .map(Json)
        .ok_or(StatusCode::NOT_FOUND)
}

async fn validate_document(
    State(state): State<AppState>,
    Path((app, name)): Path<(String, String)>,
    Json(payload): Json<Value>,
) -> (StatusCode, Json<Value>) {
    let Some(doc) = state.registry.doctype(&app, &name) else {
        return (
            StatusCode::NOT_FOUND,
            Json(json!({
                "valid": false,
                "error": "doctype_not_found",
                "app": app,
                "doctype": name
            })),
        );
    };

    match state.registry.validate_document(&app, &name, &payload) {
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
    }
}

async fn auth_me(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> Result<Json<Principal>, ApiError> {
    let runtime = require_runtime(&state)?;
    let principal = authenticate(runtime, &headers).await?;
    Ok(Json(principal))
}

#[derive(Debug, Deserialize)]
struct ListParams {
    status: Option<DocumentState>,
    limit: Option<u32>,
    offset: Option<u32>,
}

async fn list_docs(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path((app, doctype)): Path<(String, String)>,
    Query(params): Query<ListParams>,
) -> Result<Json<ovf_engine::ListResult>, ApiError> {
    let runtime = require_runtime(&state)?;
    let actor = authenticate(runtime, &headers).await?;
    let query = ListQuery::bounded(params.status, params.limit, params.offset);
    let result = runtime.service.list(&actor, &app, &doctype, query).await?;
    Ok(Json(result))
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

// --- SPEC 010 Accounting & SPEC 009 Reporting ---

#[derive(Debug, Deserialize)]
struct CompanyQuery {
    company: String,
}

async fn list_accounts(
    State(state): State<AppState>,
    headers: HeaderMap,
    Query(q): Query<CompanyQuery>,
) -> Result<Json<Vec<ovf_accounting::Account>>, ApiError> {
    let runtime = require_runtime(&state)?;
    let actor = authenticate(runtime, &headers).await?;
    let rows = runtime.accounting.list_accounts(&actor, &q.company).await?;
    Ok(Json(rows))
}

async fn create_account(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(input): Json<CreateAccountInput>,
) -> Result<(StatusCode, Json<ovf_accounting::Account>), ApiError> {
    let runtime = require_runtime(&state)?;
    let actor = authenticate(runtime, &headers).await?;
    let acct = runtime.accounting.create_account(&actor, input).await?;
    Ok((StatusCode::CREATED, Json(acct)))
}

async fn list_journals(
    State(state): State<AppState>,
    headers: HeaderMap,
    Query(q): Query<CompanyQuery>,
) -> Result<Json<Vec<ovf_accounting::JournalEntry>>, ApiError> {
    let runtime = require_runtime(&state)?;
    let actor = authenticate(runtime, &headers).await?;
    let rows = runtime.accounting.list_journals(&actor, &q.company).await?;
    Ok(Json(rows))
}

async fn create_journal(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(input): Json<CreateJournalInput>,
) -> Result<(StatusCode, Json<ovf_accounting::JournalEntry>), ApiError> {
    let runtime = require_runtime(&state)?;
    let actor = authenticate(runtime, &headers).await?;
    let idempotency_key = headers
        .get("idempotency-key")
        .and_then(|v| v.to_str().ok())
        .map(str::to_string);
    let entry = runtime
        .accounting
        .create_journal_draft(&actor, input, idempotency_key)
        .await?;
    Ok((StatusCode::CREATED, Json(entry)))
}

#[derive(Debug, Deserialize)]
struct PostJournalRequest {
    company_code: String,
    expected_version: i64,
}

async fn post_journal(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(id): Path<Uuid>,
    Json(body): Json<PostJournalRequest>,
) -> Result<Json<ovf_accounting::JournalEntry>, ApiError> {
    let runtime = require_runtime(&state)?;
    let actor = authenticate(runtime, &headers).await?;
    let posted = runtime
        .accounting
        .post_journal(&actor, &body.company_code, id, body.expected_version)
        .await?;
    Ok(Json(posted))
}

#[derive(Debug, Deserialize)]
struct ReverseJournalRequest {
    company_code: String,
    expected_version: i64,
    reversal_date: NaiveDate,
    reason: String,
}

async fn reverse_journal(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(id): Path<Uuid>,
    Json(body): Json<ReverseJournalRequest>,
) -> Result<Json<Value>, ApiError> {
    let runtime = require_runtime(&state)?;
    let actor = authenticate(runtime, &headers).await?;
    let idempotency_key = headers
        .get("idempotency-key")
        .and_then(|v| v.to_str().ok())
        .map(str::to_string);
    let (original, reversal) = runtime
        .accounting
        .reverse_journal(
            &actor,
            &body.company_code,
            id,
            body.expected_version,
            body.reversal_date,
            &body.reason,
            idempotency_key,
        )
        .await?;
    Ok(Json(json!({ "original": original, "reversal": reversal })))
}

#[derive(Debug, Deserialize)]
struct TrialBalanceQuery {
    company: String,
    as_of: Option<NaiveDate>,
    format: Option<String>,
}

fn csv_response(filename: &str, body: String) -> Response {
    let mut resp = (StatusCode::OK, body).into_response();
    resp.headers_mut().insert(
        header::CONTENT_TYPE,
        HeaderValue::from_static("text/csv; charset=utf-8"),
    );
    if let Ok(val) = HeaderValue::from_str(&format!("attachment; filename=\"{filename}\"")) {
        resp.headers_mut().insert(header::CONTENT_DISPOSITION, val);
    }
    resp
}

async fn report_trial_balance(
    State(state): State<AppState>,
    headers: HeaderMap,
    Query(q): Query<TrialBalanceQuery>,
) -> Result<Response, ApiError> {
    let runtime = require_runtime(&state)?;
    let actor = authenticate(runtime, &headers).await?;
    let report = runtime
        .accounting
        .trial_balance_report(&actor, &q.company, q.as_of)
        .await?;
    if q.format.as_deref() == Some("csv") {
        let csv = trial_balance_to_csv(&report);
        Ok(csv_response("trial-balance.csv", csv))
    } else {
        Ok(Json(report).into_response())
    }
}

#[derive(Debug, Deserialize)]
struct AccountLedgerQuery {
    company: String,
    account: String,
    from: Option<NaiveDate>,
    to: Option<NaiveDate>,
    format: Option<String>,
}

async fn report_account_ledger(
    State(state): State<AppState>,
    headers: HeaderMap,
    Query(q): Query<AccountLedgerQuery>,
) -> Result<Response, ApiError> {
    let runtime = require_runtime(&state)?;
    let actor = authenticate(runtime, &headers).await?;
    let report = runtime
        .accounting
        .account_ledger_report(&actor, &q.company, &q.account, q.from, q.to)
        .await?;
    if q.format.as_deref() == Some("csv") {
        let csv = account_ledger_to_csv(&report);
        Ok(csv_response("account-ledger.csv", csv))
    } else {
        Ok(Json(report).into_response())
    }
}

// --- SPEC 019 Wasmtime Plugin SDK ---

async fn list_plugins(State(state): State<AppState>) -> Json<Vec<PluginManifest>> {
    Json(state.plugins.list_plugins())
}

async fn run_plugin_validate(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(id): Path<String>,
    Json(payload): Json<Value>,
) -> Result<Json<ovf_plugins::PluginExecutionReport>, ApiError> {
    let runtime = require_runtime(&state)?;
    let _actor = authenticate(runtime, &headers).await?;
    let plugins = state.plugins.clone();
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

pub fn build_registry() -> Result<AppRegistry, Box<dyn std::error::Error>> {
    let mut manifests: Vec<AppManifest> = Vec::new();
    let demo: AppManifest =
        serde_json::from_str(include_str!("../../../examples/demo-app/app.json"))?;
    manifests.push(demo);

    if let Ok(dir) = env::var("OVF_MODULES_DIR") {
        let from_dir = AppRegistry::load_manifests_from_dir(&PathBuf::from(dir))
            .map_err(std::io::Error::other)?;
        manifests.extend(from_dir);
    } else {
        let default_dir = PathBuf::from("modules");
        if default_dir.is_dir() {
            let from_dir =
                AppRegistry::load_manifests_from_dir(&default_dir).map_err(std::io::Error::other)?;
            manifests.extend(from_dir);
        } else {
            let hrm: AppManifest =
                serde_json::from_str(include_str!("../../../modules/hrm/app.json"))?;
            manifests.push(hrm);
        }
    }

    let mut registry = AppRegistry::default();
    registry
        .register_all(manifests)
        .map_err(std::io::Error::other)?;
    Ok(registry)
}

pub fn build_plugin_runtime() -> Result<PluginRuntime, Box<dyn std::error::Error>> {
    let mut rt = PluginRuntime::new()?;
    rt.register(sample_plugin_manifest(), SAMPLE_AUDIT_TAGGER_WAT.as_bytes())?;
    Ok(rt)
}

pub fn build_router(state: AppState) -> Router {
    Router::new()
        .route("/api/health", get(health))
        .route("/api/apps", get(apps))
        .route("/api/doctypes", get(metadata))
        .route("/api/doctypes/{app}/{name}", get(doctype))
        .route(
            "/api/doctypes/{app}/{name}/validate",
            post(validate_document).layer(DefaultBodyLimit::max(VALIDATE_BODY_LIMIT)),
        )
        .route("/api/auth/me", get(auth_me))
        .route(
            "/api/docs/{app}/{doctype}",
            get(list_docs)
                .post(create_doc)
                .layer(DefaultBodyLimit::max(WRITE_BODY_LIMIT)),
        )
        .route("/api/docs/{app}/{doctype}/lookup", get(lookup_docs))
        .route(
            "/api/docs/{app}/{doctype}/{id}",
            get(read_doc)
                .patch(update_doc)
                .layer(DefaultBodyLimit::max(WRITE_BODY_LIMIT)),
        )
        .route(
            "/api/docs/{app}/{doctype}/{id}/submit",
            post(submit_doc).layer(DefaultBodyLimit::max(VALIDATE_BODY_LIMIT)),
        )
        .route(
            "/api/docs/{app}/{doctype}/{id}/cancel",
            post(cancel_doc).layer(DefaultBodyLimit::max(VALIDATE_BODY_LIMIT)),
        )
        .route("/api/docs/{app}/{doctype}/{id}/actions", get(available_actions))
        .route(
            "/api/docs/{app}/{doctype}/{id}/workflow",
            post(execute_workflow).layer(DefaultBodyLimit::max(VALIDATE_BODY_LIMIT)),
        )
        .route("/api/docs/{app}/{doctype}/{id}/audit", get(audit_doc))
        .route("/api/outbox", get(list_outbox))
        .route(
            "/api/accounting/accounts",
            get(list_accounts)
                .post(create_account)
                .layer(DefaultBodyLimit::max(VALIDATE_BODY_LIMIT)),
        )
        .route(
            "/api/accounting/journals",
            get(list_journals)
                .post(create_journal)
                .layer(DefaultBodyLimit::max(WRITE_BODY_LIMIT)),
        )
        .route(
            "/api/accounting/journals/{id}/post",
            post(post_journal).layer(DefaultBodyLimit::max(VALIDATE_BODY_LIMIT)),
        )
        .route(
            "/api/accounting/journals/{id}/reverse",
            post(reverse_journal).layer(DefaultBodyLimit::max(VALIDATE_BODY_LIMIT)),
        )
        .route("/api/accounting/reports/trial-balance", get(report_trial_balance))
        .route("/api/accounting/reports/ledger", get(report_account_ledger))
        .route("/api/plugins", get(list_plugins))
        .route(
            "/api/plugins/{id}/validate",
            post(run_plugin_validate).layer(DefaultBodyLimit::max(VALIDATE_BODY_LIMIT)),
        )
        .with_state(state)
}

type ConfiguredVerifier = (Arc<dyn TokenVerifier>, &'static str);

fn init_verifier() -> Result<Option<ConfiguredVerifier>, Box<dyn std::error::Error>> {
    if let Ok(jwks_url) = env::var("OVF_OIDC_JWKS_URL") {
        let issuer = env::var("OVF_OIDC_ISSUER")
            .map_err(|_| "OVF_OIDC_ISSUER must be set when OVF_OIDC_JWKS_URL is configured")?;
        let audience = env::var("OVF_OIDC_AUDIENCE").unwrap_or_else(|_| DEFAULT_AUDIENCE.into());
        let verifier = Arc::new(OidcJwksVerifier::new(jwks_url, issuer, audience)?);
        return Ok(Some((verifier, "oidc_jwks")));
    }
    if let Ok(secret) = env::var("OVF_AUTH_SECRET") {
        let issuer = env::var("OVF_AUTH_ISSUER").unwrap_or_else(|_| DEFAULT_ISSUER.into());
        let audience = env::var("OVF_AUTH_AUDIENCE").unwrap_or_else(|_| DEFAULT_AUDIENCE.into());
        let verifier = Arc::new(Hs256JwtVerifier::new(
            secret.into_bytes(),
            issuer,
            audience,
        )?);
        return Ok(Some((verifier, "hs256_dev")));
    }
    Ok(None)
}

async fn init_document_runtime(
    registry: Arc<AppRegistry>,
) -> Result<Option<DocumentRuntime>, Box<dyn std::error::Error>> {
    let Some((verifier, auth_mode)) = init_verifier()? else {
        return Ok(None);
    };
    let doc_authz = Arc::new(CedarAuthorizer::new()?);
    let acc_authz = Arc::new(AccountingAuthorizer::new()?);

    if let Ok(db_url) = env::var("DATABASE_URL") {
        let doc_store = Arc::new(PgDocumentStore::connect(&db_url).await?);
        let acc_store = Arc::new(PgAccountingStore::connect(&db_url).await?);
        return Ok(Some(DocumentRuntime {
            service: Arc::new(DocumentService::new(registry, doc_authz, doc_store)),
            accounting: Arc::new(AccountingService::new(acc_authz, acc_store)),
            verifier,
            backend: "postgres",
            auth_mode,
        }));
    }

    if env::var("OVF_DEV_MEMORY_STORE").as_deref() == Ok("1") {
        eprintln!(
            "WARNING: OVF_DEV_MEMORY_STORE=1 enabled — documents and accounting ledger are stored in ephemeral memory only."
        );
        return Ok(Some(DocumentRuntime {
            service: Arc::new(DocumentService::new(
                registry,
                doc_authz,
                Arc::new(MemoryDocumentStore::new()),
            )),
            accounting: Arc::new(AccountingService::new(
                acc_authz,
                Arc::new(MemoryAccountingStore::new()),
            )),
            verifier,
            backend: "memory",
            auth_mode,
        }));
    }

    Ok(None)
}

#[tokio::main]
async fn main() -> Result<(), Box<dyn std::error::Error>> {
    let registry = Arc::new(build_registry()?);
    let plugins = Arc::new(build_plugin_runtime()?);
    let documents = init_document_runtime(registry.clone()).await?;
    let backend = documents.as_ref().map_or("disabled", |d| d.backend);
    let auth_mode = documents.as_ref().map_or("disabled", |d| d.auth_mode);
    let app = build_router(AppState {
        registry,
        plugins,
        documents,
    });
    let listener = tokio::net::TcpListener::bind("127.0.0.1:8080").await?;
    println!(
        "OpenVietFramework dev API: http://127.0.0.1:8080 (storage: {backend}, auth: {auth_mode})"
    );
    axum::serve(listener, app).await?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use axum::{
        body::Body,
        http::{Method, Request},
    };
    use http_body_util::BodyExt;
    use ovf_engine::Role;
    use tower::ServiceExt;

    const TEST_SECRET: &[u8] = b"0123456789abcdef0123456789abcdef";

    fn metadata_only_app() -> Router {
        build_router(AppState {
            registry: Arc::new(build_registry().unwrap()),
            plugins: Arc::new(build_plugin_runtime().unwrap()),
            documents: None,
        })
    }

    fn authenticated_app() -> (Router, Hs256JwtVerifier) {
        let registry = Arc::new(build_registry().unwrap());
        let plugins = Arc::new(build_plugin_runtime().unwrap());
        let verifier =
            Hs256JwtVerifier::new(TEST_SECRET, DEFAULT_ISSUER, DEFAULT_AUDIENCE).unwrap();
        let router = build_router(AppState {
            registry: registry.clone(),
            plugins,
            documents: Some(DocumentRuntime {
                service: Arc::new(DocumentService::new(
                    registry,
                    Arc::new(CedarAuthorizer::new().unwrap()),
                    Arc::new(MemoryDocumentStore::new()),
                )),
                accounting: Arc::new(AccountingService::new(
                    Arc::new(AccountingAuthorizer::new().unwrap()),
                    Arc::new(MemoryAccountingStore::new()),
                )),
                verifier: Arc::new(verifier.clone()),
                backend: "memory",
                auth_mode: "hs256_dev",
            }),
        });
        (router, verifier)
    }

    async fn json_body(response: Response) -> Value {
        let bytes = response.into_body().collect().await.unwrap().to_bytes();
        serde_json::from_slice(&bytes).unwrap()
    }

    async fn text_body(response: Response) -> String {
        let bytes = response.into_body().collect().await.unwrap().to_bytes();
        String::from_utf8(bytes.to_vec()).unwrap()
    }

    #[tokio::test]
    async fn health_apps_doctypes_and_plugins_endpoints() {
        let app = metadata_only_app();

        let res = app
            .clone()
            .oneshot(Request::get("/api/health").body(Body::empty()).unwrap())
            .await
            .unwrap();
        assert_eq!(res.status(), StatusCode::OK);
        let body = json_body(res).await;
        assert_eq!(body["platform"], "OpenVietFramework");
        assert_eq!(body["apps"], 2);
        assert_eq!(body["doctypes"], 8);
        assert_eq!(body["plugins"], 1);
        assert_eq!(body["documents_enabled"], false);

        let res = app
            .clone()
            .oneshot(Request::get("/api/plugins").body(Body::empty()).unwrap())
            .await
            .unwrap();
        assert_eq!(res.status(), StatusCode::OK);
        let plugins = json_body(res).await;
        assert_eq!(plugins[0]["id"], "sample-audit-tagger");

        let res = app
            .clone()
            .oneshot(
                Request::get("/api/doctypes/hrm/LeaveRequest")
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(res.status(), StatusCode::OK);

        let res = app
            .oneshot(
                Request::get("/api/docs/demo/Task")
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(res.status(), StatusCode::SERVICE_UNAVAILABLE);
    }

    #[tokio::test]
    async fn validate_endpoint_accepts_valid_and_rejects_invalid_payloads() {
        let app = metadata_only_app();

        let valid_req = Request::builder()
            .method(Method::POST)
            .uri("/api/doctypes/demo/ExpenseClaim/validate")
            .header(header::CONTENT_TYPE, "application/json")
            .body(Body::from(
                json!({
                    "requester": "EMP-001",
                    "claim_date": "2026-12-08",
                    "category": "travel",
                    "amount_vnd": "2500000",
                    "currency": "VND",
                    "items": [
                        {"expense_type": "travel", "description": "Vé máy bay", "qty": 1, "amount_vnd": "2500000"}
                    ],
                    "justification": "Đi công tác khách hàng"
                })
                .to_string(),
            ))
            .unwrap();
        let res = app.clone().oneshot(valid_req).await.unwrap();
        assert_eq!(res.status(), StatusCode::OK);

        let invalid_req = Request::builder()
            .method(Method::POST)
            .uri("/api/doctypes/demo/ExpenseClaim/validate")
            .header(header::CONTENT_TYPE, "application/json")
            .body(Body::from(
                json!({
                    "requester": "EMP-001",
                    "claim_date": "2026-02-30",
                    "category": "invalid",
                    "amount_vnd": 2500000,
                    "currency": "VND",
                    "items": [
                        {"expense_type": "invalid_kind", "description": " ", "qty": 1, "amount_vnd": "100"}
                    ],
                    "justification": " ",
                    "extra": true
                })
                .to_string(),
            ))
            .unwrap();
        let res = app.oneshot(invalid_req).await.unwrap();
        assert_eq!(res.status(), StatusCode::UNPROCESSABLE_ENTITY);
        let body = json_body(res).await;
        assert_eq!(body["errors"].as_array().unwrap().len(), 7);
    }

    #[tokio::test]
    async fn authenticated_documents_accounting_reports_and_wasmtime_plugin() {
        let (app, verifier) = authenticated_app();
        let tenant_a = Uuid::new_v4();

        let admin_token = verifier
            .issue_token(
                &Principal::from_verified(tenant_a, "cfo".into(), [Role::Admin]).unwrap(),
                300,
            )
            .unwrap();
        let editor_token = verifier
            .issue_token(
                &Principal::from_verified(tenant_a, "alice".into(), [Role::Editor]).unwrap(),
                300,
            )
            .unwrap();
        let approver_token = verifier
            .issue_token(
                &Principal::from_verified(tenant_a, "bob".into(), [Role::Approver]).unwrap(),
                300,
            )
            .unwrap();

        // 1. Wasmtime plugin execution via authenticated HTTP endpoint
        let res = app
            .clone()
            .oneshot(
                Request::builder()
                    .method(Method::POST)
                    .uri("/api/plugins/sample-audit-tagger/validate")
                    .header(header::AUTHORIZATION, format!("Bearer {editor_token}"))
                    .header(header::CONTENT_TYPE, "application/json")
                    .body(Body::from(json!({"amount_vnd": "1000000"}).to_string()))
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(res.status(), StatusCode::OK);
        let plugin_report = json_body(res).await;
        assert_eq!(plugin_report["result"]["ok"], true);
        assert_eq!(plugin_report["logs"][0], "sample-audit-tagger invoked");

        // 2. Accounting: create accounts (admin), draft journal (editor), post (approver), trial balance JSON & CSV
        for (code, name, acct_type) in [
            ("111", "Tiền mặt", "asset"),
            ("642", "Chi phí quản lý", "expense"),
        ] {
            let res = app
                .clone()
                .oneshot(
                    Request::builder()
                        .method(Method::POST)
                        .uri("/api/accounting/accounts")
                        .header(header::AUTHORIZATION, format!("Bearer {admin_token}"))
                        .header(header::CONTENT_TYPE, "application/json")
                        .body(Body::from(
                            json!({
                                "company_code": "OVF-VN",
                                "code": code,
                                "name": name,
                                "account_type": acct_type,
                                "currency": "VND"
                            })
                            .to_string(),
                        ))
                        .unwrap(),
                )
                .await
                .unwrap();
            assert_eq!(res.status(), StatusCode::CREATED);
        }

        let res = app
            .clone()
            .oneshot(
                Request::builder()
                    .method(Method::POST)
                    .uri("/api/accounting/journals")
                    .header(header::AUTHORIZATION, format!("Bearer {editor_token}"))
                    .header(header::CONTENT_TYPE, "application/json")
                    .body(Body::from(
                        json!({
                            "company_code": "OVF-VN",
                            "posting_date": "2026-12-08",
                            "currency": "VND",
                            "memo": "Chi tiền văn phòng phẩm",
                            "lines": [
                                {"account_code": "642", "debit": "1500000", "credit": "0"},
                                {"account_code": "111", "debit": "0", "credit": "1500000"}
                            ]
                        })
                        .to_string(),
                    ))
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(res.status(), StatusCode::CREATED);
        let draft = json_body(res).await;
        let je_id = draft["id"].as_str().unwrap().to_string();

        let res = app
            .clone()
            .oneshot(
                Request::builder()
                    .method(Method::POST)
                    .uri(format!("/api/accounting/journals/{je_id}/post"))
                    .header(header::AUTHORIZATION, format!("Bearer {approver_token}"))
                    .header(header::CONTENT_TYPE, "application/json")
                    .body(Body::from(
                        json!({"company_code": "OVF-VN", "expected_version": 1}).to_string(),
                    ))
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(res.status(), StatusCode::OK);
        let posted = json_body(res).await;
        assert_eq!(posted["entry_no"], "JE-2026-0001");

        // Trial Balance CSV export
        let res = app
            .clone()
            .oneshot(
                Request::get("/api/accounting/reports/trial-balance?company=OVF-VN&format=csv")
                    .header(header::AUTHORIZATION, format!("Bearer {approver_token}"))
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(res.status(), StatusCode::OK);
        let csv = text_body(res).await;
        assert!(csv.contains("TOTAL,,,,1500000,1500000,0"));

        // Reverse journal
        let res = app
            .oneshot(
                Request::builder()
                    .method(Method::POST)
                    .uri(format!("/api/accounting/journals/{je_id}/reverse"))
                    .header(header::AUTHORIZATION, format!("Bearer {approver_token}"))
                    .header(header::CONTENT_TYPE, "application/json")
                    .body(Body::from(
                        json!({
                            "company_code": "OVF-VN",
                            "expected_version": 2,
                            "reversal_date": "2026-12-08",
                            "reason": "Điều chỉnh nhầm kỳ"
                        })
                        .to_string(),
                    ))
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(res.status(), StatusCode::OK);
        let rev_body = json_body(res).await;
        assert_eq!(rev_body["original"]["status"], "reversed");
        assert_eq!(rev_body["reversal"]["entry_no"], "JE-2026-0002");
    }
}
