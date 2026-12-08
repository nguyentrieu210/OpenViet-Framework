pub mod auth;
pub mod authz;
pub mod error;
pub mod model;
pub mod service;
pub mod store;

pub use auth::{
    Hs256JwtVerifier, Principal, Role, TokenVerifier, DEFAULT_AUDIENCE, DEFAULT_ISSUER,
    MIN_SECRET_BYTES,
};
pub use authz::{Action, CedarAuthorizer};
pub use error::{EngineError, Result};
pub use model::{AuditEntry, DocumentRecord, LinkOption, ListQuery, ListResult, OutboxEvent};
pub use service::DocumentService;
pub use store::{DocumentStore, MemoryDocumentStore, PgDocumentStore};

#[cfg(test)]
mod tests {
    use super::*;
    use ovf_core::{AppManifest, AppRegistry, DocumentState};
    use serde_json::json;
    use std::sync::Arc;
    use uuid::Uuid;

    fn test_service() -> (DocumentService, Arc<MemoryDocumentStore>) {
        let mut registry = AppRegistry::default();
        let manifest: AppManifest =
            serde_json::from_str(include_str!("../../../examples/demo-app/app.json")).unwrap();
        registry.register(manifest).unwrap();
        let store = Arc::new(MemoryDocumentStore::new());
        let service = DocumentService::new(
            Arc::new(registry),
            Arc::new(CedarAuthorizer::new().unwrap()),
            store.clone(),
        );
        (service, store)
    }

    #[tokio::test]
    async fn full_lifecycle_idempotency_concurrency_and_tenant_isolation() {
        let (service, store) = test_service();
        let tenant_a = Uuid::new_v4();
        let tenant_b = Uuid::new_v4();

        let editor = Principal::from_verified(tenant_a, "alice".into(), [Role::Editor]).unwrap();
        let approver =
            Principal::from_verified(tenant_a, "bob".into(), [Role::Approver]).unwrap();
        let other_tenant_admin =
            Principal::from_verified(tenant_b, "mallory".into(), [Role::Admin]).unwrap();

        let claim_data = json!({
            "requester": "EMP-0001",
            "claim_date": "2026-12-08",
            "category": "travel",
            "amount_vnd": "2500000",
            "currency": "VND",
            "items": [
                {"expense_type": "travel", "description": "Vé máy bay", "qty": 1, "amount_vnd": "2500000"}
            ],
            "justification": "Đi công tác khách hàng"
        });

        let created = service
            .create(
                &editor,
                "demo",
                "ExpenseClaim",
                claim_data.clone(),
                Some("req-001".into()),
            )
            .await
            .unwrap();
        assert_eq!(created.version, 1);
        assert_eq!(created.status, DocumentState::Draft);
        assert!(created
            .doc_no
            .as_deref()
            .is_some_and(|no| no.starts_with("EXP-") && no.ends_with("-0001")));

        // Identical idempotent retry returns same document and same doc_no
        let replay = service
            .create(
                &editor,
                "demo",
                "ExpenseClaim",
                claim_data.clone(),
                Some("req-001".into()),
            )
            .await
            .unwrap();
        assert_eq!(replay.id, created.id);
        assert_eq!(replay.doc_no, created.doc_no);

        // Conflicting payload with same idempotency key fails with Conflict
        let mut modified = claim_data.clone();
        modified["amount_vnd"] = json!("3000000");
        assert!(matches!(
            service
                .create(
                    &editor,
                    "demo",
                    "ExpenseClaim",
                    modified.clone(),
                    Some("req-001".into()),
                )
                .await,
            Err(EngineError::Conflict(_))
        ));

        // Cross-tenant admin cannot read tenant_a's document
        assert!(matches!(
            service
                .read(&other_tenant_admin, "demo", "ExpenseClaim", created.id)
                .await,
            Err(EngineError::NotFound)
        ));

        // Update draft succeeds, preserves doc_no, bumps version
        let updated = service
            .update(&editor, "demo", "ExpenseClaim", created.id, 1, modified)
            .await
            .unwrap();
        assert_eq!(updated.version, 2);
        assert_eq!(updated.doc_no, created.doc_no);

        // Editor cannot submit (Cedar denies)
        assert!(matches!(
            service
                .submit(&editor, "demo", "ExpenseClaim", created.id, 2)
                .await,
            Err(EngineError::Denied)
        ));

        // Approver submits
        let submitted = service
            .submit(&approver, "demo", "ExpenseClaim", created.id, 2)
            .await
            .unwrap();
        assert_eq!(submitted.status, DocumentState::Submitted);
        assert_eq!(submitted.version, 3);

        // Approver cancels
        let cancelled = service
            .cancel(&approver, "demo", "ExpenseClaim", created.id, 3)
            .await
            .unwrap();
        assert_eq!(cancelled.status, DocumentState::Cancelled);
        assert_eq!(cancelled.version, 4);

        let audits = service
            .audit(&editor, "demo", "ExpenseClaim", created.id)
            .await
            .unwrap();
        let actions: Vec<&str> = audits.iter().map(|a| a.action.as_str()).collect();
        assert_eq!(actions, vec!["create", "update", "submit", "cancel"]);
        assert_eq!(store.outbox_events(tenant_a).await.len(), 4);
        assert_eq!(store.outbox_events(tenant_b).await.len(), 0);
    }

    #[tokio::test]
    async fn unique_fields_naming_series_child_rejection_and_lookup() {
        let (service, _) = test_service();
        let tenant_a = Uuid::new_v4();
        let tenant_b = Uuid::new_v4();
        let admin_a = Principal::from_verified(tenant_a, "alice".into(), [Role::Admin]).unwrap();
        let admin_b = Principal::from_verified(tenant_b, "bob".into(), [Role::Admin]).unwrap();

        // Child DocType cannot be created standalone
        assert!(matches!(
            service
                .create(
                    &admin_a,
                    "demo",
                    "ExpenseClaimItem",
                    json!({"expense_type": "travel", "description": "Taxi", "qty": 1, "amount_vnd": "100000"}),
                    None
                )
                .await,
            Err(EngineError::BadRequest(_))
        ));

        // Create Department ENG in tenant A
        let dept = service
            .create(
                &admin_a,
                "demo",
                "Department",
                json!({"department_code": "ENG", "department_name": "Kỹ thuật", "active": true}),
                None,
            )
            .await
            .unwrap();

        // Duplicate unique department_code in same tenant -> Conflict
        assert!(matches!(
            service
                .create(
                    &admin_a,
                    "demo",
                    "Department",
                    json!({"department_code": "ENG", "department_name": "Trùng mã"}),
                    None
                )
                .await,
            Err(EngineError::Conflict(_))
        ));

        // Same department_code in OTHER tenant succeeds (tenant-scoped uniqueness!)
        service
            .create(
                &admin_b,
                "demo",
                "Department",
                json!({"department_code": "ENG", "department_name": "Engineering B"}),
                None,
            )
            .await
            .unwrap();

        // Update Department ENG -> FIN frees ENG for a new department
        service
            .update(
                &admin_a,
                "demo",
                "Department",
                dept.id,
                1,
                json!({"department_code": "FIN", "department_name": "Tài chính", "active": true}),
            )
            .await
            .unwrap();
        service
            .create(
                &admin_a,
                "demo",
                "Department",
                json!({"department_code": "ENG", "department_name": "Kỹ thuật mới"}),
                None,
            )
            .await
            .unwrap();

        // Lookup Department in tenant A returns FIN & ENG with readable labels
        let options = service
            .lookup(&admin_a, "demo", "Department", Some("kỹ thuật"), None)
            .await
            .unwrap();
        assert_eq!(options.len(), 1);
        assert_eq!(options[0].value, "ENG");
        assert_eq!(options[0].label, "ENG — Kỹ thuật mới");

        // Employee naming series increments EMP-0001 -> EMP-0002
        let e1 = service
            .create(
                &admin_a,
                "demo",
                "Employee",
                json!({"employee_code": "NV-01", "full_name": "Nguyễn Văn A", "employment_type": "full_time"}),
                None,
            )
            .await
            .unwrap();
        let e2 = service
            .create(
                &admin_a,
                "demo",
                "Employee",
                json!({"employee_code": "NV-02", "full_name": "Trần Thị B", "employment_type": "contractor"}),
                None,
            )
            .await
            .unwrap();
        assert_eq!(e1.doc_no.as_deref(), Some("EMP-0001"));
        assert_eq!(e2.doc_no.as_deref(), Some("EMP-0002"));
    }
}
