pub mod archives;
pub mod approval;
pub mod auth;
pub mod authz;
pub mod backup;
pub mod billing;
pub mod blob;
pub mod drive;
pub mod providers;
pub mod data_operations;
pub mod error;
pub mod experience;
pub mod hooks;
pub mod controller;
pub mod mail;
pub mod marketplace;
pub mod model;
pub mod organizations;
pub mod platform;
pub mod query;
pub mod rules;
pub mod service;
pub mod ecosystem;
pub mod store;
pub mod webhooks;
pub mod website;
pub mod worker;

pub use auth::{
    Hs256JwtVerifier, OidcJwksVerifier, Principal, Role, TokenVerifier, VerifiedIdentity,
    DEFAULT_AUDIENCE, DEFAULT_ISSUER, MIN_SECRET_BYTES,
};
pub use authz::{Action, CedarAuthorizer};
pub use blob::{
    BlobStore, LocalFsBlobStore, MemoryBlobStore, S3BlobConfig, S3BlobStore, MAX_ATTACHMENT_BYTES,
};
pub use error::{EngineError, Result};
pub use model::{
    AppCatalogStatus, AttachmentRecord, AuditEntry, AvailableAction, BackgroundJobRecord,
    BackupSnapshotRecord, BackupSnapshotSummary, BlobReconcileReport, CreateBackupInput, DataAction,
    CreateNotificationInput, CreateWebhookInput, DispatchSummary, DocTypePermissionRule,
    DocumentRecord, EnqueueJobInput, InstallAppInput, InstalledAppRecord, JobRunSummary,
    LinkOption, ListQuery, ListResult, NotificationRecord, OperationPermissions, OutboxDeliveryRecord, OutboxEvent,
    PermissionReadDiagnosis, PermissionReadDiagnosisInput, PermissionReadReason, RealtimeEvent,
    ReportAggregate, ReportChartPoint, ReportQuery, ReportResult,
    RestoreSnapshotReport, SavedReport, SchemaVersionEntry, TenantUserRecord,
    UpsertPermissionInput, UpsertSavedReportInput, UpsertTenantUserInput, WebhookSubscription,
};
pub use query::{DocumentQuery, FilterOp, QueryFilter, SortDirection};
pub use rules::{evaluate_routing_rule, RoutingDecision};
pub use service::{
    DeriveDocumentInput, DocumentService, GlobalSearchInput, GlobalSearchItem, GlobalSearchResult,
    ImportError, ImportInput, ImportResult, ImportRowResult,
};
pub use store::{DocumentStore, MemoryDocumentStore, PgDocumentStore};
pub use webhooks::{HttpWebhookSender, MockWebhookSender, WebhookSender};
pub use worker::{spawn_archive_worker, spawn_outbox_worker};

#[cfg(test)]
mod tests {
    use super::*;
    use ovf_core::{AppManifest, AppRegistry, DocumentState};
    use serde_json::json;
    use std::sync::Arc;
    use uuid::Uuid;

    fn demo_registry() -> Arc<AppRegistry> {
        let mut registry = AppRegistry::default();
        let manifest: AppManifest =
            serde_json::from_str(include_str!("../../../examples/demo-app/app.json")).unwrap();
        registry.register(manifest).unwrap();
        Arc::new(registry)
    }

    fn test_service() -> (DocumentService, Arc<MemoryDocumentStore>) {
        let store = Arc::new(MemoryDocumentStore::new());
        let service = DocumentService::new(
            demo_registry(),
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
        let approver = Principal::from_verified(tenant_a, "bob".into(), [Role::Approver]).unwrap();
        let other_tenant_admin =
            Principal::from_verified(tenant_b, "mallory".into(), [Role::Admin]).unwrap();

        service
            .create(
                &editor,
                "demo",
                "Category",
                json!({"category_code": "OPS", "category_name": "Operations", "active": true}),
                None,
            )
            .await
            .unwrap();

        let request_data = json!({
            "category": "OPS",
            "request_date": "2026-12-08",
            "priority": "normal",
            "amount": "2500000",
            "items": [
                {"item_type": "service", "description": "Cloud hosting", "qty": 1, "amount": "2500000"}
            ],
            "summary": "Gia hạn hạ tầng máy chủ"
        });

        let created = service
            .create(
                &editor,
                "demo",
                "ApprovalRequest",
                request_data.clone(),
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
            .is_some_and(|no| no.starts_with("REQ-") && no.ends_with("-0001")));

        // Identical idempotent retry returns same document and same doc_no
        let replay = service
            .create(
                &editor,
                "demo",
                "ApprovalRequest",
                request_data.clone(),
                Some("req-001".into()),
            )
            .await
            .unwrap();
        assert_eq!(replay.id, created.id);
        assert_eq!(replay.doc_no, created.doc_no);

        // Cross-tenant admin cannot read tenant_a's document
        assert!(matches!(
            service
                .read(&other_tenant_admin, "demo", "ApprovalRequest", created.id)
                .await,
            Err(EngineError::NotFound)
        ));

        // Update draft succeeds, preserves doc_no, bumps version
        let mut modified = request_data.clone();
        modified["amount"] = json!("3000000");
        let updated = service
            .update(&editor, "demo", "ApprovalRequest", created.id, 1, modified)
            .await
            .unwrap();
        assert_eq!(updated.version, 2);

        // Editor cannot submit directly (Cedar denies)
        assert!(matches!(
            service
                .submit(&editor, "demo", "ApprovalRequest", created.id, 2)
                .await,
            Err(EngineError::Denied)
        ));

        // Approver submits & cancels
        let submitted = service
            .submit(&approver, "demo", "ApprovalRequest", created.id, 2)
            .await
            .unwrap();
        assert_eq!(submitted.status, DocumentState::Submitted);
        let cancelled = service
            .cancel(&approver, "demo", "ApprovalRequest", created.id, 3)
            .await
            .unwrap();
        assert_eq!(cancelled.status, DocumentState::Cancelled);
        assert_eq!(store.outbox_events(tenant_a).await.len(), 5);
    }

    #[tokio::test]
    async fn sequential_amount_route_keeps_reviewers_and_finalizes_once() {
        use crate::approval::{ApprovalLevel, ApprovalRule};
        let (service, _) = test_service();
        let tenant = Uuid::new_v4();
        let actor = |id:&str| Principal::from_verified(tenant,id.into(),[Role::Admin]).unwrap();
        let level = |minimum:&str,reviewer:&str| ApprovalLevel{minimum:minimum.into(),reviewer:reviewer.into()};
        let rule = ApprovalRule { app:"demo".into(),doctype:"ApprovalRequest".into(),amount_field:"amount".into(),version:4,levels:vec![level("0","bob"),level("10000000","carol")] };
        assert_eq!(rule.route(&json!({"amount":"9999999.999999"}),"alice","alice").unwrap().unwrap().reviewers.len(),1);
        assert!(rule.route(&json!({"amount":"10000000"}),"carol","alice").is_err());
        let creator=actor("alice").with_product_rules(vec![],vec![rule]);
        service.create(&creator,"demo","Category",json!({"category_code":"ENG","category_name":"Engineering","active":true}),None).await.unwrap();
        let doc=service.create(&creator,"demo","ApprovalRequest",json!({
            "category":"ENG","request_date":"2026-12-08","priority":"high","amount":"10000000",
            "items":[{"item_type":"hardware","description":"PC","qty":1,"amount":"10000000"}],"summary":"Approval"
        }),None).await.unwrap();
        let act = async |who:&Principal,v,action:&str| service.execute_workflow(who,"demo","ApprovalRequest",doc.id,v,action,None).await;
        let pending=act(&creator,1,"request_approval").await.unwrap();
        assert_eq!(pending.approval_chain.unwrap().reviewers,["bob","carol"]);
        assert!(act(&actor("carol"),2,"approve").await.is_err());
        let partial=act(&actor("bob"),2,"approve").await.unwrap();
        assert!(partial.submitted_at.is_none());
        assert_eq!(partial.workflow_state.as_deref(),Some("pending_approval"));
        assert!(act(&actor("bob"),3,"approve").await.is_err());
        assert!(act(&actor("carol"),2,"approve").await.is_err());
        assert!(act(&actor("carol"),3,"approve").await.unwrap().submitted_at.is_some());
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

        service
            .create(
                &creator_admin,
                "demo",
                "Category",
                json!({"category_code": "ENG", "category_name": "Engineering", "active": true}),
                None,
            )
            .await
            .unwrap();

        // High-value request (>= 10,000,000) routes to admin via ZEN rule
        let high_req = json!({
            "category": "ENG",
            "request_date": "2026-12-08",
            "priority": "high",
            "amount": "15000000",
            "items": [
                {"item_type": "hardware", "description": "Workstation", "qty": 1, "amount": "15000000"}
            ],
            "summary": "Trang bị máy trạm phát triển"
        });
        let doc = service
            .create(
                &creator_admin,
                "demo",
                "ApprovalRequest",
                high_req.clone(),
                None,
            )
            .await
            .unwrap();
        assert_eq!(doc.workflow_state.as_deref(), Some("draft"));

        // Request approval -> ZEN snapshots required_role = "admin", rule_version = 1
        let pending = service
            .execute_workflow(
                &creator_admin,
                "demo",
                "ApprovalRequest",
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
                .update(
                    &creator_admin,
                    "demo",
                    "ApprovalRequest",
                    doc.id,
                    2,
                    high_req.clone()
                )
                .await,
            Err(EngineError::Conflict(_))
        ));

        // Creator (even though Admin!) cannot self-approve (forbid_creator)
        assert!(matches!(
            service
                .execute_workflow(
                    &creator_admin,
                    "demo",
                    "ApprovalRequest",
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
                .execute_workflow(
                    &approver,
                    "demo",
                    "ApprovalRequest",
                    doc.id,
                    2,
                    "approve",
                    None
                )
                .await,
            Err(EngineError::Denied)
        ));

        // Reject requires comment -> blank fails with 400
        assert!(matches!(
            service
                .execute_workflow(
                    &director_admin,
                    "demo",
                    "ApprovalRequest",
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
                "ApprovalRequest",
                doc.id,
                2,
                "reject",
                Some("Cần bổ sung hồ sơ đối chiếu".into()),
            )
            .await
            .unwrap();
        assert_eq!(rejected.workflow_state.as_deref(), Some("rejected"));
        assert_eq!(rejected.status, DocumentState::Draft);

        // Creator reopens to draft -> clears required_role and unlocks editing
        let reopened = service
            .execute_workflow(
                &creator_admin,
                "demo",
                "ApprovalRequest",
                doc.id,
                3,
                "reopen",
                None,
            )
            .await
            .unwrap();
        assert_eq!(reopened.workflow_state.as_deref(), Some("draft"));
        assert_eq!(reopened.required_role, None);

        // Lower amount below 10M -> now approver CAN approve!
        let mut lower = high_req;
        lower["amount"] = json!("8000000");
        lower["items"][0]["amount"] = json!("8000000");
        let revised = service
            .update(&creator_admin, "demo", "ApprovalRequest", doc.id, 4, lower)
            .await
            .unwrap();
        let pending2 = service
            .execute_workflow(
                &creator_admin,
                "demo",
                "ApprovalRequest",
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
            .available_actions(&approver, "demo", "ApprovalRequest", doc.id)
            .await
            .unwrap();
        assert_eq!(actions.len(), 2);

        // Approver approves -> status becomes Submitted!
        let approved = service
            .execute_workflow(
                &approver,
                "demo",
                "ApprovalRequest",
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
        let outbox = service
            .list_outbox(&director_admin, Some(20))
            .await
            .unwrap();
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
                    "RequestItem",
                    json!({"item_type": "service", "description": "Hosting", "qty": 1, "amount": "100000"}),
                    None
                )
                .await,
            Err(EngineError::BadRequest(_))
        ));

        let cat = service
            .create(
                &admin_a,
                "demo",
                "Category",
                json!({"category_code": "ENG", "category_name": "Kỹ thuật", "active": true}),
                None,
            )
            .await
            .unwrap();

        assert!(matches!(
            service
                .create(
                    &admin_a,
                    "demo",
                    "Category",
                    json!({"category_code": "ENG", "category_name": "Trùng mã"}),
                    None
                )
                .await,
            Err(EngineError::Conflict(_))
        ));

        service
            .create(
                &admin_b,
                "demo",
                "Category",
                json!({"category_code": "ENG", "category_name": "Engineering B"}),
                None,
            )
            .await
            .unwrap();

        service
            .update(
                &admin_a,
                "demo",
                "Category",
                cat.id,
                1,
                json!({"category_code": "OPS", "category_name": "Vận hành", "active": true}),
            )
            .await
            .unwrap();
        service
            .create(
                &admin_a,
                "demo",
                "Category",
                json!({"category_code": "ENG", "category_name": "Kỹ thuật mới"}),
                None,
            )
            .await
            .unwrap();

        let options = service
            .lookup(&admin_a, "demo", "Category", Some("kỹ thuật"), None)
            .await
            .unwrap();
        assert_eq!(options.len(), 1);
        assert_eq!(options[0].value, "ENG");
        assert_eq!(options[0].label, "ENG — Kỹ thuật mới");
    }

    #[tokio::test]
    async fn tenant_scoped_custom_doctypes_builder_and_isolation() {
        let (service, _) = test_service();
        let tenant_a = Uuid::new_v4();
        let tenant_b = Uuid::new_v4();
        let admin_a = Principal::from_verified(tenant_a, "admin_a".into(), [Role::Admin]).unwrap();
        let editor_a =
            Principal::from_verified(tenant_a, "editor_a".into(), [Role::Editor]).unwrap();
        let admin_b = Principal::from_verified(tenant_b, "admin_b".into(), [Role::Admin]).unwrap();

        let ticket_def: ovf_core::DocType = serde_json::from_value(json!({
            "name": "SupportTicket",
            "label": "Phiếu hỗ trợ",
            "version": 1,
            "is_submittable": true,
            "naming_series": "TKT-.YYYY.-.####",
            "title_field": "subject",
            "fields": [
                {"name": "subject", "label": "Tiêu đề", "field_type": "text", "required": true, "in_list_view": true},
                {"name": "category", "label": "Danh mục", "field_type": "link", "required": false, "target_doctype": "demo.Category", "in_list_view": true},
                {"name": "severity", "label": "Mức độ", "field_type": "select", "required": true, "options": ["low", "medium", "high"], "default": "medium", "in_list_view": true}
            ]
        }))
        .unwrap();

        // Editor cannot create schema (Cedar denies ManageSchema)
        assert!(matches!(
            service
                .create_custom_doctype(&editor_a, ticket_def.clone())
                .await,
            Err(EngineError::Denied)
        ));

        // Admin registers custom DocType in tenant A
        let registered = service
            .create_custom_doctype(&admin_a, ticket_def.clone())
            .await
            .unwrap();
        assert_eq!(registered.app, "custom");
        assert_eq!(registered.metadata.name, "SupportTicket");

        // Duplicate name in same tenant fails with Conflict
        assert!(matches!(
            service.create_custom_doctype(&admin_a, ticket_def).await,
            Err(EngineError::Conflict(_))
        ));

        // Editor in tenant A can immediately create a document of custom.SupportTicket
        let created = service
            .create(
                &editor_a,
                "custom",
                "SupportTicket",
                json!({"subject": "Lỗi đồng bộ", "severity": "high"}),
                None,
            )
            .await
            .unwrap();
        assert!(created
            .doc_no
            .as_deref()
            .is_some_and(|no| no.starts_with("TKT-") && no.ends_with("-0001")));

        // Tenant B cannot see or use tenant A's custom DocType
        assert!(service
            .list_custom_doctypes(&admin_b)
            .await
            .unwrap()
            .is_empty());
        assert!(matches!(
            service
                .create(
                    &admin_b,
                    "custom",
                    "SupportTicket",
                    json!({"subject": "Probe", "severity": "low"}),
                    None,
                )
                .await,
            Err(EngineError::DocTypeNotFound { .. })
        ));
    }

    #[tokio::test]
    async fn attachments_webhooks_and_hmac_outbox_dispatch() {
        let mut registry = AppRegistry::default();
        let manifest: AppManifest =
            serde_json::from_str(include_str!("../../../examples/demo-app/app.json")).unwrap();
        registry.register(manifest).unwrap();
        let mock_sender = Arc::new(MockWebhookSender::new());
        let service = DocumentService::new(
            Arc::new(registry),
            Arc::new(CedarAuthorizer::new().unwrap()),
            Arc::new(MemoryDocumentStore::new()),
        )
        .with_webhook_sender(mock_sender.clone());

        let tenant_a = Uuid::new_v4();
        let tenant_b = Uuid::new_v4();
        let admin_a = Principal::from_verified(tenant_a, "admin_a".into(), [Role::Admin]).unwrap();
        let editor_a =
            Principal::from_verified(tenant_a, "editor_a".into(), [Role::Editor]).unwrap();
        let admin_b = Principal::from_verified(tenant_b, "admin_b".into(), [Role::Admin]).unwrap();

        let note = service
            .create(
                &editor_a,
                "demo",
                "Note",
                json!({"title": "Spec", "content": "Details"}),
                None,
            )
            .await
            .unwrap();

        // Attachment upload, download, cross-tenant denial, delete
        let att = service
            .upload_attachment(
                &editor_a,
                "demo",
                "Note",
                note.id,
                "report.txt",
                Some("text/plain"),
                b"hello attachment".to_vec(),
            )
            .await
            .unwrap();
        assert_eq!(att.size_bytes, 16);
        assert_eq!(att.sha256_hex.len(), 64);

        let (dl_rec, dl_bytes) = service
            .download_attachment(&editor_a, att.id)
            .await
            .unwrap();
        assert_eq!(dl_rec.filename, "report.txt");
        assert_eq!(dl_bytes, b"hello attachment");

        let (files, next) = service.cloud_files(&admin_a, "REPORT.", None).await.unwrap();
        assert_eq!(files, vec![att.clone()]);
        assert!(next.is_none());
        assert!(service.cloud_files(&admin_a, "%", None).await.unwrap().0.is_empty());
        assert!(service.cloud_files(&admin_b, "", None).await.unwrap().0.is_empty());
        assert!(matches!(
            service.cloud_files(&admin_b, "", Some(att.id)).await,
            Err(EngineError::NotFound)
        ));

        // Tenant B cannot download Tenant A's attachment
        assert!(matches!(
            service.download_attachment(&admin_b, att.id).await,
            Err(EngineError::NotFound)
        ));

        service.delete_attachment(&editor_a, att.id).await.unwrap();
        assert!(service
            .list_attachments(&editor_a, "demo", "Note", note.id)
            .await
            .unwrap()
            .is_empty());

        // Webhook subscription (Admin only) + Outbox dispatch with HMAC-SHA256
        let hook_input = CreateWebhookInput {
            name: "ERP Sync".into(),
            target_url: "https://hooks.example.com/ovf".into(),
            event_types: vec!["document.created".into()],
            signing_secret: "local-test-webhook-secret-12345".into(),
        };
        assert!(matches!(
            service.create_webhook(&editor_a, hook_input.clone()).await,
            Err(EngineError::Denied)
        ));
        let sub = service.create_webhook(&admin_a, hook_input).await.unwrap();
        assert!(service.list_webhooks(&admin_b).await.unwrap().is_empty());

        let summary = service.dispatch_outbox(&admin_a, Some(20)).await.unwrap();
        assert_eq!(summary.events_claimed, 1);
        assert_eq!(summary.deliveries_succeeded, 1);
        assert_eq!(summary.deliveries_failed, 0);

        let calls = mock_sender.calls().await;
        assert_eq!(calls.len(), 1);
        assert_eq!(calls[0].url, "https://hooks.example.com/ovf");
        assert!(calls[0].signature.starts_with("sha256="));

        // Second dispatch claims 0 because event is already dispatched
        let second = service.dispatch_outbox(&admin_a, Some(20)).await.unwrap();
        assert_eq!(second.events_claimed, 0);

        let deliveries = service
            .list_outbox_deliveries(&admin_a, Some(10))
            .await
            .unwrap();
        assert_eq!(deliveries.len(), 1);
        assert_eq!(deliveries[0].subscription_id, sub.id);
        assert_eq!(deliveries[0].status, "delivered");
    }

    #[tokio::test]
    async fn field_level_permissions_and_custom_doctype_versioning_and_safe_delete() {
        let (service, _) = test_service();
        let tenant = Uuid::new_v4();
        let admin = Principal::from_verified(tenant, "admin".into(), [Role::Admin]).unwrap();
        let editor = Principal::from_verified(tenant, "editor".into(), [Role::Editor]).unwrap();
        let viewer = Principal::from_verified(tenant, "viewer".into(), [Role::Viewer]).unwrap();

        // 1. Custom DocType create -> update (v2 + history) -> delete blocked when doc exists
        let mut custom_doc: ovf_core::DocType = serde_json::from_value(json!({
            "name": "AssetItem",
            "label": "Tài sản",
            "version": 1,
            "title_field": "title",
            "fields": [
                {"name": "title", "label": "Tên", "field_type": "text", "required": true, "in_list_view": true},
                {"name": "cost", "label": "Nguyên giá", "field_type": "decimal", "required": false, "scale": 0}
            ]
        }))
        .unwrap();
        service
            .create_custom_doctype(&admin, custom_doc.clone())
            .await
            .unwrap();

        custom_doc.fields.push(
            serde_json::from_value(json!({
                "name": "serial",
                "label": "Số serial",
                "field_type": "text",
                "required": false
            }))
            .unwrap(),
        );
        let updated_schema = service
            .update_custom_doctype(&admin, "AssetItem", custom_doc, Some("Add serial".into()))
            .await
            .unwrap();
        assert_eq!(updated_schema.metadata.version, 2);
        let history = service
            .list_custom_doctype_history(&admin, "AssetItem")
            .await
            .unwrap();
        assert_eq!(history.len(), 2);
        assert_eq!(history[0].version, 2);

        let rec = service
            .create(
                &editor,
                "custom",
                "AssetItem",
                json!({"title": "MacBook", "cost": "45000000", "serial": "SN-01"}),
                None,
            )
            .await
            .unwrap();

        // Delete blocked with 409 Conflict because a record exists
        assert!(matches!(
            service.delete_custom_doctype(&admin, "AssetItem", 2).await,
            Err(EngineError::Conflict(_))
        ));

        // 2. Field-level permissions: hide `cost` from viewer, make `cost` readonly for editor
        service
            .upsert_permission(
                &admin,
                UpsertPermissionInput {
                    app: "custom".into(),
                    doctype: "AssetItem".into(),
                    role: "viewer".into(),
                    allow_read: true,
                    allow_create: false,
                    allow_update: false,
                    allow_submit: false,
                    allow_cancel: false,
                    hidden_fields: vec!["cost".into()],
                    readonly_fields: vec![],
                    owner_only: false,
                    operation_permissions: None,
                },
            )
            .await
            .unwrap();
        service
            .upsert_permission(
                &admin,
                UpsertPermissionInput {
                    app: "custom".into(),
                    doctype: "AssetItem".into(),
                    role: "editor".into(),
                    allow_read: true,
                    allow_create: true,
                    allow_update: true,
                    allow_submit: false,
                    allow_cancel: false,
                    hidden_fields: vec![],
                    readonly_fields: vec!["cost".into()],
                    owner_only: false,
                    operation_permissions: None,
                },
            )
            .await
            .unwrap();

        // Viewer read & list strip `cost`, while Admin still sees `cost`
        let viewer_doc = service
            .read(&viewer, "custom", "AssetItem", rec.id)
            .await
            .unwrap();
        assert!(viewer_doc.data.get("cost").is_none());
        assert_eq!(viewer_doc.data["title"], "MacBook");

        let admin_doc = service
            .read(&admin, "custom", "AssetItem", rec.id)
            .await
            .unwrap();
        assert_eq!(admin_doc.data["cost"], "45000000");

        // Editor cannot modify readonly `cost`, but CAN modify `title`
        assert!(matches!(
            service
                .update(
                    &editor,
                    "custom",
                    "AssetItem",
                    rec.id,
                    1,
                    json!({"title": "MacBook", "cost": "99000000", "serial": "SN-01"})
                )
                .await,
            Err(EngineError::Denied)
        ));
        let ok_edit = service
            .update(
                &editor,
                "custom",
                "AssetItem",
                rec.id,
                1,
                json!({"title": "MacBook Pro", "cost": "45000000", "serial": "SN-01"}),
            )
            .await
            .unwrap();
        assert_eq!(ok_edit.version, 2);

        // Unused custom DocType can be deleted cleanly
        let empty_doc: ovf_core::DocType = serde_json::from_value(json!({
            "name": "TempNote",
            "label": "Temp",
            "version": 1,
            "fields": [{"name": "body", "label": "Body", "field_type": "text", "required": true}]
        }))
        .unwrap();
        service
            .create_custom_doctype(&admin, empty_doc)
            .await
            .unwrap();
        service
            .delete_custom_doctype(&admin, "TempNote", 1)
            .await
            .unwrap();
    }

    #[tokio::test]
    async fn cloud_files_paginate_newest_first_without_duplicates() {
        let service = DocumentService::new(
            demo_registry(),
            Arc::new(CedarAuthorizer::new().unwrap()),
            Arc::new(MemoryDocumentStore::new()),
        );
        let admin = Principal::from_verified(Uuid::new_v4(), "admin".into(), [Role::Admin]).unwrap();
        let doc = service
            .create(&admin, "demo", "Note", json!({"title":"Cloud", "content":"Test"}), None)
            .await
            .unwrap();
        let mut ids = std::collections::HashSet::new();
        for n in 0..43 {
            let file = service.upload_attachment(
                &admin, "demo", "Note", doc.id, &format!("item-{n}.txt"), None, vec![n],
            ).await.unwrap();
            ids.insert(file.id);
        }
        let (mut page, next) = service.cloud_files(&admin, "item-", None).await.unwrap();
        assert_eq!(page.len(), 40);
        assert_eq!(next, Some(page[39].id));
        let (tail, next) = service.cloud_files(&admin, "item-", next).await.unwrap();
        assert_eq!(tail.len(), 3);
        assert!(next.is_none());
        page.extend(tail);
        assert!(page.windows(2).all(|p| p[0].created_at >= p[1].created_at));
        assert!(page.iter().all(|file| ids.remove(&file.id)));
    }

    #[tokio::test]
    async fn unified_authz_masks_lookup_audit_and_guards_attachments() {
        let service = DocumentService::new(
            demo_registry(),
            Arc::new(CedarAuthorizer::new().unwrap()),
            Arc::new(MemoryDocumentStore::new()),
        );
        let tenant = Uuid::new_v4();
        let admin = Principal::from_verified(tenant, "admin".into(), [Role::Admin]).unwrap();
        let editor = Principal::from_verified(tenant, "editor".into(), [Role::Editor]).unwrap();
        let viewer = Principal::from_verified(tenant, "viewer".into(), [Role::Viewer]).unwrap();

        let cat = service
            .create(
                &editor,
                "demo",
                "Category",
                json!({"category_code": "SEC", "category_name": "TopSecretName", "active": true}),
                None,
            )
            .await
            .unwrap();
        let att = service
            .upload_attachment(
                &editor,
                "demo",
                "Category",
                cat.id,
                "spec.txt",
                Some("text/plain"),
                b"confidential".to_vec(),
            )
            .await
            .unwrap();

        let approver =
            Principal::from_verified(tenant, "approver".into(), [Role::Approver]).unwrap();

        // Hide `category_name` from viewer (for lookup) and approver (for audit)
        for role_name in ["viewer", "approver"] {
            service
                .upsert_permission(
                    &admin,
                    UpsertPermissionInput {
                        app: "demo".into(),
                        doctype: "Category".into(),
                        role: role_name.into(),
                        allow_read: true,
                        allow_create: false,
                        allow_update: false,
                        allow_submit: false,
                        allow_cancel: false,
                        hidden_fields: vec!["category_name".into()],
                        readonly_fields: vec![],
                        owner_only: false,
                        operation_permissions: None,
                    },
                )
                .await
                .unwrap();
        }

        let options = service
            .lookup(&viewer, "demo", "Category", Some("SEC"), Some(10))
            .await
            .unwrap();
        assert_eq!(options.len(), 1);
        assert!(!options[0].label.contains("TopSecretName"));

        let audit_entries = service
            .audit(&approver, "demo", "Category", cat.id)
            .await
            .unwrap();
        assert_eq!(audit_entries.len(), 1);
        assert!(audit_entries[0]
            .data_snapshot
            .get("category_name")
            .is_none());

        assert_eq!(service.cloud_files(&viewer, "", None).await.unwrap().0.len(), 1);
        // Now revoke read permission entirely for viewer & approver
        for role_name in ["viewer", "approver"] {
            service
                .upsert_permission(
                    &admin,
                    UpsertPermissionInput {
                        app: "demo".into(),
                        doctype: "Category".into(),
                        role: role_name.into(),
                        allow_read: false,
                        allow_create: false,
                        allow_update: false,
                        allow_submit: false,
                        allow_cancel: false,
                        hidden_fields: vec![],
                        readonly_fields: vec![],
                        owner_only: false,
                        operation_permissions: None,
                    },
                )
                .await
                .unwrap();
        }
        assert!(matches!(
            service
                .lookup(&viewer, "demo", "Category", None, Some(10))
                .await,
            Err(EngineError::Denied)
        ));
        assert!(matches!(
            service.audit(&approver, "demo", "Category", cat.id).await,
            Err(EngineError::Denied)
        ));
        assert!(matches!(
            service
                .list_attachments(&viewer, "demo", "Category", cat.id)
                .await,
            Err(EngineError::Denied)
        ));
        assert!(matches!(
            service.cloud_files(&viewer, "", Some(att.id)).await,
            Err(EngineError::NotFound)
        ));
        assert!(service.cloud_files(&viewer, "", None).await.unwrap().0.is_empty());
        assert!(matches!(
            service.download_attachment(&viewer, att.id).await,
            Err(EngineError::Denied)
        ));
    }

    #[tokio::test]
    async fn backend_enforces_metadata_readonly_fields_and_schema_compat() {
        let service = DocumentService::new(
            demo_registry(),
            Arc::new(CedarAuthorizer::new().unwrap()),
            Arc::new(MemoryDocumentStore::new()),
        );
        let tenant = Uuid::new_v4();
        let admin = Principal::from_verified(tenant, "admin".into(), [Role::Admin]).unwrap();
        let editor = Principal::from_verified(tenant, "editor".into(), [Role::Editor]).unwrap();

        let schema_v1: ovf_core::DocType = serde_json::from_value(json!({
            "name": "Device",
            "label": "Device",
            "version": 1,
            "fields": [
                {"name": "name", "label": "Name", "field_type": "text", "required": true},
                {"name": "origin", "label": "Origin", "field_type": "text", "default": "SYSTEM", "read_only": true}
            ]
        }))
        .unwrap();
        service
            .create_custom_doctype(&admin, schema_v1)
            .await
            .unwrap();

        // Non-admin cannot forge read_only field on create
        assert!(matches!(
            service
                .create(
                    &editor,
                    "custom",
                    "Device",
                    json!({"name": "Router", "origin": "FORGED"}),
                    None,
                )
                .await,
            Err(EngineError::Denied)
        ));
        // Omitting read_only field auto-fills default `"SYSTEM"`
        let created = service
            .create(&editor, "custom", "Device", json!({"name": "Router"}), None)
            .await
            .unwrap();
        assert_eq!(created.data["origin"], "SYSTEM");

        // Non-admin cannot mutate read_only field on update
        assert!(matches!(
            service
                .update(
                    &editor,
                    "custom",
                    "Device",
                    created.id,
                    1,
                    json!({"name": "Router", "origin": "TAMPERED"}),
                )
                .await,
            Err(EngineError::Denied)
        ));

        // P0-06: Breaking schema change (removing field or adding required without default) blocked
        let breaking_drop: ovf_core::DocType = serde_json::from_value(json!({
            "name": "Device",
            "label": "Device",
            "version": 1,
            "fields": [
                {"name": "name", "label": "Name", "field_type": "text", "required": true}
            ]
        }))
        .unwrap();
        assert!(matches!(
            service
                .update_custom_doctype(&admin, "Device", breaking_drop, None)
                .await,
            Err(EngineError::Conflict(_))
        ));

        let breaking_req: ovf_core::DocType = serde_json::from_value(json!({
            "name": "Device",
            "label": "Device",
            "version": 1,
            "fields": [
                {"name": "name", "label": "Name", "field_type": "text", "required": true},
                {"name": "origin", "label": "Origin", "field_type": "text", "default": "SYSTEM", "read_only": true},
                {"name": "serial", "label": "Serial", "field_type": "text", "required": true}
            ]
        }))
        .unwrap();
        assert!(matches!(
            service
                .update_custom_doctype(&admin, "Device", breaking_req, None)
                .await,
            Err(EngineError::Conflict(_))
        ));

        // Compatible evolution: required field WITH default succeeds and legacy doc inherits default
        let compat_v2: ovf_core::DocType = serde_json::from_value(json!({
            "name": "Device",
            "label": "Device",
            "version": 1,
            "fields": [
                {"name": "name", "label": "Name", "field_type": "text", "required": true},
                {"name": "origin", "label": "Origin", "field_type": "text", "default": "SYSTEM", "read_only": true},
                {"name": "tier", "label": "Tier", "field_type": "text", "required": true, "default": "standard"}
            ]
        }))
        .unwrap();
        let updated_schema = service
            .update_custom_doctype(
                &admin,
                "Device",
                compat_v2,
                Some("Add tier with default".into()),
            )
            .await
            .unwrap();
        assert_eq!(updated_schema.metadata.version, 2);

        let legacy_read = service
            .read(&editor, "custom", "Device", created.id)
            .await
            .unwrap();
        assert_eq!(legacy_read.data["tier"], "standard");

        let legacy_update = service
            .update(
                &editor,
                "custom",
                "Device",
                created.id,
                1,
                json!({"name": "Router Pro", "origin": "SYSTEM"}),
            )
            .await
            .unwrap();
        assert_eq!(legacy_update.data["tier"], "standard");

        // P1-07: Delete then recreate unused custom DocType increments version without history collision
        let ephem: ovf_core::DocType = serde_json::from_value(json!({
            "name": "Ephemeral",
            "label": "Ephemeral",
            "version": 1,
            "fields": [{"name": "body", "label": "Body", "field_type": "text", "required": true}]
        }))
        .unwrap();
        let v1 = service
            .create_custom_doctype(&admin, ephem.clone())
            .await
            .unwrap();
        assert_eq!(v1.metadata.version, 1);
        service
            .delete_custom_doctype(&admin, "Ephemeral", v1.metadata.version)
            .await
            .unwrap();
        let v2 = service.create_custom_doctype(&admin, ephem).await.unwrap();
        assert_eq!(v2.metadata.version, 2);
        assert!(matches!(
            service.delete_custom_doctype(&admin, "Ephemeral", v1.metadata.version).await,
            Err(EngineError::Conflict(_))
        ));
        let hist = service
            .list_custom_doctype_history(&admin, "Ephemeral")
            .await
            .unwrap();
        assert_eq!(hist.len(), 2);
    }

    #[tokio::test]
    async fn outbox_retries_after_failure_and_dead_letters_after_max_attempts() {
        let store = Arc::new(MemoryDocumentStore::new());
        let mock_sender = Arc::new(MockWebhookSender::new());
        let service = DocumentService::new(
            demo_registry(),
            Arc::new(CedarAuthorizer::new().unwrap()),
            store.clone(),
        )
        .with_webhook_sender(mock_sender.clone())
        .with_outbox_retry_delay_secs(0);

        let tenant = Uuid::new_v4();
        let admin = Principal::from_verified(tenant, "admin".into(), [Role::Admin]).unwrap();
        service
            .create_webhook(
                &admin,
                CreateWebhookInput {
                    name: "Flaky Hook".into(),
                    target_url: "https://hooks.example.com/flaky".into(),
                    event_types: vec!["document.created".into()],
                    signing_secret: "flaky-webhook-secret-123456".into(),
                },
            )
            .await
            .unwrap();
        service
            .create(
                &admin,
                "demo",
                "Category",
                json!({"category_code": "RETRY", "category_name": "Retry Test"}),
                None,
            )
            .await
            .unwrap();

        // P1-01: Tenant discovery finds tenant even on a fresh service sharing the store
        let fresh_service = DocumentService::new(
            demo_registry(),
            Arc::new(CedarAuthorizer::new().unwrap()),
            store.clone(),
        );
        assert!(fresh_service.discover_all_tenants().await.contains(&tenant));

        // Fail first attempt -> event stays pending, NOT marked dispatched
        mock_sender.set_fail_next(1).await;
        let s1 = service.dispatch_outbox(&admin, Some(10)).await.unwrap();
        assert_eq!(s1.events_claimed, 1);
        assert_eq!(s1.deliveries_failed, 1);
        let events_after_fail = service.list_outbox(&admin, Some(10)).await.unwrap();
        assert_eq!(events_after_fail[0].status, "pending");
        assert_eq!(events_after_fail[0].attempt_count, 1);
        assert!(events_after_fail[0].dispatched_at.is_none());
        assert!(events_after_fail[0].last_error.is_some());

        // Retry succeeds -> event finalized as dispatched
        let s2 = service.dispatch_outbox(&admin, Some(10)).await.unwrap();
        assert_eq!(s2.events_claimed, 1);
        assert_eq!(s2.deliveries_succeeded, 1);
        let events_after_ok = service.list_outbox(&admin, Some(10)).await.unwrap();
        assert_eq!(events_after_ok[0].status, "dispatched");
        assert!(events_after_ok[0].dispatched_at.is_some());

        // A retry with two subscribers sends only to the destination whose first attempt failed.
        let second_hook = service
            .create_webhook(
                &admin,
                CreateWebhookInput {
                    name: "Second Hook".into(),
                    target_url: "https://hooks.example.com/second".into(),
                    event_types: vec!["document.created".into()],
                    signing_secret: "second-webhook-secret-123456".into(),
                },
            )
            .await
            .unwrap();
        let baseline = mock_sender.calls().await.len();
        service
            .create(
                &admin,
                "demo",
                "Category",
                json!({"category_code": "TWORETRY", "category_name": "Partial Retry"}),
                None,
            )
            .await
            .unwrap();
        mock_sender.set_fail_next(1).await;
        let partial = service.dispatch_outbox(&admin, Some(10)).await.unwrap();
        assert_eq!((partial.deliveries_succeeded, partial.deliveries_failed), (1, 1));
        let retry = service.dispatch_outbox(&admin, Some(10)).await.unwrap();
        assert_eq!((retry.deliveries_succeeded, retry.deliveries_failed), (1, 0));
        let calls = mock_sender.calls().await;
        assert_eq!(calls.len() - baseline, 3);
        assert_eq!(calls[baseline].url, calls[baseline + 2].url);
        assert_ne!(calls[baseline + 1].url, calls[baseline + 2].url);
        service.delete_webhook(&admin, second_hook.id).await.unwrap();

        // Dead-letter after 5 consecutive failures
        service
            .create(
                &admin,
                "demo",
                "Category",
                json!({"category_code": "DLQ", "category_name": "Dead Letter"}),
                None,
            )
            .await
            .unwrap();
        mock_sender.set_fail_next(5).await;
        for _ in 0..5 {
            let s = service.dispatch_outbox(&admin, Some(10)).await.unwrap();
            assert_eq!(s.events_claimed, 1);
            assert_eq!(s.deliveries_failed, 1);
        }
        let all_events = service.list_outbox(&admin, Some(10)).await.unwrap();
        let dlq = all_events
            .iter()
            .find(|e| e.status == "dead_letter")
            .unwrap();
        assert_eq!(dlq.attempt_count, 5);
        assert!(dlq.dispatched_at.is_none());

        // Subsequent dispatch claims nothing
        let s_empty = service.dispatch_outbox(&admin, Some(10)).await.unwrap();
        assert_eq!(s_empty.events_claimed, 0);
    }

    #[tokio::test]
    async fn link_field_referential_integrity_and_orphan_blob_reconciliation() {
        let blobs = Arc::new(MemoryBlobStore::new());
        let service = DocumentService::new(
            demo_registry(),
            Arc::new(CedarAuthorizer::new().unwrap()),
            Arc::new(MemoryDocumentStore::new()),
        )
        .with_blobs(blobs.clone());
        let tenant = Uuid::new_v4();
        let admin = Principal::from_verified(tenant, "admin".into(), [Role::Admin]).unwrap();
        let editor = Principal::from_verified(tenant, "editor".into(), [Role::Editor]).unwrap();

        // P1-02: Creating Task with missing Category fails with Validation("broken_link")
        let err = service
            .create(
                &editor,
                "demo",
                "Task",
                json!({"subject": "Broken ref", "category": "NO_SUCH_CAT", "status": "open"}),
                None,
            )
            .await
            .unwrap_err();
        match err {
            EngineError::Validation(errs) => {
                assert_eq!(errs.len(), 1);
                assert_eq!(errs[0].code, "broken_link");
                assert_eq!(errs[0].field.as_deref(), Some("category"));
            }
            other => panic!("expected Validation(broken_link), got {other:?}"),
        }

        // Seed Category -> Task succeeds
        let cat = service
            .create(
                &editor,
                "demo",
                "Category",
                json!({"category_code": "FIN", "category_name": "Finance"}),
                None,
            )
            .await
            .unwrap();
        let task = service
            .create(
                &editor,
                "demo",
                "Task",
                json!({"subject": "Valid ref", "category": "FIN", "status": "open"}),
                None,
            )
            .await
            .unwrap();
        assert_eq!(task.data["category"], "FIN");

        // P1-10: Upload real attachment + plant an orphan blob -> reconcile deletes only orphan
        let att = service
            .upload_attachment(
                &editor,
                "demo",
                "Category",
                cat.id,
                "valid.txt",
                Some("text/plain"),
                b"live-attachment".to_vec(),
            )
            .await
            .unwrap();
        blobs
            .put(tenant, "orphan_blob_12345", b"stale-bytes".to_vec())
            .await
            .unwrap();

        // Non-admin cannot reconcile blobs
        assert!(matches!(
            service.reconcile_orphan_blobs(&editor).await,
            Err(EngineError::Denied)
        ));

        let report = service.reconcile_orphan_blobs(&admin).await.unwrap();
        assert_eq!(report.scanned_blobs, 2);
        assert_eq!(report.referenced_blobs, 1);
        assert_eq!(report.deleted_orphans, 1);
        assert_eq!(report.failed_deletes, 0);

        // Live attachment still downloads cleanly, orphan is gone
        let (_, downloaded) = service.download_attachment(&editor, att.id).await.unwrap();
        assert_eq!(downloaded, b"live-attachment");
        assert!(matches!(
            blobs.get(tenant, "orphan_blob_12345").await,
            Err(EngineError::NotFound)
        ));
    }

    #[tokio::test]
    async fn reports_csv_export_notifications_and_background_jobs_v11() {
        let (service, _) = test_service();
        let tenant = Uuid::new_v4();
        let admin = Principal::from_verified(tenant, "admin".into(), [Role::Admin]).unwrap();
        let editor = Principal::from_verified(tenant, "editor".into(), [Role::Editor]).unwrap();
        let viewer = Principal::from_verified(tenant, "viewer".into(), [Role::Viewer]).unwrap();

        service
            .create(
                &editor,
                "demo",
                "Category",
                json!({"category_code": "ENG", "category_name": "Engineering"}),
                None,
            )
            .await
            .unwrap();
        service
            .create(
                &editor,
                "demo",
                "ApprovalRequest",
                json!({
                    "category": "ENG",
                    "request_date": "2026-12-08",
                    "priority": "high",
                    "amount": "1500000",
                    "items": [{"item_type": "hardware", "description": "Laptop", "qty": 1, "amount": "1500000"}],
                    "summary": "=HYPERLINK(bad)"
                }),
                None,
            )
            .await
            .unwrap();
        service
            .create(
                &editor,
                "demo",
                "ApprovalRequest",
                json!({
                    "category": "ENG",
                    "request_date": "2026-12-09",
                    "priority": "high",
                    "amount": "500000",
                    "items": [{"item_type": "service", "description": "Setup", "qty": 1, "amount": "500000"}],
                    "summary": "Setup server"
                }),
                None,
            )
            .await
            .unwrap();

        // Grouped Decimal sum report
        let grouped = service
            .run_report(
                &admin,
                ReportQuery {
                    app: "demo".into(),
                    doctype: "ApprovalRequest".into(),
                    columns: vec![],
                    group_by: Some("category".into()),
                    aggregate_field: Some("amount".into()),
                    aggregate_op: Some("sum".into()),
                    status_filter: None,
                    limit: Some(100),
                    ..ReportQuery::default()
                },
            )
            .await
            .unwrap();
        assert_eq!(grouped.total_records, 2);
        assert_eq!(grouped.rows.len(), 1);
        assert_eq!(grouped.rows[0]["sum_amount"], "2000000");

        // CSV export neutralizes leading '=' formula injection
        let csv = service
            .export_report_csv(
                &admin,
                ReportQuery {
                    app: "demo".into(),
                    doctype: "ApprovalRequest".into(),
                    columns: vec!["summary".into(), "amount".into()],
                    group_by: None,
                    aggregate_field: None,
                    aggregate_op: None,
                    status_filter: None,
                    limit: Some(100),
                    ..ReportQuery::default()
                },
            )
            .await
            .unwrap();
        assert!(csv.contains("'=HYPERLINK(bad)"));

        // Hidden field cannot be aggregated by restricted viewer
        service
            .upsert_permission(
                &admin,
                UpsertPermissionInput {
                    app: "demo".into(),
                    doctype: "ApprovalRequest".into(),
                    role: "viewer".into(),
                    allow_read: true,
                    allow_create: false,
                    allow_update: false,
                    allow_submit: false,
                    allow_cancel: false,
                    hidden_fields: vec!["amount".into()],
                    readonly_fields: vec![],
                    owner_only: false,
                    operation_permissions: None,
                },
            )
            .await
            .unwrap();
        assert!(matches!(
            service
                .run_report(
                    &viewer,
                    ReportQuery {
                        app: "demo".into(),
                        doctype: "ApprovalRequest".into(),
                        columns: vec![],
                        group_by: Some("category".into()),
                        aggregate_field: Some("amount".into()),
                        aggregate_op: Some("sum".into()),
                        status_filter: None,
                        limit: None,
                        ..ReportQuery::default()
                    },
                )
                .await,
            Err(EngineError::Denied)
        ));

        // Saved report CRUD
        let saved = service
            .upsert_saved_report(
                &admin,
                UpsertSavedReportInput {
                    name: "req_by_category".into(),
                    label: "Đề xuất theo danh mục".into(),
                    app: "demo".into(),
                    doctype: "ApprovalRequest".into(),
                    columns: vec![],
                    group_by: Some("category".into()),
                    aggregate_field: Some("amount".into()),
                    aggregate_op: Some("sum".into()),
                    status_filter: None,
                    chart_type: "bar".into(),
                    query_options: serde_json::json!({}),
                },
            )
            .await
            .unwrap();
        assert_eq!(service.list_saved_reports(&viewer).await.unwrap().len(), 1);
        service.delete_saved_report(&admin, saved.id).await.unwrap();

        // Notifications: create -> list unread -> mark read
        let notif = service
            .create_notification(
                &admin,
                CreateNotificationInput {
                    recipient_user_id: "editor".into(),
                    title: "Đã duyệt phiếu".into(),
                    body: "Phiếu của bạn đã được phê duyệt.".into(),
                    severity: "success".into(),
                    app: Some("demo".into()),
                    doctype: Some("ApprovalRequest".into()),
                    document_id: None,
                },
            )
            .await
            .unwrap();
        assert_eq!(
            service
                .list_notifications(&editor, true, Some(20))
                .await
                .unwrap()
                .len(),
            1
        );
        // Other user cannot see editor's notifications
        assert!(service
            .list_notifications(&viewer, false, Some(20))
            .await
            .unwrap()
            .is_empty());
        service
            .mark_notification_read(&editor, notif.id)
            .await
            .unwrap();
        assert!(service
            .list_notifications(&editor, true, Some(20))
            .await
            .unwrap()
            .is_empty());

        // Background job engine: enqueue report.snapshot -> run_pending_jobs -> completed
        let job = service
            .enqueue_job(
                &admin,
                EnqueueJobInput {
                    job_type: "report.snapshot".into(),
                    payload: json!({
                        "app": "demo",
                        "doctype": "ApprovalRequest",
                        "group_by": "category",
                        "aggregate_field": "amount",
                        "aggregate_op": "sum"
                    }),
                    max_attempts: 3,
                },
            )
            .await
            .unwrap();
        assert_eq!(job.status, "queued");
        let summary = service.run_pending_jobs(&admin, Some(10)).await.unwrap();
        assert_eq!(summary.jobs_claimed, 1);
        assert_eq!(summary.jobs_completed, 1);
        assert_eq!(summary.jobs_failed, 0);
        let jobs = service.list_jobs(&admin, Some(10)).await.unwrap();
        assert_eq!(jobs[0].status, "completed");
        assert_eq!(jobs[0].result.as_ref().unwrap()["total_records"], 2);
    }

    #[tokio::test]
    async fn identity_app_manager_and_backup_restore_v12() {
        let (service, _store) = test_service();
        let tenant = Uuid::new_v4();
        let admin = Principal::from_verified(tenant, "root_admin".into(), [Role::Admin]).unwrap();
        let viewer = Principal::from_verified(tenant, "viewer_u".into(), [Role::Viewer]).unwrap();

        // 1. Identity & User/Role Directory (Admin-only)
        assert!(matches!(
            service.list_tenant_users(&viewer).await,
            Err(EngineError::Denied)
        ));
        let u = service
            .upsert_tenant_user(
                &admin,
                UpsertTenantUserInput {
                    user_id: "alice".into(),
                    display_name: "Alice Nguyen".into(),
                    email: Some("alice@example.com".into()),
                    roles: vec!["editor".into(), "approver".into()],
                    status: "active".into(),
                    user_type: "system".into(),
                },
            )
            .await
            .unwrap();
        assert_eq!(u.roles, vec!["approver".to_string(), "editor".to_string()]);
        assert_eq!(service.list_tenant_users(&admin).await.unwrap().len(), 1);
        // Self-delete protection
        assert!(matches!(
            service.delete_tenant_user(&admin, "root_admin").await,
            Err(EngineError::BadRequest(_))
        ));

        // 2. Application Installer & Upgrade Manager
        let cat_before = service.list_app_catalog(&viewer).await.unwrap();
        assert_eq!(cat_before.len(), 1);
        assert!(!cat_before[0].installed);
        let installed = service
            .install_or_upgrade_app(
                &admin,
                InstallAppInput {
                    app_id: "demo".into(),
                    enabled: Some(true),
                    settings: json!({"locale": "vi-VN"}),
                },
            )
            .await
            .unwrap();
        assert_eq!(installed.app_id, "demo");
        assert!(installed.enabled);
        let cat_after = service.list_app_catalog(&admin).await.unwrap();
        assert!(cat_after[0].installed);
        assert!(!cat_after[0].upgrade_available);

        // 3. Backup Snapshot + SHA-256 Verified Restore
        let snap = service
            .create_backup_snapshot(
                &admin,
                CreateBackupInput {
                    label: Some("Pre-upgrade checkpoint".into()),
                },
            )
            .await
            .unwrap();
        assert_eq!(snap.checksum_sha256.len(), 64);

        // Revocation is retained rather than erased; restoring a stale snapshot
        // must not silently reactivate a suspended user.
        service.delete_tenant_user(&admin, "alice").await.unwrap();
        assert_eq!(
            service.list_tenant_users(&admin).await.unwrap()[0].status,
            "suspended"
        );
        assert!(matches!(
            service.restore_backup_snapshot(&admin, snap.id).await,
            Err(EngineError::Conflict(_))
        ));
        let complete = service.read_backup_snapshot(&admin, snap.id).await.unwrap();
        let (recovered, _) = test_service();
        let imported = recovered
            .import_backup_snapshot(
                &admin,
                Some("Recovery copy".into()),
                &complete.summary.checksum_sha256,
                complete.payload,
            )
            .await
            .unwrap();
        let report = recovered
            .restore_backup_snapshot(&admin, imported.id)
            .await
            .unwrap();
        assert!(report.checksum_verified);
        assert_eq!(report.tenant_users_restored, 1);
        assert_eq!(report.installed_apps_restored, 1);
        assert_eq!(
            recovered.list_tenant_users(&admin).await.unwrap()[0].status,
            "active"
        );
        assert!(recovered.list_app_catalog(&admin).await.unwrap()[0].installed);

        service
            .delete_backup_snapshot(&admin, snap.id)
            .await
            .unwrap();
        assert!(service
            .list_backup_snapshots(&admin, Some(10))
            .await
            .unwrap()
            .is_empty());
    }
}

#[cfg(test)]
mod platform_tests;
