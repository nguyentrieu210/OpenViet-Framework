//! Live PostgreSQL Row-Level Security integration test.
//! Run with: `DATABASE_URL=postgres://ovf_app:...@127.0.0.1:5432/openviet_framework cargo test -p ovf-engine --test postgres_rls -- --ignored`
use ovf_core::{AppManifest, AppRegistry, DocumentState};
use ovf_engine::{
    CedarAuthorizer, DocumentService, DocumentStore, EngineError, MemoryDocumentStore,
    PgDocumentStore, Principal, Role,
};
use serde_json::json;
use std::{env, sync::Arc};
use uuid::Uuid;

fn build_test_registry() -> Arc<AppRegistry> {
    let mut registry = AppRegistry::default();
    let demo: AppManifest =
        serde_json::from_str(include_str!("../../../examples/demo-app/app.json")).unwrap();
    let secondary: AppManifest = serde_json::from_value(json!({
        "id": "workspace",
        "label": "Workspace Extension",
        "version": 1,
        "dependencies": ["demo"],
        "doctypes": [
            {
                "name": "Milestone",
                "label": "Mốc công việc",
                "version": 1,
                "is_submittable": false,
                "title_field": "title",
                "fields": [
                    {
                        "name": "title",
                        "label": "Tiêu đề",
                        "field_type": "text",
                        "required": true,
                        "in_list_view": true
                    },
                    {
                        "name": "category",
                        "label": "Danh mục",
                        "field_type": "link",
                        "required": true,
                        "target_doctype": "demo.Category"
                    }
                ]
            }
        ]
    }))
    .unwrap();
    // Pass out-of-order to verify topological dependency resolution
    registry.register_all(vec![secondary, demo]).unwrap();
    Arc::new(registry)
}

#[tokio::test]
async fn memory_schema_publication_checks_references_and_active_workflows() {
    verify_schema_publication(Arc::new(MemoryDocumentStore::new())).await;
}

#[tokio::test]
#[ignore = "requires live PostgreSQL DATABASE_URL with a NOBYPASSRLS role"]
async fn live_postgres_schema_publication_checks_references_and_active_workflows() {
    let url = env::var("DATABASE_URL").expect("DATABASE_URL must be set");
    let store = PgDocumentStore::connect(&url).await.unwrap();
    store.migrate().await.unwrap();
    verify_schema_publication(Arc::new(store)).await;
}

async fn verify_schema_publication(store: Arc<dyn DocumentStore>) {
    let tenant = Uuid::new_v4();
    let admin = Principal::from_verified(tenant, "schema-admin".into(), [Role::Admin]).unwrap();
    let editor = Principal::from_verified(tenant, "document-owner".into(), [Role::Editor]).unwrap();
    let service = DocumentService::new(
        build_test_registry(),
        Arc::new(CedarAuthorizer::new().unwrap()),
        store,
    );
    let child = serde_json::from_value(json!({
        "name": "SchemaLine", "label": "Line", "version": 1, "is_child": true,
        "fields": [{"name": "title", "label": "Title", "field_type": "text"}]
    })).unwrap();
    let link = serde_json::from_value(json!({
        "name": "SchemaTarget", "label": "Target", "version": 1,
        "fields": [{"name": "title", "label": "Title", "field_type": "text"}]
    })).unwrap();
    let parent = serde_json::from_value(json!({
        "name": "SchemaParent", "label": "Parent", "version": 1,
        "fields": [
            {"name": "lines", "label": "Lines", "field_type": "table", "child_doctype": "SchemaLine"},
            {"name": "target", "label": "Target", "field_type": "link", "target_doctype": "custom.SchemaTarget"}
        ]
    })).unwrap();
    service.create_custom_doctype(&admin, child).await.unwrap();
    service.create_custom_doctype(&admin, link).await.unwrap();
    service.create_custom_doctype(&admin, parent).await.unwrap();
    for name in ["SchemaLine", "SchemaTarget"] {
        assert!(matches!(
            service.delete_custom_doctype(&admin, name, 1).await,
            Err(EngineError::Conflict(_))
        ));
    }
    service.delete_custom_doctype(&admin, "SchemaParent", 1).await.unwrap();
    for name in ["SchemaLine", "SchemaTarget"] {
        service.delete_custom_doctype(&admin, name, 1).await.unwrap();
    }
    let race_target = serde_json::from_value(json!({
        "name": "SchemaRaceTarget", "label": "Race target", "version": 1,
        "fields": [{"name": "title", "label": "Title", "field_type": "text"}]
    })).unwrap();
    let race_parent = serde_json::from_value(json!({
        "name": "SchemaRaceParent", "label": "Race parent", "version": 1,
        "fields": [{"name": "target", "label": "Target", "field_type": "link", "target_doctype": "SchemaRaceTarget"}]
    })).unwrap();
    service.create_custom_doctype(&admin, race_target).await.unwrap();
    let (created, deleted) = tokio::join!(
        service.create_custom_doctype(&admin, race_parent),
        service.delete_custom_doctype(&admin, "SchemaRaceTarget", 1)
    );
    assert_ne!(created.is_ok(), deleted.is_ok());

    let workflow: ovf_core::DocType = serde_json::from_value(json!({
        "name": "SchemaReview", "label": "Review", "version": 1, "is_submittable": true,
        "fields": [{"name": "title", "label": "Title", "field_type": "text", "required": true}],
        "workflow": {
            "version": 1,
            "states": [
                {"name": "draft", "label": "Draft", "doc_status": "draft", "is_initial": true},
                {"name": "pending", "label": "Pending", "doc_status": "draft"},
                {"name": "approved", "label": "Approved", "doc_status": "submitted", "is_terminal": true}
            ],
            "transitions": [
                {"from_state": "draft", "to_state": "pending", "action": "request_review", "label": "Request review", "allowed_roles": ["editor"]},
                {"from_state": "pending", "to_state": "approved", "action": "approve", "label": "Approve", "allowed_roles": ["admin"], "forbid_creator": true}
            ]
        }
    })).unwrap();
    let schema = service.create_custom_doctype(&admin, workflow).await.unwrap().metadata;
    let draft = service.create(&editor, "custom", &schema.name, json!({"title": "Example"}), None)
        .await.unwrap();
    let pending = service.execute_workflow(
        &editor, "custom", &schema.name, draft.id, draft.version, "request_review", None,
    ).await.unwrap();
    assert_eq!(pending.workflow_state.as_deref(), Some("pending"));

    let mut blocked = schema.clone();
    let rules = blocked.workflow.as_mut().unwrap();
    rules.states[1].name = "new_pending".into();
    rules.transitions[0].to_state = "new_pending".into();
    rules.transitions[1].from_state = "new_pending".into();
    assert!(matches!(
        service.update_custom_doctype(&admin, &schema.name, blocked, None).await,
        Err(EngineError::Conflict(_))
    ));
    let mut blocked = schema.clone();
    blocked.workflow.as_mut().unwrap().transitions[1].forbid_creator = false;
    assert!(matches!(
        service.update_custom_doctype(&admin, &schema.name, blocked, None).await,
        Err(EngineError::Conflict(_))
    ));
    let mut changed = schema.clone();
    changed.workflow.as_mut().unwrap().states[1].label = "Awaiting review".into();
    let mut concurrent = schema.clone();
    concurrent.label = "Concurrent edit".into();
    let (first, second) = tokio::join!(
        service.update_custom_doctype(&admin, &schema.name, changed.clone(), None),
        service.update_custom_doctype(&admin, &schema.name, concurrent, None)
    );
    let (updated, conflict) = match (first, second) {
        (Ok(updated), Err(conflict)) | (Err(conflict), Ok(updated)) => (updated, conflict),
        _ => panic!("one schema publication must succeed and the other conflict"),
    };
    assert!(matches!(conflict, EngineError::Conflict(_)));
    assert_eq!(updated.metadata.version, 2);
    assert!(matches!(
        service.update_custom_doctype(&admin, &schema.name, changed, None).await,
        Err(EngineError::Conflict(_))
    ));
    assert_eq!(service.list_custom_doctype_history(&admin, &schema.name).await.unwrap().len(), 2);
    let approved = service.execute_workflow(
        &admin, "custom", &schema.name, pending.id, pending.version, "approve", None,
    ).await.unwrap();
    assert_eq!(approved.status, DocumentState::Submitted);
}

#[tokio::test]
#[ignore = "requires live PostgreSQL DATABASE_URL with a NOBYPASSRLS role"]
async fn live_postgres_rls_migrations_workflow_and_tenant_isolation() {
    let db_url = env::var("DATABASE_URL").expect("DATABASE_URL must be set for postgres_rls test");
    let store = PgDocumentStore::connect(&db_url)
        .await
        .expect("connect with NOBYPASSRLS role");
    store.migrate().await.expect("apply migrations 0001..0003");

    let pg_store = Arc::new(store);
    let service = DocumentService::new(
        build_test_registry(),
        Arc::new(CedarAuthorizer::new().unwrap()),
        pg_store.clone(),
    );

    let tenant_a = Uuid::new_v4();
    let tenant_b = Uuid::new_v4();
    let editor_a = Principal::from_verified(tenant_a, "alice".into(), [Role::Editor]).unwrap();
    let approver_a = Principal::from_verified(tenant_a, "bob".into(), [Role::Approver]).unwrap();
    let admin_a = Principal::from_verified(tenant_a, "admin_a".into(), [Role::Admin]).unwrap();
    let admin_b = Principal::from_verified(tenant_b, "admin_b".into(), [Role::Admin]).unwrap();

    // 1. Unique constraint scoped per tenant
    let cat_a = service
        .create(
            &editor_a,
            "demo",
            "Category",
            json!({"category_code": "ENG", "category_name": "Kỹ thuật", "active": true}),
            None,
        )
        .await
        .unwrap();
    // P1-02: Link referential integrity rejects nonexistent Category on live PostgreSQL
    assert!(matches!(
        service
            .create(
                &editor_a,
                "demo",
                "Task",
                json!({"subject": "Bad link", "category": "DOES_NOT_EXIST", "status": "open"}),
                None,
            )
            .await,
        Err(EngineError::Validation(_))
    ));
    assert!(matches!(
        service
            .create(
                &editor_a,
                "demo",
                "Category",
                json!({"category_code": "ENG", "category_name": "Trùng"}),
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
            "Category",
            json!({"category_code": "ENG", "category_name": "Engineering B", "active": true}),
            None,
        )
        .await
        .unwrap();

    // 2. RLS blocks tenant B from reading tenant A's record by exact UUID
    assert!(matches!(
        service.read(&admin_b, "demo", "Category", cat_a.id).await,
        Err(EngineError::NotFound)
    ));

    // 3. ApprovalRequest with child rows + naming_series + ZEN workflow + audit comment + outbox
    let req = service
        .create(
            &editor_a,
            "demo",
            "ApprovalRequest",
            json!({
                "category": "ENG",
                "request_date": "2026-12-08",
                "priority": "normal",
                "amount": "5000000",
                "items": [
                    {"item_type": "service", "description": "Cloud compute", "qty": 1, "amount": "5000000"}
                ],
                "summary": "Đề xuất mở rộng cụm máy chủ"
            }),
            Some(format!("pg-idem-{}", Uuid::new_v4())),
        )
        .await
        .unwrap();
    assert!(req
        .doc_no
        .as_deref()
        .is_some_and(|no| no.starts_with("REQ-") && no.ends_with("-0001")));
    assert_eq!(req.workflow_state.as_deref(), Some("draft"));

    let pending = service
        .execute_workflow(
            &editor_a,
            "demo",
            "ApprovalRequest",
            req.id,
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
            "ApprovalRequest",
            req.id,
            2,
            "approve",
            Some("Hợp lệ theo tiêu chuẩn kỹ thuật".into()),
        )
        .await
        .unwrap();
    assert_eq!(approved.status, DocumentState::Submitted);
    assert_eq!(approved.workflow_state.as_deref(), Some("approved"));

    let audits = service
        .audit(&admin_a, "demo", "ApprovalRequest", req.id)
        .await
        .unwrap();
    assert_eq!(audits.len(), 3);
    assert_eq!(
        audits[2].comment.as_deref(),
        Some("Hợp lệ theo tiêu chuẩn kỹ thuật")
    );

    // 4. Outbox isolation via RLS
    let outbox_a = service.list_outbox(&admin_a, Some(50)).await.unwrap();
    let outbox_b = service.list_outbox(&admin_b, Some(50)).await.unwrap();
    assert!(outbox_a.len() >= 4);
    assert_eq!(outbox_b.len(), 1);
    assert!(outbox_b.iter().all(|e| e.tenant_id == tenant_b));

    // 5. Dynamic tenant-scoped custom DocType isolation via PostgreSQL RLS (0004_custom_doctypes.sql)
    let custom_def: ovf_core::DocType = serde_json::from_value(json!({
        "name": "SupportTicket",
        "label": "Phiếu hỗ trợ",
        "version": 1,
        "naming_series": "TKT-.####",
        "title_field": "subject",
        "fields": [
            {"name": "subject", "label": "Tiêu đề", "field_type": "text", "required": true, "in_list_view": true},
            {"name": "category", "label": "Danh mục", "field_type": "link", "target_doctype": "demo.Category"}
        ]
    }))
    .unwrap();
    service
        .create_custom_doctype(&admin_a, custom_def)
        .await
        .unwrap();
    let tkt = service
        .create(
            &editor_a,
            "custom",
            "SupportTicket",
            json!({"subject": "RLS custom DocType ticket", "category": "ENG"}),
            None,
        )
        .await
        .unwrap();
    assert_eq!(tkt.doc_no.as_deref(), Some("TKT-0001"));
    assert!(service
        .list_custom_doctypes(&admin_b)
        .await
        .unwrap()
        .is_empty());
    assert!(matches!(
        service
            .list(
                &admin_b,
                "custom",
                "SupportTicket",
                ovf_engine::ListQuery::bounded(None, None, None)
            )
            .await,
        Err(EngineError::DocTypeNotFound { .. })
    ));

    // 6. Attachments & Webhooks + Outbox FOR UPDATE SKIP LOCKED dispatch under RLS (0005)
    let mock_sender = Arc::new(ovf_engine::MockWebhookSender::new());
    let service_with_mock = DocumentService::new(
        build_test_registry(),
        Arc::new(CedarAuthorizer::new().unwrap()),
        Arc::new(
            PgDocumentStore::connect(&db_url)
                .await
                .expect("reconnect for dispatch test"),
        ),
    )
    .with_webhook_sender(mock_sender.clone());

    let att = service_with_mock
        .upload_attachment(
            &editor_a,
            "demo",
            "ApprovalRequest",
            req.id,
            "quote.pdf",
            Some("application/pdf"),
            b"%PDF-1.4 sample".to_vec(),
        )
        .await
        .unwrap();
    assert_eq!(att.filename, "quote.pdf");
    // Tenant B blocked from reading Tenant A's attachment via PostgreSQL RLS
    assert!(matches!(
        service_with_mock
            .download_attachment(&admin_b, att.id)
            .await,
        Err(EngineError::NotFound)
    ));

    service_with_mock
        .create_webhook(
            &admin_a,
            ovf_engine::CreateWebhookInput {
                name: "CI Webhook".into(),
                target_url: "https://hooks.example.com/ci".into(),
                event_types: vec!["*".into()],
                signing_secret: "ci-postgres-webhook-secret-123456".into(),
            },
        )
        .await
        .unwrap();
    assert!(service_with_mock
        .list_webhooks(&admin_b)
        .await
        .unwrap()
        .is_empty());

    let summary = service_with_mock
        .dispatch_outbox(&admin_a, Some(50))
        .await
        .unwrap();
    assert!(summary.events_claimed >= 4);
    assert_eq!(summary.deliveries_succeeded, summary.events_claimed);
    assert_eq!(summary.deliveries_failed, 0);
    assert!(service_with_mock
        .list_outbox_deliveries(&admin_b, Some(50))
        .await
        .unwrap()
        .is_empty());

    // 7. Schema versioning, safe delete guard & field-level permissions under RLS (0006)
    let mut updated_ticket: ovf_core::DocType = serde_json::from_value(json!({
        "name": "SupportTicket",
        "label": "Phiếu hỗ trợ v2",
        "version": 1,
        "naming_series": "TKT-.####",
        "title_field": "subject",
        "fields": [
            {"name": "subject", "label": "Tiêu đề", "field_type": "text", "required": true, "in_list_view": true},
            {"name": "category", "label": "Danh mục", "field_type": "link", "target_doctype": "demo.Category"},
            {"name": "internal_note", "label": "Ghi chú nội bộ", "field_type": "text"}
        ]
    }))
    .unwrap();
    let v2 = service_with_mock
        .update_custom_doctype(
            &admin_a,
            "SupportTicket",
            updated_ticket.clone(),
            Some("Add internal_note".into()),
        )
        .await
        .unwrap();
    assert_eq!(v2.metadata.version, 2);
    assert_eq!(
        service_with_mock
            .list_custom_doctype_history(&admin_a, "SupportTicket")
            .await
            .unwrap()
            .len(),
        2
    );
    assert!(service_with_mock
        .list_custom_doctype_history(&admin_b, "SupportTicket")
        .await
        .unwrap()
        .is_empty());
    assert!(matches!(
        service_with_mock
            .delete_custom_doctype(&admin_a, "SupportTicket", 2)
            .await,
        Err(EngineError::Conflict(_))
    ));

    // Upsert permission hiding `internal_note` from viewer in tenant A (isolated from tenant B)
    let viewer_a = Principal::from_verified(tenant_a, "viewer_a".into(), [Role::Viewer]).unwrap();
    service_with_mock
        .upsert_permission(
            &admin_a,
            ovf_engine::UpsertPermissionInput {
                app: "custom".into(),
                doctype: "SupportTicket".into(),
                role: "viewer".into(),
                allow_read: true,
                allow_create: false,
                allow_update: false,
                allow_submit: false,
                allow_cancel: false,
                hidden_fields: vec!["internal_note".into()],
                readonly_fields: vec![],
                owner_only: false,
                operation_permissions: None,
            },
        )
        .await
        .unwrap();
    assert!(service_with_mock
        .list_permissions(&admin_b)
        .await
        .unwrap()
        .is_empty());

    updated_ticket.name = "UnusedSchema".into();
    service_with_mock
        .create_custom_doctype(&admin_a, updated_ticket)
        .await
        .unwrap();
    service_with_mock
        .delete_custom_doctype(&admin_a, "UnusedSchema", 1)
        .await
        .unwrap();
    // Verify viewer_a can still read SupportTicket with field-level policy active
    let _ = service_with_mock
        .read(&viewer_a, "custom", "SupportTicket", tkt.id)
        .await
        .unwrap();

    // 8. P1-07: Recreating a deleted custom DocType increments version cleanly without history PK collision
    let recreated = service_with_mock
        .create_custom_doctype(
            &admin_a,
            serde_json::from_value(json!({
                "name": "UnusedSchema",
                "label": "Recreated Unused Schema",
                "version": 1,
                "fields": [{"name": "note", "label": "Note", "field_type": "text", "required": true}]
            }))
            .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(recreated.metadata.version, 2);
    assert_eq!(
        service_with_mock
            .list_custom_doctype_history(&admin_a, "UnusedSchema")
            .await
            .unwrap()
            .len(),
        2
    );

    // 9. P1-01: Restart-safe tenant discovery via ovf.tenant_index
    let discovered = service_with_mock.discover_all_tenants().await;
    assert!(discovered.contains(&tenant_a));
    assert!(discovered.contains(&tenant_b));

    // 10. P1-05: Database-level audit immutability trigger blocks UPDATE and DELETE on ovf.document_audit
    let mut tx = pg_store.pool().begin().await.unwrap();
    sqlx::query("SELECT set_config('app.tenant_id', $1, true)")
        .bind(tenant_a.to_string())
        .execute(&mut *tx)
        .await
        .unwrap();
    let update_err = sqlx::query(
        "UPDATE ovf.document_audit SET action = 'tampered' WHERE tenant_id = $1 AND document_id = $2",
    )
    .bind(tenant_a)
    .bind(cat_a.id)
    .execute(&mut *tx)
    .await;
    assert!(
        update_err.is_err(),
        "audit UPDATE must be blocked by DB trigger"
    );
    tx.rollback().await.unwrap();

    let mut tx2 = pg_store.pool().begin().await.unwrap();
    sqlx::query("SELECT set_config('app.tenant_id', $1, true)")
        .bind(tenant_a.to_string())
        .execute(&mut *tx2)
        .await
        .unwrap();
    let delete_err =
        sqlx::query("DELETE FROM ovf.document_audit WHERE tenant_id = $1 AND document_id = $2")
            .bind(tenant_a)
            .bind(cat_a.id)
            .execute(&mut *tx2)
            .await;
    assert!(
        delete_err.is_err(),
        "audit DELETE must be blocked by DB trigger"
    );
    tx2.rollback().await.unwrap();

    // 11. v1.1.0 Platform tables (0008_platform_v11.sql) RLS isolation: saved_report, notification, background_job
    let saved_rep = service_with_mock
        .upsert_saved_report(
            &admin_a,
            ovf_engine::UpsertSavedReportInput {
                name: "cat_count".into(),
                label: "Categories Count".into(),
                app: "demo".into(),
                doctype: "Category".into(),
                columns: vec!["category_code".into(), "category_name".into()],
                group_by: None,
                aggregate_field: None,
                aggregate_op: None,
                status_filter: None,
                chart_type: "table".into(),
                query_options: serde_json::json!({}),
            },
        )
        .await
        .unwrap();
    assert_eq!(saved_rep.name, "cat_count");
    assert!(service_with_mock
        .list_saved_reports(&admin_b)
        .await
        .unwrap()
        .is_empty());

    service_with_mock
        .create_notification(
            &admin_a,
            ovf_engine::CreateNotificationInput {
                recipient_user_id: "admin_a".into(),
                title: "Welcome v1.1".into(),
                body: "Tenant A notification".into(),
                severity: "info".into(),
                app: None,
                doctype: None,
                document_id: None,
            },
        )
        .await
        .unwrap();
    assert!(!service_with_mock
        .list_notifications(&admin_a, true, Some(10))
        .await
        .unwrap()
        .is_empty());
    assert!(service_with_mock
        .list_notifications(&admin_b, false, Some(10))
        .await
        .unwrap()
        .is_empty());

    service_with_mock
        .enqueue_job(
            &admin_a,
            ovf_engine::EnqueueJobInput {
                job_type: "report.snapshot".into(),
                payload: json!({"app": "demo", "doctype": "Category"}),
                max_attempts: 3,
            },
        )
        .await
        .unwrap();
    let job_sum = service_with_mock
        .run_pending_jobs(&admin_a, Some(10))
        .await
        .unwrap();
    assert_eq!(job_sum.jobs_completed, 1);
    assert!(service_with_mock
        .list_jobs(&admin_b, Some(10))
        .await
        .unwrap()
        .is_empty());

    // 12. v1.2.0 Platform admin tables (0009_platform_v12.sql) RLS isolation: tenant_user, installed_app, backup_snapshot
    service_with_mock
        .upsert_tenant_user(
            &admin_a,
            ovf_engine::UpsertTenantUserInput {
                user_id: "u_a".into(),
                display_name: "User A".into(),
                email: Some("ua@example.com".into()),
                roles: vec!["editor".into()],
                status: "active".into(),
                user_type: "system".into(),
            },
        )
        .await
        .unwrap();
    // Enqueuing the report above persists its authoritative creator. The
    // explicit user and that creator must both be tenant A records; tenant B
    // remains empty below, preserving the RLS isolation assertion.
    let users_a: std::collections::BTreeSet<_> = service_with_mock
        .list_tenant_users(&admin_a)
        .await
        .unwrap()
        .into_iter()
        .map(|user| user.user_id)
        .collect();
    assert_eq!(
        users_a,
        std::collections::BTreeSet::from([admin_a.user_id().to_owned(), "u_a".to_owned(),])
    );
    assert!(service_with_mock
        .list_tenant_users(&admin_b)
        .await
        .unwrap()
        .is_empty());

    service_with_mock
        .install_or_upgrade_app(
            &admin_a,
            ovf_engine::InstallAppInput {
                app_id: "demo".into(),
                enabled: Some(true),
                settings: json!({"tier": "enterprise"}),
            },
        )
        .await
        .unwrap();
    assert!(service_with_mock.list_app_catalog(&admin_a).await.unwrap()[0].installed);
    assert!(!service_with_mock.list_app_catalog(&admin_b).await.unwrap()[0].installed);

    let snap_a = service_with_mock
        .create_backup_snapshot(
            &admin_a,
            ovf_engine::CreateBackupInput {
                label: Some("RLS Snapshot A".into()),
            },
        )
        .await
        .unwrap();
    assert!(service_with_mock
        .list_backup_snapshots(&admin_b, Some(10))
        .await
        .unwrap()
        .is_empty());
    assert!(matches!(
        service_with_mock
            .read_backup_snapshot(&admin_b, snap_a.id)
            .await,
        Err(EngineError::NotFound)
    ));
    let restore_a = service_with_mock
        .restore_backup_snapshot(&admin_a, snap_a.id)
        .await
        .unwrap();
    assert!(restore_a.checksum_verified);
}

#[tokio::test]
#[ignore = "requires live PostgreSQL DATABASE_URL with a NOBYPASSRLS role"]
async fn live_postgres_platform_authority_leases_schedules_and_complete_snapshot() {
    use chrono::{Duration, Utc};
    use ovf_engine::platform::{ActivityInput, JobScheduleInput, RoleProfileInput};
    use ovf_engine::{DocumentStore, EnqueueJobInput, UpsertTenantUserInput};
    let db_url = env::var("DATABASE_URL").unwrap();
    let store = Arc::new(PgDocumentStore::connect(&db_url).await.unwrap());
    store.migrate().await.unwrap();
    let service = DocumentService::new(
        build_test_registry(),
        Arc::new(CedarAuthorizer::new().unwrap()),
        store.clone(),
    );
    let tenant = Uuid::new_v4();
    let admin = Principal::from_verified(tenant, "root".into(), [Role::Admin]).unwrap();
    service
        .upsert_role_profile(
            &admin,
            RoleProfileInput {
                name: "business_reader".into(),
                label: "Business reader".into(),
                capability_roles: vec!["viewer".into()],
                enabled: true,
                expected_revision: None,
            },
        )
        .await
        .unwrap();
    service
        .upsert_tenant_user(
            &admin,
            UpsertTenantUserInput {
                user_id: "alice".into(),
                display_name: "Alice".into(),
                email: None,
                roles: vec!["business_reader".into()],
                status: "active".into(),
                user_type: "system".into(),
            },
        )
        .await
        .unwrap();
    let stale = Principal::from_verified(tenant, "alice".into(), [Role::Admin]).unwrap();
    let resolved = service.resolve_principal(stale.clone()).await.unwrap();
    assert_eq!(resolved.capability_role_names(), vec!["viewer"]);
    assert!(resolved.role_names().contains(&"business_reader"));
    let doc = service
        .create(
            &admin,
            "demo",
            "Category",
            json!({"category_code":"PGRECOVERY","category_name":"QA","active":true}),
            None,
        )
        .await
        .unwrap();
    service
        .add_document_activity(
            &admin,
            "demo",
            "Category",
            doc.id,
            ActivityInput {
                kind: "assignment".into(),
                body: "Inspect".into(),
                assignee_user_id: Some("alice".into()),
            },
        )
        .await
        .unwrap();
    assert_eq!(
        service
            .list_notifications(&resolved, false, Some(10))
            .await
            .unwrap()
            .len(),
        1
    );
    let inbox = service.list_work_inbox(&resolved).await.unwrap();
    assert_eq!(inbox.len(), 1);
    assert_eq!(inbox[0].document_id, doc.id);
    let sent = service.list_work_queue(&admin, true).await.unwrap();
    assert_eq!(sent[0].assignee_name.as_deref(), Some("Alice"));
    assert_eq!(sent.len(), 1);
    assert_eq!(sent[0].activity.document_id, doc.id);
    assert_eq!(sent[0].status, DocumentState::Draft);
    assert!(service
        .list_work_queue(&resolved, true)
        .await
        .unwrap()
        .is_empty());
    let viewer_history = service
        .document_timeline(&resolved, "demo", "Category", doc.id)
        .await
        .unwrap();
    assert_eq!(viewer_history.len(), 1);
    assert_eq!(viewer_history[0].kind, "assignment");
    let admin_history = service
        .document_timeline(&admin, "demo", "Category", doc.id)
        .await
        .unwrap();
    assert_eq!(admin_history.len(), 2);
    assert_eq!(admin_history[0].kind, "assignment");
    assert_eq!(admin_history[1].kind, "audit:create");
    assert!(admin_history[1].body.is_none());
    assert!(service.list_work_inbox(&admin).await.unwrap().is_empty());
    let outsider = Principal::from_verified(Uuid::new_v4(), "alice".into(), [Role::Admin]).unwrap();
    let other_sender =
        Principal::from_verified(Uuid::new_v4(), admin.user_id().into(), [Role::Admin]).unwrap();
    assert!(service
        .list_work_queue(&other_sender, true)
        .await
        .unwrap()
        .is_empty());
    assert!(service.list_work_inbox(&outsider).await.unwrap().is_empty());
    service
        .upsert_permission(
            &admin,
            ovf_engine::UpsertPermissionInput {
                app: "demo".into(),
                doctype: "Category".into(),
                role: "business_reader".into(),
                allow_read: true,
                allow_create: false,
                allow_update: false,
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
    assert!(service.list_work_inbox(&resolved).await.unwrap().is_empty());
    service.delete_tenant_user(&admin, "alice").await.unwrap();
    assert!(matches!(
        service.resolve_principal(stale).await,
        Err(EngineError::Denied)
    ));

    service
        .upsert_schedule(
            &admin,
            JobScheduleInput {
                id: None,
                name: "QA reconcile".into(),
                job_type: "blobs.reconcile".into(),
                payload: json!({}),
                interval_seconds: 60,
                enabled: true,
                next_run_at: Some(Utc::now() - Duration::seconds(1)),
                expected_revision: None,
            },
        )
        .await
        .unwrap();
    let (a, b) = tokio::join!(
        service.enqueue_due_schedules(&admin),
        service.enqueue_due_schedules(&admin)
    );
    assert_eq!(a.unwrap() + b.unwrap(), 1);
    assert_eq!(service.list_schedules(&admin).await.unwrap()[0].revision, 2);

    let failed = service
        .enqueue_job(
            &admin,
            EnqueueJobInput {
                job_type: "report.snapshot".into(),
                payload: json!({}),
                max_attempts: 1,
            },
        )
        .await
        .unwrap();
    let summary = service.run_pending_jobs(&admin, Some(10)).await.unwrap();
    assert_eq!(
        (
            summary.jobs_claimed,
            summary.jobs_completed,
            summary.jobs_failed
        ),
        (2, 1, 1)
    );
    assert_eq!(
        store
            .list_jobs(tenant, 10)
            .await
            .unwrap()
            .iter()
            .find(|j| j.id == failed.id)
            .unwrap()
            .status,
        "failed"
    );
    let retry = store
        .enqueue_job(
            tenant,
            EnqueueJobInput {
                job_type: "blobs.reconcile".into(),
                payload: json!({}),
                max_attempts: 3,
            },
            "root",
        )
        .await
        .unwrap();
    let first = store.claim_queued_jobs(tenant, 1).await.unwrap().remove(0);
    let pool = sqlx::PgPool::connect(&db_url).await.unwrap();
    let mut tx = pool.begin().await.unwrap();
    sqlx::query("SELECT set_config('app.tenant_id',$1,true)")
        .bind(tenant.to_string())
        .execute(&mut *tx)
        .await
        .unwrap();
    sqlx::query("UPDATE ovf.background_job SET lease_until=now()-interval '1 second' WHERE tenant_id=$1 AND id=$2").bind(tenant).bind(retry.id).execute(&mut *tx).await.unwrap();
    tx.commit().await.unwrap();
    let second = store.claim_queued_jobs(tenant, 1).await.unwrap().remove(0);
    assert_eq!(second.attempt_count, 2);
    assert_ne!(first.lease_token, second.lease_token);
    assert!(matches!(
        store
            .finish_job(
                tenant,
                retry.id,
                first.lease_token.unwrap(),
                Some(json!({})),
                None
            )
            .await,
        Err(EngineError::Conflict(_))
    ));
    store
        .finish_job(
            tenant,
            retry.id,
            second.lease_token.unwrap(),
            Some(json!({"ok":true})),
            None,
        )
        .await
        .unwrap();
    let attachment = service
        .upload_attachment(
            &admin,
            "demo",
            "Category",
            doc.id,
            "qa.txt",
            Some("text/plain"),
            b"QA recovery bytes".to_vec(),
        )
        .await
        .unwrap();
    let snapshot = service
        .create_backup_snapshot(
            &admin,
            ovf_engine::CreateBackupInput {
                label: Some("SQL complete".into()),
            },
        )
        .await
        .unwrap();
    let payload = service
        .read_backup_snapshot(&admin, snapshot.id)
        .await
        .unwrap();
    assert_eq!(
        payload.payload["tables"]["document"]
            .as_array()
            .unwrap()
            .len(),
        1
    );
    assert_eq!(payload.payload["blobs"].as_array().unwrap().len(), 1);
    let restored = service
        .restore_backup_snapshot(&admin, snapshot.id)
        .await
        .unwrap();
    assert_eq!(
        (
            restored.documents_restored,
            restored.audits_restored,
            restored.attachments_restored
        ),
        (1, 1, 1)
    );
    assert_eq!(
        service
            .download_attachment(&admin, attachment.id)
            .await
            .unwrap()
            .1,
        b"QA recovery bytes"
    );
    service
        .update(
            &admin,
            "demo",
            "Category",
            doc.id,
            1,
            json!({"category_code":"PGRECOVERY","category_name":"Newer","active":true}),
        )
        .await
        .unwrap();
    assert!(matches!(
        service.restore_backup_snapshot(&admin, snapshot.id).await,
        Err(EngineError::Conflict(_))
    ));

    let other = Principal::from_verified(Uuid::new_v4(), "root".into(), [Role::Admin]).unwrap();
    assert!(service.list_role_profiles(&other).await.unwrap().is_empty());
    assert!(service.list_schedules(&other).await.unwrap().is_empty());
    assert!(service
        .list_document_activity(&other, "demo", "Category", doc.id)
        .await
        .is_err());
    let mut tx = pool.begin().await.unwrap();
    sqlx::query("SELECT set_config('app.tenant_id',$1,true)")
        .bind(tenant.to_string())
        .execute(&mut *tx)
        .await
        .unwrap();
    assert!(sqlx::query(
        "DELETE FROM ovf.platform_record WHERE tenant_id=$1 AND kind='security_audit'"
    )
    .bind(tenant)
    .execute(&mut *tx)
    .await
    .is_err());
    tx.rollback().await.unwrap();
}

async fn set_tenant(tx: &mut sqlx::PgConnection, tenant: Uuid) {
    sqlx::query("SELECT set_config('app.tenant_id', $1, true)")
        .bind(tenant.to_string())
        .execute(tx)
        .await
        .unwrap();
}

#[tokio::test]
#[ignore = "requires live PostgreSQL DATABASE_URL with a NOBYPASSRLS role"]
async fn live_postgres_every_ovf_table_forces_rls_and_tenant_index_writes_are_scoped() {
    let store = PgDocumentStore::connect(&env::var("DATABASE_URL").unwrap())
        .await
        .unwrap();
    store.migrate().await.unwrap();
    let open: Vec<String> = sqlx::query_scalar(
        "SELECT c.relname::text FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
         WHERE n.nspname = 'ovf' AND c.relkind IN ('r', 'p')
           AND NOT (c.relrowsecurity AND c.relforcerowsecurity) ORDER BY 1",
    )
    .fetch_all(store.pool())
    .await
    .unwrap();
    assert!(open.is_empty(), "ovf tables without ENABLE and FORCE RLS: {open:?}");
    assert!(
        store.ready_for_writes().await,
        "a writable primary with the application role must report ready"
    );

    let (a, b) = (Uuid::new_v4(), Uuid::new_v4());
    for tenant in [a, b, a] {
        store.record_tenant(tenant).await.unwrap();
    }
    let mut tx = store.pool().begin().await.unwrap();
    set_tenant(&mut tx, a).await;
    for (sql, target) in [
        ("UPDATE ovf.tenant_index SET last_seen_at = now() WHERE tenant_id = $1", b),
        ("DELETE FROM ovf.tenant_index WHERE tenant_id = $1", a),
    ] {
        let changed = sqlx::query(sql)
            .bind(target)
            .execute(&mut *tx)
            .await
            .unwrap()
            .rows_affected();
        assert_eq!(changed, 0, "{sql}");
    }
    tx.rollback().await.unwrap();
    for scope in [Some(a), None] {
        let mut tx = store.pool().begin().await.unwrap();
        if let Some(tenant) = scope {
            set_tenant(&mut tx, tenant).await;
        }
        let insert = sqlx::query("INSERT INTO ovf.tenant_index (tenant_id) VALUES ($1)")
            .bind(Uuid::new_v4())
            .execute(&mut *tx)
            .await;
        assert!(insert.is_err(), "tenant_index accepted a write for another tenant ({scope:?})");
    }
    let discovered = store.list_indexed_tenants().await.unwrap();
    assert!(discovered.contains(&a) && discovered.contains(&b));
}

#[tokio::test]
#[ignore = "requires OVF_TEST_ADMIN_DATABASE_URL for a PostgreSQL superuser"]
async fn live_postgres_connect_rejects_superuser_and_bypassrls_roles() {
    let admin_url = env::var("OVF_TEST_ADMIN_DATABASE_URL")
        .expect("OVF_TEST_ADMIN_DATABASE_URL must name a superuser of the test database");
    assert!(
        matches!(PgDocumentStore::connect(&admin_url).await, Err(EngineError::Internal(_))),
        "a superuser connection was accepted"
    );
    let admin = sqlx::PgPool::connect(&admin_url).await.unwrap();
    let role = format!("ovf_bypass_{}", Uuid::new_v4().simple());
    let password = Uuid::new_v4().simple().to_string();
    sqlx::query(&format!(
        "CREATE ROLE {role} LOGIN NOSUPERUSER BYPASSRLS PASSWORD '{password}'"
    ))
    .execute(&admin)
    .await
    .unwrap();
    let mut url = url::Url::parse(&admin_url).unwrap();
    url.set_username(&role).unwrap();
    url.set_password(Some(&password)).unwrap();
    let result = PgDocumentStore::connect(url.as_str()).await;
    let _ = sqlx::query(&format!("DROP ROLE {role}")).execute(&admin).await;
    assert!(
        matches!(result, Err(EngineError::Internal(_))),
        "a BYPASSRLS connection was accepted"
    );
}

#[tokio::test]
#[ignore = "requires live PostgreSQL DATABASE_URL with a NOBYPASSRLS role"]
async fn live_postgres_blob_guard_serializes_across_store_instances_and_releases_on_drop() {
    use ovf_engine::DocumentStore;
    let url = env::var("DATABASE_URL").unwrap();
    let first = PgDocumentStore::connect(&url).await.unwrap();
    let second = PgDocumentStore::connect(&url).await.unwrap();
    let tenant = Uuid::new_v4();
    let guard = first.lock_blob_operations(tenant).await.unwrap();
    assert!(matches!(
        second.lock_blob_operations(tenant).await,
        Err(EngineError::Conflict(_))
    ));
    let other = second.lock_blob_operations(Uuid::new_v4()).await.unwrap();
    drop(other);
    drop(guard);
    tokio::time::timeout(std::time::Duration::from_secs(10), async {
        loop {
            match second.lock_blob_operations(tenant).await {
                Ok(guard) => {
                    drop(guard);
                    break;
                }
                Err(EngineError::Conflict(_)) => {
                    tokio::time::sleep(std::time::Duration::from_millis(10)).await
                }
                Err(error) => panic!("unexpected blob lock error: {error}"),
            }
        }
    })
    .await
    .unwrap();
}

#[tokio::test]
#[ignore = "requires live PostgreSQL DATABASE_URL with a NOBYPASSRLS role"]
async fn live_postgres_custom_doctype_history_is_immutable() {
    let store = PgDocumentStore::connect(&env::var("DATABASE_URL").expect("DATABASE_URL"))
        .await
        .unwrap();
    store.migrate().await.unwrap();
    let store = Arc::new(store);
    let service = DocumentService::new(
        build_test_registry(),
        Arc::new(CedarAuthorizer::new().unwrap()),
        store.clone(),
    );
    let tenant = Uuid::new_v4();
    let admin = Principal::from_verified(tenant, "schema-admin".into(), [Role::Admin]).unwrap();
    let schema = serde_json::from_value(json!({
        "name": "HistoryProbe", "label": "History probe", "version": 1,
        "fields": [{"name": "title", "label": "Title", "field_type": "text"}]
    }))
    .unwrap();
    let mut changed = service
        .create_custom_doctype(&admin, schema)
        .await
        .unwrap()
        .metadata;
    changed.label = "History probe v2".into();
    service
        .update_custom_doctype(&admin, "HistoryProbe", changed, None)
        .await
        .unwrap();
    // SPEC 022 FR-002: snapshots cannot be rewritten or removed, even by the application role.
    for statement in [
        "UPDATE ovf.custom_doctype_history SET change_note = 'tampered' WHERE tenant_id = $1",
        "DELETE FROM ovf.custom_doctype_history WHERE tenant_id = $1",
    ] {
        let mut tx = store.pool().begin().await.unwrap();
        sqlx::query("SELECT set_config('app.tenant_id', $1, true)")
            .bind(tenant.to_string())
            .execute(&mut *tx)
            .await
            .unwrap();
        let result = sqlx::query(statement).bind(tenant).execute(&mut *tx).await;
        assert!(result.is_err(), "{statement} must be blocked by the trigger");
        tx.rollback().await.unwrap();
    }
    service
        .delete_custom_doctype(&admin, "HistoryProbe", 2)
        .await
        .unwrap();
    let history = service
        .list_custom_doctype_history(&admin, "HistoryProbe")
        .await
        .unwrap();
    assert_eq!(history.len(), 2);
    assert!(history
        .iter()
        .all(|entry| entry.change_note.as_deref() != Some("tampered")));
}
