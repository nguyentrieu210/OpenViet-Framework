use ovf_core::AppRegistry;
use ovf_engine::store::CreateDocumentParams;
use ovf_engine::{
    CedarAuthorizer, DocumentService, DocumentStore, EngineError, ImportInput, MemoryDocumentStore,
    PgDocumentStore, Principal, Role,
};
use serde_json::json;
use std::sync::Arc;
use uuid::Uuid;

async fn exercise(store: Arc<dyn DocumentStore>) {
    let tenant = Uuid::new_v4();
    let admin = Principal::from_verified(tenant, "accountant".into(), [Role::Admin]).unwrap();
    let mut registry = AppRegistry::default();
    registry.register(serde_json::from_value(json!({
        "id":"qa","label":"QA","version":1,"doctypes":[
            {"name":"Invoice","label":"Invoice","version":1,"naming_series":"INV-.####",
             "fields":[{"name":"code","label":"Code","field_type":"text","unique":true,"required":true}]},
            {"name":"Payment","label":"Payment","version":1,
             "fields":[{"name":"invoice","label":"Invoice","field_type":"link","target_doctype":"Invoice","unique":true,"required":true}]}
        ]
    })).unwrap()).unwrap();
    let service = DocumentService::new(
        Arc::new(registry),
        Arc::new(CedarAuthorizer::new().unwrap()),
        store.clone(),
    );
    let invoice = |code: &str| service.create(&admin, "qa", "Invoice", json!({"code":code}), None);
    let pay = |value: &str| service.create(&admin, "qa", "Payment", json!({"invoice":value}), None);
    let a = invoice("A").await.unwrap();
    let b = invoice("B").await.unwrap();
    let no = a.doc_no.as_deref().unwrap();
    let id = a.id.to_string();

    let import = ImportInput {
        batch_id: Uuid::new_v4(),
        mapping: None,
        source_utc_offset: None,
        rows: vec![json!({"invoice":no}), json!({"invoice":id})],
    };
    let preview = service
        .preview_import(&admin, "qa", "Payment", import.clone())
        .await
        .unwrap();
    assert_eq!((preview.valid_rows, preview.failed_rows), (1, 1));
    let applied = service
        .apply_import(&admin, "qa", "Payment", import)
        .await
        .unwrap();
    assert_eq!((applied.applied_rows, applied.failed_rows), (1, 1));
    let first = applied.rows[0].document_id.unwrap();
    assert!(matches!(pay("A").await, Err(EngineError::Conflict(_))));
    let second = pay("B").await.unwrap();
    assert!(matches!(
        service
            .update(&admin, "qa", "Payment", second.id, 1, json!({"invoice":id}))
            .await,
        Err(EngineError::Conflict(_))
    ));
    let same = service
        .update(
            &admin,
            "qa",
            "Payment",
            second.id,
            1,
            json!({"invoice":b.id}),
        )
        .await
        .unwrap();
    assert_eq!(same.data["invoice"], b.id.to_string());
    service
        .delete_draft(&admin, "qa", "Payment", first, 1)
        .await
        .unwrap();
    let (left, right) = tokio::join!(pay(no), pay(&id));
    assert!(matches!(
        (left, right),
        (Ok(_), Err(EngineError::Conflict(_))) | (Err(EngineError::Conflict(_)), Ok(_))
    ));
    assert!(matches!(
        service
            .restore_draft(&admin, "qa", "Payment", first, 2)
            .await,
        Err(EngineError::Conflict(_))
    ));

    // Reproduce a pre-upgrade document with only the textual reservation.
    let c = invoice("C").await.unwrap();
    let raw = c.doc_no.unwrap();
    let legacy = store
        .create(CreateDocumentParams {
            tenant_id: tenant,
            app: "qa".into(),
            doctype: "Payment".into(),
            doctype_version: 1,
            source: None,
            marketplace_pin: None,
            actor_id: "accountant".into(),
            idempotency_key: None,
            initial_workflow_state: None,
            naming_series: None,
            data: json!({"invoice":raw}),
            unique_values: vec![("invoice".into(), raw)],
        })
        .await
        .unwrap();
    assert!(matches!(
        pay(&c.id.to_string()).await,
        Err(EngineError::Conflict(_))
    ));

    // Compare preview and apply without changing the legacy reservation beforehand.
    // A rejected row keeps the old number occupied, even for a UUID-based claim.
    invoice("E").await.unwrap();
    let candidate = pay("E").await.unwrap();
    let batch = |target: Uuid, claim: &str| ImportInput {
        batch_id: Uuid::new_v4(),
        mapping: None,
        source_utc_offset: None,
        rows: vec![
            json!({"id":legacy.id, "version":legacy.version, "invoice":target}),
            json!({"id":candidate.id, "version":candidate.version, "invoice":claim}),
        ],
    };
    let blocked = batch(b.id, &c.id.to_string());
    for apply in [false, true] {
        let result = service
            .update_import(&admin, "qa", "Payment", blocked.clone(), apply)
            .await
            .unwrap();
        assert_eq!((result.valid_rows, result.failed_rows), (0, 2));
        assert!(result.rows.iter().all(|row| row.errors[0].code == "conflict"));
    }

    // Once a successful row releases the number, a later row may use a different
    // public alias for the same target. Preview must not retain a phantom claim.
    let free = invoice("F").await.unwrap();
    let released = batch(free.id, "C");
    for apply in [false, true] {
        let result = service
            .update_import(&admin, "qa", "Payment", released.clone(), apply)
            .await
            .unwrap();
        assert_eq!((result.valid_rows, result.failed_rows), (2, 0));
        assert_eq!(result.applied_rows, if apply { 2 } else { 0 });
    }
    assert!(matches!(
        pay(&c.id.to_string()).await,
        Err(EngineError::Conflict(_))
    ));

    let d = invoice("D").await.unwrap();
    let ambiguous = d.doc_no.unwrap();
    invoice(&ambiguous).await.unwrap();
    assert!(matches!(
        pay(&ambiguous).await,
        Err(EngineError::Conflict(_))
    ));
}

#[tokio::test]
async fn memory_unique_link_target() {
    exercise(Arc::new(MemoryDocumentStore::new())).await;
}

#[tokio::test]
#[ignore = "requires disposable PostgreSQL"]
async fn postgres_unique_link_target() {
    let store = PgDocumentStore::connect(&std::env::var("DATABASE_URL").unwrap())
        .await
        .unwrap();
    store.migrate().await.unwrap();
    exercise(Arc::new(store)).await;
}
