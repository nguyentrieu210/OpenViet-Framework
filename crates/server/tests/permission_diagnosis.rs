use axum::{
    body::Body,
    http::{header, Request, StatusCode},
    Router,
};
use http_body_util::BodyExt;
use ovf_engine::{
    platform::{DocumentShareInput, RoleProfileInput, UserDataScopeInput},
    CedarAuthorizer, DocumentService, DocumentStore, Hs256JwtVerifier, MemoryDocumentStore,
    Principal, Role, UpsertPermissionInput, UpsertTenantUserInput, DEFAULT_AUDIENCE,
    DEFAULT_ISSUER,
};
use ovf_server::{
    build_demo_registry, build_plugin_runtime, build_router_with_rate_limit, AppState,
    DocumentRuntime,
};
use serde_json::{json, Value};
use std::sync::Arc;
use tower::ServiceExt;
use uuid::Uuid;

#[tokio::test]
async fn diagnosis_matches_current_record_read_and_appends_only_safe_tenant_audit() {
    let tenant = Uuid::new_v4();
    let admin = Principal::from_verified(tenant, "admin".into(), [Role::Admin]).unwrap();
    let reader = Principal::from_verified(tenant, "reader".into(), [Role::Viewer]).unwrap();
    let foreign_admin =
        Principal::from_verified(Uuid::new_v4(), "foreign".into(), [Role::Admin]).unwrap();
    let registry = Arc::new(build_demo_registry().unwrap());
    let store = Arc::new(MemoryDocumentStore::new());
    let service = Arc::new(DocumentService::new(
        registry.clone(),
        Arc::new(CedarAuthorizer::new().unwrap()),
        store.clone(),
    ));
    service
        .upsert_tenant_user(&admin, member("admin", "admin"))
        .await
        .unwrap();
    service
        .upsert_tenant_user(&admin, member("reader", "viewer"))
        .await
        .unwrap();
    service
        .upsert_tenant_user(&foreign_admin, member("other-member", "viewer"))
        .await
        .unwrap();
    let verifier = Hs256JwtVerifier::new(
        b"permission-test-secret-0123456789abcdef",
        DEFAULT_ISSUER,
        DEFAULT_AUDIENCE,
    )
    .unwrap();
    let admin_token = verifier.issue_token(&admin, 300).unwrap();
    let reader_token = verifier.issue_token(&reader, 300).unwrap();
    let foreign_token = verifier.issue_token(&foreign_admin, 300).unwrap();
    let router = build_router_with_rate_limit(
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
    let category = service
        .create(
            &admin,
            "demo",
            "Category",
            json!({
                "category_code": "LOCAL", "category_name": "Local"
            }),
            None,
        )
        .await
        .unwrap();
    let other_category = service
        .create(
            &admin,
            "demo",
            "Category",
            json!({
                "category_code": "OTHER", "category_name": "Other"
            }),
            None,
        )
        .await
        .unwrap();
    let document = service
        .create(
            &admin,
            "demo",
            "Task",
            json!({
                "subject": "private task fixture",
                "status": "open",
                "category": category.id,
            }),
            None,
        )
        .await
        .unwrap();
    let save_tree = |token: &str, body: Value| {
        router.clone().oneshot(Request::put("/api/organization/structure")
            .header(header::AUTHORIZATION, format!("Bearer {token}"))
            .header(header::CONTENT_TYPE, "application/json")
            .body(Body::from(body.to_string())).unwrap())
    };
    let mut tree=json!({"units":[
        {"code":"hq","kind":"company","name":"HQ","manager":"reader","members":["reader"]},
        {"code":"operations","kind":"department","name":"Operations","parent":"hq","members":[],"link_value":category.id}],
        "filters":[{"role":"viewer","app":"demo","doctype":"Task","field":"category","descendants":false}]});
    assert_eq!(save_tree(&reader_token,tree.clone()).await.unwrap().status(),StatusCode::FORBIDDEN);
    let mut cycle=tree.clone();
    cycle["units"][0]["parent"]=json!("operations");
    assert_eq!(save_tree(&admin_token,cycle).await.unwrap().status(),StatusCode::BAD_REQUEST);
    assert_eq!(save_tree(&admin_token,tree.clone()).await.unwrap().status(),StatusCode::OK);
    assert_eq!(save_tree(&admin_token,tree.clone()).await.unwrap().status(),StatusCode::CONFLICT);
    assert!(service.organization_structure(&foreign_admin).await.unwrap().units.is_empty());
    let restricted=service.resolve_principal(reader.clone()).await.unwrap();
    assert!(restricted.check_record_scopes("demo","Task",&document.data).is_err());
    tree["revision"]=json!(1);
    tree["filters"][0]["descendants"]=json!(true);
    assert_eq!(save_tree(&admin_token,tree.clone()).await.unwrap().status(),StatusCode::OK);
    let scoped=service.resolve_principal(reader.clone()).await.unwrap();
    scoped.check_record_scopes("demo","Task",&document.data).unwrap();
    assert!(scoped.check_record_scopes("demo","Task",&json!({"category":other_category.id})).is_err());
    tree["revision"]=json!(2);
    tree["filters"]=json!([]);
    assert_eq!(save_tree(&admin_token,tree).await.unwrap().status(),StatusCode::OK);
    let mut rule = UpsertPermissionInput {
        app: "demo".into(),
        doctype: "Task".into(),
        role: "viewer".into(),
        allow_read: false,
        allow_create: false,
        allow_update: false,
        allow_submit: false,
        allow_cancel: false,
        hidden_fields: vec!["subject".into()],
        readonly_fields: Vec::new(),
        owner_only: true,
        operation_permissions: None,
    };
    service
        .upsert_permission(&admin, rule.clone())
        .await
        .unwrap();

    let request = |user_id: &str| {
        json!({
            "app": "demo", "doctype": "Task", "document_id": document.id, "user_id": user_id,
        })
    };
    let (status, _) = diagnose(&router, &reader_token, request("reader")).await;
    assert_eq!(status, StatusCode::FORBIDDEN);
    let (status, _) = diagnose(&router, &foreign_token, request("other-member")).await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    let absent = diagnose(&router, &admin_token, request("unknown")).await;
    let foreign = diagnose(&router, &admin_token, request("other-member")).await;
    assert_eq!(absent.0, StatusCode::BAD_REQUEST);
    assert_eq!(absent, foreign);

    let (status, result) = diagnose(&router, &admin_token, request("reader")).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(result["reason"], "doc_type_permission");
    assert_eq!(result["allowed"], false);

    rule.allow_read = true;
    service.upsert_permission(&admin, rule).await.unwrap();
    let (status, result) = diagnose(&router, &admin_token, request("reader")).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(result["reason"], "ownership");
    assert!(service
        .read(&reader, "demo", "Task", document.id)
        .await
        .is_err());

    service
        .upsert_document_share(
            &admin,
            "demo",
            "Task",
            document.id,
            DocumentShareInput {
                user_id: "reader".into(),
                enabled: true,
                expires_at: None,
                expected_revision: None,
            },
        )
        .await
        .unwrap();
    let (status, result) = diagnose(&router, &admin_token, request("reader")).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(
        result,
        json!({ "allowed": true, "reason": "allowed", "audit_id": result["audit_id"] })
    );
    let resolved = service.resolve_principal(reader.clone()).await.unwrap();
    let read_record = service
        .read(&resolved, "demo", "Task", document.id)
        .await
        .unwrap();
    assert!(read_record.data.get("subject").is_none());
    let audit = store
        .platform_record(
            tenant,
            "security_audit",
            result["audit_id"].as_str().unwrap(),
        )
        .await
        .unwrap()
        .unwrap();
    assert_eq!(audit.scope, "permission_read_diagnosis");
    assert_eq!(audit.updated_by, "admin");
    assert_eq!(
        audit.payload,
        json!({
            "app": "demo", "doctype": "Task", "document_id": document.id,
            "user_id": "reader", "allowed": true, "reason": "allowed",
        })
    );

    let scope_input = |user_id: &str| UserDataScopeInput {
        user_id: user_id.into(),
        app: "demo".into(),
        doctype: "Task".into(),
        field: "category".into(),
        allowed_values: vec![other_category.id.to_string()],
        enabled: true,
        expected_revision: None,
    };
    service
        .upsert_user_data_scope(&admin, scope_input("reader"))
        .await
        .unwrap();
    let (status, result) = diagnose(&router, &admin_token, request("reader")).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(result["reason"], "data_scope");
    let resolved = service.resolve_principal(reader).await.unwrap();
    assert!(service
        .read(&resolved, "demo", "Task", document.id)
        .await
        .is_err());

    let mut suspended = member("reader", "viewer");
    suspended.status = "suspended".into();
    service.upsert_tenant_user(&admin, suspended).await.unwrap();
    let (status, result) = diagnose(&router, &admin_token, request("reader")).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(result["reason"], "directory_inactive");

    let mut profile = RoleProfileInput {
        name: "internal_reader".into(),
        label: "Internal reader".into(),
        capability_roles: vec!["viewer".into()],
        enabled: true,
        expected_revision: None,
    };
    let active_profile = service
        .upsert_role_profile(&admin, profile.clone())
        .await
        .unwrap();
    service
        .upsert_tenant_user(&admin, member("reader", "internal_reader"))
        .await
        .unwrap();
    profile.enabled = false;
    profile.expected_revision = Some(active_profile.revision);
    service.upsert_role_profile(&admin, profile).await.unwrap();
    let (status, result) = diagnose(&router, &admin_token, request("reader")).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(result["reason"], "no_active_grants");

    service
        .upsert_user_data_scope(&admin, scope_input("admin"))
        .await
        .unwrap();
    let (status, _) = diagnose(&router, &admin_token, request("reader")).await;
    assert_eq!(status, StatusCode::FORBIDDEN);
    let diagnoses = store
        .platform_records(tenant, "security_audit", "permission_read_diagnosis", 20)
        .await
        .unwrap();
    assert_eq!(diagnoses.len(), 6);
}

fn member(user_id: &str, role: &str) -> UpsertTenantUserInput {
    UpsertTenantUserInput {
        user_id: user_id.into(),
        display_name: user_id.into(),
        email: None,
        roles: vec![role.into()],
        status: "active".into(),
        user_type: "system".into(),
    }
}

async fn diagnose(router: &Router, token: &str, input: Value) -> (StatusCode, Value) {
    let response = router
        .clone()
        .oneshot(
            Request::post("/api/admin/permissions/read-diagnosis")
                .header(header::AUTHORIZATION, format!("Bearer {token}"))
                .header(header::CONTENT_TYPE, "application/json")
                .body(Body::from(input.to_string()))
                .unwrap(),
        )
        .await
        .unwrap();
    let status = response.status();
    if status == StatusCode::OK {
        assert_eq!(response.headers()[header::CACHE_CONTROL], "no-store");
    }
    let body = response.into_body().collect().await.unwrap().to_bytes();
    (status, serde_json::from_slice(&body).unwrap())
}
