pub mod auth;
pub mod authz;
pub mod error;
pub mod model;
pub mod rules;
pub mod service;
pub mod store;

pub use auth::{
    Hs256JwtVerifier, OidcJwksVerifier, Principal, Role, TokenVerifier, DEFAULT_AUDIENCE,
    DEFAULT_ISSUER, MIN_SECRET_BYTES,
};
pub use authz::{Action, CedarAuthorizer};
pub use error::{EngineError, Result};
pub use model::{
    AuditEntry, AvailableAction, DocumentRecord, LinkOption, ListQuery, ListResult, OutboxEvent,
};
pub use rules::{evaluate_routing_rule, RoutingDecision};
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
        assert_eq!(created.workflow_state.as_deref(), Some("draft"));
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

        // Cross-tenant admin cannot read tenant_a's document
        assert!(matches!(
            service
                .read(&other_tenant_admin, "demo", "ExpenseClaim", created.id)
                .await,
            Err(EngineError::NotFound)
        ));

        // Update draft succeeds, preserves doc_no, bumps version
        let mut modified = claim_data.clone();
        modified["amount_vnd"] = json!("3000000");
        let updated = service
            .update(&editor, "demo", "ExpenseClaim", created.id, 1, modified)
            .await
            .unwrap();
        assert_eq!(updated.version, 2);

        // Editor cannot submit directly (Cedar denies)
        assert!(matches!(
            service
                .submit(&editor, "demo", "ExpenseClaim", created.id, 2)
                .await,
            Err(EngineError::Denied)
        ));

        // Approver submits & cancels
        let submitted = service
            .submit(&approver, "demo", "ExpenseClaim", created.id, 2)
            .await
            .unwrap();
        assert_eq!(submitted.status, DocumentState::Submitted);
        let cancelled = service
            .cancel(&approver, "demo", "ExpenseClaim", created.id, 3)
            .await
            .unwrap();
        assert_eq!(cancelled.status, DocumentState::Cancelled);
        assert_eq!(store.outbox_events(tenant_a).await.len(), 4);
    }

    #[tokio::test]
    async fn workflow_zen_routing_separation_of_duties_and_reopen() {
        let (service, _) = test_service();
        let tenant = Uuid::new_v4();

        let creator_admin =
            Principal::from_verified(tenant, "alice".into(), [Role::Admin]).unwrap();
        let approver = Principal::from_verified(tenant, "bob".into(), [Role::Approver]).unwrap();
        let director_admin =
            Principal::from_verified(tenant, "carol".into(), [Role::Admin]).unwrap();

        // High-value claim (>= 10,000,000 VND) routes to admin via ZEN rule
        let high_claim = json!({
            "requester": "EMP-0001",
            "claim_date": "2026-12-08",
            "category": "equipment",
            "amount_vnd": "15000000",
            "currency": "VND",
            "items": [
                {"expense_type": "equipment", "description": "Laptop dev", "qty": 1, "amount_vnd": "15000000"}
            ],
            "justification": "Mua thiết bị phát triển"
        });
        let doc = service
            .create(&creator_admin, "demo", "ExpenseClaim", high_claim.clone(), None)
            .await
            .unwrap();
        assert_eq!(doc.workflow_state.as_deref(), Some("draft"));

        // Request approval -> ZEN snapshots required_role = "admin", rule_version = 1
        let pending = service
            .execute_workflow(
                &creator_admin,
                "demo",
                "ExpenseClaim",
                doc.id,
                1,
                "request_approval",
                None,
            )
            .await
            .unwrap();
        assert_eq!(pending.workflow_state.as_deref(), Some("pending_approval"));
        assert_eq!(pending.required_role.as_deref(), Some("admin"));
        assert_eq!(pending.workflow_rule_version, Some(1));

        // Direct edit while pending_approval is blocked
        assert!(matches!(
            service
                .update(&creator_admin, "demo", "ExpenseClaim", doc.id, 2, high_claim.clone())
                .await,
            Err(EngineError::Conflict(_))
        ));

        // Creator (even though Admin!) cannot self-approve (forbid_creator)
        assert!(matches!(
            service
                .execute_workflow(
                    &creator_admin,
                    "demo",
                    "ExpenseClaim",
                    doc.id,
                    2,
                    "approve",
                    None
                )
                .await,
            Err(EngineError::Denied)
        ));

        // Approver cannot approve >= 10M tier (enforce_required_role = "admin")
        assert!(matches!(
            service
                .execute_workflow(&approver, "demo", "ExpenseClaim", doc.id, 2, "approve", None)
                .await,
            Err(EngineError::Denied)
        ));

        // Reject requires comment -> blank fails with 400
        assert!(matches!(
            service
                .execute_workflow(
                    &director_admin,
                    "demo",
                    "ExpenseClaim",
                    doc.id,
                    2,
                    "reject",
                    Some("   ".into())
                )
                .await,
            Err(EngineError::BadRequest(_))
        ));

        // Director rejects with comment
        let rejected = service
            .execute_workflow(
                &director_admin,
                "demo",
                "ExpenseClaim",
                doc.id,
                2,
                "reject",
                Some("Cần bổ sung báo giá nhà cung cấp".into()),
            )
            .await
            .unwrap();
        assert_eq!(rejected.workflow_state.as_deref(), Some("rejected"));
        assert_eq!(rejected.status, DocumentState::Draft);

        // Creator reopens to draft -> clears required_role and unlocks editing
        let reopened = service
            .execute_workflow(&creator_admin, "demo", "ExpenseClaim", doc.id, 3, "reopen", None)
            .await
            .unwrap();
        assert_eq!(reopened.workflow_state.as_deref(), Some("draft"));
        assert_eq!(reopened.required_role, None);

        // Lower amount below 10M -> now approver CAN approve!
        let mut lower = high_claim;
        lower["amount_vnd"] = json!("8000000");
        lower["items"][0]["amount_vnd"] = json!("8000000");
        let revised = service
            .update(&creator_admin, "demo", "ExpenseClaim", doc.id, 4, lower)
            .await
            .unwrap();
        let pending2 = service
            .execute_workflow(
                &creator_admin,
                "demo",
                "ExpenseClaim",
                doc.id,
                revised.version,
                "request_approval",
                None,
            )
            .await
            .unwrap();
        assert_eq!(pending2.required_role.as_deref(), Some("approver"));

        // Available actions for approver include approve & reject
        let actions = service
            .available_actions(&approver, "demo", "ExpenseClaim", doc.id)
            .await
            .unwrap();
        assert_eq!(actions.len(), 2);

        // Approver approves -> status becomes Submitted!
        let approved = service
            .execute_workflow(
                &approver,
                "demo",
                "ExpenseClaim",
                doc.id,
                pending2.version,
                "approve",
                Some("Hợp lệ".into()),
            )
            .await
            .unwrap();
        assert_eq!(approved.workflow_state.as_deref(), Some("approved"));
        assert_eq!(approved.status, DocumentState::Submitted);

        // Outbox visible to admin, denied to approver
        let outbox = service.list_outbox(&director_admin, Some(20)).await.unwrap();
        assert!(outbox.len() >= 6);
        assert!(matches!(
            service.list_outbox(&approver, Some(20)).await,
            Err(EngineError::Denied)
        ));
    }

    #[tokio::test]
    async fn unique_fields_naming_series_child_rejection_and_lookup() {
        let (service, _) = test_service();
        let tenant_a = Uuid::new_v4();
        let tenant_b = Uuid::new_v4();
        let admin_a = Principal::from_verified(tenant_a, "alice".into(), [Role::Admin]).unwrap();
        let admin_b = Principal::from_verified(tenant_b, "bob".into(), [Role::Admin]).unwrap();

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

        let options = service
            .lookup(&admin_a, "demo", "Department", Some("kỹ thuật"), None)
            .await
            .unwrap();
        assert_eq!(options.len(), 1);
        assert_eq!(options[0].value, "ENG");
        assert_eq!(options[0].label, "ENG — Kỹ thuật mới");
    }
}
