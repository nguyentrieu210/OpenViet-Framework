//! Live PostgreSQL Row-Level Security integration test.
//! Run with: `DATABASE_URL=postgres://ovf_app:...@127.0.0.1:5432/openviet_framework cargo test -p ovf-engine --test postgres_rls -- --ignored`
use ovf_core::{AppManifest, AppRegistry, DocumentState};
use ovf_engine::{CedarAuthorizer, DocumentService, EngineError, PgDocumentStore, Principal, Role};
use serde_json::json;
use std::{env, sync::Arc};
use uuid::Uuid;

fn build_test_registry() -> Arc<AppRegistry> {
    let mut registry = AppRegistry::default();
    let demo: AppManifest =
        serde_json::from_str(include_str!("../../../examples/demo-app/app.json")).unwrap();
    let hrm: AppManifest =
        serde_json::from_str(include_str!("../../../modules/hrm/app.json")).unwrap();
    registry.register_all(vec![hrm, demo]).unwrap();
    Arc::new(registry)
}

#[tokio::test]
#[ignore = "requires live PostgreSQL DATABASE_URL with a NOBYPASSRLS role"]
async fn live_postgres_rls_migrations_workflow_and_tenant_isolation() {
    let db_url = env::var("DATABASE_URL").expect("DATABASE_URL must be set for postgres_rls test");
    let store = PgDocumentStore::connect(&db_url)
        .await
        .expect("connect with NOBYPASSRLS role");
    store.migrate().await.expect("apply migrations 0001..0003");

    let service = DocumentService::new(
        build_test_registry(),
        Arc::new(CedarAuthorizer::new().unwrap()),
        Arc::new(store),
    );

    let tenant_a = Uuid::new_v4();
    let tenant_b = Uuid::new_v4();
    let editor_a = Principal::from_verified(tenant_a, "alice".into(), [Role::Editor]).unwrap();
    let approver_a = Principal::from_verified(tenant_a, "bob".into(), [Role::Approver]).unwrap();
    let admin_a = Principal::from_verified(tenant_a, "admin_a".into(), [Role::Admin]).unwrap();
    let admin_b = Principal::from_verified(tenant_b, "admin_b".into(), [Role::Admin]).unwrap();

    // 1. Unique constraint scoped per tenant
    let dept_a = service
        .create(
            &editor_a,
            "demo",
            "Department",
            json!({"department_code": "ENG", "department_name": "Kỹ thuật", "active": true}),
            None,
        )
        .await
        .unwrap();
    assert!(matches!(
        service
            .create(
                &editor_a,
                "demo",
                "Department",
                json!({"department_code": "ENG", "department_name": "Trùng"}),
                None,
            )
            .await,
        Err(EngineError::Conflict(_))
    ));
    // Same unique code in tenant B succeeds
    service
        .create(
            &admin_b,
            "demo",
            "Department",
            json!({"department_code": "ENG", "department_name": "Engineering B", "active": true}),
            None,
        )
        .await
        .unwrap();

    // 2. RLS blocks tenant B from reading tenant A's record by exact UUID
    assert!(matches!(
        service.read(&admin_b, "demo", "Department", dept_a.id).await,
        Err(EngineError::NotFound)
    ));

    // 3. ExpenseClaim with child rows + naming_series + ZEN workflow + audit comment + outbox
    let claim = service
        .create(
            &editor_a,
            "demo",
            "ExpenseClaim",
            json!({
                "requester": "EMP-0001",
                "claim_date": "2026-12-08",
                "category": "travel",
                "amount_vnd": "5000000",
                "currency": "VND",
                "items": [
                    {"expense_type": "travel", "description": "Vé tàu", "qty": 1, "amount_vnd": "5000000"}
                ],
                "justification": "Công tác miền Trung"
            }),
            Some(format!("pg-idem-{}", Uuid::new_v4())),
        )
        .await
        .unwrap();
    assert!(claim
        .doc_no
        .as_deref()
        .is_some_and(|no| no.starts_with("EXP-") && no.ends_with("-0001")));
    assert_eq!(claim.workflow_state.as_deref(), Some("draft"));

    let pending = service
        .execute_workflow(
            &editor_a,
            "demo",
            "ExpenseClaim",
            claim.id,
            1,
            "request_approval",
            None,
        )
        .await
        .unwrap();
    assert_eq!(pending.workflow_state.as_deref(), Some("pending_approval"));
    assert_eq!(pending.required_role.as_deref(), Some("approver"));

    let approved = service
        .execute_workflow(
            &approver_a,
            "demo",
            "ExpenseClaim",
            claim.id,
            2,
            "approve",
            Some("Hợp lệ theo chứng từ gốc".into()),
        )
        .await
        .unwrap();
    assert_eq!(approved.status, DocumentState::Submitted);
    assert_eq!(approved.workflow_state.as_deref(), Some("approved"));

    let audits = service
        .audit(&admin_a, "demo", "ExpenseClaim", claim.id)
        .await
        .unwrap();
    assert_eq!(audits.len(), 3);
    assert_eq!(
        audits[2].comment.as_deref(),
        Some("Hợp lệ theo chứng từ gốc")
    );

    // 4. Outbox isolation via RLS
    let outbox_a = service.list_outbox(&admin_a, Some(50)).await.unwrap();
    let outbox_b = service.list_outbox(&admin_b, Some(50)).await.unwrap();
    assert!(outbox_a.len() >= 4);
    assert_eq!(outbox_b.len(), 1);
    assert!(outbox_b.iter().all(|e| e.tenant_id == tenant_b));
}
