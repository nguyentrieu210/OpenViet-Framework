use super::{authenticate, require_runtime, ApiError, AppState};
use axum::{
    body::Bytes,
    extract::{Path, Query, State},
    http::{header, HeaderMap, HeaderValue, StatusCode},
    response::{IntoResponse, Response},
    Json,
};
use ovf_engine::{
    drive::{Change, QUOTA},
    EngineError, MAX_ATTACHMENT_BYTES,
};
use serde_json::json;
use uuid::Uuid;

#[derive(serde::Deserialize)]
pub(crate) struct Upload {
    operation: Uuid,
    parent: Option<Uuid>,
}
pub(crate) async fn list(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> Result<Response, ApiError> {
    let rt = require_runtime(&state)?;
    let actor = authenticate(rt, &headers).await?;
    let items = rt.service.personal_files(&actor).await?;
    Ok((
        [(header::CACHE_CONTROL, "private, no-store")],
        Json(json!({"items":items,"quota":QUOTA,"max_bytes":MAX_ATTACHMENT_BYTES})),
    )
        .into_response())
}
pub(crate) async fn upload(
    State(state): State<AppState>,
    headers: HeaderMap,
    Query(params): Query<Upload>,
    body: Bytes,
) -> Result<StatusCode, ApiError> {
    let rt = require_runtime(&state)?;
    let actor = authenticate(rt, &headers).await?;
    let name = headers
        .get("x-filename-utf8")
        .and_then(|h| h.to_str().ok())
        .and_then(|raw| {
            url::form_urlencoded::parse(format!("name={raw}").as_bytes())
                .next()
                .map(|(_, v)| v.into_owned())
        })
        .ok_or_else(|| EngineError::BadRequest("missing filename".into()))?;
    let change = Change::upload(
        params.operation,
        name,
        headers
            .get(header::CONTENT_TYPE)
            .and_then(|h| h.to_str().ok()),
        params.parent,
        &body,
    )?;
    rt.service
        .change_drive(&actor, &change, Some(body.to_vec()))
        .await?;
    Ok(StatusCode::CREATED)
}
pub(crate) async fn edit(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(change): Json<Change>,
) -> Result<StatusCode, ApiError> {
    let rt = require_runtime(&state)?;
    let actor = authenticate(rt, &headers).await?;
    rt.service.change_drive(&actor, &change, None).await?;
    Ok(StatusCode::NO_CONTENT)
}
pub(crate) async fn download(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(id): Path<Uuid>,
) -> Result<Response, ApiError> {
    let rt = require_runtime(&state)?;
    let actor = authenticate(rt, &headers).await?;
    let (item, data) = rt.service.personal_file(&actor, id).await?;
    let mut response = data.into_response();
    let h = response.headers_mut();
    h.insert(
        header::CACHE_CONTROL,
        HeaderValue::from_static("private, no-store"),
    );
    h.insert(
        header::X_CONTENT_TYPE_OPTIONS,
        HeaderValue::from_static("nosniff"),
    );
    h.insert(
        header::CONTENT_SECURITY_POLICY,
        HeaderValue::from_static("default-src 'none'; sandbox"),
    );
    let name = url::form_urlencoded::byte_serialize(item.name.as_bytes())
        .collect::<String>()
        .replace('+', "%20");
    h.insert(
        header::CONTENT_DISPOSITION,
        HeaderValue::from_str(&format!("attachment; filename*=UTF-8''{name}"))
            .unwrap_or(HeaderValue::from_static("attachment")),
    );
    if let Ok(ct) = HeaderValue::from_str(&item.content_type) {
        h.insert(header::CONTENT_TYPE, ct);
    }
    Ok(response)
}
