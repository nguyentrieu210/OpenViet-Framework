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
use ovf_engine::{
    drive::{OBJECT_QUOTA, OBJECT_TENANT_QUOTA},
    store::objects::{Manifest, ObjectDrive, Progress, MAX_FILE, PART},
    DocumentService, PgDocumentStore, Principal, S3BlobConfig, S3BlobStore,
};
use serde_json::json;
use std::{
    env,
    sync::{Arc, Weak},
};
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
    if let Some(store) = &rt.service.object_drive {
        let usage = store.usage(&actor).await?;
        return Ok((
            [(header::CACHE_CONTROL, "private, no-store")],
            Json(json!({
                "items":items,"quota":OBJECT_QUOTA,"max_bytes":MAX_FILE,"part_bytes":PART,
                "organization_quota":OBJECT_TENANT_QUOTA,"usage":usage
            })),
        )
            .into_response());
    }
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
    if let Some(store) = &rt.service.object_drive {
        let manifest = Manifest::from_bytes(
            name,
            params.parent,
            ovf_engine::blob::sanitize_content_type(
                headers
                    .get(header::CONTENT_TYPE)
                    .and_then(|h| h.to_str().ok()),
            ),
            &body,
        );
        let status = store.start(&actor, params.operation, manifest).await?;
        for (i, chunk) in body.chunks(PART).enumerate().skip(status.next) {
            store
                .put(&actor, params.operation, i, chunk.to_vec())
                .await?;
        }
        store.finish(&actor, params.operation).await?;
        return Ok(StatusCode::CREATED);
    }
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
    let object = match &rt.service.object_drive {
        Some(store) => store.download(&actor, id).await?,
        None => None,
    };
    let (item, mut response) = if let Some(file) = object {
        let item = file.item.clone();
        let stream = futures_util::stream::try_unfold((file, 0usize), |(file, i)| async move {
            if i >= file.parts() {
                return Ok::<_, std::io::Error>(None);
            }
            let bytes = file
                .read(i)
                .await
                .map_err(|_| std::io::Error::other("Cloud storage read failed"))?;
            Ok(Some((Bytes::from(bytes), (file, i + 1))))
        });
        (item, axum::body::Body::from_stream(stream).into_response())
    } else {
        let (item, bytes) = rt.service.personal_file(&actor, id).await?;
        (item, bytes.into_response())
    };
    response
        .headers_mut()
        .insert(header::CONTENT_LENGTH, HeaderValue::from(item.size));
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

pub(super) fn configured(
    db: Arc<PgDocumentStore>,
) -> Result<Option<ObjectDrive>, Box<dyn std::error::Error>> {
    let Some(endpoint) = env::var_os("OVF_DRIVE_S3_ENDPOINT") else {
        return Ok(None);
    };
    let endpoint = endpoint
        .into_string()
        .map_err(|_| "invalid drive endpoint")?;
    let parsed = url::Url::parse(&endpoint)?;
    if (parsed.scheme() != "https" && endpoint != "http://drive-store:3900")
        || parsed.origin().ascii_serialization() != endpoint
    {
        return Err("expected HTTPS Cloud origin or isolated drive-store".into());
    }
    let storage = S3BlobStore::new(S3BlobConfig {
        endpoint,
        region: env::var("OVF_DRIVE_S3_REGION")?,
        bucket: env::var("OVF_DRIVE_S3_BUCKET")?,
        access_key_id: env::var("OVF_DRIVE_S3_ACCESS_KEY")?,
        secret_access_key: env::var("OVF_DRIVE_S3_SECRET_KEY")?,
    })?;
    Ok(Some(ObjectDrive::new(db, Arc::new(storage))))
}

pub(super) fn maintenance(service: Weak<DocumentService>) {
    tokio::spawn(async move {
        while let Some(s) = service.upgrade() {
            let Some(drive) = &s.object_drive else {
                break;
            };
            for tenant in s.discover_all_tenants().await {
                if drive.sweep(tenant).await.is_err() {
                    eprintln!("Cloud cleanup deferred");
                }
                if env::var("OVF_DRIVE_MIGRATE").as_deref() == Ok("1") {
                    for _ in 0..10 {
                        match drive.migrate_one(tenant).await {
                            Ok(true) => continue,
                            Ok(false) => break,
                            Err(_) => {
                                eprintln!("Cloud migration deferred");
                                break;
                            }
                        }
                    }
                }
            }
            drop(s);
            tokio::time::sleep(std::time::Duration::from_secs(60)).await;
        }
    });
}
async fn session<'a>(
    state: &'a AppState,
    headers: &HeaderMap,
) -> Result<(&'a ObjectDrive, Principal), ApiError> {
    let rt = require_runtime(state)?;
    let actor = authenticate(rt, headers).await?;
    let drive = rt
        .service
        .object_drive
        .as_ref()
        .ok_or(EngineError::NotFound)?;
    Ok((drive, actor))
}
pub(crate) async fn start(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(id): Path<Uuid>,
    Json(m): Json<Manifest>,
) -> Result<Json<Progress>, ApiError> {
    let (d, a) = session(&state, &headers).await?;
    Ok(Json(d.start(&a, id, m).await?))
}
pub(crate) async fn part(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path((id, i)): Path<(Uuid, usize)>,
    body: Bytes,
) -> Result<Json<Progress>, ApiError> {
    let (d, a) = session(&state, &headers).await?;
    Ok(Json(d.put(&a, id, i, body.to_vec()).await?))
}
pub(crate) async fn finish(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(id): Path<Uuid>,
) -> Result<StatusCode, ApiError> {
    let (d, a) = session(&state, &headers).await?;
    d.finish(&a, id).await?;
    Ok(StatusCode::NO_CONTENT)
}
pub(crate) async fn cancel(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(id): Path<Uuid>,
) -> Result<StatusCode, ApiError> {
    let (d, a) = session(&state, &headers).await?;
    d.cancel(&a, id).await?;
    Ok(StatusCode::NO_CONTENT)
}
