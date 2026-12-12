use chrono::Utc;
use ovf_core::AppRegistry;
use ovf_engine::{
    ecosystem::{EventKind, IntakeStatus, SourceEvent},
    CedarAuthorizer, DocumentService, EngineError, PgDocumentStore, Principal, Role,
};
use std::sync::Arc;
use uuid::Uuid;

#[tokio::test]
#[ignore = "requires PostgreSQL DATABASE_URL with a NOBYPASSRLS role"]
async fn postgres_ecosystem_replay_and_revision_reservation_are_atomic() {
    let store = PgDocumentStore::connect(&std::env::var("DATABASE_URL").unwrap())
        .await
        .unwrap();
    store.migrate().await.unwrap();
    let service = DocumentService::new(
        Arc::new(AppRegistry::default()),
        Arc::new(CedarAuthorizer::new().unwrap()),
        Arc::new(store),
    );
    let tenant = Uuid::new_v4();
    let event = SourceEvent {
        version: 1,
        source_tenant_id: Uuid::new_v4(),
        id: Uuid::new_v4(),
        resource_id: Uuid::new_v4(),
        resource_version: 3,
        kind: EventKind::SurveyAssigned,
        occurred_at: Utc::now(),
    };
    let (first, second) = tokio::join!(
        service.record_ecosystem_event(tenant, "gis", event.clone()),
        service.record_ecosystem_event(tenant, "gis", event.clone()),
    );
    let (first, second) = (first.unwrap(), second.unwrap());
    assert!(matches!(
        (first, second),
        (IntakeStatus::Recorded, IntakeStatus::Replay)
            | (IntakeStatus::Replay, IntakeStatus::Recorded)
    ));
    let conflicting = SourceEvent {
        id: Uuid::new_v4(),
        ..event.clone()
    };
    assert!(matches!(
        service
            .record_ecosystem_event(tenant, "gis", conflicting)
            .await,
        Err(EngineError::Conflict(_))
    ));
    let last = SourceEvent {
        id: Uuid::new_v4(),
        resource_version: 2,
        ..event
    };
    assert_eq!(
        service
            .record_ecosystem_event(tenant, "gis", last)
            .await
            .unwrap(),
        IntakeStatus::Recorded
    );
    let admin = Principal::from_verified(tenant, "admin".into(), [Role::Admin]).unwrap();
    let outsider = Principal::from_verified(Uuid::new_v4(), "admin".into(), [Role::Admin]).unwrap();
    assert_eq!(
        service
            .list_ecosystem_receipts(&admin, "gis", 50)
            .await
            .unwrap()
            .len(),
        2
    );
    assert!(service
        .list_ecosystem_receipts(&outsider, "gis", 50)
        .await
        .unwrap()
        .is_empty());
}
