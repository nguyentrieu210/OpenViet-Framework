use crate::{authenticate, require_runtime, ApiError, AppState};
use axum::{
    body::{Body, Bytes},
    extract::{DefaultBodyLimit, Path, Query, State},
    http::{header, HeaderMap, StatusCode},
    response::Response,
    routing::{get, post, put},
    Json, Router,
};
use ovf_engine::data_operations::*;
use serde::Deserialize;
use serde_json::{json, Value};
use tokio_stream::wrappers::ReceiverStream;
use uuid::Uuid;

pub(crate) fn routes() -> Router<AppState> {
    Router::new()
        .route(
            "/api/data-operations",
            get(list)
                .post(create)
                .layer(DefaultBodyLimit::max(64 * 1024)),
        )
        .route("/api/data-operations/limits", get(limits))
        .route("/api/data-operations/{id}", get(read).delete(remove))
        .route(
            "/api/data-operations/{id}/upload/{sequence}",
            put(upload).layer(DefaultBodyLimit::max(UPLOAD_CHUNK_BYTES)),
        )
        .route("/api/data-operations/{id}/preview", post(preview))
        .route(
            "/api/data-operations/{id}/sheet",
            post(select_sheet).layer(DefaultBodyLimit::max(1024)),
        )
        .route(
            "/api/data-operations/{id}/start",
            post(start).layer(DefaultBodyLimit::max(64 * 1024)),
        )
        .route("/api/data-operations/{id}/cancel", post(cancel))
        .route("/api/data-operations/{id}/resume", post(resume))
        .route("/api/data-operations/{id}/rows", get(rows))
        .route("/api/data-operations/{id}/download", get(download))
}
async fn create(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(input): Json<CreateDataOperation>,
) -> Result<(StatusCode, Json<DataOperationView>), ApiError> {
    let runtime = require_runtime(&state)?;
    let actor = authenticate(runtime, &headers).await?;
    Ok((
        StatusCode::CREATED,
        Json(runtime.service.create_data_operation(&actor, input).await?),
    ))
}
async fn list(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> Result<Json<Vec<DataOperationView>>, ApiError> {
    let runtime = require_runtime(&state)?;
    let actor = authenticate(runtime, &headers).await?;
    Ok(Json(runtime.service.list_data_operations(&actor).await?))
}
async fn limits(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> Result<Json<Value>, ApiError> {
    let runtime = require_runtime(&state)?;
    let _ = authenticate(runtime, &headers).await?;
    let worker_enabled = std::env::var("OVF_OUTBOX_WORKER").as_deref() == Ok("1");
    Ok(Json(
        json!({"limits":runtime.service.data_operation_limits(),"upload_chunk_bytes":UPLOAD_CHUNK_BYTES,"worker_enabled":worker_enabled}),
    ))
}
async fn read(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(id): Path<Uuid>,
) -> Result<Json<DataOperationView>, ApiError> {
    let runtime = require_runtime(&state)?;
    let actor = authenticate(runtime, &headers).await?;
    Ok(Json(runtime.service.read_data_operation(&actor, id).await?))
}
async fn upload(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path((id, sequence)): Path<(Uuid, u64)>,
    bytes: Bytes,
) -> Result<Json<DataOperationView>, ApiError> {
    let runtime = require_runtime(&state)?;
    let actor = authenticate(runtime, &headers).await?;
    Ok(Json(
        runtime
            .service
            .upload_data_chunk(&actor, id, sequence, bytes.to_vec())
            .await?,
    ))
}
async fn preview(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(id): Path<Uuid>,
) -> Result<Json<DataOperationPreview>, ApiError> {
    let runtime = require_runtime(&state)?;
    let actor = authenticate(runtime, &headers).await?;
    Ok(Json(
        runtime.service.preview_data_operation(&actor, id).await?,
    ))
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct SheetInput {
    sheet: String,
}
async fn select_sheet(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(id): Path<Uuid>,
    Json(input): Json<SheetInput>,
) -> Result<Json<DataOperationView>, ApiError> {
    let runtime = require_runtime(&state)?;
    let actor = authenticate(runtime, &headers).await?;
    Ok(Json(
        runtime
            .service
            .select_data_operation_sheet(&actor, id, input.sheet)
            .await?,
    ))
}
async fn start(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(id): Path<Uuid>,
    Json(input): Json<StartDataOperation>,
) -> Result<Json<DataOperationView>, ApiError> {
    let runtime = require_runtime(&state)?;
    let actor = authenticate(runtime, &headers).await?;
    Ok(Json(
        runtime
            .service
            .start_data_operation(&actor, id, input)
            .await?,
    ))
}
async fn cancel(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(id): Path<Uuid>,
) -> Result<Json<DataOperationView>, ApiError> {
    let runtime = require_runtime(&state)?;
    let actor = authenticate(runtime, &headers).await?;
    Ok(Json(
        runtime.service.cancel_data_operation(&actor, id).await?,
    ))
}
async fn resume(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(id): Path<Uuid>,
) -> Result<Json<DataOperationView>, ApiError> {
    let runtime = require_runtime(&state)?;
    let actor = authenticate(runtime, &headers).await?;
    Ok(Json(
        runtime.service.resume_data_operation(&actor, id).await?,
    ))
}
async fn remove(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(id): Path<Uuid>,
) -> Result<StatusCode, ApiError> {
    let runtime = require_runtime(&state)?;
    let actor = authenticate(runtime, &headers).await?;
    runtime.service.remove_data_operation(&actor, id).await?;
    Ok(StatusCode::NO_CONTENT)
}
#[derive(Deserialize)]
struct Page {
    #[serde(default)]
    offset: u64,
    limit: Option<u32>,
}
async fn rows(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(id): Path<Uuid>,
    Query(page): Query<Page>,
) -> Result<Json<DataOperationRows>, ApiError> {
    let runtime = require_runtime(&state)?;
    let actor = authenticate(runtime, &headers).await?;
    Ok(Json(
        runtime
            .service
            .data_operation_rows(&actor, id, page.offset, page.limit.unwrap_or(50))
            .await?,
    ))
}
#[derive(Deserialize)]
struct Download {
    artifact: Option<String>,
}
async fn download(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(id): Path<Uuid>,
    Query(options): Query<Download>,
) -> Result<Response, ApiError> {
    let runtime = require_runtime(&state)?.clone();
    let actor = authenticate(&runtime, &headers).await?;
    let artifact = options.artifact.unwrap_or_else(|| "result".into());
    let metadata = runtime
        .service
        .data_operation_artifact(&actor, id, &artifact)
        .await?;
    let (sender, receiver) = tokio::sync::mpsc::channel::<Result<Bytes, std::io::Error>>(1);
    tokio::spawn(async move {
        for sequence in 0..metadata.chunks {
            if sender.is_closed() {
                break;
            }
            // Reverify token/membership and all current field/row authority for every chunk.
            let result = async {
                let actor = authenticate(&runtime, &headers).await.map_err(|_| {
                    std::io::Error::other("download authorization expired or changed")
                })?;
                runtime
                    .service
                    .data_operation_artifact_chunk(&actor, id, &artifact, sequence)
                    .await
                    .map(Bytes::from)
                    .map_err(|_| {
                        std::io::Error::other("data artifact is no longer authorized or available")
                    })
            }
            .await;
            let failed = result.is_err();
            if sender.send(result).await.is_err() || failed {
                break;
            }
        }
    });
    Response::builder()
        .status(StatusCode::OK)
        .header(header::CONTENT_TYPE, metadata.content_type)
        .header(header::CONTENT_LENGTH, metadata.bytes.to_string())
        .header(
            header::CONTENT_DISPOSITION,
            format!("attachment; filename=\"{}\"", metadata.filename),
        )
        .header(header::CACHE_CONTROL, "private, no-store")
        .header("X-Content-Type-Options", "nosniff")
        .body(Body::from_stream(ReceiverStream::new(receiver)))
        .map_err(|e| {
            ApiError(
                StatusCode::INTERNAL_SERVER_ERROR,
                json!({"error":"artifact_response","message":e.to_string()}),
            )
        })
}
