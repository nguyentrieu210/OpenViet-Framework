mod admin;
mod attachments;
mod documents;
mod outbox;
mod permissions;
mod platform;
mod reports;
mod schema;
mod workflow;

use crate::authz::CedarAuthorizer;
use crate::blob::{BlobStore, MemoryBlobStore};
use crate::error::{EngineError, Result};
use crate::model::{DocumentRecord, RealtimeEvent};
use crate::store::DocumentStore;
use crate::webhooks::{HttpWebhookSender, WebhookSender};
use chrono::Utc;
use ovf_core::{AppRegistry, RegisteredDocType, CUSTOM_APP_ID};
use std::collections::BTreeSet;
use std::sync::Arc;
use tokio::sync::{broadcast, RwLock};
use uuid::Uuid;

pub struct DocumentService {
    registry: Arc<AppRegistry>,
    authorizer: Arc<CedarAuthorizer>,
    store: Arc<dyn DocumentStore>,
    blobs: Arc<dyn BlobStore>,
    webhook_sender: Arc<dyn WebhookSender>,
    events_tx: broadcast::Sender<RealtimeEvent>,
    active_tenants: RwLock<BTreeSet<Uuid>>,
    outbox_retry_delay_secs: i32,
}

impl DocumentService {
    pub fn new(
        registry: Arc<AppRegistry>,
        authorizer: Arc<CedarAuthorizer>,
        store: Arc<dyn DocumentStore>,
    ) -> Self {
        let sender: Arc<dyn WebhookSender> = match HttpWebhookSender::new() {
            Ok(http) => Arc::new(http),
            Err(_) => Arc::new(crate::webhooks::MockWebhookSender::new()),
        };
        let (events_tx, _) = broadcast::channel(256);
        Self {
            registry,
            authorizer,
            store,
            blobs: Arc::new(MemoryBlobStore::new()),
            webhook_sender: sender,
            events_tx,
            active_tenants: RwLock::new(BTreeSet::new()),
            outbox_retry_delay_secs: 15,
        }
    }

    pub fn with_outbox_retry_delay_secs(mut self, secs: i32) -> Self {
        self.outbox_retry_delay_secs = secs.max(0);
        self
    }

    pub async fn track_tenant(&self, tenant_id: Uuid) {
        self.active_tenants.write().await.insert(tenant_id);
        let _ = self.store.record_tenant(tenant_id).await;
    }

    pub async fn tracked_tenants(&self) -> Vec<Uuid> {
        self.active_tenants.read().await.iter().copied().collect()
    }

    /// P1-01: Combines in-memory active tenants with the durable `ovf.tenant_index` table so
    /// outbox workers resume processing all tenants immediately after a restart.
    pub async fn discover_all_tenants(&self) -> Vec<Uuid> {
        let mut all: BTreeSet<Uuid> = self.active_tenants.read().await.iter().copied().collect();
        if let Ok(indexed) = self.store.list_indexed_tenants().await {
            all.extend(indexed);
        }
        all.into_iter().collect()
    }

    pub fn subscribe_events(&self) -> broadcast::Receiver<RealtimeEvent> {
        self.events_tx.subscribe()
    }

    pub(super) async fn emit_event(&self, rec: &DocumentRecord, event_type: &str, actor_id: &str) {
        self.active_tenants.write().await.insert(rec.tenant_id);
        let _ = self.store.record_tenant(rec.tenant_id).await;
        let _ = self.events_tx.send(RealtimeEvent {
            tenant_id: rec.tenant_id,
            app: rec.app.clone(),
            doctype: rec.doctype.clone(),
            document_id: rec.id,
            version: rec.version,
            event_type: event_type.to_string(),
            actor_id: actor_id.to_string(),
            timestamp: Utc::now(),
        });
    }

    pub fn with_blobs(mut self, blobs: Arc<dyn BlobStore>) -> Self {
        self.blobs = blobs;
        self
    }

    pub fn with_webhook_sender(mut self, sender: Arc<dyn WebhookSender>) -> Self {
        self.webhook_sender = sender;
        self
    }

    pub(super) async fn resolve_standalone_doctype(
        &self,
        tenant_id: Uuid,
        app: &str,
        doctype: &str,
    ) -> Result<(Option<AppRegistry>, RegisteredDocType)> {
        let (custom_registry, registered) = if app == CUSTOM_APP_ID {
            let custom_docs = self.store.list_custom_doctypes(tenant_id).await?;
            let reg = self
                .registry
                .with_custom_doctypes(custom_docs)
                .map_err(EngineError::Internal)?;
            let found = reg
                .doctype(app, doctype)
                .ok_or_else(|| EngineError::DocTypeNotFound {
                    app: app.into(),
                    doctype: doctype.into(),
                })?;
            (Some(reg), found)
        } else {
            let found = self
                .registry
                .doctype(app, doctype)
                .ok_or_else(|| EngineError::DocTypeNotFound {
                    app: app.into(),
                    doctype: doctype.into(),
                })?;
            (None, found)
        };
        if registered.metadata.is_child {
            return Err(EngineError::BadRequest(format!(
                "child DocType {}.{} cannot be accessed standalone",
                registered.app, registered.metadata.name
            )));
        }
        Ok((custom_registry, registered))
    }

    pub(super) fn active_registry<'a>(&'a self, custom: &'a Option<AppRegistry>) -> &'a AppRegistry {
        custom.as_ref().unwrap_or(&self.registry)
    }
}