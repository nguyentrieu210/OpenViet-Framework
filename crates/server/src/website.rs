use crate::{authenticate, require_runtime, ApiError, AppState};
use axum::{
    extract::{Path, Query, State},
    http::{HeaderMap, StatusCode},
    Json,
};
use ovf_engine::{
    website::{PublicContent, SiteContent, SiteContentInput, WebSubmission, WebSubmissionResult},
    Principal,
};
use serde_json::{json, Value};
use std::{
    collections::BTreeMap,
    sync::{LazyLock, Mutex},
    time::{Duration, Instant},
};
use uuid::Uuid;

pub(crate) async fn list_content(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(kind): Path<String>,
) -> Result<Json<Vec<SiteContent>>, ApiError> {
    let rt = require_runtime(&state)?;
    let actor = authenticate(rt, &headers).await?;
    Ok(Json(rt.service.list_site_content(&actor, &kind).await?))
}
pub(crate) async fn save_content(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path((kind, key)): Path<(String, String)>,
    Json(input): Json<SiteContentInput>,
) -> Result<Json<SiteContent>, ApiError> {
    let rt = require_runtime(&state)?;
    let actor = authenticate(rt, &headers).await?;
    Ok(Json(
        rt.service
            .save_site_content(&actor, &kind, &key, input)
            .await?,
    ))
}
pub(crate) async fn member_content(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(kind): Path<String>,
) -> Result<Json<Vec<PublicContent>>, ApiError> {
    let rt = require_runtime(&state)?;
    let actor = authenticate(rt, &headers).await?;
    Ok(Json(
        rt.service.published_member_content(&actor, &kind).await?,
    ))
}
pub(crate) async fn page(
    State(state): State<AppState>,
    Path((tenant, key)): Path<(Uuid, String)>,
) -> Result<Json<PublicContent>, ApiError> {
    let rt = require_runtime(&state)?;
    Ok(Json(rt.service.public_site_page(tenant, &key).await?))
}
async fn optional_actor(
    state: &AppState,
    headers: &HeaderMap,
) -> Result<Option<Principal>, ApiError> {
    if headers.contains_key(axum::http::header::AUTHORIZATION) {
        Ok(Some(authenticate(require_runtime(state)?, headers).await?))
    } else {
        Ok(None)
    }
}
pub(crate) async fn form(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path((tenant, key)): Path<(Uuid, String)>,
) -> Result<Json<Value>, ApiError> {
    let actor = optional_actor(&state, &headers).await?;
    let rt = require_runtime(&state)?;
    Ok(Json(
        rt.service
            .public_web_form(tenant, &key, actor.as_ref())
            .await?,
    ))
}
type FormBucket = BTreeMap<(Uuid, String), (Instant, u32)>;
static FORM_LIMIT: LazyLock<Mutex<FormBucket>> = LazyLock::new(|| Mutex::new(BTreeMap::new()));
fn check_form_limit(tenant: Uuid, key: &str) -> Result<(), ApiError> {
    let now = Instant::now();
    let mut buckets = FORM_LIMIT.lock().map_err(|_| {
        ApiError(
            StatusCode::SERVICE_UNAVAILABLE,
            json!({"error":"temporarily_unavailable"}),
        )
    })?;
    buckets.retain(|_, (at, _)| now.duration_since(*at) < Duration::from_secs(60));
    if buckets.len() >= 4096 && !buckets.contains_key(&(tenant, key.into())) {
        return Err(ApiError(
            StatusCode::TOO_MANY_REQUESTS,
            json!({"error":"rate_limit_exceeded"}),
        ));
    }
    let bucket = buckets.entry((tenant, key.into())).or_insert((now, 0));
    if bucket.1 >= 60 {
        return Err(ApiError(
            StatusCode::TOO_MANY_REQUESTS,
            json!({"error":"rate_limit_exceeded","message":"Biểu mẫu đang nhận nhiều yêu cầu. Vui lòng thử lại sau một phút."}),
        ));
    }
    bucket.1 += 1;
    Ok(())
}
pub(crate) async fn submit(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path((tenant, key)): Path<(Uuid, String)>,
    Json(input): Json<WebSubmission>,
) -> Result<Json<WebSubmissionResult>, ApiError> {
    check_form_limit(tenant, &key)?;
    let actor = optional_actor(&state, &headers).await?;
    let rt = require_runtime(&state)?;
    Ok(Json(
        rt.service
            .submit_web_form(tenant, &key, actor.as_ref(), input)
            .await?,
    ))
}

#[derive(serde::Deserialize)]
pub(crate) struct BlogQuery {
    tag: Option<String>,
    q: Option<String>,
    offset: Option<usize>,
    limit: Option<usize>,
}
pub(crate) async fn site_context(
    State(state): State<AppState>,
    Path(tenant): Path<Uuid>,
) -> Result<Json<Value>, ApiError> {
    let rt = require_runtime(&state)?;
    Ok(Json(rt.service.public_site_context(tenant).await?))
}
pub(crate) async fn blog_index(
    State(state): State<AppState>,
    Path(tenant): Path<Uuid>,
    Query(query): Query<BlogQuery>,
) -> Result<Json<Value>, ApiError> {
    let rt = require_runtime(&state)?;
    Ok(Json(
        rt.service
            .public_blog_posts(
                tenant,
                query.tag.as_deref(),
                query.q.as_deref(),
                query.offset.unwrap_or(0),
                query.limit.unwrap_or(12),
            )
            .await?,
    ))
}
pub(crate) async fn blog_post(
    State(state): State<AppState>,
    Path((tenant, key)): Path<(Uuid, String)>,
) -> Result<Json<PublicContent>, ApiError> {
    let rt = require_runtime(&state)?;
    Ok(Json(rt.service.public_blog_post(tenant, &key).await?))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn form_limit_allows_sixty_submissions_per_tenant_form_each_minute() {
        let (tenant, other) = (Uuid::new_v4(), Uuid::new_v4());
        for _ in 0..60 {
            assert!(check_form_limit(tenant, "contact").is_ok());
        }
        let Err(ApiError(status, body)) = check_form_limit(tenant, "contact") else {
            panic!("the 61st submission in a minute was accepted");
        };
        assert_eq!(status, StatusCode::TOO_MANY_REQUESTS);
        assert_eq!(body["error"], "rate_limit_exceeded");
        assert!(check_form_limit(tenant, "survey").is_ok());
        assert!(check_form_limit(other, "contact").is_ok());
    }
}
