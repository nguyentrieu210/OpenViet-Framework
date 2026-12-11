use ovf_core::{AppManifest, AppRegistry};
use ovf_engine::platform::RoleProfileInput;
use ovf_engine::website::SiteContentInput;
use ovf_engine::{
    CedarAuthorizer, DocumentService, DocumentStore, EngineError, ListQuery, MemoryDocumentStore,
    PgDocumentStore, Principal, Role, UpsertPermissionInput, UpsertTenantUserInput,
};
use serde_json::json;
use std::sync::Arc;
use uuid::Uuid;

async fn verify_role_workspaces(store: Arc<dyn DocumentStore>) {
    let mut registry = AppRegistry::default();
    let doctypes = [
        ("Cases", "Support cases"),
        ("Billing", "Private billing"),
        ("Notes", "Case notes"),
    ]
    .map(|(name, label)| {
        json!({"name": name, "label": label, "version": 1,
            "fields": [{"name": "title", "label": "Title", "field_type": "text"}]})
    });
    registry
        .register(
            serde_json::from_value::<AppManifest>(json!({
                "id": "support", "label": "Support", "version": 1, "doctypes": doctypes
            }))
            .unwrap(),
        )
        .unwrap();
    let service = DocumentService::new(
        Arc::new(registry),
        Arc::new(CedarAuthorizer::new().unwrap()),
        store,
    );
    let tenant = Uuid::new_v4();
    let admin = Principal::from_verified(tenant, "admin".into(), [Role::Admin]).unwrap();
    let viewer = Principal::from_verified(tenant, "viewer".into(), [Role::Viewer]).unwrap();
    let outsider =
        Principal::from_verified(Uuid::new_v4(), "approver".into(), [Role::Approver]).unwrap();
    let source = Principal::from_verified(tenant, "operator".into(), [Role::Viewer]).unwrap();
    let profile = RoleProfileInput {
        name: "support_agent".into(),
        label: "Support agent".into(),
        capability_roles: vec!["viewer".into()],
        enabled: true,
        expected_revision: None,
    };
    let saved_profile = service
        .upsert_role_profile(&admin, profile.clone())
        .await
        .unwrap();
    service
        .upsert_tenant_user(
            &admin,
            UpsertTenantUserInput {
                user_id: "operator".into(),
                display_name: "Fixture operator".into(),
                email: None,
                roles: vec!["viewer".into(), "support_agent".into()],
                status: "active".into(),
                user_type: "system".into(),
            },
        )
        .await
        .unwrap();
    let operator = service.resolve_principal(source.clone()).await.unwrap();
    service
        .upsert_permission(
            &admin,
            UpsertPermissionInput {
                app: "support".into(),
                doctype: "Billing".into(),
                role: "viewer".into(),
                allow_read: false,
                allow_create: false,
                allow_update: false,
                allow_submit: false,
                allow_cancel: false,
                hidden_fields: Vec::new(),
                readonly_fields: Vec::new(),
                owner_only: false,
                operation_permissions: None,
            },
        )
        .await
        .unwrap();

    let payload = json!({"title": "Support desk", "roles": ["support_agent", "approver"], "shortcuts": [
        {"app": "support", "doctype": "Notes"}, {"app": "support", "doctype": "Billing"}, {"app": "support", "doctype": "Cases"},
    ]});
    let draft = SiteContentInput {
        expected_version: None,
        payload: payload.clone(),
        publish: None,
    };
    assert!(matches!(
        service
            .save_site_content(&viewer, "role_workspace", "desk", draft.clone())
            .await,
        Err(EngineError::Denied)
    ));
    let mut invalid = draft.clone();
    invalid.payload["shortcuts"][0]["url"] = json!("/portal");
    assert!(matches!(
        service
            .save_site_content(&admin, "role_workspace", "desk", invalid)
            .await,
        Err(EngineError::BadRequest(_))
    ));
    service
        .save_site_content(&admin, "role_workspace", "desk", draft)
        .await
        .unwrap();
    assert!(service
        .published_member_content(&operator, "role_workspace")
        .await
        .unwrap()
        .is_empty());
    service
        .save_site_content(
            &admin,
            "role_workspace",
            "desk",
            SiteContentInput {
                expected_version: Some(1),
                payload: payload.clone(),
                publish: Some(true),
            },
        )
        .await
        .unwrap();
    let shared = service
        .published_member_content(&operator, "role_workspace")
        .await
        .unwrap();
    assert_eq!(shared.len(), 1);
    assert_eq!(
        shared[0].payload,
        json!({"title": "Support desk", "description": "", "shortcuts": [
            {"app": "support", "doctype": "Notes", "label": "Case notes"},
            {"app": "support", "doctype": "Cases", "label": "Support cases"},
        ]})
    );
    assert!(service
        .published_member_content(&viewer, "role_workspace")
        .await
        .unwrap()
        .is_empty());
    assert!(service
        .published_member_content(&outsider, "role_workspace")
        .await
        .unwrap()
        .is_empty());
    assert!(matches!(
        service
            .list(
                &operator,
                "support",
                "Billing",
                ListQuery::bounded(None, Some(1), None)
            )
            .await,
        Err(EngineError::Denied)
    ));

    service
        .upsert_role_profile(
            &admin,
            RoleProfileInput {
                enabled: false,
                expected_revision: Some(saved_profile.revision),
                ..profile
            },
        )
        .await
        .unwrap();
    let operator = service.resolve_principal(source).await.unwrap();
    assert!(service
        .published_member_content(&operator, "role_workspace")
        .await
        .unwrap()
        .is_empty());
    service
        .save_site_content(
            &admin,
            "role_workspace",
            "desk",
            SiteContentInput {
                expected_version: Some(2),
                payload,
                publish: Some(false),
            },
        )
        .await
        .unwrap();
    assert!(service
        .list_site_content(&admin, "role_workspace")
        .await
        .unwrap()[0]
        .published_payload
        .is_none());
}

#[tokio::test]
async fn memory_role_workspaces_match_resolved_roles_and_document_permissions() {
    verify_role_workspaces(Arc::new(MemoryDocumentStore::new())).await;
}

#[tokio::test]
#[ignore = "requires disposable PostgreSQL DATABASE_URL with NOBYPASSRLS"]
async fn postgres_role_workspaces_match_resolved_roles_and_document_permissions() {
    let store = PgDocumentStore::connect(&std::env::var("DATABASE_URL").expect("DATABASE_URL"))
        .await
        .unwrap();
    store.migrate().await.unwrap();
    verify_role_workspaces(Arc::new(store)).await;
}
