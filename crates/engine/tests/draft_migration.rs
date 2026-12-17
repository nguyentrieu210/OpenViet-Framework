//! Bounded forward draft migrations (SPEC 004 FR-003) on memory and PostgreSQL.
use ovf_core::AppRegistry;
use ovf_engine::{
    service::draft_migration::{DraftMigration, MigrationRow},
    CedarAuthorizer, DocumentService, DocumentStore, EngineError, MemoryDocumentStore,
    OperationPermissions, PgDocumentStore, Principal, Role, UpsertPermissionInput,
};
use serde_json::{json, Value};
use std::sync::Arc;
use uuid::Uuid;

fn service(store: Arc<dyn DocumentStore>, version: u32) -> DocumentService {
    let mut registry = AppRegistry::default();
    registry
        .register(
            serde_json::from_value(json!({
                "id":"qa","label":"QA","version":version,"doctypes":[
                    {"name":"Form","label":"Form","version":version,"fields":[
                        {"name":"code","label":"Code","field_type":"text","unique":true,"required":true},
                        {"name":"note","label":"Note","field_type":"text"}]}]
            }))
            .unwrap(),
        )
        .unwrap();
    DocumentService::new(
        Arc::new(registry),
        Arc::new(CedarAuthorizer::new().unwrap()),
        store,
    )
}

fn batch(source_version: u32, target_version: u32, rows: Vec<(Uuid, i64, Value)>) -> DraftMigration {
    DraftMigration {
        source_version,
        target_version,
        rows: rows
            .into_iter()
            .map(|(id, expected_version, data)| MigrationRow {
                id,
                expected_version,
                data,
            })
            .collect(),
    }
}

fn import_rule(import: bool) -> UpsertPermissionInput {
    UpsertPermissionInput {
        app: "qa".into(),
        doctype: "Form".into(),
        role: "admin".into(),
        allow_read: true,
        allow_create: true,
        allow_update: true,
        allow_submit: true,
        allow_cancel: true,
        hidden_fields: vec![],
        readonly_fields: vec![],
        owner_only: false,
        operation_permissions: Some(OperationPermissions {
            import: Some(import),
            ..Default::default()
        }),
    }
}

async fn unchanged(service: &DocumentService, admin: &Principal, ids: [Uuid; 2]) {
    for id in ids {
        let doc = service.read(admin, "qa", "Form", id).await.unwrap();
        assert_eq!((doc.version, doc.doctype_version), (1, 1));
        assert_ne!(doc.data["note"], "x");
    }
}

async fn exercise(store: Arc<dyn DocumentStore>) {
    let tenant = Uuid::new_v4();
    let admin = Principal::from_verified(tenant, "admin".into(), [Role::Admin]).unwrap();
    let editor = Principal::from_verified(tenant, "editor".into(), [Role::Editor]).unwrap();
    let (old, new) = (service(store.clone(), 1), service(store.clone(), 2));
    let a = old.create(&admin, "qa", "Form", json!({"code":"A"}), None).await.unwrap().id;
    let b = old.create(&admin, "qa", "Form", json!({"code":"B"}), None).await.unwrap().id;
    let rows = |note: &str| {
        vec![
            (a, 1, json!({"code":"A","note":note})),
            (b, 1, json!({"code":"B","note":note})),
        ]
    };

    let too_many = (0..101).map(|_| (Uuid::new_v4(), 1, json!({}))).collect();
    for input in [
        batch(2, 2, rows("x")),
        batch(0, 2, rows("x")),
        batch(3, 2, rows("x")),
        batch(1, 2, vec![]),
        batch(1, 2, too_many),
        batch(1, 2, vec![(a, 1, json!({"code":"A"})), (a, 1, json!({"code":"A"}))]),
        batch(1, 2, vec![(a, 1, json!("not an object"))]),
    ] {
        assert!(matches!(
            new.migrate_drafts(&admin, "qa", "Form", input).await,
            Err(EngineError::BadRequest(_))
        ));
    }
    for (writer, input) in [(&new, batch(1, 3, rows("x"))), (&old, batch(1, 2, rows("x")))] {
        assert!(matches!(
            writer.migrate_drafts(&admin, "qa", "Form", input).await,
            Err(EngineError::Conflict(_))
        ));
    }
    // One stale row rolls back the whole batch.
    let stale = batch(1, 2, vec![(a, 1, json!({"code":"A","note":"x"})), (b, 7, json!({"code":"B","note":"x"}))]);
    assert!(matches!(
        new.migrate_drafts(&admin, "qa", "Form", stale).await,
        Err(EngineError::Conflict(_))
    ));
    unchanged(&new, &admin, [a, b]).await;
    assert!(matches!(
        new.migrate_drafts(&editor, "qa", "Form", batch(1, 2, rows("x"))).await,
        Err(EngineError::Denied)
    ));
    new.upsert_permission(&admin, import_rule(false)).await.unwrap();
    assert!(matches!(
        new.migrate_drafts(&admin, "qa", "Form", batch(1, 2, rows("x"))).await,
        Err(EngineError::Denied)
    ));
    unchanged(&new, &admin, [a, b]).await;
    new.upsert_permission(&admin, import_rule(true)).await.unwrap();

    let events = store.list_outbox(tenant, 500).await.unwrap().len();
    assert_eq!(
        new.migrate_drafts(&admin, "qa", "Form", batch(1, 2, rows("migrated")))
            .await
            .unwrap(),
        2
    );
    for id in [a, b] {
        let doc = new.read(&admin, "qa", "Form", id).await.unwrap();
        assert_eq!((doc.version, doc.doctype_version), (2, 2));
        assert_eq!(doc.data["note"], "migrated");
        assert!(store
            .audit(tenant, "qa", "Form", id)
            .await
            .unwrap()
            .iter()
            .any(|e| e.action == "migrate" && e.version == 2));
    }
    let outbox = store.list_outbox(tenant, 500).await.unwrap();
    assert_eq!(outbox.len(), events + 2);
    assert_eq!(
        outbox
            .iter()
            .filter(|e| e.event_type == "document.updated" && e.version == 2)
            .count(),
        2
    );
    // Unique reservations moved with the drafts.
    assert!(new
        .create(&admin, "qa", "Form", json!({"code":"A"}), None)
        .await
        .is_err());
    // A stale replay cannot overwrite a later edit.
    new.update(&admin, "qa", "Form", a, 2, json!({"code":"A","note":"edited"}))
        .await
        .unwrap();
    assert!(matches!(
        new.migrate_drafts(&admin, "qa", "Form", batch(1, 2, rows("migrated"))).await,
        Err(EngineError::Conflict(_))
    ));
    let doc = new.read(&admin, "qa", "Form", a).await.unwrap();
    assert_eq!((doc.version, doc.data["note"].as_str()), (3, Some("edited")));
}

#[tokio::test]
async fn memory_draft_migration() {
    exercise(Arc::new(MemoryDocumentStore::new())).await;
}

#[tokio::test]
#[ignore = "requires PostgreSQL DATABASE_URL with a NOBYPASSRLS role"]
async fn postgres_draft_migration() {
    let store = PgDocumentStore::connect(&std::env::var("DATABASE_URL").unwrap())
        .await
        .unwrap();
    store.migrate().await.unwrap();
    exercise(Arc::new(store)).await;
}
