use ovf_core::{AppManifest, AppRegistry, DocumentState};
use ovf_engine::store::CreateDocumentParams;
use ovf_engine::{
    CedarAuthorizer, DeriveDocumentInput, DocumentQuery, DocumentService, DocumentStore,
    EngineError, FilterOp, ImportInput, MemoryDocumentStore, PgDocumentStore, Principal,
    QueryFilter, ReportAggregate, ReportQuery, Role, SortDirection, UpsertPermissionInput,
    UpsertSavedReportInput,
};
use serde_json::{json, Value};
use std::{collections::BTreeMap, sync::Arc};
use uuid::Uuid;

fn registry() -> Arc<AppRegistry> {
    let manifest: AppManifest = serde_json::from_value(json!({
        "id": "data_test", "label": "Data test", "version": 1, "dependencies": [],
        "doctypes": [{
            "name": "Entry", "label": "Entry", "version": 1, "is_submittable": true, "title_field":"label",
            "fields": [
                {"name":"code","label":"Code","field_type":"text","required":true,"unique":true},
                {"name":"label","label":"Label","field_type":"text","required":true},
                {"name":"amount","label":"Amount","field_type":"decimal","required":true,"scale":2},
                {"name":"rank","label":"Rank","field_type":"integer"},
                {"name":"flag","label":"Flag","field_type":"boolean","default":true},
                {"name":"private_note","label":"Private","field_type":"text"},
                {"name":"status","label":"Business status","field_type":"text","default":"open"}
            ]
        }]
    }))
    .unwrap();
    let mut registry = AppRegistry::default();
    registry.register(manifest).unwrap();
    Arc::new(registry)
}

fn service(store: Arc<dyn DocumentStore>) -> DocumentService {
    DocumentService::new(registry(), Arc::new(CedarAuthorizer::new().unwrap()), store)
}

fn actor(tenant: Uuid, id: &str, role: Role) -> Principal {
    Principal::from_verified(tenant, id.into(), [role]).unwrap()
}

fn row(code: &str) -> Value {
    json!({"code":code,"label":"Entry","amount":"0.10","rank":1,"flag":true,"private_note":"HIDDENONLY"})
}

fn filter(field: &str, op: FilterOp, value: Value) -> QueryFilter {
    QueryFilter {
        field: field.into(),
        op,
        value,
    }
}

async fn verify_large_reports_and_queries(store: Arc<dyn DocumentStore>) {
    let service = service(store.clone());
    let tenant = Uuid::new_v4();
    let admin = actor(tenant, "admin", Role::Admin);
    let alice = actor(tenant, "alice", Role::Viewer);
    let mut alice_id = Uuid::nil();
    let mut bob_id = Uuid::nil();
    for index in 0..1205 {
        let record = store.create(CreateDocumentParams {
            marketplace_pin: None,
            source: None, tenant_id: tenant, app: "data_test".into(), doctype: "Entry".into(), doctype_version: 1,
            naming_series: None, initial_workflow_state: None,
            unique_values: vec![("code".into(), format!("ROW-{index}"))],
            data: json!({"code":format!("ROW-{index}"),"label":if index == 1000 { "100% literal" } else { "Entry" },
                "amount":"0.10","rank":index,"flag":index % 2 == 0,"private_note":"HIDDENONLY","status":"open"}),
            actor_id: if index % 2 == 0 { "alice" } else { "bob" }.into(), idempotency_key: None,
        }).await.unwrap();
        if index == 0 {
            alice_id = record.id;
        }
        if index == 1 {
            bob_id = record.id;
        }
    }
    service
        .create(
            &actor(Uuid::new_v4(), "other", Role::Admin),
            "data_test",
            "Entry",
            row("OTHER"),
            None,
        )
        .await
        .unwrap();

    let page = service
        .query_documents(
            &admin,
            "data_test",
            "Entry",
            DocumentQuery {
                sort_by: Some("rank".into()),
                sort_dir: Some(SortDirection::Asc),
                limit: Some(100),
                offset: Some(1000),
                ..DocumentQuery::default()
            },
        )
        .await
        .unwrap();
    assert_eq!(page.total, 1205);
    assert_eq!(page.items.len(), 100);
    assert_eq!(page.items[0].data["rank"], 1000);
    assert_eq!(page.items[99].data["rank"], 1099);
    let empty = service
        .query_documents(
            &admin,
            "data_test",
            "Entry",
            DocumentQuery {
                offset: Some(2000),
                ..DocumentQuery::default()
            },
        )
        .await
        .unwrap();
    assert_eq!(empty.total, 1205);
    assert!(empty.items.is_empty());
    let numeric = service
        .query_documents(
            &admin,
            "data_test",
            "Entry",
            DocumentQuery {
                filters: vec![
                    filter("rank", FilterOp::Gte, json!("1200")),
                    filter("amount", FilterOp::Eq, json!("0.1")),
                ],
                sort_by: Some("rank".into()),
                sort_dir: Some(SortDirection::Asc),
                ..DocumentQuery::default()
            },
        )
        .await
        .unwrap();
    assert_eq!(numeric.total, 5);
    assert_eq!(numeric.items[0].data["rank"], 1200);
    let literal = service
        .query_documents(
            &admin,
            "data_test",
            "Entry",
            DocumentQuery {
                q: Some("%".into()),
                ..DocumentQuery::default()
            },
        )
        .await
        .unwrap();
    assert_eq!(literal.total, 1);
    let business_status = service
        .query_documents(
            &admin,
            "data_test",
            "Entry",
            DocumentQuery {
                filters: vec![filter("data.status", FilterOp::Eq, json!("open"))],
                ..DocumentQuery::default()
            },
        )
        .await
        .unwrap();
    assert_eq!(business_status.total, 1205);

    let query = ReportQuery {
        app: "data_test".into(),
        doctype: "Entry".into(),
        group_by: Some("flag".into()),
        limit: Some(1),
        aggregates: vec![
            ReportAggregate {
                field: Some("amount".into()),
                op: "sum".into(),
                alias: Some("dollars".into()),
            },
            ReportAggregate {
                field: Some("amount".into()),
                op: "avg".into(),
                alias: Some("mean".into()),
            },
            ReportAggregate {
                field: Some("rank".into()),
                op: "max".into(),
                alias: None,
            },
        ],
        ..ReportQuery::default()
    };
    let report = service.run_report(&admin, query).await.unwrap();
    assert_eq!(report.total_records, 1205);
    assert_eq!(report.total_rows, 2);
    assert!(report.has_more && report.aggregates_complete);
    assert_eq!(report.rows.len(), 1);
    assert_eq!(report.rows[0]["flag"], false);
    assert_eq!(report.rows[0]["count"], 602);
    assert_eq!(report.rows[0]["dollars"], "60.2");
    assert_eq!(report.rows[0]["mean"], "0.1");
    assert_eq!(report.rows[0]["max_rank"], "1203");
    let total = service
        .run_report(
            &admin,
            ReportQuery {
                app: "data_test".into(),
                doctype: "Entry".into(),
                aggregates: vec![ReportAggregate {
                    field: Some("amount".into()),
                    op: "sum".into(),
                    alias: None,
                }],
                ..ReportQuery::default()
            },
        )
        .await
        .unwrap();
    assert_eq!(total.rows[0]["sum_amount"], "120.5");

    let csv = service
        .export_report_csv(
            &admin,
            ReportQuery {
                app: "data_test".into(),
                doctype: "Entry".into(),
                columns: vec!["code".into(), "amount".into()],
                limit: Some(1),
                offset: Some(1200),
                ..ReportQuery::default()
            },
        )
        .await
        .unwrap();
    assert_eq!(csv.lines().count(), 1206);
    assert!(csv.contains("ROW-0,0.10") && csv.contains("ROW-1204,0.10"));

    service
        .upsert_permission(
            &admin,
            UpsertPermissionInput {
                app: "data_test".into(),
                doctype: "Entry".into(),
                role: "viewer".into(),
                allow_read: true,
                allow_create: false,
                allow_update: false,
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
    let owned = service
        .query_documents(
            &alice,
            "data_test",
            "Entry",
            DocumentQuery {
                limit: Some(5),
                offset: Some(600),
                ..DocumentQuery::default()
            },
        )
        .await
        .unwrap();
    assert_eq!(owned.total, 603);
    assert_eq!(owned.items.len(), 3);
    assert!(owned
        .items
        .iter()
        .all(|r| r.created_by == "alice" && r.data.get("private_note").is_none()));
    assert!(matches!(
        service.read(&alice, "data_test", "Entry", bob_id).await,
        Err(EngineError::Denied)
    ));
    assert!(service
        .read(&alice, "data_test", "Entry", alice_id)
        .await
        .unwrap()
        .data
        .get("private_note")
        .is_none());
    assert_eq!(
        service
            .query_documents(
                &alice,
                "data_test",
                "Entry",
                DocumentQuery {
                    q: Some("HIDDENONLY".into()),
                    ..DocumentQuery::default()
                }
            )
            .await
            .unwrap()
            .total,
        0
    );
    for query in [
        DocumentQuery {
            sort_by: Some("private_note".into()),
            ..DocumentQuery::default()
        },
        DocumentQuery {
            filters: vec![filter("private_note", FilterOp::Eq, json!("HIDDENONLY"))],
            ..DocumentQuery::default()
        },
        DocumentQuery {
            filters: vec![filter(
                "data.private_note",
                FilterOp::IsNotNull,
                Value::Null,
            )],
            ..DocumentQuery::default()
        },
    ] {
        assert!(matches!(
            service
                .query_documents(&alice, "data_test", "Entry", query)
                .await,
            Err(EngineError::Denied)
        ));
    }
    assert!(matches!(
        service
            .query_documents(
                &admin,
                "data_test",
                "Entry",
                DocumentQuery {
                    sort_by: Some("rank); DROP TABLE ovf.document; --".into()),
                    ..DocumentQuery::default()
                }
            )
            .await,
        Err(EngineError::BadRequest(_))
    ));
    let owned_report = service
        .run_report(
            &alice,
            ReportQuery {
                app: "data_test".into(),
                doctype: "Entry".into(),
                aggregates: vec![ReportAggregate {
                    field: Some("amount".into()),
                    op: "sum".into(),
                    alias: None,
                }],
                ..ReportQuery::default()
            },
        )
        .await
        .unwrap();
    assert_eq!(owned_report.total_records, 603);
    assert_eq!(owned_report.rows[0]["sum_amount"], "60.3");
}

#[tokio::test]
async fn memory_queries_reports_are_complete_typed_and_permission_scoped() {
    verify_large_reports_and_queries(Arc::new(MemoryDocumentStore::new())).await;
}

#[tokio::test]
async fn memory_report_over_byte_cap_fails_without_partial_total() {
    // FR-001: one record larger than MAX_REPORT_BYTES is the smallest fixture over a cap.
    let store = Arc::new(MemoryDocumentStore::new());
    let service = service(store.clone());
    let tenant = Uuid::new_v4();
    let mut data = row("HUGE");
    data["private_note"] = json!("x".repeat(ovf_engine::query::MAX_REPORT_BYTES));
    store
        .create(CreateDocumentParams {
            marketplace_pin: None,
            source: None,
            tenant_id: tenant,
            app: "data_test".into(),
            doctype: "Entry".into(),
            doctype_version: 1,
            naming_series: None,
            initial_workflow_state: None,
            unique_values: vec![("code".into(), "HUGE".into())],
            data,
            actor_id: "admin".into(),
            idempotency_key: None,
        })
        .await
        .unwrap();
    let report = service
        .run_report(
            &actor(tenant, "admin", Role::Admin),
            ReportQuery {
                app: "data_test".into(),
                doctype: "Entry".into(),
                aggregates: vec![ReportAggregate {
                    field: Some("amount".into()),
                    op: "sum".into(),
                    alias: None,
                }],
                ..ReportQuery::default()
            },
        )
        .await;
    let Err(EngineError::BadRequest(message)) = report else {
        panic!("an oversized report returned a result");
    };
    assert!(message.contains("no partial aggregate"), "{message}");
}

#[tokio::test]
#[ignore = "requires a disposable live PostgreSQL DATABASE_URL with NOBYPASSRLS"]
async fn postgres_queries_reports_are_complete_typed_and_permission_scoped() {
    let store = PgDocumentStore::connect(&std::env::var("DATABASE_URL").expect("DATABASE_URL"))
        .await
        .unwrap();
    store.migrate().await.unwrap();
    verify_large_reports_and_queries(Arc::new(store)).await;
}

#[tokio::test]
async fn import_preview_mapping_partial_failures_and_idempotency() {
    let store = Arc::new(MemoryDocumentStore::new());
    let service = service(store.clone());
    let tenant = Uuid::new_v4();
    let admin = actor(tenant, "admin", Role::Admin);
    let input = ImportInput {
        batch_id: Uuid::new_v4(),
        source_utc_offset: None,
        mapping: Some(BTreeMap::from([
            ("Code".into(), "code".into()),
            ("Title".into(), "label".into()),
            ("Amount".into(), "amount".into()),
            ("Rank".into(), "rank".into()),
            ("Active".into(), "flag".into()),
        ])),
        rows: vec![
            json!({"Code":"A","Title":"First","Amount":"1.20","Rank":"10","Active":"true","Ignore":"ignored unknown column"}),
            json!({"Code":"B","Title":"","Amount":"1.20"}),
            json!({"Code":"A","Title":"Duplicate","Amount":"1.20"}),
        ],
    };
    let preview = service
        .preview_import(&admin, "data_test", "Entry", input.clone())
        .await
        .unwrap();
    assert_eq!((preview.valid_rows, preview.failed_rows), (1, 2));
    assert_eq!(preview.rows[0].data.as_ref().unwrap()["rank"], 10);
    assert_eq!(
        service
            .query_documents(&admin, "data_test", "Entry", DocumentQuery::default())
            .await
            .unwrap()
            .total,
        0
    );
    let applied = service
        .apply_import(&admin, "data_test", "Entry", input.clone())
        .await
        .unwrap();
    assert_eq!((applied.applied_rows, applied.failed_rows), (1, 2));
    let replay = service
        .apply_import(&admin, "data_test", "Entry", input.clone())
        .await
        .unwrap();
    assert_eq!(applied.rows[0].document_id, replay.rows[0].document_id);
    let id = applied.rows[0].document_id.unwrap();
    assert_eq!(
        service
            .audit(&admin, "data_test", "Entry", id)
            .await
            .unwrap()
            .len(),
        1
    );
    let mut changed = input.clone();
    changed.rows[0]["Title"] = json!("Changed payload");
    let rejected = service
        .apply_import(&admin, "data_test", "Entry", changed)
        .await
        .unwrap();
    assert_eq!(rejected.rows[0].status, "invalid");
    assert_eq!(rejected.rows[0].errors[0].code, "conflict");
    assert_eq!(
        service
            .query_documents(&admin, "data_test", "Entry", DocumentQuery::default())
            .await
            .unwrap()
            .total,
        1
    );
    let other = actor(Uuid::new_v4(), "admin", Role::Admin);
    assert_eq!(
        service
            .apply_import(&other, "data_test", "Entry", input)
            .await
            .unwrap()
            .applied_rows,
        1
    );
}

#[tokio::test]
async fn create_only_import_returns_outcomes_without_readable_data() {
    let service = service(Arc::new(MemoryDocumentStore::new()));
    let tenant = Uuid::new_v4();
    let admin = actor(tenant, "admin", Role::Admin);
    let submitter = actor(tenant, "submitter", Role::Editor);
    service
        .upsert_permission(
            &admin,
            UpsertPermissionInput {
                app: "data_test".into(),
                doctype: "Entry".into(),
                role: "editor".into(),
                allow_read: false,
                allow_create: true,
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
    service
        .check_import_access(&submitter, "data_test", "Entry")
        .await
        .unwrap();
    let input = ImportInput {
        batch_id: Uuid::new_v4(),
        rows: vec![row("CREATE-ONLY")],
        mapping: None,
        source_utc_offset: None,
    };
    let preview = service
        .preview_import(&submitter, "data_test", "Entry", input.clone())
        .await
        .unwrap();
    assert_eq!(preview.valid_rows, 1);
    assert_eq!(preview.rows[0].data, Some(json!({})));
    let applied = service
        .apply_import(&submitter, "data_test", "Entry", input)
        .await
        .unwrap();
    assert_eq!(applied.applied_rows, 1);
    assert_eq!(applied.rows[0].data, Some(json!({})));
    assert!(matches!(
        service
            .read(
                &submitter,
                "data_test",
                "Entry",
                applied.rows[0].document_id.unwrap()
            )
            .await,
        Err(EngineError::Denied)
    ));
}

#[tokio::test]
async fn copy_amend_preserve_source_and_transactional_audit_provenance() {
    let service = service(Arc::new(MemoryDocumentStore::new()));
    let admin = actor(Uuid::new_v4(), "admin", Role::Admin);
    let original = service
        .create(&admin, "data_test", "Entry", row("ORIGINAL"), None)
        .await
        .unwrap();
    assert!(matches!(
        service
            .amend_document(
                &admin,
                "data_test",
                "Entry",
                original.id,
                DeriveDocumentInput::default(),
                None
            )
            .await,
        Err(EngineError::Conflict(_))
    ));
    let copy = service
        .copy_document(
            &admin,
            "data_test",
            "Entry",
            original.id,
            DeriveDocumentInput {
                data: serde_json::from_value(json!({"code":"COPY"})).unwrap(),
                expected_source_version: Some(1),
            },
            Some("copy-key".into()),
        )
        .await
        .unwrap();
    assert_ne!(copy.id, original.id);
    assert_eq!(copy.status, DocumentState::Draft);
    let copy_audit = service
        .audit(&admin, "data_test", "Entry", copy.id)
        .await
        .unwrap();
    let provenance: Value = serde_json::from_str(copy_audit[0].comment.as_ref().unwrap()).unwrap();
    assert_eq!(provenance["source_document_id"], original.id.to_string());
    assert_eq!(provenance["operation"], "copy");
    let submitted = service
        .submit(&admin, "data_test", "Entry", original.id, 1)
        .await
        .unwrap();
    let cancelled = service
        .cancel(&admin, "data_test", "Entry", original.id, submitted.version)
        .await
        .unwrap();
    let amended = service
        .amend_document(
            &admin,
            "data_test",
            "Entry",
            original.id,
            DeriveDocumentInput {
                data: serde_json::from_value(json!({"code":"AMEND"})).unwrap(),
                expected_source_version: Some(cancelled.version),
            },
            Some("amend-key".into()),
        )
        .await
        .unwrap();
    assert_eq!(amended.status, DocumentState::Draft);
    assert_eq!(amended.version, 1);
    let source = service
        .read(&admin, "data_test", "Entry", original.id)
        .await
        .unwrap();
    assert_eq!(source.status, DocumentState::Cancelled);
    assert_eq!(source.version, cancelled.version);
    assert_eq!(source.data["code"], "ORIGINAL");
}

#[tokio::test]
async fn saved_advanced_report_options_round_trip() {
    let service = service(Arc::new(MemoryDocumentStore::new()));
    let admin = actor(Uuid::new_v4(), "admin", Role::Admin);
    let options = json!({"filters":[{"field":"amount","op":"gte","value":"0.10"}],"aggregates":[{"op":"sum","field":"amount","alias":"money"}]});
    let saved = service
        .upsert_saved_report(
            &admin,
            UpsertSavedReportInput {
                name: "advanced".into(),
                label: "Advanced".into(),
                app: "data_test".into(),
                doctype: "Entry".into(),
                columns: vec![],
                group_by: Some("flag".into()),
                aggregate_field: None,
                aggregate_op: None,
                status_filter: None,
                chart_type: "bar".into(),
                query_options: options.clone(),
            },
        )
        .await
        .unwrap();
    assert_eq!(saved.query_options, options);
    assert_eq!(
        service.list_saved_reports(&admin).await.unwrap()[0].query_options,
        options
    );
}

#[tokio::test]
async fn masked_patch_preserves_hidden_fields_and_rejects_explicit_overwrite() {
    let service = service(Arc::new(MemoryDocumentStore::new()));
    let tenant = Uuid::new_v4();
    let admin = actor(tenant, "admin", Role::Admin);
    let editor = actor(tenant, "editor", Role::Editor);
    let created = service
        .create(&admin, "data_test", "Entry", row("PATCH"), None)
        .await
        .unwrap();
    service
        .upsert_permission(
            &admin,
            UpsertPermissionInput {
                app: "data_test".into(),
                doctype: "Entry".into(),
                role: "editor".into(),
                allow_read: true,
                allow_create: false,
                allow_update: true,
                allow_submit: false,
                allow_cancel: false,
                hidden_fields: vec!["private_note".into()],
                readonly_fields: vec![],
                owner_only: false,
                operation_permissions: None,
            },
        )
        .await
        .unwrap();
    let updated = service
        .update(
            &editor,
            "data_test",
            "Entry",
            created.id,
            1,
            json!({"label":"Edited"}),
        )
        .await
        .unwrap();
    assert_eq!(updated.data["label"], "Edited");
    assert!(updated.data.get("private_note").is_none());
    let full = service
        .read(&admin, "data_test", "Entry", created.id)
        .await
        .unwrap();
    assert_eq!(full.data["private_note"], "HIDDENONLY");
    assert_eq!(full.data["amount"], "0.10");
    assert!(matches!(
        service
            .update(
                &editor,
                "data_test",
                "Entry",
                created.id,
                2,
                json!({"private_note":"overwrite"})
            )
            .await,
        Err(EngineError::Denied)
    ));
    assert_eq!(
        service
            .read(&admin, "data_test", "Entry", created.id)
            .await
            .unwrap()
            .version,
        2
    );
}

#[tokio::test]
async fn global_search_masks_titles_filters_owners_and_isolates_tenants() {
    let service = service(Arc::new(MemoryDocumentStore::new()));
    let tenant = Uuid::new_v4();
    let admin = actor(tenant, "admin", Role::Admin);
    let alice_editor = actor(tenant, "alice", Role::Editor);
    let bob_editor = actor(tenant, "bob", Role::Editor);
    let alice = actor(tenant, "alice", Role::Viewer);
    let own = service
        .create(&alice_editor, "data_test", "Entry", row("GLOBAL-A"), None)
        .await
        .unwrap();
    service
        .create(&bob_editor, "data_test", "Entry", row("GLOBAL-B"), None)
        .await
        .unwrap();
    service
        .create(
            &actor(Uuid::new_v4(), "other", Role::Admin),
            "data_test",
            "Entry",
            row("GLOBAL-C"),
            None,
        )
        .await
        .unwrap();
    service
        .upsert_permission(
            &admin,
            UpsertPermissionInput {
                app: "data_test".into(),
                doctype: "Entry".into(),
                role: "viewer".into(),
                allow_read: true,
                allow_create: false,
                allow_update: false,
                allow_submit: false,
                allow_cancel: false,
                hidden_fields: vec!["private_note".into(), "label".into()],
                readonly_fields: vec![],
                owner_only: true,
                operation_permissions: None,
            },
        )
        .await
        .unwrap();
    let found = service
        .global_search(
            &alice,
            ovf_engine::GlobalSearchInput {
                q: "GLOBAL".into(),
                ..Default::default()
            },
        )
        .await
        .unwrap();
    assert!(found.complete && !found.has_more);
    assert_eq!(found.items.len(), 1);
    assert_eq!(found.items[0].id, own.id);
    assert_eq!(found.items[0].title, own.id.to_string());
    let hidden = service
        .global_search(
            &alice,
            ovf_engine::GlobalSearchInput {
                q: "HIDDENONLY".into(),
                ..Default::default()
            },
        )
        .await
        .unwrap();
    assert!(hidden.items.is_empty());
    let limited = service
        .global_search(
            &admin,
            ovf_engine::GlobalSearchInput {
                q: "GLOBAL".into(),
                limit: Some(1),
                ..Default::default()
            },
        )
        .await
        .unwrap();
    assert_eq!(limited.items.len(), 1);
    assert!(limited.has_more && limited.complete);
    assert!(matches!(
        service
            .global_search(
                &alice,
                ovf_engine::GlobalSearchInput {
                    q: "G".into(),
                    ..Default::default()
                }
            )
            .await,
        Err(EngineError::BadRequest(_))
    ));
}
