use chrono::Utc;
use ovf_core::AppRegistry;
use ovf_engine::{
    ecosystem::{DeliveryDestination, DeliveryResult, EventKind, IntakeStatus, SourceEvent},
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

async fn delivery(service: &DocumentService, admin: &Principal, source: Uuid) -> (String, i32, Option<i32>) {
    let rows = service.ecosystem_deliveries(admin, "gis", source, 10).await.unwrap();
    assert_eq!(rows.len(), 1);
    (rows[0].status.clone(), rows[0].attempts, rows[0].http_status)
}

#[tokio::test]
#[ignore = "requires PostgreSQL DATABASE_URL with a NOBYPASSRLS role"]
async fn postgres_replaced_forwarding_lease_cannot_settle_the_newer_attempt() {
    let store = Arc::new(
        PgDocumentStore::connect(&std::env::var("DATABASE_URL").unwrap())
            .await
            .unwrap(),
    );
    store.migrate().await.unwrap();
    let service = DocumentService::new(
        Arc::new(AppRegistry::default()),
        Arc::new(CedarAuthorizer::new().unwrap()),
        store.clone(),
    );
    let tenant = Uuid::new_v4();
    let destination = DeliveryDestination {
        binding: "gis".into(),
        tenant_id: tenant,
        source_tenant_id: Uuid::new_v4(),
        digest: "erp-route".into(),
    };
    let event = SourceEvent {
        version: 1,
        source_tenant_id: destination.source_tenant_id,
        id: Uuid::new_v4(),
        resource_id: Uuid::new_v4(),
        resource_version: 1,
        kind: EventKind::SurveyCompleted,
        occurred_at: Utc::now(),
    };
    assert_eq!(
        service
            .record_ecosystem_event_with_delivery(tenant, "gis", event, Some(&destination))
            .await
            .unwrap(),
        IntakeStatus::Recorded
    );
    let stale = service.claim_ecosystem_delivery(&destination).await.unwrap().unwrap();
    assert_eq!(stale.attempts, 1);
    assert!(service.claim_ecosystem_delivery(&destination).await.unwrap().is_none());

    let mut tx = store.pool().begin().await.unwrap();
    sqlx::query("SELECT set_config('app.tenant_id', $1, true)")
        .bind(tenant.to_string())
        .execute(&mut *tx)
        .await
        .unwrap();
    sqlx::query("UPDATE ovf.ecosystem_delivery SET lease_until = now() - interval '1 second' WHERE tenant_id = $1")
        .bind(tenant)
        .execute(&mut *tx)
        .await
        .unwrap();
    tx.commit().await.unwrap();
    let fresh = service.claim_ecosystem_delivery(&destination).await.unwrap().unwrap();
    assert_eq!((fresh.event_id, fresh.attempts), (stale.event_id, 2));
    assert_ne!(fresh.lease_token, stale.lease_token);

    let admin = Principal::from_verified(tenant, "admin".into(), [Role::Admin]).unwrap();
    let source = destination.source_tenant_id;
    let failed = DeliveryResult {
        status: "failed",
        http_status: Some(500),
        error_code: Some("stale_worker"),
        retry_seconds: 0,
    };
    service.finish_ecosystem_delivery(&destination, &stale, failed).await.unwrap();
    assert_eq!(delivery(&service, &admin, source).await, ("sending".to_string(), 2, None));
    let delivered = DeliveryResult {
        status: "delivered",
        http_status: Some(200),
        error_code: None,
        retry_seconds: 0,
    };
    service.finish_ecosystem_delivery(&destination, &fresh, delivered).await.unwrap();
    assert_eq!(delivery(&service, &admin, source).await, ("delivered".to_string(), 2, Some(200)));
}
