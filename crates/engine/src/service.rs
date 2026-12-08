use crate::auth::Principal;
use crate::authz::{Action, CedarAuthorizer};
use crate::error::{EngineError, Result};
use crate::model::{AuditEntry, DocumentRecord, ListQuery, ListResult};
use crate::store::{
    CreateDocumentParams, DocumentStore, TransitionDocumentParams, UpdateDocumentParams,
};
use ovf_core::{AppRegistry, DocumentState, RegisteredDocType};
use serde_json::Value;
use std::sync::Arc;
use uuid::Uuid;

pub struct DocumentService {
    registry: Arc<AppRegistry>,
    authorizer: Arc<CedarAuthorizer>,
    store: Arc<dyn DocumentStore>,
}

impl DocumentService {
    pub fn new(
        registry: Arc<AppRegistry>,
        authorizer: Arc<CedarAuthorizer>,
        store: Arc<dyn DocumentStore>,
    ) -> Self {
        Self {
            registry,
            authorizer,
            store,
        }
    }

    fn require_doctype(&self, app: &str, doctype: &str) -> Result<RegisteredDocType> {
        self.registry
            .doctype(app, doctype)
            .ok_or_else(|| EngineError::DocTypeNotFound {
                app: app.into(),
                doctype: doctype.into(),
            })
    }

    pub async fn list(
        &self,
        actor: &Principal,
        app: &str,
        doctype: &str,
        query: ListQuery,
    ) -> Result<ListResult> {
        let registered = self.require_doctype(app, doctype)?;
        self.authorizer.authorize(
            actor,
            actor.tenant_id(),
            &registered.app,
            &registered.metadata.name,
            None,
            Action::List,
        )?;
        self.store
            .list(actor.tenant_id(), &registered.app, &registered.metadata.name, query)
            .await
    }

    pub async fn read(
        &self,
        actor: &Principal,
        app: &str,
        doctype: &str,
        id: Uuid,
    ) -> Result<DocumentRecord> {
        let registered = self.require_doctype(app, doctype)?;
        self.authorizer.authorize(
            actor,
            actor.tenant_id(),
            &registered.app,
            &registered.metadata.name,
            Some(id),
            Action::Read,
        )?;
        let record = self
            .store
            .read(actor.tenant_id(), &registered.app, &registered.metadata.name, id)
            .await?;
        // Re-verify against persisted row tenant_id as defense-in-depth.
        self.authorizer.authorize(
            actor,
            record.tenant_id,
            &registered.app,
            &registered.metadata.name,
            Some(record.id),
            Action::Read,
        )?;
        Ok(record)
    }

    pub async fn create(
        &self,
        actor: &Principal,
        app: &str,
        doctype: &str,
        data: Value,
        idempotency_key: Option<String>,
    ) -> Result<DocumentRecord> {
        let registered = self.require_doctype(app, doctype)?;
        self.authorizer.authorize(
            actor,
            actor.tenant_id(),
            &registered.app,
            &registered.metadata.name,
            None,
            Action::Create,
        )?;
        if let Some(ref key) = idempotency_key {
            let trimmed = key.trim();
            if trimmed.is_empty() || trimmed.chars().count() > 200 {
                return Err(EngineError::BadRequest(
                    "Idempotency-Key must be 1..=200 non-blank characters".into(),
                ));
            }
        }
        registered
            .metadata
            .validate(&data)
            .map_err(EngineError::Validation)?;

        self.store
            .create(CreateDocumentParams {
                tenant_id: actor.tenant_id(),
                app: registered.app,
                doctype: registered.metadata.name,
                doctype_version: registered.metadata.version,
                data,
                actor_id: actor.user_id().to_string(),
                idempotency_key: idempotency_key.map(|k| k.trim().to_string()),
            })
            .await
    }

    pub async fn update(
        &self,
        actor: &Principal,
        app: &str,
        doctype: &str,
        id: Uuid,
        expected_version: i64,
        data: Value,
    ) -> Result<DocumentRecord> {
        let registered = self.require_doctype(app, doctype)?;
        self.authorizer.authorize(
            actor,
            actor.tenant_id(),
            &registered.app,
            &registered.metadata.name,
            Some(id),
            Action::Update,
        )?;
        if expected_version <= 0 {
            return Err(EngineError::BadRequest(
                "expected_version must be positive".into(),
            ));
        }
        registered
            .metadata
            .validate(&data)
            .map_err(EngineError::Validation)?;

        self.store
            .update(UpdateDocumentParams {
                tenant_id: actor.tenant_id(),
                app: registered.app,
                doctype: registered.metadata.name,
                id,
                doctype_version: registered.metadata.version,
                expected_version,
                data,
                actor_id: actor.user_id().to_string(),
            })
            .await
    }

    pub async fn submit(
        &self,
        actor: &Principal,
        app: &str,
        doctype: &str,
        id: Uuid,
        expected_version: i64,
    ) -> Result<DocumentRecord> {
        let registered = self.require_doctype(app, doctype)?;
        if !registered.metadata.is_submittable {
            return Err(EngineError::Conflict(format!(
                "{}.{} is not submittable",
                registered.app, registered.metadata.name
            )));
        }
        self.authorizer.authorize(
            actor,
            actor.tenant_id(),
            &registered.app,
            &registered.metadata.name,
            Some(id),
            Action::Submit,
        )?;
        if expected_version <= 0 {
            return Err(EngineError::BadRequest(
                "expected_version must be positive".into(),
            ));
        }
        let existing = self
            .store
            .read(actor.tenant_id(), &registered.app, &registered.metadata.name, id)
            .await?;
        registered
            .metadata
            .validate(&existing.data)
            .map_err(EngineError::Validation)?;

        self.store
            .transition(TransitionDocumentParams {
                tenant_id: actor.tenant_id(),
                app: registered.app,
                doctype: registered.metadata.name,
                id,
                expected_version,
                target_state: DocumentState::Submitted,
                actor_id: actor.user_id().to_string(),
            })
            .await
    }

    pub async fn cancel(
        &self,
        actor: &Principal,
        app: &str,
        doctype: &str,
        id: Uuid,
        expected_version: i64,
    ) -> Result<DocumentRecord> {
        let registered = self.require_doctype(app, doctype)?;
        if !registered.metadata.is_submittable {
            return Err(EngineError::Conflict(format!(
                "{}.{} is not submittable",
                registered.app, registered.metadata.name
            )));
        }
        self.authorizer.authorize(
            actor,
            actor.tenant_id(),
            &registered.app,
            &registered.metadata.name,
            Some(id),
            Action::Cancel,
        )?;
        if expected_version <= 0 {
            return Err(EngineError::BadRequest(
                "expected_version must be positive".into(),
            ));
        }

        self.store
            .transition(TransitionDocumentParams {
                tenant_id: actor.tenant_id(),
                app: registered.app,
                doctype: registered.metadata.name,
                id,
                expected_version,
                target_state: DocumentState::Cancelled,
                actor_id: actor.user_id().to_string(),
            })
            .await
    }

    pub async fn audit(
        &self,
        actor: &Principal,
        app: &str,
        doctype: &str,
        id: Uuid,
    ) -> Result<Vec<AuditEntry>> {
        let registered = self.require_doctype(app, doctype)?;
        self.authorizer.authorize(
            actor,
            actor.tenant_id(),
            &registered.app,
            &registered.metadata.name,
            Some(id),
            Action::Audit,
        )?;
        self.store
            .audit(actor.tenant_id(), &registered.app, &registered.metadata.name, id)
            .await
    }
}
