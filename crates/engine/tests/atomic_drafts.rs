use ovf_core::AppRegistry;
use ovf_engine::{
    service::batch::DraftInput, CedarAuthorizer, DocumentService, DocumentStore, EngineError,
    MemoryDocumentStore, PgDocumentStore, Principal, Role,
};
use serde_json::json;
use std::sync::Arc;
use uuid::Uuid;

async fn exercise(store: Arc<dyn DocumentStore>) {
    let actor = Principal::from_verified(Uuid::new_v4(), "qa".into(), [Role::Admin]).unwrap();
    let mut registry = AppRegistry::default();
    registry.register(serde_json::from_value(json!({
        "id":"factory","label":"Factory","version":1,"doctypes":[
          {"name":"Receipt","label":"Receipt","version":1,"naming_series":"GR-.####",
            "fields":[{"name":"code","label":"Code","field_type":"text","unique":true,"required":true}]},
          {"name":"Movement","label":"Movement","version":1,"unique_together":[["code","line"]],
            "fields":[{"name":"code","label":"Code","field_type":"text","required":true},{"name":"line","label":"Line","field_type":"integer","required":true}]}
        ]
    })).unwrap()).unwrap();
    let service = DocumentService::new(
        Arc::new(registry),
        Arc::new(CedarAuthorizer::new().unwrap()),
        store,
    );
    service
        .create(
            &actor,
            "factory",
            "Movement",
            json!({"code":"P","line":1}),
            None,
        )
        .await
        .unwrap();
    let rows = |line| {
        vec![
            DraftInput {
                app: "factory".into(),
                doctype: "Receipt".into(),
                data: json!({"code":"R"}),
            },
            DraftInput {
                app: "factory".into(),
                doctype: "Movement".into(),
                data: json!({"code":"P","line":line}),
            },
        ]
    };
    assert!(matches!(
        service.create_drafts(&actor, "batch", rows(1)).await,
        Err(EngineError::Conflict(_))
    ));
    assert_eq!(service.list_outbox(&actor, None).await.unwrap().len(), 1);
    let (one, two) = tokio::join!(
        service.create_drafts(&actor, "batch", rows(2)),
        service.create_drafts(&actor, "batch", rows(2))
    );
    let one = one.unwrap();
    let two = two.unwrap();
    assert_ne!(one.replayed, two.replayed);
    assert_eq!(one.ids, two.ids);
    assert_eq!(one.ids.len(), 2);
    let receipt = service
        .read(&actor, "factory", "Receipt", one.ids[0])
        .await
        .unwrap();
    assert_eq!(receipt.doc_no.as_deref(), Some("GR-0001"));
    assert!(service
        .read(&actor, "factory", "Movement", one.ids[1])
        .await
        .is_ok());
    assert!(matches!(
        service.create_drafts(&actor, "batch", rows(3)).await,
        Err(EngineError::Conflict(_))
    ));
    assert_eq!(service.list_outbox(&actor, None).await.unwrap().len(), 3);
}

#[tokio::test]
async fn memory_atomic_drafts() {
    exercise(Arc::new(MemoryDocumentStore::new())).await;
}

#[tokio::test]
#[ignore = "requires disposable PostgreSQL DATABASE_URL with NOBYPASSRLS"]
async fn postgres_atomic_drafts() {
    let store = PgDocumentStore::connect(&std::env::var("DATABASE_URL").unwrap())
        .await
        .unwrap();
    store.migrate().await.unwrap();
    exercise(Arc::new(store)).await;
}
