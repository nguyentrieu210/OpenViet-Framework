use ovf_core::{AppManifest, AppRegistry};
use ovf_engine::{
    archives::ArchiveCreateInput, CedarAuthorizer, DocumentService, DocumentStore,
    MemoryDocumentStore, PgDocumentStore, Principal, Role,
};
use std::sync::Arc;
use uuid::Uuid;

async fn exercise(store: Arc<dyn DocumentStore>, other: Arc<dyn DocumentStore>) {
    let tenant = Uuid::new_v4();
    let actor =
        Principal::from_verified(tenant, "archive-worker-test".into(), [Role::Admin]).unwrap();
    let mut registry = AppRegistry::default();
    let app: AppManifest =
        serde_json::from_str(include_str!("../../../examples/demo-app/app.json")).unwrap();
    registry.register(app).unwrap();
    let service = DocumentService::new(
        Arc::new(registry),
        Arc::new(CedarAuthorizer::new().unwrap()),
        other,
    );
    let created = service
        .create_backup_archive(
            &actor,
            ArchiveCreateInput {
                label: None,
                import_manifest: None,
            },
        )
        .await
        .unwrap();
    let mut stale = store.archive_read(tenant, created.id).await.unwrap();
    let revision = stale.revision;
    stale.status = "running".into();
    stale.lease_token = Some(Uuid::new_v4());
    stale.lease_until = Some(chrono::Utc::now() - chrono::Duration::hours(1));
    store.archive_save(stale, revision).await.unwrap();

    // A restore can legitimately exceed the timestamp lease while the live
    // worker owns its advisory guard. Another replica must not steal it.
    let guard = store
        .try_lock_archive_job(tenant, created.id)
        .await
        .unwrap()
        .unwrap();
    assert_eq!(service.run_backup_archives(tenant, 1).await.unwrap(), 0);
    assert_eq!(
        store.archive_read(tenant, created.id).await.unwrap().status,
        "running"
    );
    let independent = store
        .try_lock_archive_job(tenant, Uuid::new_v4())
        .await
        .unwrap();
    assert!(independent.is_some());
    drop(independent);
    drop(guard);

    // Dropping a PostgreSQL transaction queues its rollback. Retry briefly to
    // observe recovery without assuming the connection has flushed already.
    let mut recovered = false;
    for _ in 0..50 {
        if service.run_backup_archives(tenant, 1).await.unwrap() == 1 {
            recovered = true;
            break;
        }
        tokio::time::sleep(std::time::Duration::from_millis(10)).await;
    }
    assert!(recovered);
    assert_eq!(
        store.archive_read(tenant, created.id).await.unwrap().status,
        "ready"
    );
}

#[tokio::test]
async fn archive_live_worker_excludes_expired_lease_reclaim_and_drop_recovers() {
    let store = Arc::new(MemoryDocumentStore::new());
    exercise(store.clone(), store).await;
}

#[tokio::test]
#[ignore = "requires DATABASE_URL with NOBYPASSRLS"]
async fn postgres_archive_worker_guard_coordinates_separate_instances() {
    let url = std::env::var("DATABASE_URL").expect("DATABASE_URL");
    let store = Arc::new(PgDocumentStore::connect(&url).await.unwrap());
    store.migrate().await.unwrap();
    let other = Arc::new(PgDocumentStore::connect(&url).await.unwrap());
    exercise(store, other).await;
}
