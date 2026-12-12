use crate::{authenticate, require_runtime, ApiError, AppState};
use axum::{
    extract::{Path, Query, State},
    http::HeaderMap,
    Json,
};
use ovf_engine::{
    platform::{
        ActivityInput, DocumentActivity, DocumentTimelineEntry, JobSchedule, JobScheduleInput,
        RoleProfile, RoleProfileInput,
    },
    BackupSnapshotSummary,
};
use serde::Deserialize;
use serde_json::Value;
use uuid::Uuid;

#[derive(Deserialize)]
pub(crate) struct WorkQueueQuery {
    #[serde(default)]
    sent: bool,
}

pub(crate) async fn work_queue(
    State(state): State<AppState>,
    headers: HeaderMap,
    Query(query): Query<WorkQueueQuery>,
) -> Result<Json<Vec<ovf_engine::platform::WorkItem>>, ApiError> {
    let rt = require_runtime(&state)?;
    let actor = authenticate(rt, &headers).await?;
    Ok(Json(rt.service.list_work_queue(&actor, query.sent).await?))
}

pub(crate) async fn work_inbox(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> Result<Json<Vec<DocumentActivity>>, ApiError> {
    let rt = require_runtime(&state)?;
    let actor = authenticate(rt, &headers).await?;
    Ok(Json(rt.service.list_work_inbox(&actor).await?))
}

pub(crate) async fn document_timeline(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path((app, doctype, id)): Path<(String, String, Uuid)>,
) -> Result<Json<Vec<DocumentTimelineEntry>>, ApiError> {
    let rt = require_runtime(&state)?;
    let actor = authenticate(rt, &headers).await?;
    Ok(Json(
        rt.service
            .document_timeline(&actor, &app, &doctype, id)
            .await?,
    ))
}

pub(crate) async fn roles(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> Result<Json<Vec<RoleProfile>>, ApiError> {
    let rt = require_runtime(&state)?;
    let actor = authenticate(rt, &headers).await?;
    Ok(Json(rt.service.list_role_profiles(&actor).await?))
}
pub(crate) async fn save_role(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(input): Json<RoleProfileInput>,
) -> Result<Json<RoleProfile>, ApiError> {
    let rt = require_runtime(&state)?;
    let actor = authenticate(rt, &headers).await?;
    Ok(Json(rt.service.upsert_role_profile(&actor, input).await?))
}
pub(crate) async fn schedules(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> Result<Json<Vec<JobSchedule>>, ApiError> {
    let rt = require_runtime(&state)?;
    let actor = authenticate(rt, &headers).await?;
    Ok(Json(rt.service.list_schedules(&actor).await?))
}
pub(crate) async fn save_schedule(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(input): Json<JobScheduleInput>,
) -> Result<Json<JobSchedule>, ApiError> {
    let rt = require_runtime(&state)?;
    let actor = authenticate(rt, &headers).await?;
    Ok(Json(rt.service.upsert_schedule(&actor, input).await?))
}
pub(crate) async fn activity(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path((app, doctype, id)): Path<(String, String, Uuid)>,
) -> Result<Json<Vec<DocumentActivity>>, ApiError> {
    let rt = require_runtime(&state)?;
    let actor = authenticate(rt, &headers).await?;
    Ok(Json(
        rt.service
            .list_document_activity(&actor, &app, &doctype, id)
            .await?,
    ))
}
pub(crate) async fn add_activity(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path((app, doctype, id)): Path<(String, String, Uuid)>,
    Json(input): Json<ActivityInput>,
) -> Result<Json<DocumentActivity>, ApiError> {
    let rt = require_runtime(&state)?;
    let actor = authenticate(rt, &headers).await?;
    Ok(Json(
        rt.service
            .add_document_activity(&actor, &app, &doctype, id, input)
            .await?,
    ))
}
#[derive(Deserialize)]
pub(crate) struct ImportBackup {
    label: Option<String>,
    checksum_sha256: String,
    payload: Value,
}
pub(crate) async fn import_backup(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(input): Json<ImportBackup>,
) -> Result<Json<BackupSnapshotSummary>, ApiError> {
    let rt = require_runtime(&state)?;
    let actor = authenticate(rt, &headers).await?;
    Ok(Json(
        rt.service
            .import_backup_snapshot(&actor, input.label, &input.checksum_sha256, input.payload)
            .await?,
    ))
}

#[derive(Deserialize)]
pub(crate) struct ScopeQuery {
    user_id: String,
}
pub(crate) async fn data_scopes(
    State(state): State<AppState>,
    headers: HeaderMap,
    Query(query): Query<ScopeQuery>,
) -> Result<Json<Vec<ovf_engine::platform::UserDataScope>>, ApiError> {
    let rt = require_runtime(&state)?;
    let actor = authenticate(rt, &headers).await?;
    Ok(Json(
        rt.service
            .list_user_data_scopes(&actor, &query.user_id)
            .await?,
    ))
}
pub(crate) async fn save_data_scope(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(input): Json<ovf_engine::platform::UserDataScopeInput>,
) -> Result<Json<ovf_engine::platform::UserDataScope>, ApiError> {
    let rt = require_runtime(&state)?;
    let actor = authenticate(rt, &headers).await?;
    Ok(Json(
        rt.service.upsert_user_data_scope(&actor, input).await?,
    ))
}
pub(crate) async fn shares(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path((app, doctype, id)): Path<(String, String, Uuid)>,
) -> Result<Json<Vec<ovf_engine::platform::DocumentShare>>, ApiError> {
    let rt = require_runtime(&state)?;
    let actor = authenticate(rt, &headers).await?;
    Ok(Json(
        rt.service
            .list_document_shares(&actor, &app, &doctype, id)
            .await?,
    ))
}
pub(crate) async fn save_share(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path((app, doctype, id)): Path<(String, String, Uuid)>,
    Json(input): Json<ovf_engine::platform::DocumentShareInput>,
) -> Result<Json<ovf_engine::platform::DocumentShare>, ApiError> {
    let rt = require_runtime(&state)?;
    let actor = authenticate(rt, &headers).await?;
    Ok(Json(
        rt.service
            .upsert_document_share(&actor, &app, &doctype, id, input)
            .await?,
    ))
}
