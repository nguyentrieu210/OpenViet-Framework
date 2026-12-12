use axum::{
    body::Body,
    http::{Request, StatusCode},
    Router,
};
use http_body_util::BodyExt;
use ovf_engine::{
    webhooks::sign_webhook_payload, CedarAuthorizer, DocumentService, Hs256JwtVerifier,
    MemoryDocumentStore, Principal, Role, DEFAULT_AUDIENCE, DEFAULT_ISSUER,
};
use ovf_server::{
    build_demo_registry, build_plugin_runtime, build_router_with_ecosystem, AppState,
    DocumentRuntime, EcosystemBindings,
};
use serde_json::{json, Value};
use std::sync::Arc;
use tower::ServiceExt;
use uuid::Uuid;

const ERP_KEY: &str = "disposable-erp-fixture-not-a-real-key";
const GIS_KEY: &str = "disposable-gis-fixture-not-a-real-key";

async fn send(router: &Router, binding: &str, secret: &str, event: &Value) -> StatusCode {
    let body = serde_json::to_vec(event).unwrap();
    router
        .clone()
        .oneshot(
            Request::post(format!("/api/ecosystem/sources/{binding}/events"))
                .header("x-ovf-signature", sign_webhook_payload(secret, &body))
                .body(Body::from(body))
                .unwrap(),
        )
        .await
        .unwrap()
        .status()
}

#[tokio::test]
async fn records_authenticated_erp_and_gis_history_without_leaking_business_fields() {
    let tenant = Uuid::new_v4();
    let erp_tenant = Uuid::new_v4();
    let gis_tenant = Uuid::new_v4();
    let registry = Arc::new(build_demo_registry().unwrap());
    let service = Arc::new(DocumentService::new(
        registry.clone(),
        Arc::new(CedarAuthorizer::new().unwrap()),
        Arc::new(MemoryDocumentStore::new()),
    ));
    let verifier = Arc::new(
        Hs256JwtVerifier::new(ERP_KEY.as_bytes(), DEFAULT_ISSUER, DEFAULT_AUDIENCE).unwrap(),
    );
    let bindings = EcosystemBindings::from_json(&json!([
        {"id":"erp-pilot","tenant_id":tenant,"source":"erp","source_tenant_id":erp_tenant,
            "signing_secret":ERP_KEY,"accept_erp_outbox":true},
        {"id":"gis-pilot","tenant_id":tenant,"source":"gis","source_tenant_id":gis_tenant,"signing_secret":GIS_KEY}
    ]).to_string()).unwrap();
    let router = build_router_with_ecosystem(
        AppState {
            platform: "test",
            registry,
            plugins: Arc::new(build_plugin_runtime().unwrap()),
            documents: Some(DocumentRuntime {
                service,
                verifier: verifier.clone(),
                backend: "memory",
                auth_mode: "hs256_dev",
            }),
        },
        bindings,
    );
    let id = Uuid::new_v4();
    let mut erp = json!({
        "tenant_id":erp_tenant,"id":id,"document_id":Uuid::new_v4(),
        "app":"erp_core","doctype":"ExpenseClaim","version":3,"event_type":"document.workflow_transitioned",
        "created_at":"2026-12-12T06:01:00Z","payload":{
            "tenant_id":erp_tenant,"app":"erp_core","doctype":"ExpenseClaim","version":3,
            "action":"workflow:approve","workflow_state":"approved",
            "actor_id":"fixture-approver","comment":"fixture comment that stays at source"
        }
    });
    assert_eq!(
        send(&router, "erp-pilot", GIS_KEY, &erp).await,
        StatusCode::UNAUTHORIZED
    );
    assert_eq!(
        send(&router, "gis-pilot", GIS_KEY, &erp).await,
        StatusCode::FORBIDDEN
    );
    let mut wrong_tenant = erp.clone();
    wrong_tenant["tenant_id"] = json!(Uuid::new_v4());
    assert_eq!(
        send(&router, "erp-pilot", ERP_KEY, &wrong_tenant).await,
        StatusCode::FORBIDDEN
    );
    let mut ignored = erp.clone();
    ignored["app"] = json!("hrm");
    assert_eq!(
        send(&router, "erp-pilot", ERP_KEY, &ignored).await,
        StatusCode::NO_CONTENT
    );
    let mut wrong_action = erp.clone();
    wrong_action["payload"]["action"] = json!("approve");
    assert_eq!(
        send(&router, "erp-pilot", ERP_KEY, &wrong_action).await,
        StatusCode::BAD_REQUEST
    );

    assert_eq!(
        send(&router, "erp-pilot", ERP_KEY, &erp).await,
        StatusCode::CREATED
    );
    erp["attempt_count"] = json!(3);
    assert_eq!(
        send(&router, "erp-pilot", ERP_KEY, &erp).await,
        StatusCode::OK
    );
    let mut conflict = erp.clone();
    conflict["version"] = json!(4);
    assert_eq!(
        send(&router, "erp-pilot", ERP_KEY, &conflict).await,
        StatusCode::CONFLICT
    );
    conflict = erp.clone();
    conflict["id"] = json!(Uuid::new_v4());
    assert_eq!(
        send(&router, "erp-pilot", ERP_KEY, &conflict).await,
        StatusCode::CONFLICT
    );
    let old_id = Uuid::new_v4();
    let mut older = erp.clone();
    older["id"] = json!(old_id);
    older["version"] = json!(2);
    older["payload"] =
        json!({"action":"workflow:request_approval","workflow_state":"pending_approval"});
    assert_eq!(
        send(&router, "erp-pilot", ERP_KEY, &older).await,
        StatusCode::CREATED
    );
    let gis = json!({"version":1,"source_tenant_id":gis_tenant,"id":Uuid::new_v4(),
        "resource_id":Uuid::new_v4(),"resource_version":7,"kind":"survey_assigned","occurred_at":"2026-12-12T06:00:00Z"});
    assert_eq!(
        send(&router, "gis-pilot", GIS_KEY, &gis).await,
        StatusCode::CREATED
    );

    for (scope, role, expected) in [
        (tenant, Role::Viewer, StatusCode::FORBIDDEN),
        (Uuid::new_v4(), Role::Admin, StatusCode::NOT_FOUND),
        (tenant, Role::Admin, StatusCode::OK),
    ] {
        let actor = Principal::from_verified(scope, "receipt-reviewer".into(), [role]).unwrap();
        let token = verifier.issue_token(&actor, 300).unwrap();
        let response = router
            .clone()
            .oneshot(
                Request::get("/api/admin/ecosystem/sources/erp-pilot/receipts")
                    .header("authorization", format!("Bearer {token}"))
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(response.status(), expected);
        if expected == StatusCode::OK {
            let body = response.into_body().collect().await.unwrap().to_bytes();
            let rows: Vec<Value> = serde_json::from_slice(&body).unwrap();
            let ids: Vec<_> = rows
                .iter()
                .map(|receipt| receipt["event_id"].clone())
                .collect();
            assert_eq!(ids.len(), 2);
            assert!(ids.contains(&json!(id)) && ids.contains(&json!(old_id)));
            assert!(rows
                .iter()
                .all(|receipt| receipt.as_object().unwrap().len() == 2));
        }
    }
}
