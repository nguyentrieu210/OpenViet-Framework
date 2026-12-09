use crate::{authenticate, require_runtime, ApiError, AppState};
use axum::{
    body::{Body, Bytes},
    extract::{DefaultBodyLimit, Path, Query, State},
    http::{header, HeaderMap, StatusCode},
    response::{IntoResponse, Response},
    routing::{get, post},
    Json, Router,
};
use ovf_engine::{
    archives::{ArchiveChunkInfo, ArchiveChunkUpload, ArchiveCreateInput, BackupArchive},
    EngineError,
};
use serde::Deserialize;
use serde_json::json;
use uuid::Uuid;

pub(crate) fn routes() -> Router<AppState> {
    Router::new()
        .route(
            "/api/backup-archives",
            get(list)
                .post(create)
                .layer(DefaultBodyLimit::max(64 * 1024)),
        )
        .route("/api/backup-archives/run", post(run))
        .route("/api/backup-archives/{id}", get(read).delete(remove))
        .route("/api/backup-archives/{id}/actions/{action}", post(action))
        .route("/api/backup-archives/{id}/chunks", get(chunks))
        .route(
            "/api/backup-archives/{id}/chunks/{index}",
            get(chunk)
                .put(upload)
                .layer(DefaultBodyLimit::max(12 * 1024 * 1024)),
        )
        .route("/api/backup-archives/{id}/download", get(download))
}
#[derive(Default, Deserialize)]
struct Page {
    #[serde(default)]
    offset: u32,
    limit: Option<u32>,
}
async fn list(
    State(state): State<AppState>,
    headers: HeaderMap,
    Query(q): Query<Page>,
) -> Result<Json<Vec<BackupArchive>>, ApiError> {
    let rt = require_runtime(&state)?;
    let actor = authenticate(rt, &headers).await?;
    Ok(Json(
        rt.service
            .list_backup_archives(&actor, q.offset, q.limit.unwrap_or(30))
            .await?,
    ))
}
async fn create(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(input): Json<ArchiveCreateInput>,
) -> Result<(StatusCode, Json<BackupArchive>), ApiError> {
    let rt = require_runtime(&state)?;
    let actor = authenticate(rt, &headers).await?;
    Ok((
        StatusCode::ACCEPTED,
        Json(rt.service.create_backup_archive(&actor, input).await?),
    ))
}
async fn read(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(id): Path<Uuid>,
) -> Result<Json<BackupArchive>, ApiError> {
    let rt = require_runtime(&state)?;
    let actor = authenticate(rt, &headers).await?;
    Ok(Json(rt.service.read_backup_archive(&actor, id).await?))
}
async fn remove(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(id): Path<Uuid>,
) -> Result<StatusCode, ApiError> {
    let rt = require_runtime(&state)?;
    let actor = authenticate(rt, &headers).await?;
    rt.service.delete_backup_archive(&actor, id).await?;
    Ok(StatusCode::NO_CONTENT)
}
async fn action(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path((id, action)): Path<(Uuid, String)>,
) -> Result<Json<BackupArchive>, ApiError> {
    let rt = require_runtime(&state)?;
    let actor = authenticate(rt, &headers).await?;
    Ok(Json(
        rt.service
            .backup_archive_action(&actor, id, &action)
            .await?,
    ))
}
async fn chunks(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(id): Path<Uuid>,
    Query(q): Query<Page>,
) -> Result<Json<Vec<ArchiveChunkInfo>>, ApiError> {
    let rt = require_runtime(&state)?;
    let actor = authenticate(rt, &headers).await?;
    Ok(Json(
        rt.service
            .backup_archive_chunks(&actor, id, u64::from(q.offset), q.limit.unwrap_or(100))
            .await?,
    ))
}
async fn chunk(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path((id, index)): Path<(Uuid, u64)>,
) -> Result<Json<ArchiveChunkUpload>, ApiError> {
    let rt = require_runtime(&state)?;
    let actor = authenticate(rt, &headers).await?;
    Ok(Json(
        rt.service.backup_archive_chunk(&actor, id, index).await?,
    ))
}
async fn upload(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path((id, index)): Path<(Uuid, u64)>,
    Json(input): Json<ArchiveChunkUpload>,
) -> Result<Json<BackupArchive>, ApiError> {
    let rt = require_runtime(&state)?;
    let actor = authenticate(rt, &headers).await?;
    if index != input.info.index {
        return Err(EngineError::BadRequest("archive chunk index differs from path".into()).into());
    }
    Ok(Json(
        rt.service
            .upload_backup_archive_chunk(&actor, id, input)
            .await?,
    ))
}
async fn run(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> Result<(StatusCode, Json<serde_json::Value>), ApiError> {
    let rt = require_runtime(&state)?;
    let actor = authenticate(rt, &headers).await?;
    rt.service.list_backup_archives(&actor, 0, 1).await?;
    let service = rt.service.clone();
    let tenant = actor.tenant_id();
    tokio::spawn(async move {
        if let Err(error) = service.run_backup_archives(tenant, 1).await {
            eprintln!("archive-worker: {error}");
        }
    });
    Ok((StatusCode::ACCEPTED, Json(json!({"accepted":true}))))
}
fn line(value: serde_json::Value) -> Result<Vec<u8>, ApiError> {
    let mut bytes = serde_json::to_vec(&value)
        .map_err(|e| ApiError::from(EngineError::Internal(e.to_string())))?;
    bytes.push(b'\n');
    Ok(bytes)
}
async fn download(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(id): Path<Uuid>,
) -> Result<Response, ApiError> {
    let rt = require_runtime(&state)?;
    let actor = authenticate(rt, &headers).await?;
    let archive = rt.service.read_backup_archive(&actor, id).await?;
    if !matches!(archive.status.as_str(), "ready" | "restored") {
        return Err(EngineError::Conflict("archive is not ready".into()).into());
    }
    let manifest = archive
        .manifest
        .ok_or_else(|| ApiError::from(EngineError::Internal("archive manifest missing".into())))?;
    let first = line(json!({"type":"manifest","manifest":manifest}))?;
    let last = line(json!({"type":"end","chain_sha256":manifest.chain_sha256}))?;
    let mut length = (first.len() + last.len()) as u64;
    let mut offset = 0;
    while offset < manifest.chunk_count {
        let infos = rt
            .service
            .backup_archive_chunks(&actor, id, offset, 100)
            .await?;
        if infos.is_empty() {
            return Err(EngineError::Internal("archive chunk missing".into()).into());
        }
        for info in infos {
            offset = info.index + 1;
            let base64_bytes = info.bytes.div_ceil(3) * 4;
            length += line(
                json!({"type":"chunk","chunk":ArchiveChunkUpload{info,data_base64:String::new()}}),
            )?
            .len() as u64
                + base64_bytes;
        }
    }
    let (tx, rx) = tokio::sync::mpsc::channel::<std::result::Result<Bytes, std::io::Error>>(2);
    let service = rt.service.clone();
    tokio::spawn(async move {
        if tx.send(Ok(Bytes::from(first))).await.is_err() {
            return;
        }
        for index in 0..manifest.chunk_count {
            match service.backup_archive_chunk(&actor, id, index).await {
                Ok(chunk) => match line(json!({"type":"chunk","chunk":chunk})) {
                    Ok(bytes) => {
                        if tx.send(Ok(Bytes::from(bytes))).await.is_err() {
                            return;
                        }
                    }
                    Err(_) => {
                        let _ = tx
                            .send(Err(std::io::Error::other("archive serialization failed")))
                            .await;
                        return;
                    }
                },
                Err(_) => {
                    let _ = tx
                        .send(Err(std::io::Error::other(
                            "archive access or integrity check failed",
                        )))
                        .await;
                    return;
                }
            }
        }
        let _ = tx.send(Ok(Bytes::from(last))).await;
    });
    Ok((
        [
            (header::CONTENT_TYPE, "application/x-ndjson".to_string()),
            (
                header::CONTENT_DISPOSITION,
                format!("attachment; filename=\"tenant-{id}.ovfb\""),
            ),
            (header::CONTENT_LENGTH, length.to_string()),
            (header::CACHE_CONTROL, "no-store".into()),
            (header::X_CONTENT_TYPE_OPTIONS, "nosniff".into()),
        ],
        Body::from_stream(tokio_stream::wrappers::ReceiverStream::new(rx)),
    )
        .into_response())
}
