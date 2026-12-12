use ovf_core::AppRegistry;
use ovf_engine::{
    model::InstallAppInput, CedarAuthorizer, DocumentService, DocumentStore, EngineError,
    MemoryDocumentStore, PgDocumentStore, Principal, Role,
};
use serde_json::json;
use std::sync::Arc;
use uuid::Uuid;

async fn exercise(store: Arc<dyn DocumentStore>) {
    let tenant = Uuid::new_v4();
    let admin = Principal::from_verified(tenant, "installer".into(), [Role::Admin]).unwrap();
    let other =
        Principal::from_verified(Uuid::new_v4(), "installer".into(), [Role::Admin]).unwrap();
    let writer = |version: u32| {
        let mut registry = AppRegistry::default();
        registry
            .register(
                serde_json::from_value(json!({
                    "id":"qa","label":"QA","version":version,"doctypes":[
                      {"name":"Form","label":"Form","version":version,"fields":[
                        {"name":"title","label":"Title","field_type":"text","required":true}
                      ]}
                    ]
                }))
                .unwrap(),
            )
            .unwrap();
        DocumentService::new(
            Arc::new(registry),
            Arc::new(CedarAuthorizer::new().unwrap()),
            store.clone(),
        )
    };
    let old = writer(1);
    let new = writer(2);
    let install = |settings| InstallAppInput {
        app_id: "qa".into(),
        enabled: Some(true),
        settings,
    };
    old.install_or_upgrade_app(&admin, install(json!({})))
        .await
        .unwrap();
    let data = json!({"title":"Sample"});
    let previous = old
        .create(&admin, "qa", "Form", data.clone(), None)
        .await
        .unwrap();
    let current = new
        .create(&admin, "qa", "Form", data.clone(), None)
        .await
        .unwrap();
    assert!(matches!(
        old.update(&admin, "qa", "Form", current.id, 1, data.clone())
            .await,
        Err(EngineError::Conflict(_))
    ));
    assert!(new
        .install_or_upgrade_app(&admin, install(json!({"ovf_write_floor":{"Form":3}})))
        .await
        .is_err());
    new.install_or_upgrade_app(&admin, install(json!({"ovf_write_floor":{"Form":2}})))
        .await
        .unwrap();
    assert!(matches!(
        old.install_or_upgrade_app(&admin, install(json!({}))).await,
        Err(EngineError::Conflict(_))
    ));
    assert!(matches!(
        old.update(&admin, "qa", "Form", previous.id, 1, data.clone())
            .await,
        Err(EngineError::Conflict(_))
    ));
    assert!(matches!(
        old.create(&admin, "qa", "Form", data.clone(), None).await,
        Err(EngineError::Conflict(_))
    ));
    assert_eq!(
        new.update(&admin, "qa", "Form", previous.id, 1, data.clone())
            .await
            .unwrap()
            .doctype_version,
        2
    );
    assert_eq!(
        old.create(&other, "qa", "Form", data, None)
            .await
            .unwrap()
            .doctype_version,
        1
    );
}

#[tokio::test]
async fn memory_writer_floor() {
    exercise(Arc::new(MemoryDocumentStore::new())).await;
}

#[tokio::test]
#[ignore = "requires disposable PostgreSQL"]
async fn postgres_writer_floor() {
    let store = PgDocumentStore::connect(&std::env::var("DATABASE_URL").unwrap())
        .await
        .unwrap();
    store.migrate().await.unwrap();
    exercise(Arc::new(store)).await;
}
