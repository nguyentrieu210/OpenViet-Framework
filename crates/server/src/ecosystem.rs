use crate::{authenticate, require_runtime, ApiError, AppState};
use axum::{
    body::Bytes,
    extract::{DefaultBodyLimit, Path, Query, State},
    http::{HeaderMap, StatusCode},
    response::IntoResponse,
    routing::{get, post},
    Extension, Json, Router,
};
use ovf_engine::{
    ecosystem::{EventKind, EventReceipt, IntakeStatus, SourceApp, SourceEvent},
    webhooks::verify_webhook_signature,
    EngineError, OutboxEvent,
};
use serde::Deserialize;
use serde_json::json;
use std::{collections::BTreeMap, env, sync::Arc};
use uuid::Uuid;

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct SourceBinding {
    id: String,
    tenant_id: Uuid,
    source: SourceApp,
    source_tenant_id: Uuid,
    signing_secret: String,
    #[serde(default)]
    accept_erp_outbox: bool,
}

#[derive(Default)]
pub struct EcosystemBindings(BTreeMap<String, SourceBinding>);

impl EcosystemBindings {
    pub fn from_env() -> Result<Self, EngineError> {
        match env::var("OVF_ECOSYSTEM_SOURCES") {
            Err(env::VarError::NotPresent) => Ok(Self::default()),
            Err(env::VarError::NotUnicode(_)) => Err(bad_config()),
            Ok(raw) if raw.trim().is_empty() => Ok(Self::default()),
            Ok(raw) => Self::from_json(&raw),
        }
    }

    pub fn from_json(raw: &str) -> Result<Self, EngineError> {
        if raw.len() > 128 * 1024 {
            return Err(bad_config());
        }
        let configured: Vec<SourceBinding> = serde_json::from_str(raw).map_err(|_| bad_config())?;
        if configured.len() > 128 {
            return Err(bad_config());
        }
        let mut result = BTreeMap::<String, SourceBinding>::new();
        for binding in configured {
            if binding.id.is_empty()
                || binding.id.len() > 64
                || !binding
                    .id
                    .bytes()
                    .all(|byte| byte.is_ascii_lowercase() || byte.is_ascii_digit() || byte == b'-')
                || binding.tenant_id.is_nil()
                || binding.source_tenant_id.is_nil()
                || (binding.accept_erp_outbox && binding.source != SourceApp::Erp)
                || !(32..=128).contains(&binding.signing_secret.len())
                || !binding
                    .signing_secret
                    .bytes()
                    .all(|byte| byte.is_ascii_graphic())
                || result.values().any(|previous| {
                    previous.signing_secret == binding.signing_secret
                        || (previous.source == binding.source
                            && previous.source_tenant_id == binding.source_tenant_id)
                })
                || result.contains_key(&binding.id)
            {
                return Err(bad_config());
            }
            result.insert(binding.id.clone(), binding);
        }
        Ok(Self(result))
    }
}

fn bad_config() -> EngineError {
    EngineError::BadRequest("invalid OVF_ECOSYSTEM_SOURCES configuration".into())
}

#[derive(Deserialize)]
#[serde(untagged)]
enum Delivery {
    Typed(SourceEvent),
    Erp(Box<OutboxEvent>),
}

fn normalize(
    delivery: Delivery,
    binding: &SourceBinding,
) -> Result<Option<SourceEvent>, EngineError> {
    let event = match delivery {
        Delivery::Typed(event) => event,
        Delivery::Erp(event) => {
            if !binding.accept_erp_outbox
                || binding.source != SourceApp::Erp
                || event.tenant_id != binding.source_tenant_id
            {
                return Err(EngineError::Denied);
            }
            if event.event_type != "document.workflow_transitioned"
                || event.app != "erp_core"
                || event.doctype != "ExpenseClaim"
            {
                return Ok(None);
            }
            let kind = match (
                event
                    .payload
                    .get("action")
                    .and_then(serde_json::Value::as_str)
                    .and_then(|action| action.strip_prefix("workflow:")),
                event
                    .payload
                    .get("workflow_state")
                    .and_then(serde_json::Value::as_str),
            ) {
                (Some("request_approval"), Some("pending_approval")) => {
                    EventKind::ExpenseReviewRequested
                }
                (Some("approve"), Some("approved")) => EventKind::ExpenseApproved,
                (Some("reject"), Some("rejected")) => EventKind::ExpenseRejected,
                (Some("reopen"), Some("draft")) => EventKind::ExpenseReopened,
                (Some("cancel"), Some("cancelled")) => EventKind::ExpenseCancelled,
                _ => {
                    return Err(EngineError::BadRequest(
                        "unsupported expense workflow event".into(),
                    ))
                }
            };
            SourceEvent {
                version: 1,
                source_tenant_id: event.tenant_id,
                id: event.id,
                resource_id: event.document_id,
                resource_version: event.version,
                kind,
                occurred_at: event.created_at,
            }
        }
    };
    if event.kind.source() != binding.source || event.source_tenant_id != binding.source_tenant_id {
        return Err(EngineError::Denied);
    }
    Ok(Some(event))
}

async fn receive(
    State(state): State<AppState>,
    Extension(bindings): Extension<Arc<EcosystemBindings>>,
    Path(source): Path<String>,
    headers: HeaderMap,
    raw: Bytes,
) -> Result<impl IntoResponse, ApiError> {
    let unauthorized = || {
        ApiError(
            StatusCode::UNAUTHORIZED,
            json!({"error":"invalid_event_signature"}),
        )
    };
    let binding = bindings.0.get(&source).ok_or_else(unauthorized)?;
    let signature = headers
        .get("x-ovf-signature")
        .and_then(|header| header.to_str().ok())
        .ok_or_else(unauthorized)?;
    if !verify_webhook_signature(&binding.signing_secret, &raw, signature) {
        return Err(unauthorized());
    }
    let delivery = serde_json::from_slice(&raw)
        .map_err(|_| EngineError::BadRequest("invalid ecosystem event body".into()))?;
    let Some(event) = normalize(delivery, binding)? else {
        return Ok(StatusCode::NO_CONTENT.into_response());
    };
    let runtime = require_runtime(&state)?;
    let status = runtime
        .service
        .record_ecosystem_event(binding.tenant_id, &binding.id, event)
        .await?;
    let code = match status {
        IntakeStatus::Recorded => StatusCode::CREATED,
        IntakeStatus::Replay => StatusCode::OK,
    };
    Ok((code, Json(json!({"status":status}))).into_response())
}

#[derive(Deserialize)]
struct ReceiptQuery {
    limit: Option<u32>,
}

async fn sources(
    State(state): State<AppState>,
    Extension(bindings): Extension<Arc<EcosystemBindings>>,
    headers: HeaderMap,
) -> Result<impl IntoResponse, ApiError> {
    let runtime = require_runtime(&state)?;
    let actor = authenticate(runtime, &headers).await?;
    runtime.service.authorize_ecosystem_operator(&actor)?;
    let sources: Vec<_> = bindings
        .0
        .values()
        .filter(|binding| binding.tenant_id == actor.tenant_id())
        .map(|binding| json!({"id":binding.id,"source":binding.source}))
        .collect();
    Ok((
        [(axum::http::header::CACHE_CONTROL, "no-store")],
        Json(sources),
    ))
}

async fn receipts(
    State(state): State<AppState>,
    Extension(bindings): Extension<Arc<EcosystemBindings>>,
    Path(source): Path<String>,
    Query(query): Query<ReceiptQuery>,
    headers: HeaderMap,
) -> Result<impl IntoResponse, ApiError> {
    let runtime = require_runtime(&state)?;
    let actor = authenticate(runtime, &headers).await?;
    let binding = bindings
        .0
        .get(&source)
        .filter(|binding| binding.tenant_id == actor.tenant_id())
        .ok_or(EngineError::NotFound)?;
    let entries: Vec<EventReceipt> = runtime
        .service
        .list_ecosystem_receipts(&actor, &binding.id, query.limit.unwrap_or(50))
        .await?;
    Ok((
        [(axum::http::header::CACHE_CONTROL, "no-store")],
        Json(entries),
    ))
}

pub(crate) fn routes(bindings: EcosystemBindings) -> Router<AppState> {
    Router::new()
        .route("/api/admin/ecosystem/sources", get(sources))
        .route(
            "/api/ecosystem/sources/{source}/events",
            post(receive).layer(DefaultBodyLimit::max(64 * 1024)),
        )
        .route(
            "/api/admin/ecosystem/sources/{source}/receipts",
            get(receipts),
        )
        .layer(Extension(Arc::new(bindings)))
}
