use ovf_core::{AppManifest, AppRegistry};
use ovf_engine::{
    CedarAuthorizer, DocumentRecord, DocumentService, DocumentStore, ImportInput,
    MemoryDocumentStore, PgDocumentStore, Principal, Role,
};
use serde_json::{json, Value};
use std::sync::Arc;
use uuid::Uuid;

async fn verify_update_import_uniqueness(store: Arc<dyn DocumentStore>) {
    let mut registry = AppRegistry::default();
    registry
        .register(
            serde_json::from_str::<AppManifest>(include_str!(
                "../../../examples/demo-app/app.json"
            ))
            .unwrap(),
        )
        .unwrap();
    let service = DocumentService::new(
        Arc::new(registry),
        Arc::new(CedarAuthorizer::new().unwrap()),
        store,
    );
    let actor = Principal::from_verified(Uuid::new_v4(), "editor".into(), [Role::Editor]).unwrap();
    let first = category(&service, &actor, "FIRST").await;
    let second = category(&service, &actor, "SECOND").await;
    category(&service, &actor, "OCCUPIED").await;

    let duplicates = service
        .update_import(
            &actor,
            "demo",
            "Category",
            batch(vec![change(&first, " COMMON "), change(&second, "COMMON")]),
            false,
        )
        .await
        .unwrap();
    assert_eq!(duplicates.valid_rows, 1);
    assert_eq!(duplicates.failed_rows, 1);
    assert_eq!(duplicates.rows[1].errors[0].code, "conflict");

    // Neither a rejected claim nor a stale update can release an existing reservation.
    let unavailable = service
        .update_import(
            &actor,
            "demo",
            "Category",
            batch(vec![change(&first, "OCCUPIED"), change(&second, "FIRST")]),
            false,
        )
        .await
        .unwrap();
    assert_eq!(unavailable.valid_rows, 0);
    assert!(unavailable
        .rows
        .iter()
        .all(|row| row.errors[0].code == "conflict"));
    let mut stale = change(&first, "AVAILABLE");
    stale["version"] = json!(first.version + 1);
    let stale_release = service
        .update_import(
            &actor,
            "demo",
            "Category",
            batch(vec![stale, change(&second, "FIRST")]),
            false,
        )
        .await
        .unwrap();
    assert_eq!(stale_release.valid_rows, 0);

    let oversized = service
        .update_import(
            &actor,
            "demo",
            "Category",
            batch(vec![change(&first, &"ặ".repeat(201))]),
            false,
        )
        .await
        .unwrap();
    assert_eq!(oversized.failed_rows, 1);
    assert_eq!(oversized.rows[0].errors[0].code, "invalid_row");

    let sequential = batch(vec![change(&first, "AVAILABLE"), change(&second, "FIRST")]);
    let preview = service
        .update_import(&actor, "demo", "Category", sequential.clone(), false)
        .await
        .unwrap();
    assert_eq!(preview.valid_rows, 2);
    assert_eq!(preview.applied_rows, 0);
    let before = service
        .read(&actor, "demo", "Category", first.id)
        .await
        .unwrap();
    assert_eq!(before.version, first.version);
    assert_eq!(before.data["category_code"], "FIRST");
    let applied = service
        .update_import(&actor, "demo", "Category", sequential, true)
        .await
        .unwrap();
    assert_eq!(applied.applied_rows, 2);
    let second_updated = service
        .read(&actor, "demo", "Category", second.id)
        .await
        .unwrap();
    assert_eq!(second_updated.version, second.version + 1);
    assert_eq!(second_updated.data["category_code"], "FIRST");
    let retain_owned = service
        .update_import(
            &actor,
            "demo",
            "Category",
            batch(vec![change(&second_updated, "FIRST")]),
            false,
        )
        .await
        .unwrap();
    assert_eq!(retain_owned.valid_rows, 1);
}

fn change(document: &DocumentRecord, code: &str) -> Value {
    json!({ "id": document.id, "version": document.version, "category_code": code })
}

fn batch(rows: Vec<Value>) -> ImportInput {
    ImportInput {
        batch_id: Uuid::new_v4(),
        rows,
        mapping: None,
        source_utc_offset: None,
    }
}

async fn category(service: &DocumentService, actor: &Principal, code: &str) -> DocumentRecord {
    service
        .create(
            actor,
            "demo",
            "Category",
            json!({ "category_code": code, "category_name": code }),
            None,
        )
        .await
        .unwrap()
}

#[tokio::test]
async fn memory_update_import_preview_matches_sequential_unique_ownership() {
    verify_update_import_uniqueness(Arc::new(MemoryDocumentStore::new())).await;
}

#[tokio::test]
#[ignore = "requires disposable NOBYPASSRLS PostgreSQL"]
async fn postgres_update_import_preview_matches_sequential_unique_ownership() {
    let database = std::env::var("DATABASE_URL").expect("DATABASE_URL");
    let store = Arc::new(PgDocumentStore::connect(&database).await.unwrap());
    store.migrate().await.unwrap();
    verify_update_import_uniqueness(store).await;
}
