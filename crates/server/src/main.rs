use axum::{
    extract::{DefaultBodyLimit, Path, Query, State},
    http::{header, HeaderMap, StatusCode},
    response::{IntoResponse, Response},
    routing::{get, post},
    Json, Router,
};
use ovf_core::{AppManifest, AppRegistry, DocumentState, RegisteredDocType};
use ovf_engine::{
    CedarAuthorizer, DocumentService, EngineError, Hs256JwtVerifier, ListQuery,
    MemoryDocumentStore, PgDocumentStore, Principal, TokenVerifier, DEFAULT_AUDIENCE,
    DEFAULT_ISSUER,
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
    pub verifier: Arc<dyn TokenVerifier>,
    pub backend: &'static str,
}

#[derive(Clone)]
pub struct AppState {
    pub registry: Arc<AppRegistry>,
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

fn require_runtime(state: &AppState) -> Result<&DocumentRuntime, ApiError> {
    state.documents.as_ref().ok_or_else(|| {
        ApiError(
            StatusCode::SERVICE_UNAVAILABLE,
            json!({
                "error": "document_engine_unavailable",
                "message": "Configure OVF_AUTH_SECRET and DATABASE_URL (or OVF_DEV_MEMORY_STORE=1 for local dev) to enable document APIs."
            }),
        )
    })
}

fn authenticate(runtime: &DocumentRuntime, headers: &HeaderMap) -> Result<Principal, ApiError> {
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
        .map_err(ApiError::from)
}

async fn health(State(state): State<AppState>) -> Json<Value> {
    let (documents_enabled, storage_backend) = match &state.documents {
        Some(rt) => (true, rt.backend),
        None => (false, "disabled"),
    };
    Json(json!({
        "status": "ok",
        "mode": "development",
        "platform": "OpenVietFramework",
        "apps": state.registry.applications().len(),
        "doctypes": state.registry.doctypes().len(),
        "documents_enabled": documents_enabled,
        "storage_backend": storage_backend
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
    let principal = authenticate(runtime, &headers)?;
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
    let actor = authenticate(runtime, &headers)?;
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
    let actor = authenticate(runtime, &headers)?;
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
    let actor = authenticate(runtime, &headers)?;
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
    let actor = authenticate(runtime, &headers)?;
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
    let actor = authenticate(runtime, &headers)?;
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
    let actor = authenticate(runtime, &headers)?;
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
    let actor = authenticate(runtime, &headers)?;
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
    let actor = authenticate(runtime, &headers)?;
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
    let actor = authenticate(runtime, &headers)?;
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
    let actor = authenticate(runtime, &headers)?;
    let events = runtime.service.list_outbox(&actor, params.limit).await?;
    Ok(Json(events))
}

async fn audit_doc(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path((app, doctype, id)): Path<(String, String, Uuid)>,
) -> Result<Json<Vec<ovf_engine::AuditEntry>>, ApiError> {
    let runtime = require_runtime(&state)?;
    let actor = authenticate(runtime, &headers)?;
    let entries = runtime.service.audit(&actor, &app, &doctype, id).await?;
    Ok(Json(entries))
}

pub fn build_registry() -> Result<AppRegistry, Box<dyn std::error::Error>> {
    let mut manifests: Vec<AppManifest> = Vec::new();
    // Always include the trusted bundled demo manifest as baseline.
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
        .with_state(state)
}

async fn init_document_runtime(
    registry: Arc<AppRegistry>,
) -> Result<Option<DocumentRuntime>, Box<dyn std::error::Error>> {
    let Ok(secret) = env::var("OVF_AUTH_SECRET") else {
        return Ok(None);
    };
    let issuer = env::var("OVF_AUTH_ISSUER").unwrap_or_else(|_| DEFAULT_ISSUER.into());
    let audience = env::var("OVF_AUTH_AUDIENCE").unwrap_or_else(|_| DEFAULT_AUDIENCE.into());
    let verifier = Arc::new(Hs256JwtVerifier::new(
        secret.into_bytes(),
        issuer,
        audience,
    )?);
    let authorizer = Arc::new(CedarAuthorizer::new()?);

    if let Ok(db_url) = env::var("DATABASE_URL") {
        let store = Arc::new(PgDocumentStore::connect(&db_url).await?);
        let service = Arc::new(DocumentService::new(registry, authorizer, store));
        return Ok(Some(DocumentRuntime {
            service,
            verifier,
            backend: "postgres",
        }));
    }

    if env::var("OVF_DEV_MEMORY_STORE").as_deref() == Ok("1") {
        let store = Arc::new(MemoryDocumentStore::new());
        let service = Arc::new(DocumentService::new(registry, authorizer, store));
        eprintln!(
            "WARNING: OVF_DEV_MEMORY_STORE=1 enabled — documents are stored in ephemeral memory only."
        );
        return Ok(Some(DocumentRuntime {
            service,
            verifier,
            backend: "memory",
        }));
    }

    Ok(None)
}

#[tokio::main]
async fn main() -> Result<(), Box<dyn std::error::Error>> {
    let registry = Arc::new(build_registry()?);
    let documents = init_document_runtime(registry.clone()).await?;
    let backend = documents.as_ref().map_or("disabled", |d| d.backend);
    let app = build_router(AppState {
        registry,
        documents,
    });
    let listener = tokio::net::TcpListener::bind("127.0.0.1:8080").await?;
    println!("OpenVietFramework dev API: http://127.0.0.1:8080 (documents: {backend})");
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
            documents: None,
        })
    }

    fn authenticated_app() -> (Router, Hs256JwtVerifier) {
        let registry = Arc::new(build_registry().unwrap());
        let verifier =
            Hs256JwtVerifier::new(TEST_SECRET, DEFAULT_ISSUER, DEFAULT_AUDIENCE).unwrap();
        let store = Arc::new(MemoryDocumentStore::new());
        let service = Arc::new(DocumentService::new(
            registry.clone(),
            Arc::new(CedarAuthorizer::new().unwrap()),
            store,
        ));
        let router = build_router(AppState {
            registry,
            documents: Some(DocumentRuntime {
                service,
                verifier: Arc::new(verifier.clone()),
                backend: "memory",
            }),
        });
        (router, verifier)
    }

    async fn json_body(response: Response) -> Value {
        let bytes = response.into_body().collect().await.unwrap().to_bytes();
        serde_json::from_slice(&bytes).unwrap()
    }

    #[tokio::test]
    async fn health_apps_and_doctypes_endpoints() {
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
        assert_eq!(body["documents_enabled"], false);

        // Cross-app HRM module DocType is discoverable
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
        let hrm_doc = json_body(res).await;
        assert_eq!(hrm_doc["app"], "hrm");
        assert_eq!(hrm_doc["name"], "LeaveRequest");

        // Documents API fails closed with 503 when not configured
        let res = app
            .clone()
            .oneshot(
                Request::get("/api/docs/demo/Task")
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(res.status(), StatusCode::SERVICE_UNAVAILABLE);

        let res = app
            .clone()
            .oneshot(
                Request::get("/api/doctypes/demo/ExpenseClaim")
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(res.status(), StatusCode::OK);
        let body = json_body(res).await;
        assert_eq!(body["app"], "demo");
        assert_eq!(body["name"], "ExpenseClaim");
        assert_eq!(body["is_submittable"], true);

        let res = app
            .oneshot(
                Request::get("/api/doctypes/demo/Missing")
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(res.status(), StatusCode::NOT_FOUND);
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
        let body = json_body(res).await;
        assert_eq!(body["valid"], true);
        assert_eq!(body["errors"].as_array().unwrap().len(), 0);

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
        let res = app.clone().oneshot(invalid_req).await.unwrap();
        assert_eq!(res.status(), StatusCode::UNPROCESSABLE_ENTITY);
        let body = json_body(res).await;
        assert_eq!(body["valid"], false);
        assert_eq!(body["errors"].as_array().unwrap().len(), 7);
    }

    #[tokio::test]
    async fn authenticated_crud_lifecycle_cedar_and_tenant_isolation() {
        let (app, verifier) = authenticated_app();
        let tenant_a = Uuid::new_v4();
        let tenant_b = Uuid::new_v4();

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
        let other_admin_token = verifier
            .issue_token(
                &Principal::from_verified(tenant_b, "mallory".into(), [Role::Admin]).unwrap(),
                300,
            )
            .unwrap();

        // Unauthenticated -> 401
        let res = app
            .clone()
            .oneshot(
                Request::get("/api/docs/demo/ExpenseClaim")
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(res.status(), StatusCode::UNAUTHORIZED);

        // /api/auth/me returns verified principal
        let res = app
            .clone()
            .oneshot(
                Request::get("/api/auth/me")
                    .header(header::AUTHORIZATION, format!("Bearer {editor_token}"))
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(res.status(), StatusCode::OK);
        let me = json_body(res).await;
        assert_eq!(me["user_id"], "alice");
        assert_eq!(me["tenant_id"], tenant_a.to_string());

        // Create ExpenseClaim as editor with Idempotency-Key & child items
        let payload = json!({
            "data": {
                "requester": "EMP-0001",
                "claim_date": "2026-12-08",
                "category": "travel",
                "amount_vnd": "2500000",
                "currency": "VND",
                "items": [
                    {"expense_type": "travel", "description": "Vé máy bay", "qty": 1, "amount_vnd": "2500000"}
                ],
                "justification": "Đi công tác"
            }
        });
        let create_req = Request::builder()
            .method(Method::POST)
            .uri("/api/docs/demo/ExpenseClaim")
            .header(header::AUTHORIZATION, format!("Bearer {editor_token}"))
            .header(header::CONTENT_TYPE, "application/json")
            .header("idempotency-key", "claim-001")
            .body(Body::from(payload.to_string()))
            .unwrap();
        let res = app.clone().oneshot(create_req).await.unwrap();
        assert_eq!(res.status(), StatusCode::CREATED);
        let created = json_body(res).await;
        let doc_id = created["id"].as_str().unwrap().to_string();
        assert_eq!(created["version"], 1);
        assert_eq!(created["status"], "draft");

        // List returns 1 item for tenant_a
        let res = app
            .clone()
            .oneshot(
                Request::get("/api/docs/demo/ExpenseClaim")
                    .header(header::AUTHORIZATION, format!("Bearer {editor_token}"))
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(res.status(), StatusCode::OK);
        let list = json_body(res).await;
        assert_eq!(list["total"], 1);

        // Cross-tenant admin gets 404 on guessed UUID
        let res = app
            .clone()
            .oneshot(
                Request::get(format!("/api/docs/demo/ExpenseClaim/{doc_id}"))
                    .header(header::AUTHORIZATION, format!("Bearer {other_admin_token}"))
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(res.status(), StatusCode::NOT_FOUND);

        // Editor update succeeds (v1 -> v2)
        let mut updated_payload = payload.clone();
        updated_payload["data"]["amount_vnd"] = json!("3200000");
        let patch_req = Request::builder()
            .method(Method::PATCH)
            .uri(format!("/api/docs/demo/ExpenseClaim/{doc_id}"))
            .header(header::AUTHORIZATION, format!("Bearer {editor_token}"))
            .header(header::CONTENT_TYPE, "application/json")
            .body(Body::from(
                json!({"expected_version": 1, "data": updated_payload["data"]}).to_string(),
            ))
            .unwrap();
        let res = app.clone().oneshot(patch_req).await.unwrap();
        assert_eq!(res.status(), StatusCode::OK);
        let updated = json_body(res).await;
        assert_eq!(updated["version"], 2);

        // Editor submit denied by Cedar -> 403
        let submit_denied = Request::builder()
            .method(Method::POST)
            .uri(format!("/api/docs/demo/ExpenseClaim/{doc_id}/submit"))
            .header(header::AUTHORIZATION, format!("Bearer {editor_token}"))
            .header(header::CONTENT_TYPE, "application/json")
            .body(Body::from(json!({"expected_version": 2}).to_string()))
            .unwrap();
        let res = app.clone().oneshot(submit_denied).await.unwrap();
        assert_eq!(res.status(), StatusCode::FORBIDDEN);

        // Approver submit succeeds -> 200 (v2 -> v3)
        let submit_ok = Request::builder()
            .method(Method::POST)
            .uri(format!("/api/docs/demo/ExpenseClaim/{doc_id}/submit"))
            .header(header::AUTHORIZATION, format!("Bearer {approver_token}"))
            .header(header::CONTENT_TYPE, "application/json")
            .body(Body::from(json!({"expected_version": 2}).to_string()))
            .unwrap();
        let res = app.clone().oneshot(submit_ok).await.unwrap();
        assert_eq!(res.status(), StatusCode::OK);
        let submitted = json_body(res).await;
        assert_eq!(submitted["status"], "submitted");
        assert_eq!(submitted["version"], 3);

        // Audit trail has 3 entries
        let res = app
            .clone()
            .oneshot(
                Request::get(format!("/api/docs/demo/ExpenseClaim/{doc_id}/audit"))
                    .header(header::AUTHORIZATION, format!("Bearer {approver_token}"))
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(res.status(), StatusCode::OK);
        let audits = json_body(res).await;
        assert_eq!(audits.as_array().unwrap().len(), 3);

        // Create Department and query /lookup endpoint
        let dept_req = Request::builder()
            .method(Method::POST)
            .uri("/api/docs/demo/Department")
            .header(header::AUTHORIZATION, format!("Bearer {editor_token}"))
            .header(header::CONTENT_TYPE, "application/json")
            .body(Body::from(
                json!({"data": {"department_code": "ENG", "department_name": "Kỹ thuật", "active": true}})
                    .to_string(),
            ))
            .unwrap();
        let res = app.clone().oneshot(dept_req).await.unwrap();
        assert_eq!(res.status(), StatusCode::CREATED);

        let res = app
            .clone()
            .oneshot(
                Request::get("/api/docs/demo/Department/lookup?q=ENG")
                    .header(header::AUTHORIZATION, format!("Bearer {editor_token}"))
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(res.status(), StatusCode::OK);
        let options = json_body(res).await;
        assert_eq!(options.as_array().unwrap().len(), 1);
        assert_eq!(options[0]["value"], "ENG");
        assert_eq!(options[0]["label"], "ENG — Kỹ thuật");

        // Workflow HTTP flow: create claim -> request_approval (ZEN routes to approver) -> approve -> outbox
        let wf_claim = json!({
            "data": {
                "requester": "EMP-0001",
                "claim_date": "2026-12-08",
                "category": "travel",
                "amount_vnd": "4000000",
                "currency": "VND",
                "items": [
                    {"expense_type": "travel", "description": "Khách sạn", "qty": 2, "amount_vnd": "4000000"}
                ],
                "justification": "Công tác Đà Nẵng"
            }
        });
        let res = app
            .clone()
            .oneshot(
                Request::builder()
                    .method(Method::POST)
                    .uri("/api/docs/demo/ExpenseClaim")
                    .header(header::AUTHORIZATION, format!("Bearer {editor_token}"))
                    .header(header::CONTENT_TYPE, "application/json")
                    .body(Body::from(wf_claim.to_string()))
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(res.status(), StatusCode::CREATED);
        let wf_doc = json_body(res).await;
        let wf_id = wf_doc["id"].as_str().unwrap().to_string();
        assert_eq!(wf_doc["workflow_state"], "draft");

        let res = app
            .clone()
            .oneshot(
                Request::builder()
                    .method(Method::POST)
                    .uri(format!("/api/docs/demo/ExpenseClaim/{wf_id}/workflow"))
                    .header(header::AUTHORIZATION, format!("Bearer {editor_token}"))
                    .header(header::CONTENT_TYPE, "application/json")
                    .body(Body::from(
                        json!({"expected_version": 1, "action": "request_approval"}).to_string(),
                    ))
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(res.status(), StatusCode::OK);
        let pending = json_body(res).await;
        assert_eq!(pending["workflow_state"], "pending_approval");
        assert_eq!(pending["required_role"], "approver");

        let res = app
            .clone()
            .oneshot(
                Request::get(format!("/api/docs/demo/ExpenseClaim/{wf_id}/actions"))
                    .header(header::AUTHORIZATION, format!("Bearer {approver_token}"))
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(res.status(), StatusCode::OK);
        let actions = json_body(res).await;
        assert_eq!(actions.as_array().unwrap().len(), 2);

        let res = app
            .clone()
            .oneshot(
                Request::builder()
                    .method(Method::POST)
                    .uri(format!("/api/docs/demo/ExpenseClaim/{wf_id}/workflow"))
                    .header(header::AUTHORIZATION, format!("Bearer {approver_token}"))
                    .header(header::CONTENT_TYPE, "application/json")
                    .body(Body::from(
                        json!({"expected_version": 2, "action": "approve", "comment": "Đã kiểm tra hóa đơn"}).to_string(),
                    ))
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(res.status(), StatusCode::OK);
        let approved = json_body(res).await;
        assert_eq!(approved["workflow_state"], "approved");
        assert_eq!(approved["status"], "submitted");

        // Outbox denied for editor -> 403
        let res = app
            .oneshot(
                Request::get("/api/outbox")
                    .header(header::AUTHORIZATION, format!("Bearer {editor_token}"))
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(res.status(), StatusCode::FORBIDDEN);
    }
}
