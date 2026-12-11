use crate::{authenticate, require_runtime, ApiError, AppState};
use axum::{
    extract::{Path, State},
    http::HeaderMap,
    Json,
};
use ovf_engine::service::form_layout::{FormLayout, FormLayoutInput};

pub(crate) async fn read(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path((app, doctype)): Path<(String, String)>,
) -> Result<Json<FormLayout>, ApiError> {
    let runtime = require_runtime(&state)?;
    let actor = authenticate(runtime, &headers).await?;
    Ok(Json(
        runtime
            .service
            .read_form_layout(&actor, &app, &doctype)
            .await?,
    ))
}

pub(crate) async fn save(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path((app, doctype)): Path<(String, String)>,
    Json(input): Json<FormLayoutInput>,
) -> Result<Json<FormLayout>, ApiError> {
    let runtime = require_runtime(&state)?;
    let actor = authenticate(runtime, &headers).await?;
    Ok(Json(
        runtime
            .service
            .save_form_layout(&actor, &app, &doctype, input)
            .await?,
    ))
}
