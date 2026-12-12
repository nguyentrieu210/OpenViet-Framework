use crate::{authenticate, require_runtime, ApiError, AppState};
use axum::{
    body::Bytes,
    extract::{DefaultBodyLimit, Path, Query, State},
    http::{HeaderMap, StatusCode},
    response::IntoResponse,
    routing::{get, post, put},
    Extension, Json, Router,
};
use ovf_engine::{
    ecosystem::{destination_digest, DeliveryDestination, EcosystemHttpSender, EventKind, EventReceipt, IntakeStatus, SourceApp, SourceEvent, WorkspaceLinkInput, ERP_SURVEY_EVENT_PATH},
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
pub struct EcosystemBindings(BTreeMap<String, SourceBinding>, BTreeMap<String, ForwardingTarget>);

impl EcosystemBindings {
    pub fn from_env() -> Result<Self, EngineError> {
        let bindings = match env::var("OVF_ECOSYSTEM_SOURCES") {
            Err(env::VarError::NotPresent) => Ok(Self::default()),
            Err(env::VarError::NotUnicode(_)) => Err(bad_config()),
            Ok(raw) if raw.trim().is_empty() => Ok(Self::default()),
            Ok(raw) => Self::from_json(&raw),
        }?;
        match env::var("OVF_ECOSYSTEM_FORWARDING") {
            Err(env::VarError::NotPresent) => Ok(bindings),
            Err(env::VarError::NotUnicode(_)) => Err(forwarding_config_error()),
            Ok(raw) if raw.trim().is_empty() => Ok(bindings),
            Ok(raw) => bindings.with_forwarding_json(&raw),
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
        Ok(Self(result, BTreeMap::new()))
    }

    pub fn with_forwarding_json(mut self, raw: &str) -> Result<Self, EngineError> {
        if raw.len() > 128 * 1024 {
            return Err(forwarding_config_error());
        }
        let entries: Vec<ForwardingInput> = serde_json::from_str(raw).map_err(|_| forwarding_config_error())?;
        if entries.len() > self.0.len() {
            return Err(forwarding_config_error());
        }
        for entry in entries {
            let binding = self.0.get(&entry.source_binding_id)
                .filter(|binding| binding.source == SourceApp::Gis)
                .ok_or_else(forwarding_config_error)?;
            if !(32..=128).contains(&entry.signing_secret.len())
                || !entry.signing_secret.bytes().all(|byte| byte.is_ascii_graphic())
                || self.0.values().any(|source| source.signing_secret == entry.signing_secret)
                || self.1.values().any(|target| target.signing_secret == entry.signing_secret)
                || self.1.contains_key(&binding.id)
            {
                return Err(forwarding_config_error());
            }
            let endpoint = validate_forward_endpoint(&entry.endpoint)?;
            let destination = DeliveryDestination {
                tenant_id: binding.tenant_id,
                binding: binding.id.clone(),
                source_tenant_id: binding.source_tenant_id,
                digest: destination_digest(&endpoint),
            };
            self.1.insert(binding.id.clone(), ForwardingTarget { destination, endpoint, signing_secret: entry.signing_secret });
        }
        Ok(self)
    }

    pub fn spawn_forwarder(
        &self,
        runtime: Option<&crate::DocumentRuntime>,
        mut shutdown: tokio::sync::watch::Receiver<bool>,
    ) -> Result<Option<tokio::task::JoinHandle<()>>, EngineError> {
        if self.1.is_empty() {
            return Ok(None);
        }
        let service = runtime.filter(|runtime| runtime.backend == "postgres")
            .map(|runtime| runtime.service.clone())
            .ok_or_else(|| EngineError::BadRequest("ecosystem forwarding requires PostgreSQL".into()))?;
        if env::var("OVF_OUTBOX_WORKER").as_deref() != Ok("1") {
            return Ok(None);
        }
        let sender = EcosystemHttpSender::new()?;
        let targets = self.1.clone();
        Ok(Some(tokio::spawn(async move {
            use futures_util::StreamExt;
            let mut poll = tokio::time::interval(std::time::Duration::from_secs(2));
            poll.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
            loop {
                tokio::select! {
                    biased;
                    _ = shutdown.changed() => break,
                    _ = poll.tick() => {
                        let sender = &sender;
                        let service = &service;
                        futures_util::stream::iter(targets.values())
                            .for_each_concurrent(8, |target| async move {
                                let destination = &target.destination;
                                let claim = match service.claim_ecosystem_delivery(destination).await {
                                    Ok(Some(claim)) => claim,
                                    Ok(None) => return,
                                    Err(_) => {
                                        eprintln!("ecosystem delivery claim failed for {}", destination.binding);
                                        return;
                                    }
                                };
                                let result = sender.deliver(&target.endpoint, &target.signing_secret, destination, &claim).await;
                                if service.finish_ecosystem_delivery(destination, &claim, result).await.is_err() {
                                    eprintln!("ecosystem delivery update failed for {}", destination.binding);
                                }
                            }).await;
                    }
                }
            }
        })))
    }

}


#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct ForwardingInput {
    source_binding_id: String,
    endpoint: String,
    signing_secret: String,
}

#[derive(Clone)]
struct ForwardingTarget {
    destination: DeliveryDestination,
    endpoint: String,
    signing_secret: String,
}

fn forwarding_config_error() -> EngineError {
    EngineError::BadRequest("invalid OVF_ECOSYSTEM_FORWARDING configuration".into())
}

fn validate_forward_endpoint(raw: &str) -> Result<String, EngineError> {
    let url = url::Url::parse(raw).map_err(|_| forwarding_config_error())?;
    let trusted_scheme = url.scheme() == "https"
        || (url.scheme() == "http" && matches!(url.host(), Some(url::Host::Ipv4(ip)) if ip.is_loopback()));
    if !trusted_scheme || url.host().is_none() || !url.username().is_empty()
        || url.password().is_some() || url.query().is_some() || url.fragment().is_some()
        || url.path() != ERP_SURVEY_EVENT_PATH
    {
        return Err(forwarding_config_error());
    }
    Ok(url.into())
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
    let destination = if event.kind == EventKind::SurveyCompleted {
        bindings.1.get(&source).map(|target| &target.destination)
    } else {
        None
    };
    let status = runtime
        .service
        .record_ecosystem_event_with_delivery(binding.tenant_id, &binding.id, event, destination)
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


fn visible_binding<'a>(
    bindings: &'a EcosystemBindings,
    actor: &ovf_engine::Principal,
    source: &str,
) -> Result<&'a SourceBinding, ApiError> {
    bindings.0.get(source)
        .filter(|binding| binding.tenant_id == actor.tenant_id() && binding.source == SourceApp::Gis)
        .ok_or_else(|| EngineError::NotFound.into())
}

fn no_store<T: serde::Serialize>(data: T) -> impl IntoResponse {
    ([(axum::http::header::CACHE_CONTROL, "no-store")], Json(data))
}

async fn deliveries(
    State(state): State<AppState>,
    Extension(bindings): Extension<Arc<EcosystemBindings>>,
    Path(source): Path<String>,
    Query(query): Query<ReceiptQuery>,
    headers: HeaderMap,
) -> Result<impl IntoResponse, ApiError> {
    let runtime = require_runtime(&state)?;
    let actor = authenticate(runtime, &headers).await?;
    let binding = visible_binding(&bindings, &actor, &source)?;
    let entries = runtime.service.ecosystem_deliveries(&actor, &source, binding.source_tenant_id, query.limit.unwrap_or(50)).await?;
    Ok(no_store(entries))
}

async fn retry_delivery(
    State(state): State<AppState>,
    Extension(bindings): Extension<Arc<EcosystemBindings>>,
    Path((source, event_id)): Path<(String, Uuid)>,
    headers: HeaderMap,
) -> Result<StatusCode, ApiError> {
    let runtime = require_runtime(&state)?;
    let actor = authenticate(runtime, &headers).await?;
    visible_binding(&bindings, &actor, &source)?;
    let target = bindings.1.get(&source).ok_or(EngineError::NotFound)?;
    runtime.service.retry_ecosystem_delivery(&actor, &target.destination, event_id).await?;
    Ok(StatusCode::ACCEPTED)
}

async fn save_workspace_link(
    State(state): State<AppState>,
    Extension(bindings): Extension<Arc<EcosystemBindings>>,
    Path((source, resource_id)): Path<(String, Uuid)>,
    headers: HeaderMap,
    Json(input): Json<WorkspaceLinkInput>,
) -> Result<impl IntoResponse, ApiError> {
    let runtime = require_runtime(&state)?;
    let actor = authenticate(runtime, &headers).await?;
    let binding = visible_binding(&bindings, &actor, &source)?;
    let link = runtime.service.save_ecosystem_workspace_link(
        &actor, &source, binding.source_tenant_id, resource_id, input,
    ).await?;
    Ok(no_store(link))
}

async fn workspace_inbox(
    State(state): State<AppState>,
    Extension(bindings): Extension<Arc<EcosystemBindings>>,
    Query(query): Query<ReceiptQuery>,
    headers: HeaderMap,
) -> Result<impl IntoResponse, ApiError> {
    let runtime = require_runtime(&state)?;
    let actor = authenticate(runtime, &headers).await?;
    let sources: Vec<_> = bindings.0.keys()
        .filter(|source| visible_binding(&bindings, &actor, source).is_ok())
        .cloned().collect();
    let mut tasks = runtime.service.ecosystem_workspace_inbox(&actor, &sources, query.limit.unwrap_or(50)).await?;
    tasks.retain(|task| visible_binding(&bindings, &actor, &task.binding)
        .is_ok_and(|binding| binding.source_tenant_id == task.event.source_tenant_id));
    Ok(no_store(tasks))
}

async fn workspace_timeline(
    State(state): State<AppState>,
    Extension(bindings): Extension<Arc<EcosystemBindings>>,
    Path((source, resource_id)): Path<(String, Uuid)>,
    Query(query): Query<ReceiptQuery>,
    headers: HeaderMap,
) -> Result<impl IntoResponse, ApiError> {
    let runtime = require_runtime(&state)?;
    let actor = authenticate(runtime, &headers).await?;
    let binding = visible_binding(&bindings, &actor, &source)?;
    let timeline = runtime.service.ecosystem_workspace_timeline(
        &actor, &source, binding.source_tenant_id, resource_id, query.limit.unwrap_or(50),
    ).await?;
    Ok(no_store(timeline))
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
        .route("/api/admin/ecosystem/sources/{source}/deliveries", get(deliveries))
        .route("/api/admin/ecosystem/sources/{source}/deliveries/{event_id}/retry", post(retry_delivery))
        .route("/api/admin/ecosystem/sources/{source}/workspace/{resource_id}",
            put(save_workspace_link).layer(DefaultBodyLimit::max(4 * 1024)))
        .route("/api/work/ecosystem", get(workspace_inbox))
        .route("/api/work/ecosystem/{source}/{resource_id}/timeline", get(workspace_timeline))
        .layer(Extension(Arc::new(bindings)))
}
