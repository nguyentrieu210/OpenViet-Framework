//! RLS-safe background transactional outbox dispatcher worker (SPEC 008).
//! Iterates over tracked active tenant scopes and invokes `DocumentService::dispatch_outbox`
//! inside each tenant's PostgreSQL RLS transaction without ever requiring BYPASSRLS.
use crate::auth::{Principal, Role};
use crate::service::DocumentService;
use std::sync::Arc;
use std::time::Duration;
use tokio::sync::watch;
use tokio::task::JoinHandle;
use uuid::Uuid;

pub fn spawn_archive_worker(
    service: Arc<DocumentService>,
    poll_interval: Duration,
    mut shutdown: watch::Receiver<bool>,
) -> JoinHandle<()> {
    tokio::spawn(async move {
        let mut ticker = tokio::time::interval(poll_interval);
        ticker.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
        loop {
            tokio::select! {
                _=shutdown.changed()=>{if *shutdown.borrow(){return;}},
                _=ticker.tick()=>{
                    for tenant in service.discover_all_tenants().await {
                        tokio::select! {
                            _=shutdown.changed()=>{if *shutdown.borrow(){return;}},
                            result=service.run_backup_archives(tenant,1)=>{if let Err(error)=result{eprintln!("archive-worker {tenant}: {error}");}}
                        }
                    }
                }
            }
        }
    })
}

pub fn spawn_outbox_worker(
    service: Arc<DocumentService>,
    poll_interval: Duration,
    seed_tenants: Vec<Uuid>,
    mut shutdown: watch::Receiver<bool>,
) -> JoinHandle<()> {
    tokio::spawn(async move {
        for tid in seed_tenants {
            service.track_tenant(tid).await;
        }
        let mut ticker = tokio::time::interval(poll_interval);
        ticker.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);

        loop {
            tokio::select! {
                _ = shutdown.changed() => {
                    if *shutdown.borrow() {
                        break;
                    }
                }
                _ = ticker.tick() => {
                    let tenants = service.discover_all_tenants().await;
                    for tenant_id in tenants {
                        let Ok(worker_actor) = Principal::from_verified(
                            tenant_id,
                            "system:outbox-worker".into(),
                            [Role::Admin],
                        ) else {
                            continue;
                        };
                        if let Err(err) = service.dispatch_outbox(&worker_actor, Some(50)).await {
                            eprintln!("outbox-worker error for tenant {tenant_id}: {err}");
                        }
                        if let Err(err) = service.enqueue_due_schedules(&worker_actor).await {
                            eprintln!("schedule-worker error for tenant {tenant_id}: {err}");
                        }
                        if let Err(err) = service.run_pending_jobs(&worker_actor, Some(20)).await {
                            eprintln!("job-worker error for tenant {tenant_id}: {err}");
                        }
                    }
                }
            }
        }
    })
}

/// Large-data steps have a separate executor so a snapshot does not stall notification/outbox delivery.
pub fn spawn_data_operation_worker(
    service: Arc<DocumentService>,
    poll_interval: Duration,
    seed_tenants: Vec<Uuid>,
    mut shutdown: watch::Receiver<bool>,
) -> JoinHandle<()> {
    tokio::spawn(async move {
        for tenant in seed_tenants {
            service.track_tenant(tenant).await;
        }
        let mut ticker = tokio::time::interval(poll_interval);
        ticker.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
        loop {
            tokio::select! {
                _=shutdown.changed()=>{if *shutdown.borrow(){break;}}
                _=ticker.tick()=>{
                    for tenant in service.discover_all_tenants().await {
                        tokio::select! {
                            _=shutdown.changed()=>{return;}
                            result=service.run_data_operations(tenant,Some(4))=>{
                                if let Err(error)=result {eprintln!("data-operation worker {tenant}: {error}");}
                            }
                        }
                    }
                }
            }
        }
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{CedarAuthorizer, CreateWebhookInput, MemoryDocumentStore, MockWebhookSender};
    use ovf_core::{AppManifest, AppRegistry};
    use serde_json::json;

    #[tokio::test]
    async fn background_outbox_worker_dispatches_and_shuts_down_cleanly() {
        let mut registry = AppRegistry::default();
        let manifest: AppManifest =
            serde_json::from_str(include_str!("../../../examples/demo-app/app.json")).unwrap();
        registry.register(manifest).unwrap();
        let mock_sender = Arc::new(MockWebhookSender::new());
        let service = Arc::new(
            DocumentService::new(
                Arc::new(registry),
                Arc::new(CedarAuthorizer::new().unwrap()),
                Arc::new(MemoryDocumentStore::new()),
            )
            .with_webhook_sender(mock_sender.clone()),
        );

        let tenant = Uuid::new_v4();
        let admin = Principal::from_verified(tenant, "admin".into(), [Role::Admin]).unwrap();
        service
            .create_webhook(
                &admin,
                CreateWebhookInput {
                    name: "BG Hook".into(),
                    target_url: "https://hooks.example.com/bg".into(),
                    event_types: vec!["document.created".into()],
                    signing_secret: "background-worker-secret-12345".into(),
                },
            )
            .await
            .unwrap();
        service
            .create(
                &admin,
                "demo",
                "Note",
                json!({"title": "Async dispatch"}),
                None,
            )
            .await
            .unwrap();

        let (tx, rx) = watch::channel(false);
        let handle = spawn_outbox_worker(service.clone(), Duration::from_millis(25), vec![], rx);

        // Wait briefly for the background worker tick to claim & deliver the outbox event
        for _ in 0..20 {
            if !mock_sender.calls().await.is_empty() {
                break;
            }
            tokio::time::sleep(Duration::from_millis(20)).await;
        }
        assert_eq!(mock_sender.calls().await.len(), 1);

        let _ = tx.send(true);
        handle.await.unwrap();
    }
}
