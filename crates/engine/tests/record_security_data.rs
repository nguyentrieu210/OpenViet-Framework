use ovf_core::{AppManifest, AppRegistry};
use ovf_engine::platform::{DocumentShareInput, UserDataScopeInput};
use ovf_engine::{
    CedarAuthorizer, DocumentQuery, DocumentService, DocumentStore, EngineError, GlobalSearchInput,
    ImportInput, MemoryDocumentStore, PgDocumentStore, Principal, ReportAggregate, ReportQuery,
    Role, UpsertPermissionInput, UpsertTenantUserInput,
};
use serde_json::{json, Value};
use std::sync::Arc;
use uuid::Uuid;

fn registry() -> Arc<AppRegistry> {
    let mut registry = AppRegistry::default();
    let manifest: AppManifest = serde_json::from_value(json!({
        "id":"scope_test","label":"Scopes","version":1,"dependencies":[],
        "doctypes":[
            {"name":"Party","label":"Party","version":1,"is_submittable":false,"fields":[
                {"name":"code","label":"Code","field_type":"text","unique":true,"required":true}
            ]},
            {"name":"Entry","label":"Entry","version":1,"is_submittable":false,"title_field":"label","fields":[
                {"name":"code","label":"Code","field_type":"text","unique":true,"required":true},
                {"name":"label","label":"Label","field_type":"text","required":true},
                {"name":"customer","label":"Customer","field_type":"link","target_doctype":"Party","required":true},
                {"name":"region","label":"Region","field_type":"link","target_doctype":"Party","required":true},
                {"name":"amount","label":"Amount","field_type":"decimal","required":true,"scale":2},
                {"name":"private_note","label":"Private","field_type":"text"}
            ]}
        ]
    })).unwrap();
    registry.register(manifest).unwrap();
    Arc::new(registry)
}

fn actor(tenant: Uuid, id: &str, role: Role) -> Principal {
    Principal::from_verified(tenant, id.into(), [role]).unwrap()
}
fn data(code: &str, customer: &str, region: &str) -> Value {
    json!({"code":code,"label":"Scoped entry","customer":customer,"region":region,"amount":"0.10"})
}

async fn verify_scopes_and_sharing(store: Arc<dyn DocumentStore>) {
    let service =
        DocumentService::new(registry(), Arc::new(CedarAuthorizer::new().unwrap()), store);
    let tenant = Uuid::new_v4();
    let admin = actor(tenant, "admin", Role::Admin);
    let alice_claim = actor(tenant, "alice", Role::Editor);
    let bob_claim = actor(tenant, "bob", Role::Editor);
    for user in ["alice", "bob"] {
        service
            .upsert_tenant_user(
                &admin,
                UpsertTenantUserInput {
                    user_id: user.into(),
                    display_name: user.into(),
                    email: None,
                    roles: vec!["editor".into()],
                    status: "active".into(),
                    user_type: "system".into(),
                },
            )
            .await
            .unwrap();
    }
    for code in ["ACME", "BETA", "NORTH", "SOUTH"] {
        service
            .create(&admin, "scope_test", "Party", json!({"code":code}), None)
            .await
            .unwrap();
    }
    let owned = service
        .create(
            &alice_claim,
            "scope_test",
            "Entry",
            data("OWN", "ACME", "NORTH"),
            None,
        )
        .await
        .unwrap();
    let wrong_region = service
        .create(
            &alice_claim,
            "scope_test",
            "Entry",
            data("WRONG-REGION", "ACME", "SOUTH"),
            None,
        )
        .await
        .unwrap();
    let shared = service
        .create(
            &bob_claim,
            "scope_test",
            "Entry",
            data("SHARED", "ACME", "NORTH"),
            None,
        )
        .await
        .unwrap();
    let wrong_customer = service
        .create(
            &bob_claim,
            "scope_test",
            "Entry",
            data("WRONG-CUSTOMER", "BETA", "NORTH"),
            None,
        )
        .await
        .unwrap();
    let unshared = service
        .create(
            &bob_claim,
            "scope_test",
            "Entry",
            data("UNSHARED", "ACME", "NORTH"),
            None,
        )
        .await
        .unwrap();

    service
        .upsert_permission(
            &admin,
            UpsertPermissionInput {
                app: "scope_test".into(),
                doctype: "Entry".into(),
                role: "editor".into(),
                allow_read: true,
                allow_create: true,
                allow_update: true,
                allow_submit: false,
                allow_cancel: false,
                hidden_fields: vec!["private_note".into()],
                readonly_fields: vec![],
                owner_only: true,
                operation_permissions: None,
            },
        )
        .await
        .unwrap();
    for id in [shared.id, wrong_customer.id] {
        service
            .upsert_document_share(
                &admin,
                "scope_test",
                "Entry",
                id,
                DocumentShareInput {
                    user_id: "alice".into(),
                    enabled: true,
                    expires_at: None,
                    expected_revision: None,
                },
            )
            .await
            .unwrap();
    }
    for (field, allowed) in [("customer", "ACME"), ("region", "NORTH")] {
        service
            .upsert_user_data_scope(
                &admin,
                UserDataScopeInput {
                    user_id: "alice".into(),
                    app: "scope_test".into(),
                    doctype: "Entry".into(),
                    field: field.into(),
                    allowed_values: vec![allowed.into()],
                    enabled: true,
                    expected_revision: None,
                },
            )
            .await
            .unwrap();
    }
    let alice = service
        .resolve_principal(alice_claim.clone())
        .await
        .unwrap();
    let page = service
        .query_documents(
            &alice,
            "scope_test",
            "Entry",
            DocumentQuery {
                limit: Some(1),
                offset: Some(1),
                ..Default::default()
            },
        )
        .await
        .unwrap();
    assert_eq!(
        page.total, 2,
        "(owner OR shared) AND customer AND region, before paging"
    );
    assert_eq!(page.items.len(), 1);
    let full = service
        .query_documents(&alice, "scope_test", "Entry", DocumentQuery::default())
        .await
        .unwrap();
    assert!(full.items.iter().any(|r| r.id == owned.id));
    assert!(full.items.iter().any(|r| r.id == shared.id));
    for id in [wrong_region.id, wrong_customer.id, unshared.id] {
        assert!(matches!(
            service.read(&alice, "scope_test", "Entry", id).await,
            Err(EngineError::Denied)
        ));
    }
    assert!(service
        .audit(&alice, "scope_test", "Entry", shared.id)
        .await
        .is_ok());
    assert!(matches!(
        service
            .update(
                &alice,
                "scope_test",
                "Entry",
                shared.id,
                1,
                json!({"label":"write through read share"})
            )
            .await,
        Err(EngineError::Denied)
    ));
    assert!(matches!(
        service
            .update(
                &alice,
                "scope_test",
                "Entry",
                owned.id,
                1,
                json!({"customer":"BETA"})
            )
            .await,
        Err(EngineError::Denied)
    ));
    assert_eq!(
        service
            .read(&admin, "scope_test", "Entry", owned.id)
            .await
            .unwrap()
            .version,
        1
    );

    let report = service
        .run_report(
            &alice,
            ReportQuery {
                app: "scope_test".into(),
                doctype: "Entry".into(),
                aggregates: vec![ReportAggregate {
                    field: Some("amount".into()),
                    op: "sum".into(),
                    alias: None,
                }],
                ..Default::default()
            },
        )
        .await
        .unwrap();
    assert_eq!(report.total_records, 2);
    assert_eq!(report.rows[0]["sum_amount"], "0.2");
    let csv = service
        .export_report_csv(
            &alice,
            ReportQuery {
                app: "scope_test".into(),
                doctype: "Entry".into(),
                columns: vec!["code".into()],
                limit: Some(1),
                ..Default::default()
            },
        )
        .await
        .unwrap();
    assert_eq!(csv.lines().count(), 3);
    assert!(!csv.contains("WRONG") && !csv.contains("UNSHARED"));
    let search = service
        .global_search(
            &alice,
            GlobalSearchInput {
                q: "Scoped".into(),
                app: Some("scope_test".into()),
                doctype: Some("Entry".into()),
                ..Default::default()
            },
        )
        .await
        .unwrap();
    assert_eq!(search.items.len(), 2);

    // A share cannot widen a hidden field, and a trusted hidden Link scope must keep filtering.
    service
        .upsert_permission(
            &admin,
            UpsertPermissionInput {
                app: "scope_test".into(),
                doctype: "Entry".into(),
                role: "editor".into(),
                allow_read: true,
                allow_create: true,
                allow_update: true,
                allow_submit: false,
                allow_cancel: false,
                hidden_fields: vec!["private_note".into(), "customer".into()],
                readonly_fields: vec![],
                owner_only: true,
                operation_permissions: None,
            },
        )
        .await
        .unwrap();
    let hidden = service
        .query_documents(&alice, "scope_test", "Entry", DocumentQuery::default())
        .await
        .unwrap();
    assert_eq!(hidden.total, 2);
    assert!(hidden
        .items
        .iter()
        .all(|r| r.data.get("customer").is_none()));

    // Revoke and resolve a new authenticated request; the unowned row disappears immediately.
    service
        .upsert_document_share(
            &admin,
            "scope_test",
            "Entry",
            shared.id,
            DocumentShareInput {
                user_id: "alice".into(),
                enabled: false,
                expires_at: None,
                expected_revision: Some(1),
            },
        )
        .await
        .unwrap();
    let refreshed = service.resolve_principal(alice_claim).await.unwrap();
    assert_eq!(
        service
            .query_documents(&refreshed, "scope_test", "Entry", DocumentQuery::default())
            .await
            .unwrap()
            .total,
        1
    );
    assert!(matches!(
        service
            .read(&refreshed, "scope_test", "Entry", shared.id)
            .await,
        Err(EngineError::Denied)
    ));

    // Make the scope field writable again to distinguish scope rejection from field masking.
    service
        .upsert_permission(
            &admin,
            UpsertPermissionInput {
                app: "scope_test".into(),
                doctype: "Entry".into(),
                role: "editor".into(),
                allow_read: true,
                allow_create: true,
                allow_update: true,
                allow_submit: false,
                allow_cancel: false,
                hidden_fields: vec![],
                readonly_fields: vec![],
                owner_only: true,
                operation_permissions: None,
            },
        )
        .await
        .unwrap();
    assert!(matches!(
        service
            .create(
                &refreshed,
                "scope_test",
                "Entry",
                data("BLOCKED", "BETA", "NORTH"),
                None
            )
            .await,
        Err(EngineError::Denied)
    ));
    let import = service
        .preview_import(
            &refreshed,
            "scope_test",
            "Entry",
            ImportInput {
                batch_id: Uuid::new_v4(),
                mapping: None,
                source_utc_offset: None,
                rows: vec![
                    data("ALLOWED-IMPORT", "ACME", "NORTH"),
                    data("DENIED-IMPORT", "ACME", "SOUTH"),
                ],
            },
        )
        .await
        .unwrap();
    assert_eq!((import.valid_rows, import.failed_rows), (1, 1));
    assert_eq!(import.rows[1].errors[0].code, "permission_denied");
}

#[tokio::test]
async fn memory_owner_shares_and_field_scopes_are_intersected_before_reads_counts_and_writes() {
    verify_scopes_and_sharing(Arc::new(MemoryDocumentStore::new())).await;
}

#[tokio::test]
#[ignore = "requires a disposable live PostgreSQL DATABASE_URL with NOBYPASSRLS"]
async fn postgres_owner_shares_and_field_scopes_are_intersected_before_reads_counts_and_writes() {
    let store = PgDocumentStore::connect(&std::env::var("DATABASE_URL").expect("DATABASE_URL"))
        .await
        .unwrap();
    store.migrate().await.unwrap();
    verify_scopes_and_sharing(Arc::new(store)).await;
}
