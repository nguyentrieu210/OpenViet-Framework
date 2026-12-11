use axum::{
    body::Body,
    http::{header, Request, StatusCode},
};
use http_body_util::BodyExt;
use ovf_engine::{
    CedarAuthorizer, DocumentService, Hs256JwtVerifier, MemoryDocumentStore, Principal, Role,
    UpsertPermissionInput, UpsertTenantUserInput, DEFAULT_AUDIENCE, DEFAULT_ISSUER,
};
use ovf_server::{
    build_demo_registry, build_plugin_runtime, build_router_with_rate_limit, AppState,
    DocumentRuntime,
};
use serde_json::json;
use std::{sync::Arc, time::Duration};
use tokio::time::timeout;
use tower::ServiceExt;
use uuid::Uuid;

#[tokio::test]
async fn realtime_checks_record_read_access_and_closes_when_membership_is_suspended() {
    let tenant = Uuid::new_v4();
    let admin = Principal::from_verified(tenant, "admin".into(), [Role::Admin]).unwrap();
    let editor = Principal::from_verified(tenant, "subscriber".into(), [Role::Editor]).unwrap();
    let foreign_admin =
        Principal::from_verified(Uuid::new_v4(), "other".into(), [Role::Admin]).unwrap();
    let registry = Arc::new(build_demo_registry().unwrap());
    let service = Arc::new(DocumentService::new(
        registry.clone(),
        Arc::new(CedarAuthorizer::new().unwrap()),
        Arc::new(MemoryDocumentStore::new()),
    ));
    let mut member = UpsertTenantUserInput {
        user_id: editor.user_id().into(),
        display_name: "Subscriber".into(),
        email: None,
        roles: vec!["editor".into()],
        status: "active".into(),
        user_type: "system".into(),
    };
    service
        .upsert_tenant_user(&admin, member.clone())
        .await
        .unwrap();
    service
        .upsert_permission(
            &admin,
            UpsertPermissionInput {
                app: "demo".into(),
                doctype: "Category".into(),
                role: "editor".into(),
                allow_read: true,
                allow_create: true,
                allow_update: true,
                allow_submit: false,
                allow_cancel: false,
                hidden_fields: Vec::new(),
                readonly_fields: Vec::new(),
                owner_only: true,
                operation_permissions: None,
            },
        )
        .await
        .unwrap();
    let verifier = Hs256JwtVerifier::new(
        b"realtime-test-secret-0123456789abcdef",
        DEFAULT_ISSUER,
        DEFAULT_AUDIENCE,
    )
    .unwrap();
    let token = verifier.issue_token(&editor, 300).unwrap();
    let app = build_router_with_rate_limit(
        AppState {
            platform: "test",
            registry,
            plugins: Arc::new(build_plugin_runtime().unwrap()),
            documents: Some(DocumentRuntime {
                service: service.clone(),
                verifier: Arc::new(verifier),
                backend: "memory",
                auth_mode: "hs256_dev",
            }),
        },
        0,
    );
    let response = app
        .oneshot(
            Request::get("/api/events")
                .header(header::AUTHORIZATION, format!("Bearer {token}"))
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::OK);
    assert_eq!(
        response.headers()[header::CONTENT_TYPE],
        "text/event-stream"
    );
    let mut body = response.into_body();

    create_category(&service, &foreign_admin, "FOREIGN").await;
    create_category(&service, &admin, "PRIVATE").await;
    let visible = create_category(&service, &editor, "OWNED").await;

    let bytes = timeout(Duration::from_secs(2), body.frame())
        .await
        .expect("the stream should deliver the owned record")
        .expect("the active session should stay connected")
        .unwrap()
        .into_data()
        .unwrap();
    let message = std::str::from_utf8(&bytes).unwrap();
    assert!(message
        .lines()
        .any(|line| line == "event: document.created"));
    let event = message
        .lines()
        .find_map(|line| line.strip_prefix("data: "))
        .unwrap();
    let event: serde_json::Value = serde_json::from_str(event).unwrap();
    assert_eq!(event["document_id"], json!(visible));
    assert_eq!(event["tenant_id"], json!(tenant));
    assert!(event.get("data").is_none());

    member.status = "suspended".into();
    service.upsert_tenant_user(&admin, member).await.unwrap();
    create_category(&service, &admin, "AFTER-SUSPENSION").await;
    assert!(timeout(Duration::from_secs(2), body.frame())
        .await
        .expect("a suspended subscriber's stream should close on the next event")
        .is_none());
}

async fn create_category(service: &DocumentService, actor: &Principal, code: &str) -> Uuid {
    service
        .create(
            actor,
            "demo",
            "Category",
            json!({ "category_code": code, "category_name": code, "active": true }),
            None,
        )
        .await
        .unwrap()
        .id
}
