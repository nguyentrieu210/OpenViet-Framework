mod access;
mod activity;
mod admin;
mod archives;
mod attachment_references;
mod attachments;
mod drive;
mod backup;
pub mod batch;
mod data_operation_execution;
mod data_operation_xlsx;
mod data_operations;
mod data_scheduled_report;
mod document_derivation;
mod documents;
pub mod draft_migration;
mod ecosystem;
pub mod form_layout;
mod job_authority;
mod mail_delivery;
mod organizations;
pub mod structure;
mod schedules;
mod security;
pub use document_derivation::DeriveDocumentInput;
mod data_transfer;
mod global_search;
pub use data_transfer::{ImportError, ImportInput, ImportResult, ImportRowResult};
pub use global_search::{GlobalSearchInput, GlobalSearchItem, GlobalSearchResult};
mod experience;
mod marketplace;
mod outbox;
mod permissions;
mod platform;
mod report_execution;
mod reports;
mod schema;
mod website;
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

/// Pure fixture preparation for SDK tests. Does not grant authority, resolve
/// live Links, persist a document, or substitute for validating the result.
pub fn prepare_fixture(doc: &ovf_core::DocType, mut data: serde_json::Value) -> Result<serde_json::Value> {
    schema::apply_schema_defaults(doc, &mut data);
    documents::calculate(doc, &mut data)?;
    Ok(data)
}

pub struct DocumentService {
    pub marketplace: Arc<crate::marketplace::MarketplaceCatalog>,
    pub billing: Option<Arc<crate::billing::StripeBilling>>,
    data_limits: crate::data_operations::DataOperationLimits,
    data_worker_lock: tokio::sync::Mutex<()>,
    pub(crate) controllers: std::collections::BTreeMap<(String, String), Arc<dyn crate::controller::DocTypeController>>,
    pub(crate) validation_hooks: Option<Arc<dyn crate::hooks::DocumentValidationHooks>>,
    registry: Arc<AppRegistry>,
    authorizer: Arc<CedarAuthorizer>,
    store: Arc<dyn DocumentStore>,
    blobs: Arc<dyn BlobStore>,
    pub team_chat: Option<crate::store::team_chat::TeamChat>,
    pub object_drive: Option<crate::store::objects::ObjectDrive>,
    webhook_sender: Arc<dyn WebhookSender>,
    mail_sender: Arc<dyn crate::mail::MailSender>,
    events_tx: broadcast::Sender<RealtimeEvent>,
    active_tenants: RwLock<BTreeSet<Uuid>>,
    workflow_only: BTreeSet<String>,
    outbox_retry_delay_secs: i32,
    archive_jobs_lock: tokio::sync::Mutex<()>,
}

impl DocumentService {
    pub async fn ready_for_writes(&self) -> bool {
        self.store.ready_for_writes().await
    }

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
            marketplace: Arc::new(crate::marketplace::MarketplaceCatalog::default()),
            billing: None,
            data_limits: crate::data_operations::DataOperationLimits::default(),
            data_worker_lock: tokio::sync::Mutex::new(()),
            controllers: Default::default(),
            validation_hooks: None,
            registry,
            authorizer,
            store,
            blobs: Arc::new(MemoryBlobStore::new()),
            team_chat: None,
            object_drive: None,
            webhook_sender: sender,
            mail_sender: Arc::new(crate::mail::DisabledMailSender),
            events_tx,
            active_tenants: RwLock::new(BTreeSet::new()),
            workflow_only: BTreeSet::new(),
            outbox_retry_delay_secs: 15,
            archive_jobs_lock: tokio::sync::Mutex::new(()),
        }
    }

    /// Require declared transitions even for internal, import and MCP callers.
    pub fn with_required_workflows(mut self, apps: &[&str]) -> Self {
        self.workflow_only.extend(apps.iter().map(|app| app.to_string()));
        self
    }

    /// A generic HTTP runtime must honor tenant-published and SDK workflows.
    /// Embedders can still choose explicit application scopes via with_required_workflows.
    pub fn with_all_declared_workflows(mut self) -> Self {
        self.workflow_only.insert(CUSTOM_APP_ID.into());
        self.workflow_only.extend(self.registry.applications().into_iter().map(|app| app.id));
        self
    }

    pub fn with_data_operation_limits(
        mut self,
        limits: crate::data_operations::DataOperationLimits,
    ) -> Self {
        self.data_limits = limits;
        self
    }

    pub fn with_outbox_retry_delay_secs(mut self, secs: i32) -> Self {
        self.outbox_retry_delay_secs = secs.max(0);
        self
    }
    pub fn with_validation_hooks(
        mut self,
        hooks: Arc<dyn crate::hooks::DocumentValidationHooks>,
    ) -> Self {
        self.validation_hooks = Some(hooks);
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

    pub fn with_mail_sender(mut self, sender: Arc<dyn crate::mail::MailSender>) -> Self {
        self.mail_sender = sender;
        self
    }

    pub fn with_marketplace(
        mut self,
        catalog: Arc<crate::marketplace::MarketplaceCatalog>,
        billing: Option<Arc<crate::billing::StripeBilling>>,
    ) -> Self {
        self.marketplace = catalog;
        self.billing = billing;
        self
    }

    pub fn with_blobs(mut self, blobs: Arc<dyn BlobStore>) -> Self {
        self.blobs = blobs;
        self
    }

    pub fn with_webhook_sender(mut self, sender: Arc<dyn WebhookSender>) -> Self {
        self.webhook_sender = sender;
        self
    }

    /// Registry apps without a tenant override remain available for backwards compatibility.
    /// An explicit disabled entry is authoritative for every document operation.
    pub async fn application_is_enabled(&self, tenant_id: Uuid, app: &str) -> Result<bool> {
        if self.marketplace.current(app).is_some() {
            return Ok(self.active_marketplace_release(tenant_id, app).await?.is_some());
        }
        let installed = self.store.list_installed_apps(tenant_id).await?;
        let entry = installed.iter().find(|entry| entry.app_id == app);
        Ok(entry.is_none_or(|entry| entry.enabled && entry.settings["marketplace_digest"].is_null()))
    }

    pub(super) async fn resolve_standalone_doctype(
        &self,
        tenant_id: Uuid,
        app: &str,
        doctype: &str,
    ) -> Result<(Option<AppRegistry>, RegisteredDocType)> {
        if !self.application_is_enabled(tenant_id, app).await? {
            return Err(EngineError::Denied);
        }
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
            let extended = self.registry_for_layout(tenant_id,app,doctype).await?;
            let found = self.active_registry(&extended).doctype(app, doctype).ok_or_else(|| {
                EngineError::DocTypeNotFound {
                    app: app.into(),
                    doctype: doctype.into(),
                }
            })?;
            (extended, found)
        };
        if registered.metadata.is_child {
            return Err(EngineError::BadRequest(format!(
                "child DocType {}.{} cannot be accessed standalone",
                registered.app, registered.metadata.name
            )));
        }
        Ok((custom_registry, registered))
    }

    pub(super) fn active_registry<'a>(
        &'a self,
        custom: &'a Option<AppRegistry>,
    ) -> &'a AppRegistry {
        custom.as_ref().unwrap_or(&self.registry)
    }
}
