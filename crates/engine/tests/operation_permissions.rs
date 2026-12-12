use ovf_core::{AppManifest, AppRegistry};
use ovf_engine::data_operations::{CreateDataOperation, DataOperationKind, StartDataOperation};
use ovf_engine::experience::PrintRequest;
use ovf_engine::{
    CedarAuthorizer, DocumentService, DocumentStore, EngineError, ImportInput, ListQuery,
    MemoryDocumentStore, OperationPermissions, PgDocumentStore, Principal, ReportQuery, Role,
    UpsertPermissionInput,
};
use serde_json::json;
use std::sync::Arc;
use uuid::Uuid;

fn permission(role: &str, operations: Option<OperationPermissions>) -> UpsertPermissionInput {
    let scoped = role == "viewer";
    UpsertPermissionInput {
        app: "operations".into(),
        doctype: "Item".into(),
        role: role.into(),
        allow_read: true,
        allow_create: !scoped,
        allow_update: !scoped,
        allow_submit: false,
        allow_cancel: false,
        hidden_fields: if scoped {
            vec!["secret".into()]
        } else {
            vec![]
        },
        readonly_fields: vec![],
        owner_only: scoped,
        operation_permissions: operations,
    }
}

fn report() -> ReportQuery {
    ReportQuery {
        app: "operations".into(),
        doctype: "Item".into(),
        ..ReportQuery::default()
    }
}

fn background(kind: DataOperationKind) -> CreateDataOperation {
    CreateDataOperation {
        kind,
        app: "operations".into(),
        doctype: "Item".into(),
        query: (kind != DataOperationKind::Import).then(report),
        filename: None,
        format: None,
        file_size: (kind == DataOperationKind::Import).then_some(12),
        sheet: None,
        idempotency_key: None,
    }
}

async fn verify(store: Arc<dyn DocumentStore>) {
    let tenant = Uuid::new_v4();
    let admin = Principal::from_verified(tenant, "admin".into(), [Role::Admin]).unwrap();
    let editor =
        Principal::from_verified(tenant, "staff".into(), [Role::Editor, Role::Viewer]).unwrap();
    let mut registry = AppRegistry::default();
    registry
        .register(
            serde_json::from_value::<AppManifest>(json!({
                "id":"operations","label":"Operations","version":1,"doctypes":[{
                    "name":"Item","label":"Item","version":1,"fields":[
                        {"name":"title","label":"Title","field_type":"text","in_list_view":true},
                        {"name":"secret","label":"Private","field_type":"text","in_list_view":true}
                    ]
                }]
            }))
            .unwrap(),
        )
        .unwrap();
    let service = DocumentService::new(
        Arc::new(registry),
        Arc::new(CedarAuthorizer::new().unwrap()),
        store.clone(),
    );
    let own = service
        .create(
            &editor,
            "operations",
            "Item",
            json!({"title":"own", "secret":"PRIVATE"}),
            None,
        )
        .await
        .unwrap();
    let other = service
        .create(
            &admin,
            "operations",
            "Item",
            json!({"title":"other", "secret":"PRIVATE"}),
            None,
        )
        .await
        .unwrap();
    let old: UpsertPermissionInput = serde_json::from_value(json!({
        "app":"operations", "doctype":"Item", "role":"editor", "allow_read":true, "allow_create":true,
        "allow_update":true, "allow_submit":false, "allow_cancel":false
    })).unwrap();
    let legacy = service
        .upsert_permission(&admin, old.clone())
        .await
        .unwrap();
    assert!(legacy.operation_permissions.is_empty());
    assert_eq!(
        service
            .run_report(&editor, report())
            .await
            .unwrap()
            .total_records,
        2
    );

    assert!(matches!(service.list_document_shares(&editor, "operations", "Item", own.id).await, Err(EngineError::Denied)));
    let restricted = OperationPermissions {
        export: Some(false),
        print: Some(false),
        report: Some(false),
        import: Some(false),
        amend: Some(false),
        copy: Some(false),
        share: Some(false),
    };
    service
        .upsert_permission(&admin, permission("editor", Some(restricted.clone())))
        .await
        .unwrap();
    assert!(matches!(
        service
            .check_update_import_access(&editor, "operations", "Item")
            .await,
        Err(EngineError::Denied)
    ));
    assert!(matches!(service.copy_document(&editor,"operations","Item",own.id,Default::default(),None).await,Err(EngineError::Denied)));
    assert!(matches!(service.amend_document(&editor,"operations","Item",own.id,Default::default(),None).await,Err(EngineError::Denied)));
    assert!(matches!(service.list_document_shares(&editor,"operations","Item",own.id).await,Err(EngineError::Denied)));
    let update_batch = ImportInput {
        batch_id: Uuid::new_v4(),
        rows: vec![json!({"id":own.id,"version":own.version,"title":"import denied"})],
        mapping: None,
        source_utc_offset: None,
    };
    assert!(matches!(
        service
            .update_import(&editor, "operations", "Item", update_batch, true)
            .await,
        Err(EngineError::Denied)
    ));
    service
        .upsert_permission(
            &admin,
            permission(
                "viewer",
                Some(OperationPermissions {
                    export: Some(true),
                    ..restricted
                }),
            ),
        )
        .await
        .unwrap();
    let still_restricted = service
        .upsert_permission(&admin, old.clone())
        .await
        .unwrap();
    assert_eq!(still_restricted.operation_permissions.export, Some(false));
    assert_eq!(
        service
            .list(
                &editor,
                "operations",
                "Item",
                ListQuery::bounded(None, Some(10), None)
            )
            .await
            .unwrap()
            .total,
        2
    );
    assert!(matches!(
        service
            .preview_import(
                &editor,
                "operations",
                "Item",
                ImportInput {
                    batch_id: Uuid::new_v4(),
                    rows: vec![json!({"title":"new"})],
                    mapping: None,
                    source_utc_offset: None,
                }
            )
            .await,
        Err(EngineError::Denied)
    ));
    assert!(matches!(
        service
            .create_data_operation(&editor, background(DataOperationKind::Import))
            .await,
        Err(EngineError::Denied)
    ));
    assert!(matches!(
        service
            .prepare_document_print(
                &editor,
                "operations",
                "Item",
                own.id,
                PrintRequest::default()
            )
            .await,
        Err(EngineError::Denied)
    ));
    assert!(matches!(
        service.run_report(&editor, report()).await,
        Err(EngineError::Denied)
    ));
    let csv = service.export_report_csv(&editor, report()).await.unwrap();
    assert!(csv.contains("own") && !csv.contains("other") && !csv.contains("PRIVATE"));
    let exported = service
        .read_export_page(&editor, "operations", "Item", vec![own.id])
        .await
        .unwrap();
    assert!(exported[0].data.get("secret").is_none());
    assert!(matches!(
        service
            .read_export_page(&editor, "operations", "Item", vec![other.id])
            .await,
        Err(EngineError::Denied)
    ));

    service
        .upsert_permission(
            &admin,
            permission(
                "editor",
                Some(OperationPermissions {
                    import: Some(true),
                    export: Some(false),
                    print: Some(true),
                    report: Some(true),
                    ..Default::default()
                }),
            ),
        )
        .await
        .unwrap();
    assert!(service
        .read_print_source(&editor, "operations", "Item", other.id)
        .await
        .is_ok());
    let aggregate = ReportQuery {
        aggregate_field: Some("title".into()),
        ..report()
    };
    assert!(service.run_report(&editor, aggregate.clone()).await.is_ok());
    assert!(matches!(
        service.export_report_csv(&editor, aggregate).await,
        Err(EngineError::Denied)
    ));
    let job = service
        .create_data_operation(&editor, background(DataOperationKind::Report))
        .await
        .unwrap();
    service
        .start_data_operation(&editor, job.id, StartDataOperation::default())
        .await
        .unwrap();
    for _ in 0..20 {
        service.run_data_operations(tenant, Some(20)).await.unwrap();
        if service
            .read_data_operation(&editor, job.id)
            .await
            .unwrap()
            .status
            .complete()
        {
            break;
        }
    }
    let rows = service
        .data_operation_rows(&editor, job.id, 0, 10)
        .await
        .unwrap();
    assert_eq!(rows.total, 2);
    assert!(matches!(
        service
            .data_operation_artifact(&editor, job.id, "result")
            .await,
        Err(EngineError::Denied)
    ));
    assert!(matches!(
        service
            .data_operation_artifact_chunk(&editor, job.id, "result", 0)
            .await,
        Err(EngineError::Denied)
    ));

    let reset = service
        .upsert_permission(
            &admin,
            permission("editor", Some(OperationPermissions::default())),
        )
        .await
        .unwrap();
    assert!(reset.operation_permissions.is_empty());
    assert!(service
        .export_report_csv(
            &editor,
            ReportQuery {
                aggregate_op: Some("count".into()),
                ..report()
            }
        )
        .await
        .is_ok());
    assert!(matches!(
        service.data_operation_rows(&editor, job.id, 0, 10).await,
        Err(EngineError::Denied)
    ));
    let audit = store
        .platform_records(tenant, "security_audit", "doctype_operations", 25)
        .await
        .unwrap();
    assert_eq!(audit.len(), 4);
    service.upsert_permission(&admin, permission("editor",Some(OperationPermissions {
        share: Some(true), ..Default::default()
    }))).await.unwrap();
    assert!(service.list_document_shares(&editor,"operations","Item",own.id).await.is_ok());
    assert!(matches!(service.list_document_shares(&editor,"operations","Item",other.id).await, Err(EngineError::Denied)));
    assert!(audit
        .iter()
        .all(|row| row.updated_by == "admin" && row.payload["doctype"] == "Item"));
    assert!(audit
        .iter()
        .any(|row| row.payload["operation_permissions"]["export"] == false));
}

#[tokio::test]
async fn memory_legacy_and_role_specific_operation_permissions() {
    verify(Arc::new(MemoryDocumentStore::new())).await;
}

#[tokio::test]
#[ignore = "requires disposable PostgreSQL DATABASE_URL with NOBYPASSRLS"]
async fn postgres_legacy_and_role_specific_operation_permissions() {
    let store = PgDocumentStore::connect(&std::env::var("DATABASE_URL").expect("DATABASE_URL"))
        .await
        .unwrap();
    store.migrate().await.unwrap();
    verify(Arc::new(store)).await;
}
