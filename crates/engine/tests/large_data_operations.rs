use ovf_core::{AppManifest, AppRegistry};
use ovf_engine::data_operations::*;
use ovf_engine::{
    CedarAuthorizer, DocumentQuery, DocumentService, DocumentStore, EngineError,
    MemoryDocumentStore, PgDocumentStore, Principal, ReportAggregate, ReportQuery, Role,
    UpsertPermissionInput, UpsertTenantUserInput,
};
use serde_json::json;
use std::sync::Arc;
use uuid::Uuid;

fn registry() -> Arc<AppRegistry> {
    let manifest: AppManifest = serde_json::from_value(json!({
        "id":"bulk_test","label":"Bulk test","version":1,"dependencies":[],
        "doctypes":[{"name":"Entry","label":"Entry","version":1,"is_submittable":false,"fields":[
            {"name":"code","label":"Code","field_type":"text","required":true,"unique":true},
            {"name":"amount","label":"Amount","field_type":"decimal","required":true,"scale":18},
            {"name":"rank","label":"Rank","field_type":"integer"},
            {"name":"note","label":"Private note","field_type":"textarea"},
            {"name":"project","label":"Project","field_type":"link","target_doctype":"Project"}
        ]},{"name":"Project","label":"Project","version":1,"fields":[
            {"name":"title","label":"Title","field_type":"text","required":true}
        ]}]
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
fn input(kind: DataOperationKind, query: Option<ReportQuery>) -> CreateDataOperation {
    CreateDataOperation {
        kind,
        app: "bulk_test".into(),
        doctype: "Entry".into(),
        query,
        filename: None,
        format: None,
        file_size: None,
        sheet: None,
        idempotency_key: Some(Uuid::new_v4().to_string()),
    }
}
fn query() -> ReportQuery {
    ReportQuery {
        app: "bulk_test".into(),
        doctype: "Entry".into(),
        columns: vec!["code".into(), "amount".into(), "rank".into()],
        sort_by: Some("rank".into()),
        sort_dir: Some(ovf_engine::SortDirection::Asc),
        ..Default::default()
    }
}
async fn finish(service: &DocumentService, actor: &Principal, id: Uuid) -> DataOperationView {
    for _ in 0..1500 {
        let op = service.read_data_operation(actor, id).await.unwrap();
        if op.status.complete() {
            return op;
        }
        assert!(
            matches!(
                op.status,
                DataOperationStatus::Queued | DataOperationStatus::Running
            ),
            "operation did not complete: {:?}",
            op
        );
        service
            .run_data_operations(actor.tenant_id(), Some(20))
            .await
            .unwrap();
    }
    panic!("operation exhausted test step budget")
}
async fn artifact(service: &DocumentService, actor: &Principal, id: Uuid, name: &str) -> Vec<u8> {
    let descriptor = service
        .data_operation_artifact(actor, id, name)
        .await
        .unwrap();
    let mut data = Vec::new();
    for sequence in 0..descriptor.chunks {
        data.extend(
            service
                .data_operation_artifact_chunk(actor, id, name, sequence)
                .await
                .unwrap(),
        );
    }
    assert_eq!(data.len() as u64, descriptor.bytes);
    data
}
async fn upload(service: &DocumentService, actor: &Principal, id: Uuid, bytes: &[u8]) {
    for (sequence, chunk) in bytes.chunks(UPLOAD_CHUNK_BYTES).enumerate() {
        service
            .upload_data_chunk(actor, id, sequence as u64, chunk.to_vec())
            .await
            .unwrap();
    }
}
#[tokio::test]
async fn csv_over_old_row_and_byte_limits_resumes_cancelled_work_without_duplicates() {
    let store = Arc::new(MemoryDocumentStore::new());
    let service = service(store.clone());
    let actor = actor(Uuid::new_v4(), "importer", Role::Admin);
    let note = "x".repeat(1024);
    let mut csv = String::from("code,amount,note\n");
    for index in 0..6001 {
        csv.push_str(&format!(
            "ROW-{index},{},{}\n",
            if index == 5002 { "invalid" } else { "1.20" },
            note
        ));
    }
    assert!(csv.len() > 5 * 1024 * 1024);
    let mut request = input(DataOperationKind::Import, None);
    request.filename = Some("large.csv".into());
    request.format = Some("csv".into());
    request.file_size = Some(csv.len() as u64);
    let created = service
        .create_data_operation(&actor, request.clone())
        .await
        .unwrap();
    assert_eq!(
        service
            .create_data_operation(&actor, request)
            .await
            .unwrap()
            .id,
        created.id
    );
    upload(&service, &actor, created.id, csv.as_bytes()).await;
    service
        .upload_data_chunk(
            &actor,
            created.id,
            0,
            csv.as_bytes()[..UPLOAD_CHUNK_BYTES].to_vec(),
        )
        .await
        .unwrap();
    let mut changed = csv.as_bytes()[..UPLOAD_CHUNK_BYTES].to_vec();
    changed[0] = b'x';
    assert!(matches!(
        service
            .upload_data_chunk(&actor, created.id, 0, changed)
            .await,
        Err(EngineError::Conflict(_))
    ));
    let sample = service
        .preview_data_operation(&actor, created.id)
        .await
        .unwrap();
    assert_eq!(sample.rows.len(), 20);
    service
        .start_data_operation(&actor, created.id, StartDataOperation::default())
        .await
        .unwrap();
    // A document committed just before a simulated process crash has no operation checkpoint yet.
    service
        .create(
            &actor,
            "bulk_test",
            "Entry",
            json!({"code":"ROW-0","amount":"1.20","note":note}),
            Some(format!("data-import:{}:1", created.id)),
        )
        .await
        .unwrap();
    service
        .run_data_operations(actor.tenant_id(), Some(1))
        .await
        .unwrap();
    let before = service
        .read_data_operation(&actor, created.id)
        .await
        .unwrap();
    assert_eq!(before.progress.processed_rows, 500);
    service
        .cancel_data_operation(&actor, created.id)
        .await
        .unwrap();
    assert_eq!(
        service
            .run_data_operations(actor.tenant_id(), Some(10))
            .await
            .unwrap(),
        0
    );
    // Recreate the service to discard process-local state. The store checkpoint remains authoritative.
    let resumed = super_service(store.clone());
    resumed
        .resume_data_operation(&actor, created.id)
        .await
        .unwrap();
    let complete = finish(&resumed, &actor, created.id).await;
    assert_eq!(complete.status, DataOperationStatus::CompletedWithErrors);
    assert_eq!(complete.progress.processed_rows, 6001);
    assert_eq!(complete.progress.succeeded_rows, 6000);
    assert_eq!(complete.progress.failed_rows, 1);
    let docs = resumed
        .query_documents(&actor, "bulk_test", "Entry", DocumentQuery::default())
        .await
        .unwrap();
    assert_eq!(docs.total, 6000);
    let page = resumed
        .data_operation_rows(&actor, created.id, 5000, 5)
        .await
        .unwrap();
    assert_eq!(page.rows[2]["row"], 5003);
    assert_eq!(page.rows[2]["status"], "invalid");
    let errors = String::from_utf8(artifact(&resumed, &actor, created.id, "errors").await).unwrap();
    assert!(errors.contains("5003"));
    assert!(!errors.contains(&note));
    let outsider = actor_for_test(actor.tenant_id(), "someone-else");
    assert!(matches!(
        resumed
            .data_operation_artifact(&outsider, created.id, "result")
            .await,
        Err(EngineError::NotFound)
    ));
}
fn super_service(store: Arc<dyn DocumentStore>) -> DocumentService {
    service(store)
}
fn actor_for_test(tenant: Uuid, id: &str) -> Principal {
    actor(tenant, id, Role::Admin)
}

#[tokio::test]
async fn exact_aggregate_snapshot_and_current_download_authority() {
    let store = Arc::new(MemoryDocumentStore::new());
    let service = service(store);
    let tenant = Uuid::new_v4();
    let admin = actor(tenant, "admin", Role::Admin);
    let reader = actor(tenant, "reader", Role::Viewer);
    service
        .upsert_tenant_user(
            &admin,
            UpsertTenantUserInput {
                user_id: "reader".into(),
                display_name: "Reader".into(),
                email: None,
                roles: vec!["viewer".into()],
                status: "active".into(),
                user_type: "system".into(),
            },
        )
        .await
        .unwrap();
    let huge = "999999999999999999999999999999999999.99";
    for (rank, code) in ["A", "B"].iter().enumerate() {
        service
            .create(
                &admin,
                "bulk_test",
                "Entry",
                json!({"code":code,"amount":huge,"rank":rank,"note":"HIDDEN"}),
                None,
            )
            .await
            .unwrap();
    }
    service
        .upsert_permission(
            &admin,
            UpsertPermissionInput {
                app: "bulk_test".into(),
                doctype: "Entry".into(),
                role: "viewer".into(),
                allow_read: true,
                allow_create: false,
                allow_update: false,
                allow_submit: false,
                allow_cancel: false,
                hidden_fields: vec!["note".into()],
                readonly_fields: vec![],
                owner_only: false,
                operation_permissions: None,
            },
        )
        .await
        .unwrap();
    let mut hidden = query();
    hidden.columns = vec!["note".into()];
    assert!(matches!(
        service
            .create_data_operation(&reader, input(DataOperationKind::Export, Some(hidden)))
            .await,
        Err(EngineError::Denied)
    ));
    let mut summary = query();
    summary.columns = vec![];
    summary.aggregates = vec![
        ReportAggregate {
            field: Some("amount".into()),
            op: "sum".into(),
            alias: Some("total".into()),
        },
        ReportAggregate {
            field: Some("amount".into()),
            op: "avg".into(),
            alias: Some("average".into()),
        },
    ];
    let op = service
        .create_data_operation(&reader, input(DataOperationKind::Report, Some(summary)))
        .await
        .unwrap();
    service
        .start_data_operation(&reader, op.id, StartDataOperation::default())
        .await
        .unwrap();
    service.run_data_operations(tenant, Some(1)).await.unwrap(); // Atomic source snapshot only.
    service
        .create(
            &admin,
            "bulk_test",
            "Entry",
            json!({"code":"LATE","amount":"100","rank":3}),
            None,
        )
        .await
        .unwrap();
    let done = finish(&service, &reader, op.id).await;
    assert_eq!(done.progress.total_rows, Some(2));
    let rows = service
        .data_operation_rows(&reader, op.id, 0, 50)
        .await
        .unwrap();
    assert_eq!(
        rows.rows[0]["total"],
        "1999999999999999999999999999999999999.98"
    );
    assert_eq!(rows.rows[0]["average"], huge);
    assert!(
        !String::from_utf8(artifact(&service, &reader, op.id, "result").await)
            .unwrap()
            .contains("HIDDEN")
    );
    service
        .upsert_tenant_user(
            &admin,
            UpsertTenantUserInput {
                user_id: "reader".into(),
                display_name: "Reader".into(),
                email: None,
                roles: vec!["viewer".into()],
                status: "suspended".into(),
                user_type: "system".into(),
            },
        )
        .await
        .unwrap();
    assert!(matches!(
        service
            .data_operation_artifact(&reader, op.id, "result")
            .await,
        Err(EngineError::Denied)
    ));
}

#[tokio::test]
async fn quota_failure_never_publishes_partial_report_artifact() {
    let store = Arc::new(MemoryDocumentStore::new());
    let service = service(store).with_data_operation_limits(DataOperationLimits {
        max_rows: 2,
        ..Default::default()
    });
    let admin = actor(Uuid::new_v4(), "admin", Role::Admin);
    for index in 0..3 {
        service
            .create(
                &admin,
                "bulk_test",
                "Entry",
                json!({"code":index.to_string(),"amount":"1"}),
                None,
            )
            .await
            .unwrap();
    }
    let op = service
        .create_data_operation(&admin, input(DataOperationKind::Report, Some(query())))
        .await
        .unwrap();
    service
        .start_data_operation(&admin, op.id, StartDataOperation::default())
        .await
        .unwrap();
    service
        .run_data_operations(admin.tenant_id(), Some(1))
        .await
        .unwrap();
    assert_eq!(
        service
            .read_data_operation(&admin, op.id)
            .await
            .unwrap()
            .status,
        DataOperationStatus::Failed
    );
    assert!(service
        .data_operation_artifact(&admin, op.id, "result")
        .await
        .is_err());
}

#[tokio::test]
#[ignore = "requires a disposable PostgreSQL DATABASE_URL with NOBYPASSRLS; generates 100001 isolated fixture rows"]
async fn postgres_complete_background_aggregate_and_csv_exceed_100000_rows() {
    let store = Arc::new(
        PgDocumentStore::connect(&std::env::var("DATABASE_URL").expect("DATABASE_URL"))
            .await
            .unwrap(),
    );
    store.migrate().await.unwrap();
    let service = service(store.clone());
    let tenant = Uuid::new_v4();
    let admin = actor(tenant, "admin", Role::Admin);
    let mut tx = store.pool().begin().await.unwrap();
    sqlx::query("SELECT set_config('app.tenant_id',$1,true)")
        .bind(tenant.to_string())
        .execute(&mut *tx)
        .await
        .unwrap();
    sqlx::query("INSERT INTO ovf.document(tenant_id,id,app,doctype,doctype_version,data,status,version,created_by,updated_by) SELECT $1,gen_random_uuid(),'bulk_test','Entry',1,jsonb_build_object('code','ROW-'||n,'amount','0.10','rank',n),'draft',1,'admin','admin' FROM generate_series(0,100000) n")
        .bind(tenant).execute(&mut *tx).await.unwrap();
    tx.commit().await.unwrap();
    assert!(service.run_report(&admin, query()).await.is_err()); // Existing synchronous guard is retained.
    let mut sum = query();
    sum.columns = vec![];
    sum.aggregates = vec![ReportAggregate {
        field: Some("amount".into()),
        op: "sum".into(),
        alias: Some("total".into()),
    }];
    let job_id = Uuid::new_v4();
    let scheduled = service
        .run_scheduled_report(&admin, sum.clone(), job_id)
        .await
        .unwrap();
    assert_eq!(scheduled["complete"], false);
    assert_eq!(scheduled["status"], "queued");
    let report_id = Uuid::parse_str(scheduled["operation_id"].as_str().unwrap()).unwrap();
    let replay = service
        .run_scheduled_report(&admin, sum.clone(), job_id)
        .await
        .unwrap();
    assert_eq!(replay["operation_id"], scheduled["operation_id"]);
    let done = finish(&service, &admin, report_id).await;
    let replay = service
        .run_scheduled_report(&admin, sum, job_id)
        .await
        .unwrap();
    assert_eq!(replay["complete"], true);
    assert_eq!(replay["total_records"], 100001);
    assert_eq!(done.progress.total_rows, Some(100001));
    assert_eq!(
        service
            .data_operation_rows(&admin, report_id, 0, 10)
            .await
            .unwrap()
            .rows[0]["total"],
        "10000.1"
    );
    let export = service
        .create_data_operation(&admin, input(DataOperationKind::Export, Some(query())))
        .await
        .unwrap();
    service
        .start_data_operation(&admin, export.id, StartDataOperation::default())
        .await
        .unwrap();
    let done = finish(&service, &admin, export.id).await;
    assert_eq!(done.progress.result_rows, 100001);
    let metadata = service
        .data_operation_artifact(&admin, export.id, "result")
        .await
        .unwrap();
    let mut lines = 0;
    let mut bytes = 0;
    let mut last = String::new();
    for sequence in 0..metadata.chunks {
        let chunk = service
            .data_operation_artifact_chunk(&admin, export.id, "result", sequence)
            .await
            .unwrap();
        bytes += chunk.len() as u64;
        let text = String::from_utf8(chunk).unwrap();
        lines += text.lines().count();
        last = text;
    }
    assert_eq!(lines, 100002);
    assert_eq!(bytes, metadata.bytes);
    assert!(last.contains("ROW-100000,0.10,100000"));
    let other = actor(Uuid::new_v4(), "admin", Role::Admin);
    assert!(matches!(
        service
            .data_operation_artifact(&other, export.id, "result")
            .await,
        Err(EngineError::NotFound)
    ));
    // Keep the shared disposable QA database small for infrastructure backup tests.
    let mut tx = store.pool().begin().await.unwrap();
    sqlx::query("SELECT set_config('app.tenant_id',$1,true)")
        .bind(tenant.to_string())
        .execute(&mut *tx)
        .await
        .unwrap();
    sqlx::query("DELETE FROM ovf.data_operation WHERE tenant_id=$1")
        .bind(tenant)
        .execute(&mut *tx)
        .await
        .unwrap();
    sqlx::query("DELETE FROM ovf.document WHERE tenant_id=$1")
        .bind(tenant)
        .execute(&mut *tx)
        .await
        .unwrap();
    tx.commit().await.unwrap();
}

#[tokio::test]
async fn scheduled_small_report_retains_summary_and_lease_cancel_fences_stale_worker() {
    let store = Arc::new(MemoryDocumentStore::new());
    let service = service(store.clone());
    let admin = actor(Uuid::new_v4(), "admin", Role::Admin);
    service
        .create(
            &admin,
            "bulk_test",
            "Entry",
            json!({"code":"ONE","amount":"0.10"}),
            None,
        )
        .await
        .unwrap();
    let summary = service
        .run_scheduled_report(&admin, query(), Uuid::new_v4())
        .await
        .unwrap();
    assert_eq!(summary["complete"], true);
    assert_eq!(summary["total_records"], 1);
    assert!(summary.get("operation_id").is_none());
    assert!(service
        .list_data_operations(&admin)
        .await
        .unwrap()
        .is_empty());
    let op = service
        .create_data_operation(&admin, input(DataOperationKind::Export, Some(query())))
        .await
        .unwrap();
    service
        .start_data_operation(&admin, op.id, StartDataOperation::default())
        .await
        .unwrap();
    let mut stale = store
        .claim_data_operation(admin.tenant_id())
        .await
        .unwrap()
        .unwrap();
    let revision = stale.revision;
    let lease = stale.lease_token;
    service.cancel_data_operation(&admin, op.id).await.unwrap();
    stale.status = DataOperationStatus::Completed;
    assert!(matches!(
        store
            .commit_data_operation(
                stale,
                revision,
                lease,
                vec![],
                vec![],
                service.data_operation_limits()
            )
            .await,
        Err(EngineError::Conflict(_))
    ));
    assert_eq!(
        service
            .read_data_operation(&admin, op.id)
            .await
            .unwrap()
            .status,
        DataOperationStatus::Cancelled
    );
    service.resume_data_operation(&admin, op.id).await.unwrap();
    let done = finish(&service, &admin, op.id).await;
    assert_eq!(done.progress.result_rows, 1);
}

#[tokio::test]
async fn source_snapshot_never_bypasses_changed_link_scope_on_processing_or_download() {
    let store = Arc::new(MemoryDocumentStore::new());
    let service = service(store);
    let tenant = Uuid::new_v4();
    let admin = actor(tenant, "admin", Role::Admin);
    let reader = actor(tenant, "reader", Role::Viewer);
    service
        .upsert_tenant_user(
            &admin,
            UpsertTenantUserInput {
                user_id: "reader".into(),
                display_name: "Reader".into(),
                email: None,
                roles: vec!["viewer".into()],
                status: "active".into(),
                user_type: "system".into(),
            },
        )
        .await
        .unwrap();
    service
        .upsert_permission(
            &admin,
            UpsertPermissionInput {
                app: "bulk_test".into(),
                doctype: "Entry".into(),
                role: "viewer".into(),
                allow_read: true,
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
    let a = service
        .create(
            &admin,
            "bulk_test",
            "Project",
            json!({"title":"Allowed"}),
            None,
        )
        .await
        .unwrap();
    let b = service
        .create(
            &admin,
            "bulk_test",
            "Project",
            json!({"title":"Other scope"}),
            None,
        )
        .await
        .unwrap();
    let document = service
        .create(
            &admin,
            "bulk_test",
            "Entry",
            json!({"code":"SCOPED","amount":"1.20","project":a.id}),
            None,
        )
        .await
        .unwrap();
    service
        .upsert_user_data_scope(
            &admin,
            ovf_engine::platform::UserDataScopeInput {
                user_id: "reader".into(),
                app: "bulk_test".into(),
                doctype: "Entry".into(),
                field: "project".into(),
                allowed_values: vec![a.id.to_string()],
                enabled: true,
                expected_revision: None,
            },
        )
        .await
        .unwrap();
    let op = service
        .create_data_operation(&reader, input(DataOperationKind::Export, Some(query())))
        .await
        .unwrap();
    service
        .start_data_operation(&reader, op.id, StartDataOperation::default())
        .await
        .unwrap();
    service.run_data_operations(tenant, Some(1)).await.unwrap();
    let changed = service
        .update(
            &admin,
            "bulk_test",
            "Entry",
            document.id,
            document.version,
            json!({"project":b.id}),
        )
        .await
        .unwrap();
    service.run_data_operations(tenant, Some(1)).await.unwrap();
    assert_eq!(
        service
            .read_data_operation(&reader, op.id)
            .await
            .unwrap()
            .status,
        DataOperationStatus::Paused
    );
    assert!(service
        .data_operation_artifact(&reader, op.id, "result")
        .await
        .is_err());
    let restored = service
        .update(
            &admin,
            "bulk_test",
            "Entry",
            document.id,
            changed.version,
            json!({"project":a.id,"amount":"99"}),
        )
        .await
        .unwrap();
    service.resume_data_operation(&reader, op.id).await.unwrap();
    finish(&service, &reader, op.id).await;
    let rows = service
        .data_operation_rows(&reader, op.id, 0, 10)
        .await
        .unwrap();
    assert_eq!(rows.rows[0]["amount"], "1.20"); // Values remain from the original consistent snapshot.
    service
        .update(
            &admin,
            "bulk_test",
            "Entry",
            document.id,
            restored.version,
            json!({"project":b.id}),
        )
        .await
        .unwrap();
    assert!(matches!(
        service
            .data_operation_artifact(&reader, op.id, "result")
            .await,
        Err(EngineError::Denied)
    ));
}

// FR-002: removal drops only the operation, its staging and its results, never imported records.
async fn verify_remove_keeps_imported_records(store: Arc<dyn DocumentStore>) {
    let service = service(store.clone());
    let actor = actor(Uuid::new_v4(), "importer", Role::Admin);
    let tenant = actor.tenant_id();
    let csv = "code,amount\nKEEP-1,1.20\nKEEP-2,2.40\n";
    let mut request = input(DataOperationKind::Import, None);
    request.filename = Some("keep.csv".into());
    request.format = Some("csv".into());
    request.file_size = Some(csv.len() as u64);
    let op = service.create_data_operation(&actor, request).await.unwrap();
    upload(&service, &actor, op.id, csv.as_bytes()).await;
    assert!(store
        .data_operation_chunk(tenant, op.id, "input", 0)
        .await
        .unwrap()
        .is_some());
    service
        .start_data_operation(&actor, op.id, StartDataOperation::default())
        .await
        .unwrap();
    assert!(matches!(
        service.remove_data_operation(&actor, op.id).await,
        Err(EngineError::Conflict(_))
    ));
    assert_eq!(
        finish(&service, &actor, op.id).await.status,
        DataOperationStatus::Completed
    );
    service.remove_data_operation(&actor, op.id).await.unwrap();
    assert!(matches!(
        service.read_data_operation(&actor, op.id).await,
        Err(EngineError::NotFound)
    ));
    assert!(matches!(
        store.read_data_operation(tenant, op.id).await,
        Err(EngineError::NotFound)
    ));
    for stream in ["input", "result", "errors"] {
        assert!(store
            .data_operation_chunk(tenant, op.id, stream, 0)
            .await
            .unwrap()
            .is_none());
    }
    let imported = service
        .query_documents(&actor, "bulk_test", "Entry", DocumentQuery::default())
        .await
        .unwrap();
    assert_eq!(imported.total, 2);
}
#[tokio::test]
async fn memory_remove_data_operation_keeps_imported_records() {
    verify_remove_keeps_imported_records(Arc::new(MemoryDocumentStore::new())).await;
}
#[tokio::test]
#[ignore = "requires a disposable PostgreSQL DATABASE_URL with NOBYPASSRLS"]
async fn postgres_remove_data_operation_keeps_imported_records() {
    let store = PgDocumentStore::connect(&std::env::var("DATABASE_URL").expect("DATABASE_URL"))
        .await
        .unwrap();
    store.migrate().await.unwrap();
    verify_remove_keeps_imported_records(Arc::new(store)).await;
}
