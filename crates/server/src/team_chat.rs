use super::{authenticate, require_runtime, ApiError, AppState};
use axum::{
    extract::{Query, State},
    http::{header, HeaderMap, StatusCode},
    response::{IntoResponse, Response},
    Json,
};
use ovf_engine::{
    store::team_chat::{ChatAction, ChatQuery},
    EngineError,
};
pub(crate) async fn read(
    State(state): State<AppState>,
    headers: HeaderMap,
    Query(q): Query<ChatQuery>,
) -> Result<Response, ApiError> {
    let rt = require_runtime(&state)?;
    let actor = authenticate(rt, &headers).await?;
    let chat = rt.service.team_chat.as_ref().ok_or(EngineError::NotFound)?;
    Ok((
        [(header::CACHE_CONTROL, "private, no-store")],
        Json(chat.read(&actor, q).await?),
    )
        .into_response())
}
pub(crate) async fn write(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(action): Json<ChatAction>,
) -> Result<StatusCode, ApiError> {
    let rt = require_runtime(&state)?;
    let actor = authenticate(rt, &headers).await?;
    rt.service
        .team_chat
        .as_ref()
        .ok_or(EngineError::NotFound)?
        .write(&actor, action)
        .await?;
    Ok(StatusCode::NO_CONTENT)
}
