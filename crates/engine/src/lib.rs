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
pub use model::{AuditEntry, DocumentRecord, ListQuery, ListResult, OutboxEvent};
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
            "requester": "EMP-001",
            "claim_date": "2026-12-08",
            "category": "travel",
            "amount_vnd": "2500000",
            "currency": "VND",
            "justification": "Đi công tác khách hàng"
        });

        // Create with idempotency key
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

        // Identical idempotent retry returns same document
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

        // Cross-tenant admin cannot read tenant_a's document even with exact UUID
        assert!(matches!(
            service
                .read(&other_tenant_admin, "demo", "ExpenseClaim", created.id)
                .await,
            Err(EngineError::NotFound)
        ));

        // Update draft succeeds and bumps version
        let updated = service
            .update(&editor, "demo", "ExpenseClaim", created.id, 1, modified)
            .await
            .unwrap();
        assert_eq!(updated.version, 2);

        // Stale version fails with Conflict
        assert!(matches!(
            service
                .update(&editor, "demo", "ExpenseClaim", created.id, 1, claim_data)
                .await,
            Err(EngineError::Conflict(_))
        ));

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
        assert!(submitted.submitted_at.is_some());

        // Submitted document is immutable via update
        assert!(matches!(
            service
                .update(
                    &editor,
                    "demo",
                    "ExpenseClaim",
                    created.id,
                    3,
                    submitted.data.clone(),
                )
                .await,
            Err(EngineError::Conflict(_))
        ));

        // Approver cancels
        let cancelled = service
            .cancel(&approver, "demo", "ExpenseClaim", created.id, 3)
            .await
            .unwrap();
        assert_eq!(cancelled.status, DocumentState::Cancelled);
        assert_eq!(cancelled.version, 4);
        assert!(cancelled.cancelled_at.is_some());

        // Audit trail has 4 ordered entries (create, update, submit, cancel)
        let audits = service
            .audit(&editor, "demo", "ExpenseClaim", created.id)
            .await
            .unwrap();
        let actions: Vec<&str> = audits.iter().map(|a| a.action.as_str()).collect();
        assert_eq!(actions, vec!["create", "update", "submit", "cancel"]);

        // Outbox has 4 events for tenant_a and 0 for tenant_b
        assert_eq!(store.outbox_events(tenant_a).await.len(), 4);
        assert_eq!(store.outbox_events(tenant_b).await.len(), 0);
    }

    #[tokio::test]
    async fn non_submittable_doctype_rejects_submit_and_validation_rejects_bad_data() {
        let (service, _) = test_service();
        let admin =
            Principal::from_verified(Uuid::new_v4(), "admin".into(), [Role::Admin]).unwrap();

        // Missing required title on Note -> Validation error
        assert!(matches!(
            service
                .create(&admin, "demo", "Note", json!({}), None)
                .await,
            Err(EngineError::Validation(_))
        ));

        let note = service
            .create(&admin, "demo", "Note", json!({"title": "Hello"}), None)
            .await
            .unwrap();

        // Note is not submittable -> Conflict
        assert!(matches!(
            service.submit(&admin, "demo", "Note", note.id, 1).await,
            Err(EngineError::Conflict(_))
        ));
    }
}
