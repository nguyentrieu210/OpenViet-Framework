use ovf_core::{AppManifest, AppRegistry};
use ovf_engine::{
    CedarAuthorizer, DocumentService, DocumentStore, EngineError, InstallAppInput, ListQuery,
    MemoryDocumentStore, PgDocumentStore, Principal, Role,
};
use serde_json::json;
use std::sync::Arc;
use uuid::Uuid;

async fn verify_availability(store: Arc<dyn DocumentStore>) {
    let mut registry = AppRegistry::default();
    registry.register(serde_json::from_value::<AppManifest>(json!({
        "id":"availability","label":"Availability","version":1,"doctypes":[{
            "name":"Note","label":"Note","version":1,"fields":[{"name":"title","label":"Title","field_type":"text","required":true}]
        }]
    })).unwrap()).unwrap();
    let svc = DocumentService::new(
        Arc::new(registry),
        Arc::new(CedarAuthorizer::new().unwrap()),
        store,
    );
    let tenant = Uuid::new_v4();
    let admin = Principal::from_verified(tenant, "admin".into(), [Role::Admin]).unwrap();
    let other = Principal::from_verified(Uuid::new_v4(), "other".into(), [Role::Admin]).unwrap();
    let doc = svc
        .create(
            &admin,
            "availability",
            "Note",
            json!({"title":"Preserved"}),
            None,
        )
        .await
        .unwrap();
    svc.install_or_upgrade_app(
        &admin,
        InstallAppInput {
            app_id: "availability".into(),
            enabled: Some(false),
            settings: json!({}),
        },
    )
    .await
    .unwrap();
    assert!(!svc
        .application_is_enabled(tenant, "availability")
        .await
        .unwrap());
    assert!(svc
        .application_is_enabled(other.tenant_id(), "availability")
        .await
        .unwrap());
    assert!(matches!(
        svc.read(&admin, "availability", "Note", doc.id).await,
        Err(EngineError::Denied)
    ));
    assert!(matches!(
        svc.list(
            &admin,
            "availability",
            "Note",
            ListQuery::bounded(None, None, None)
        )
        .await,
        Err(EngineError::Denied)
    ));
    assert!(matches!(
        svc.create(
            &admin,
            "availability",
            "Note",
            json!({"title":"Blocked"}),
            None
        )
        .await,
        Err(EngineError::Denied)
    ));
    svc.install_or_upgrade_app(
        &admin,
        InstallAppInput {
            app_id: "availability".into(),
            enabled: Some(true),
            settings: json!({}),
        },
    )
    .await
    .unwrap();
    assert_eq!(
        svc.read(&admin, "availability", "Note", doc.id)
            .await
            .unwrap()
            .data["title"],
        "Preserved"
    );
    svc.uninstall_app(&admin, "availability").await.unwrap();
    assert!(!svc
        .application_is_enabled(tenant, "availability")
        .await
        .unwrap());
    assert!(matches!(
        svc.read(&admin, "availability", "Note", doc.id).await,
        Err(EngineError::Denied)
    ));
}
#[tokio::test]
async fn memory_disabled_application_blocks_direct_api_and_retains_data() {
    verify_availability(Arc::new(MemoryDocumentStore::new())).await;
}
#[tokio::test]
#[ignore = "requires disposable PostgreSQL DATABASE_URL with NOBYPASSRLS"]
async fn postgres_disabled_application_blocks_direct_api_and_retains_data() {
    let store = PgDocumentStore::connect(&std::env::var("DATABASE_URL").expect("DATABASE_URL"))
        .await
        .unwrap();
    store.migrate().await.unwrap();
    verify_availability(Arc::new(store)).await;
}
