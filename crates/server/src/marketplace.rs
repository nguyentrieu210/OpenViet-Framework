use crate::{authenticate, require_runtime, ApiError, AppState};
use axum::{
    body::Bytes,
    extract::{Path, State},
    http::{header, HeaderMap, HeaderValue, StatusCode},
    response::{IntoResponse, Response},
    Json,
};
use ovf_engine::{
    billing::{CheckoutInput, HostedSession, StripeBilling},
    marketplace::{
        CatalogItem, MarketplaceCatalog, MarketplaceInstall, MarketplaceInstallPreview,
        ApplyRollout, RolloutRequest, TrustedPublisher,
    },
    InstalledAppRecord,
};
use serde::Deserialize;
use serde_json::{json, Value};
use std::{
    path::Path as FsPath,
    sync::{Arc, OnceLock},
};

static CATALOG: OnceLock<std::result::Result<Arc<MarketplaceCatalog>, String>> = OnceLock::new();
pub(crate) fn configured_catalog(
) -> std::result::Result<Arc<MarketplaceCatalog>, Box<dyn std::error::Error>> {
    CATALOG
        .get_or_init(|| {
            let Some(directory) = std::env::var("OVF_MARKETPLACE_DIR")
                .ok()
                .filter(|v| !v.trim().is_empty())
            else {
                return Ok(Arc::new(MarketplaceCatalog::default()));
            };
            let trust_file = std::env::var("OVF_MARKETPLACE_TRUST_FILE").map_err(|_| {
                "signed package directory requires publisher trust file".to_string()
            })?;
            let bytes = std::fs::read(trust_file).map_err(|e| e.to_string())?;
            if bytes.len() > 256 * 1024 {
                return Err("publisher trust file exceeds limit".into());
            }
            let trust: Vec<TrustedPublisher> =
                serde_json::from_slice(&bytes).map_err(|e| e.to_string())?;
            if trust.is_empty() || trust.len() > 100 {
                return Err("invalid publisher trust list".into());
            }
            MarketplaceCatalog::load(FsPath::new(&directory), &trust)
                .map(Arc::new)
                .map_err(|e| e.to_string())
        })
        .clone()
        .map_err(|message| std::io::Error::other(message).into())
}
pub(crate) fn configured_billing(
) -> std::result::Result<Option<Arc<StripeBilling>>, Box<dyn std::error::Error>> {
    Ok(StripeBilling::from_env()?.map(Arc::new))
}
pub(crate) async fn catalog() -> Result<Json<Vec<CatalogItem>>, ApiError> {
    let catalog = configured_catalog().map_err(|_| {
        ApiError(
            StatusCode::SERVICE_UNAVAILABLE,
            json!({"error":"catalog_unavailable"}),
        )
    })?;
    Ok(Json(catalog.listing()))
}
pub(crate) async fn package_download(
    Path((app, version)): Path<(String, u32)>,
) -> Result<Response, ApiError> {
    let catalog = configured_catalog().map_err(|_| {
        ApiError(
            StatusCode::SERVICE_UNAVAILABLE,
            json!({"error":"catalog_unavailable"}),
        )
    })?;
    let package = catalog
        .packages
        .get(&app)
        .and_then(|versions| {
            versions
                .iter()
                .find(|package| package.payload.app.version == version)
        })
        .ok_or_else(|| ApiError(StatusCode::NOT_FOUND, json!({"error":"package_not_found"})))?;
    let mut response = package.envelope.clone().into_response();
    response.headers_mut().insert(
        header::CONTENT_TYPE,
        HeaderValue::from_static("application/json"),
    );
    response.headers_mut().insert(
        header::CONTENT_DISPOSITION,
        HeaderValue::from_str(&format!(
            "attachment; filename=\"{app}-{version}.ovpkg.json\""
        ))
        .map_err(|_| ApiError(StatusCode::BAD_REQUEST, json!({"error":"invalid_app"})))?,
    );
    response.headers_mut().insert(
        "x-openviet-payload-sha256",
        HeaderValue::from_str(&package.digest).map_err(|_| {
            ApiError(
                StatusCode::INTERNAL_SERVER_ERROR,
                json!({"error":"invalid_digest"}),
            )
        })?,
    );
    response.headers_mut().insert(
        header::CACHE_CONTROL,
        HeaderValue::from_static("public, max-age=3600"),
    );
    Ok(response)
}
pub(crate) async fn status(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> Result<Json<Value>, ApiError> {
    let rt = require_runtime(&state)?;
    let actor = authenticate(rt, &headers).await?;
    Ok(Json(rt.service.marketplace_status(&actor).await?))
}
pub(crate) async fn install(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(input): Json<MarketplaceInstall>,
) -> Result<Json<InstalledAppRecord>, ApiError> {
    let rt = require_runtime(&state)?;
    let actor = authenticate(rt, &headers).await?;
    crate::service_apps::require_binding(actor.tenant_id(), &input.app_id, &input.digest)?;
    Ok(Json(
        rt.service
            .install_marketplace_package(&actor, input)
            .await?,
    ))
}

pub(crate) async fn preview_install(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(input): Json<MarketplaceInstall>,
) -> Result<impl IntoResponse, ApiError> {
    let runtime = require_runtime(&state)?;
    let actor = authenticate(runtime, &headers).await?;
    crate::service_apps::require_binding(actor.tenant_id(), &input.app_id, &input.digest)?;
    let report: MarketplaceInstallPreview = runtime
        .service
        .preview_marketplace_install(&actor, input)
        .await?;
    Ok(([(header::CACHE_CONTROL, "no-store")], Json(report)))
}
pub(crate) async fn plan_rollout(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(input): Json<RolloutRequest>,
) -> Result<impl IntoResponse, ApiError> {
    let runtime = require_runtime(&state)?;
    let actor = authenticate(runtime, &headers).await?;
    let plan = runtime.service.plan_rollout(&actor, input).await?;
    Ok(([(header::CACHE_CONTROL, "no-store")], Json(plan)))
}

pub(crate) async fn apply_rollout(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(input): Json<ApplyRollout>,
) -> Result<impl IntoResponse, ApiError> {
    let runtime = require_runtime(&state)?;
    let actor = authenticate(runtime, &headers).await?;
    let row = runtime.service.apply_rollout(&actor, input).await?;
    let receipt = json!({
        "tenant_id": row.tenant_id, "app_id": row.app_id, "version": row.installed_version,
        "digest": row.settings["marketplace_digest"], "upgraded_at": row.upgraded_at,
        "installed_by": row.installed_by,
    });
    Ok(([(header::CACHE_CONTROL, "no-store")], Json(receipt)))
}

pub(crate) async fn checkout(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(input): Json<CheckoutInput>,
) -> Result<Json<HostedSession>, ApiError> {
    let rt = require_runtime(&state)?;
    let actor = authenticate(rt, &headers).await?;
    Ok(Json(rt.service.marketplace_checkout(&actor, input).await?))
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct PortalInput {
    app_id: String,
}
pub(crate) async fn billing_portal(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(input): Json<PortalInput>,
) -> Result<Json<HostedSession>, ApiError> {
    let rt = require_runtime(&state)?;
    let actor = authenticate(rt, &headers).await?;
    Ok(Json(
        rt.service
            .marketplace_billing_portal(&actor, &input.app_id)
            .await?,
    ))
}
pub(crate) async fn webhook(
    State(state): State<AppState>,
    headers: HeaderMap,
    body: Bytes,
) -> Result<Json<Value>, ApiError> {
    let rt = require_runtime(&state)?;
    let provider = rt.service.billing.as_ref().ok_or_else(|| {
        ApiError(
            StatusCode::SERVICE_UNAVAILABLE,
            json!({"error":"billing_not_configured"}),
        )
    })?;
    let signature = headers
        .get("stripe-signature")
        .and_then(|value| value.to_str().ok())
        .ok_or_else(|| {
            ApiError(
                StatusCode::BAD_REQUEST,
                json!({"error":"signature_required"}),
            )
        })?;
    let now = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_err(|_| {
            ApiError(
                StatusCode::INTERNAL_SERVER_ERROR,
                json!({"error":"clock_error"}),
            )
        })?
        .as_secs() as i64;
    let event = provider.verify_event(signature, &body, now)?;
    let applied = if let Some(event) = event {
        rt.service.apply_marketplace_event(event).await?
    } else {
        false
    };
    Ok(Json(json!({"received":true,"applied":applied})))
}
