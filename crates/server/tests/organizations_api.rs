//! HTTP identity-only fixture. Real signature, issuer/audience and strict
//! email_verified decoding are exercised by the engine's RS256 verifier tests.
use async_trait::async_trait;
use axum::{
    body::{to_bytes, Body},
    http::{Request, StatusCode},
};
use ovf_engine::{
    CedarAuthorizer, DocumentService, EngineError, MemoryDocumentStore, Principal, TokenVerifier,
    VerifiedIdentity,
};
use ovf_server::{
    build_demo_registry, build_plugin_runtime, build_router, AppState, DocumentRuntime,
};
use serde_json::{json, Value};
use std::sync::Arc;
use std::time::{Duration, SystemTime};
use tower::ServiceExt;
use uuid::Uuid;

struct IdentityFixture;
#[async_trait]
impl TokenVerifier for IdentityFixture {
    async fn verify_bearer(&self, _: &str) -> ovf_engine::Result<Principal> {
        Err(EngineError::IdentityAccessPending)
    }
    async fn verify_identity(&self, token: &str) -> ovf_engine::Result<VerifiedIdentity> {
        if !matches!(
            token,
            "owner-identity-fixture" | "outsider-identity-fixture"
        ) {
            return Err(EngineError::Unauthorized(
                "fixture credential rejected".into(),
            ));
        }
        VerifiedIdentity::from_verified(
            "https://test-id.example.test".into(),
            token.into(),
            None,
            false,
            None,
            (SystemTime::now() + Duration::from_secs(600)).into(),
            None,
        )
    }
}
fn router() -> axum::Router {
    let registry = Arc::new(build_demo_registry().unwrap());
    let service = Arc::new(DocumentService::new(
        registry.clone(),
        Arc::new(CedarAuthorizer::new().unwrap()),
        Arc::new(MemoryDocumentStore::new()),
    ));
    build_router(AppState {
        platform: "test",
        registry,
        plugins: Arc::new(build_plugin_runtime().unwrap()),
        documents: Some(DocumentRuntime {
            service,
            verifier: Arc::new(IdentityFixture),
            backend: "memory",
            auth_mode: "oidc_jwks",
        }),
    })
}
async fn request(
    app: &axum::Router,
    method: &str,
    path: &str,
    token: &str,
    input: Value,
) -> (StatusCode, Value) {
    let request = Request::builder()
        .method(method)
        .uri(path)
        .header("authorization", format!("Bearer {token}"))
        .header("content-type", "application/json")
        .body(Body::from(input.to_string()))
        .unwrap();
    let response = app.clone().oneshot(request).await.unwrap();
    let status = response.status();
    let bytes = to_bytes(response.into_body(), 1024 * 1024).await.unwrap();
    (
        status,
        serde_json::from_slice(&bytes).unwrap_or(Value::Null),
    )
}
#[tokio::test]
async fn appearance_is_private_revisioned_and_rejects_untrusted_fields() {
    let app = router();
    let owner = "owner-identity-fixture";
    let path = "/api/identity/appearance";
    let valid = json!({"revision":0,"theme":"dark","palette":"rose"});
    assert_eq!(request(&app, "POST", path, "invalid", valid.clone()).await.0, StatusCode::UNAUTHORIZED);
    let mut foreign = valid.clone();
    foreign["identity_key"] = json!("other");
    assert_eq!(request(&app, "POST", path, owner, foreign).await.0, StatusCode::UNPROCESSABLE_ENTITY);
    for field in ["theme", "palette"] {
        let mut invalid = valid.clone();
        invalid[field] = json!("bad");
        assert_eq!(request(&app, "POST", path, owner, invalid).await.0, StatusCode::BAD_REQUEST);
    }
    let (_, saved) = request(&app, "POST", path, owner, valid.clone()).await;
    assert_eq!(saved, json!({"revision":1,"theme":"dark","palette":"rose"}));
    assert_eq!(request(&app, "POST", path, owner, valid).await.1, saved);
    let (_, me) = request(&app, "GET", "/api/identity", owner, Value::Null).await;
    assert_eq!(me["appearance"], saved);
    let (_, other) = request(&app, "GET", "/api/identity", "outsider-identity-fixture", Value::Null).await;
    assert!(other["appearance"].is_null());
    let mut update = json!({"revision":0,"theme":"light","palette":"mint"});
    assert_eq!(request(&app, "POST", path, owner, update.clone()).await.0, StatusCode::CONFLICT);
    update["revision"] = json!(1);
    assert_eq!(request(&app, "POST", path, owner, update).await.1["revision"], 2);
}

#[tokio::test]
async fn name_is_self_service_and_bound_to_the_verified_account() {
    let app = router();
    let owner = "owner-identity-fixture";
    let path = "/api/identity/name";
    let input = json!({"display_name":"Lê Mai","revision":0});
    assert_eq!(request(&app, "POST", path, "invalid", input.clone()).await.0, StatusCode::UNAUTHORIZED);
    let foreign = json!({"display_name":"Lê Mai","revision":0,"user_id":"other"});
    assert_eq!(request(&app, "POST", path, owner, foreign).await.0, StatusCode::UNPROCESSABLE_ENTITY);
    for invalid in ["  ", "A\nB", "identity:other", &"ễ".repeat(201)] {
        let body = json!({"display_name":invalid,"revision":0});
        assert_eq!(request(&app, "POST", path, owner, body).await.0, StatusCode::BAD_REQUEST);
    }
    let (_, saved) = request(&app, "POST", path, owner, input.clone()).await;
    assert_eq!(saved, json!({"display_name":"Lê Mai","revision":1}));
    assert_eq!(request(&app, "POST", path, owner, input).await.1, saved);
    let (_, me) = request(&app, "GET", "/api/identity", owner, Value::Null).await;
    assert_eq!(me["account_name"], saved);
    assert_eq!(me["display_name"], "Lê Mai");
    let long = json!({"display_name":"ễ".repeat(200),"revision":1});
    assert_eq!(request(&app, "POST", path, owner, long).await.0, StatusCode::OK);
}

#[tokio::test]
async fn avatar_is_private_revisioned_and_shared_by_organization_sessions() {
    use base64::{engine::general_purpose::STANDARD, Engine as _};
    let app = router();
    let owner = "owner-identity-fixture";
    let path = "/api/identity/avatar";
    let invalid = json!({"action":"upload","revision":0,"jpeg":"bm90YW5pbWFnZQ=="});
    assert_eq!(request(&app, "PUT", path, "invalid", invalid.clone()).await.0, StatusCode::UNAUTHORIZED);
    assert_eq!(request(&app, "PUT", path, owner, invalid).await.0, StatusCode::BAD_REQUEST);
    let mut bytes = std::io::Cursor::new(Vec::new());
    image::DynamicImage::new_rgb8(256, 256).write_to(&mut bytes, image::ImageFormat::Jpeg).unwrap();
    bytes.get_mut().extend_from_slice(b"extra-private-data");
    let input = json!({"action":"upload","revision":0,"jpeg":STANDARD.encode(bytes.into_inner())});
    let (status, avatar) = request(&app, "PUT", path, owner, input.clone()).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(avatar["revision"], 1);
    let photo = Request::builder().method("POST").uri("/api/identity/avatar?revision=1")
        .header("authorization", format!("Bearer {owner}")).header("content-type", "image/jpeg")
        .body(Body::from(STANDARD.decode(input["jpeg"].as_str().unwrap()).unwrap())).unwrap();
    assert_eq!(app.clone().oneshot(photo).await.unwrap().status(), StatusCode::OK);
    let stored = STANDARD.decode(avatar["jpeg"].as_str().unwrap()).unwrap();
    assert!(!stored.ends_with(b"extra-private-data"));
    assert_eq!(request(&app, "PUT", path, owner, input).await.1, avatar);
    let (_, other) = request(&app, "GET", "/api/identity", "outsider-identity-fixture", Value::Null).await;
    assert!(other["avatar"]["jpeg"].is_null());
    let (_, session) = request(&app, "POST", "/api/organizations", owner,
        json!({"name":"One","display_name":"Owner","idempotency_key":Uuid::new_v4()})).await;
    let token = session["token"].as_str().unwrap();
    assert_eq!(request(&app, "GET", "/api/identity", token, Value::Null).await.1["avatar"], avatar);
    assert_eq!(request(&app, "PUT", path, token, json!({"action":"remove","revision":0})).await.0, StatusCode::CONFLICT);
    assert_eq!(request(&app, "PUT", path, token, json!({"action":"remove","revision":1})).await.1,
        json!({"revision":2,"jpeg":null}));
}

#[tokio::test]
async fn identity_only_can_setup_but_cannot_select_an_existing_tenant_or_client_grants() {
    let app = router();
    let identity = "owner-identity-fixture";
    assert_eq!(
        request(&app, "GET", "/api/auth/me", identity, Value::Null)
            .await
            .0,
        StatusCode::FORBIDDEN
    );
    let (_, me) = request(&app, "GET", "/api/identity", identity, Value::Null).await;
    assert_eq!(me["organizations"], json!([]));
    let invalid = json!({"name":"Hijack","display_name":"Owner","idempotency_key":Uuid::new_v4(),"tenant_id":Uuid::new_v4(),"roles":["admin"]});
    assert_eq!(
        request(&app, "POST", "/api/organizations", identity, invalid)
            .await
            .0,
        StatusCode::UNPROCESSABLE_ENTITY
    );
    let create =
        json!({"name":"API organization","display_name":"Owner","idempotency_key":Uuid::new_v4()});
    let (status, session) =
        request(&app, "POST", "/api/organizations", identity, create.clone()).await;
    assert_eq!(status, StatusCode::CREATED);
    assert_eq!(session["organization"]["display_name"], "Owner");
    let (_, profile) = request(&app, "GET", "/api/identity", identity, Value::Null).await;
    assert_eq!(profile["organizations"][0]["display_name"], "Owner");
    assert_eq!(profile["display_name"], "Owner");
    let token = session["token"].as_str().unwrap();
    let tenant = session["organization"]["tenant_id"].as_str().unwrap();
    let (_, again) = request(&app, "POST", "/api/organizations", identity, create).await;
    assert_eq!(again["organization"]["tenant_id"], tenant);
    let (status, me) = request(&app, "GET", "/api/auth/me", token, Value::Null).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(me["tenant_id"], tenant);
    assert_eq!(me["roles"], json!(["admin"]));
    assert_eq!(
        request(
            &app,
            "POST",
            &format!("/api/organizations/{tenant}/session"),
            "outsider-identity-fixture",
            json!({})
        )
        .await
        .0,
        StatusCode::FORBIDDEN
    );
    assert_eq!(
        request(
            &app,
            "PUT",
            "/api/organization/members",
            token,
            json!({"user_id":"uninvited","display_name":"Uninvited","roles":["admin"]})
        )
        .await
        .0,
        StatusCode::NOT_FOUND
    );
    assert_eq!(
        request(&app, "POST", "/api/auth/session/logout", token, json!({}))
            .await
            .0,
        StatusCode::NO_CONTENT
    );
    assert_eq!(
        request(&app, "GET", "/api/auth/me", token, Value::Null)
            .await
            .0,
        StatusCode::UNAUTHORIZED
    );
}
