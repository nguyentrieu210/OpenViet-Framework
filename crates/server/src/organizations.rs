use super::{authenticate, require_runtime, ApiError, AppState, DocumentRuntime};
use base64::{engine::general_purpose::STANDARD, Engine as _};
use axum::{
    extract::{Path, State},
    http::{header, HeaderMap, HeaderValue, StatusCode},
    response::{IntoResponse, Response},
    Json,
};
use ovf_engine::{
    organizations::{
        CreateInvitationInput, CreateOrganizationInput, IssuedOrganizationSession, SESSION_PREFIX,
    },
    Principal, UpsertTenantUserInput, VerifiedIdentity,
};
use serde::Deserialize;
use serde_json::{json, Value};
use uuid::Uuid;

pub(crate) fn bearer(headers: &HeaderMap) -> Result<&str, ApiError> {
    headers
        .get(header::AUTHORIZATION)
        .and_then(|v| v.to_str().ok())
        .and_then(|v| v.strip_prefix("Bearer "))
        .map(str::trim)
        .filter(|v| !v.is_empty() && v.len() <= 65_536)
        .ok_or_else(|| {
            ApiError::from(ovf_engine::EngineError::Unauthorized(
                "Authorization Bearer token required".into(),
            ))
        })
}
pub(crate) async fn identity(
    runtime: &DocumentRuntime,
    headers: &HeaderMap,
) -> Result<VerifiedIdentity, ApiError> {
    let token = bearer(headers)?;
    if token.starts_with(SESSION_PREFIX) {
        Ok(runtime
            .service
            .organization_session_identity_for_issuer(token, runtime.verifier.expected_issuer())
            .await?)
    } else {
        Ok(runtime.verifier.verify_identity_profile(token).await?)
    }
}
async fn organization_actor(
    runtime: &DocumentRuntime,
    headers: &HeaderMap,
) -> Result<(Principal, VerifiedIdentity), ApiError> {
    let verified = identity(runtime, headers).await?;
    runtime.service.enroll_legacy_identity(&verified).await?;
    Ok((authenticate(runtime, headers).await?, verified))
}
fn private_json(value: Value, status: StatusCode) -> Response {
    let mut response = (status, Json(value)).into_response();
    response
        .headers_mut()
        .insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
    response
        .headers_mut()
        .insert(header::PRAGMA, HeaderValue::from_static("no-cache"));
    response
}
fn session_json(value: IssuedOrganizationSession, status: StatusCode) -> Response {
    private_json(
        json!({"token":value.token,"expires_at":value.expires_at,"organization":value.organization,
        "principal":{"tenant_id":value.principal.tenant_id(),"user_id":value.principal.user_id(),
        "roles":value.principal.role_names(),"capability_roles":value.principal.capability_role_names(),
        "user_type":value.principal.user_type(),"can_access_workbench":value.principal.can_access_workbench()}}),
        status,
    )
}
pub(crate) async fn me(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> Result<Response, ApiError> {
    let runtime = require_runtime(&state)?;
    let verified = identity(runtime, &headers).await?;
    let (organizations, fallback) = runtime.service.identity_overview(&verified).await?;
    let avatar = runtime.service.identity_avatar(&verified).await?;
    let name = runtime.service.account_name(&verified).await?;
    let appearance = runtime.service.account_appearance(&verified).await?;
    let display = name.as_ref().map(|n| n.display_name.as_str()).or(fallback.as_deref());
    Ok(private_json(
        json!({"issuer":verified.issuer(),"subject":verified.subject(),"email":verified.email(),"email_verified":verified.email_verified(),
        "avatar":avatar_json(avatar),"appearance":appearance,
        "account_name":name,"display_name":display,"expires_at":verified.expires_at(),"organizations":organizations}),
        StatusCode::OK,
    ))
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct AppearanceInput {
    revision: i64,
    theme: String,
    palette: String,
}

pub(crate) async fn save_appearance(
    State(state): State<AppState>, headers: HeaderMap, Json(input): Json<AppearanceInput>,
) -> Result<Response, ApiError> {
    let runtime = require_runtime(&state)?;
    let owner = identity(runtime, &headers).await?;
    let value = ovf_engine::organizations::AccountAppearance {
        theme: input.theme, palette: input.palette, revision: input.revision,
    };
    let saved = runtime.service.set_account_appearance(&owner, value).await?;
    Ok(private_json(json!(saved), StatusCode::OK))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct NameInput {
    revision: i64,
    display_name: String,
}

pub(crate) async fn save_name(
    State(state): State<AppState>, headers: HeaderMap, Json(input): Json<NameInput>,
) -> Result<Response, ApiError> {
    let runtime = require_runtime(&state)?;
    let owner = identity(runtime, &headers).await?;
    let name = runtime.service.set_account_name(&owner, input.revision, &input.display_name).await?;
    Ok(private_json(json!(name), StatusCode::OK))
}

fn avatar_json(avatar: ovf_engine::organizations::IdentityAvatar) -> Value {
    json!({"revision":avatar.revision,"jpeg":avatar.jpeg.map(|data| STANDARD.encode(data))})
}

#[derive(Deserialize)]
#[serde(tag = "action", rename_all = "lowercase", deny_unknown_fields)]
pub(crate) enum AvatarInput {
    Upload { revision: i64, jpeg: String },
    Remove { revision: i64 },
}

fn clean_avatar(bytes: &[u8]) -> Result<Vec<u8>, ApiError> {
    use image::{ImageFormat, ImageReader};
    use std::io::Cursor;
    let bad = || ovf_engine::EngineError::BadRequest("Không đọc được ảnh đại diện. Hãy chọn ảnh khác.".into());
    let mut reader = ImageReader::with_format(Cursor::new(bytes), ImageFormat::Jpeg);
    let mut limits = image::Limits::default();
    limits.max_image_width = Some(256);
    limits.max_image_height = Some(256);
    limits.max_alloc = Some(4 * 1024 * 1024);
    reader.limits(limits);
    let image = reader.decode().map_err(|_| bad())?;
    if (image.width(), image.height()) != (256, 256) {
        return Err(bad().into());
    }
    // Persist only re-encoded pixels, without metadata or appended bytes.
    let mut jpeg = Vec::new();
    image::codecs::jpeg::JpegEncoder::new_with_quality(&mut jpeg, 88)
        .encode_image(&image).map_err(|_| bad())?;
    Ok(jpeg)
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct PhotoQuery {
    revision: i64,
}

pub(crate) async fn upload_photo(
    State(state): State<AppState>,
    headers: HeaderMap,
    axum::extract::Query(query): axum::extract::Query<PhotoQuery>,
    bytes: axum::body::Bytes,
) -> Result<Response, ApiError> {
    let runtime = require_runtime(&state)?;
    let owner = identity(runtime, &headers).await?;
    if headers.get(header::CONTENT_TYPE).and_then(|v| v.to_str().ok()) != Some("image/jpeg") {
        return Err(ovf_engine::EngineError::BadRequest("Cần gửi ảnh JPEG.".into()).into());
    }
    let clean = tokio::task::spawn_blocking(move || clean_avatar(&bytes)).await
        .map_err(|_| ovf_engine::EngineError::Internal("avatar processing failed".into()))??;
    let avatar = runtime.service.update_identity_avatar(&owner, query.revision, Some(clean)).await?;
    Ok(private_json(avatar_json(avatar), StatusCode::OK))
}

pub(crate) async fn update_avatar(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(input): Json<AvatarInput>,
) -> Result<Response, ApiError> {
    let runtime = require_runtime(&state)?;
    let verified = identity(runtime, &headers).await?;
    let (revision, jpeg) = match input {
        AvatarInput::Upload { revision, jpeg } => {
            let bytes = STANDARD.decode(jpeg).map_err(|_| ovf_engine::EngineError::BadRequest("Ảnh không hợp lệ.".into()))?;
            let clean = tokio::task::spawn_blocking(move || clean_avatar(&bytes)).await
                .map_err(|_| ovf_engine::EngineError::Internal("avatar processing failed".into()))??;
            (revision, Some(clean))
        }
        AvatarInput::Remove { revision } => (revision, None),
    };
    let avatar = runtime.service.update_identity_avatar(&verified, revision, jpeg).await?;
    Ok(private_json(avatar_json(avatar), StatusCode::OK))
}

pub(crate) async fn list(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> Result<Response, ApiError> {
    let runtime = require_runtime(&state)?;
    let verified = identity(runtime, &headers).await?;
    Ok(private_json(
        json!(runtime.service.list_organizations(&verified).await?),
        StatusCode::OK,
    ))
}
pub(crate) async fn create(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(input): Json<CreateOrganizationInput>,
) -> Result<Response, ApiError> {
    let runtime = require_runtime(&state)?;
    let verified = identity(runtime, &headers).await?;
    Ok(session_json(
        runtime
            .service
            .create_organization(&verified, input)
            .await?,
        StatusCode::CREATED,
    ))
}
pub(crate) async fn switch(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(tenant): Path<Uuid>,
) -> Result<Response, ApiError> {
    let runtime = require_runtime(&state)?;
    let verified = identity(runtime, &headers).await?;
    Ok(session_json(
        runtime
            .service
            .switch_organization(&verified, tenant)
            .await?,
        StatusCode::OK,
    ))
}
pub(crate) async fn invitations(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> Result<Response, ApiError> {
    let runtime = require_runtime(&state)?;
    let (actor, _) = organization_actor(runtime, &headers).await?;
    Ok(private_json(
        json!(
            runtime
                .service
                .list_organization_invitations(&actor)
                .await?
        ),
        StatusCode::OK,
    ))
}
pub(crate) async fn invite(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(input): Json<CreateInvitationInput>,
) -> Result<Response, ApiError> {
    let runtime = require_runtime(&state)?;
    let (actor, verified) = organization_actor(runtime, &headers).await?;
    Ok(private_json(
        json!(
            runtime
                .service
                .create_organization_invitation(&actor, &verified, input)
                .await?
        ),
        StatusCode::CREATED,
    ))
}
pub(crate) async fn revoke_invitation(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(id): Path<Uuid>,
) -> Result<StatusCode, ApiError> {
    let runtime = require_runtime(&state)?;
    let (actor, _) = organization_actor(runtime, &headers).await?;
    runtime
        .service
        .revoke_organization_invitation(&actor, id)
        .await?;
    Ok(StatusCode::NO_CONTENT)
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct AcceptInput {
    invitation_token: String,
}
pub(crate) async fn accept(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(input): Json<AcceptInput>,
) -> Result<Response, ApiError> {
    let runtime = require_runtime(&state)?;
    let verified = identity(runtime, &headers).await?;
    Ok(session_json(
        runtime
            .service
            .accept_organization_invitation(&verified, &input.invitation_token)
            .await?,
        StatusCode::OK,
    ))
}
pub(crate) async fn structure(
    State(state): State<AppState>, headers: HeaderMap,
) -> Result<Response, ApiError> {
    let rt = require_runtime(&state)?;
    let actor = authenticate(rt, &headers).await?;
    Ok(private_json(json!(rt.service.organization_structure(&actor).await?), StatusCode::OK))
}

pub(crate) async fn save_structure(
    State(state): State<AppState>, headers: HeaderMap,
    Json(input): Json<ovf_engine::service::structure::Structure>,
) -> Result<Response, ApiError> {
    let rt = require_runtime(&state)?;
    let actor = authenticate(rt, &headers).await?;
    Ok(private_json(json!(rt.service.save_organization_structure(&actor, input).await?), StatusCode::OK))
}

pub(crate) async fn members(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> Result<Response, ApiError> {
    let runtime = require_runtime(&state)?;
    let (actor, _) = organization_actor(runtime, &headers).await?;
    Ok(private_json(
        json!(runtime.service.list_tenant_users(&actor).await?),
        StatusCode::OK,
    ))
}
pub(crate) async fn update_member(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(input): Json<UpsertTenantUserInput>,
) -> Result<Response, ApiError> {
    let runtime = require_runtime(&state)?;
    let (actor, _) = organization_actor(runtime, &headers).await?;
    // New identities join only through invitations; directory edits target existing users.
    if !runtime
        .service
        .list_tenant_users(&actor)
        .await?
        .iter()
        .any(|u| u.user_id == input.user_id)
    {
        return Err(ovf_engine::EngineError::NotFound.into());
    }
    Ok(private_json(
        json!(runtime.service.upsert_tenant_user(&actor, input).await?),
        StatusCode::OK,
    ))
}
pub(crate) async fn revoke_member(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(user): Path<String>,
) -> Result<StatusCode, ApiError> {
    let runtime = require_runtime(&state)?;
    let (actor, _) = organization_actor(runtime, &headers).await?;
    runtime
        .service
        .revoke_organization_member(&actor, &user)
        .await?;
    Ok(StatusCode::NO_CONTENT)
}
pub(crate) async fn logout(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> Result<StatusCode, ApiError> {
    let runtime = require_runtime(&state)?;
    runtime
        .service
        .revoke_organization_session(bearer(&headers)?)
        .await?;
    Ok(StatusCode::NO_CONTENT)
}
