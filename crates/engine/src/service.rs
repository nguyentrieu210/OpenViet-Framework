use crate::auth::Principal;
use crate::authz::{Action, CedarAuthorizer};
use crate::error::{EngineError, Result};
use crate::model::{AuditEntry, DocumentRecord, LinkOption, ListQuery, ListResult};
use crate::store::{
    CreateDocumentParams, DocumentStore, TransitionDocumentParams, UpdateDocumentParams,
};
use ovf_core::{AppRegistry, DocType, DocumentState, RegisteredDocType};
use serde_json::Value;
use std::sync::Arc;
use uuid::Uuid;

fn extract_unique_values(doc: &DocType, data: &Value) -> Vec<(String, String)> {
    let Some(obj) = data.as_object() else {
        return Vec::new();
    };
    let mut pairs = Vec::new();
    for field in &doc.fields {
        if !field.unique {
            continue;
        }
        let Some(val) = obj.get(&field.name) else {
            continue;
        };
        let normalized = match val {
            Value::Null => continue,
            Value::String(s) => s.trim().to_string(),
            Value::Number(n) => n.to_string(),
            _ => continue,
        };
        if !normalized.is_empty() {
            pairs.push((field.name.clone(), normalized));
        }
    }
    pairs
}

fn value_as_display(val: Option<&Value>) -> Option<String> {
    match val? {
        Value::Null => None,
        Value::String(s) if !s.trim().is_empty() => Some(s.trim().to_string()),
        Value::Number(n) => Some(n.to_string()),
        _ => None,
    }
}

fn to_link_option(doc: &DocType, record: DocumentRecord) -> LinkOption {
    let first_unique = doc
        .fields
        .iter()
        .find(|f| f.unique)
        .and_then(|f| value_as_display(record.data.get(&f.name)));
    let value = record
        .doc_no
        .clone()
        .or(first_unique)
        .unwrap_or_else(|| record.id.to_string());

    let title = doc
        .title_field
        .as_deref()
        .and_then(|tf| value_as_display(record.data.get(tf)));
    let label = match title {
        Some(t) if t != value => format!("{value} — {t}"),
        _ => value.clone(),
    };

    LinkOption {
        id: record.id,
        value,
        label,
        status: record.status,
    }
}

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

    fn require_standalone_doctype(&self, app: &str, doctype: &str) -> Result<RegisteredDocType> {
        let registered = self
            .registry
            .doctype(app, doctype)
            .ok_or_else(|| EngineError::DocTypeNotFound {
                app: app.into(),
                doctype: doctype.into(),
            })?;
        if registered.metadata.is_child {
            return Err(EngineError::BadRequest(format!(
                "child DocType {}.{} cannot be accessed standalone",
                registered.app, registered.metadata.name
            )));
        }
        Ok(registered)
    }

    pub async fn list(
        &self,
        actor: &Principal,
        app: &str,
        doctype: &str,
        query: ListQuery,
    ) -> Result<ListResult> {
        let registered = self.require_standalone_doctype(app, doctype)?;
        self.authorizer.authorize(
            actor,
            actor.tenant_id(),
            &registered.app,
            &registered.metadata.name,
            None,
            Action::List,
        )?;
        self.store
            .list(
                actor.tenant_id(),
                &registered.app,
                &registered.metadata.name,
                query,
            )
            .await
    }

    pub async fn lookup(
        &self,
        actor: &Principal,
        app: &str,
        doctype: &str,
        query_text: Option<&str>,
        limit: Option<u32>,
    ) -> Result<Vec<LinkOption>> {
        let registered = self.require_standalone_doctype(app, doctype)?;
        self.authorizer.authorize(
            actor,
            actor.tenant_id(),
            &registered.app,
            &registered.metadata.name,
            None,
            Action::List,
        )?;
        let bounded = limit.unwrap_or(20).clamp(1, 20);
        let rows = self
            .store
            .search(
                actor.tenant_id(),
                &registered.app,
                &registered.metadata.name,
                query_text,
                bounded,
            )
            .await?;
        Ok(rows
            .into_iter()
            .map(|r| to_link_option(&registered.metadata, r))
            .collect())
    }

    pub async fn read(
        &self,
        actor: &Principal,
        app: &str,
        doctype: &str,
        id: Uuid,
    ) -> Result<DocumentRecord> {
        let registered = self.require_standalone_doctype(app, doctype)?;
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
            .read(
                actor.tenant_id(),
                &registered.app,
                &registered.metadata.name,
                id,
            )
            .await?;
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
        let registered = self.require_standalone_doctype(app, doctype)?;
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
        self.registry
            .validate_document(&registered.app, &registered.metadata.name, &data)
            .map_err(EngineError::Validation)?;

        let unique_values = extract_unique_values(&registered.metadata, &data);

        self.store
            .create(CreateDocumentParams {
                tenant_id: actor.tenant_id(),
                app: registered.app,
                doctype: registered.metadata.name,
                doctype_version: registered.metadata.version,
                naming_series: registered.metadata.naming_series,
                unique_values,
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
        let registered = self.require_standalone_doctype(app, doctype)?;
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
        self.registry
            .validate_document(&registered.app, &registered.metadata.name, &data)
            .map_err(EngineError::Validation)?;

        let unique_values = extract_unique_values(&registered.metadata, &data);

        self.store
            .update(UpdateDocumentParams {
                tenant_id: actor.tenant_id(),
                app: registered.app,
                doctype: registered.metadata.name,
                id,
                doctype_version: registered.metadata.version,
                expected_version,
                unique_values,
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
        let registered = self.require_standalone_doctype(app, doctype)?;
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
            .read(
                actor.tenant_id(),
                &registered.app,
                &registered.metadata.name,
                id,
            )
            .await?;
        self.registry
            .validate_document(&registered.app, &registered.metadata.name, &existing.data)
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
        let registered = self.require_standalone_doctype(app, doctype)?;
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
        let registered = self.require_standalone_doctype(app, doctype)?;
        self.authorizer.authorize(
            actor,
            actor.tenant_id(),
            &registered.app,
            &registered.metadata.name,
            Some(id),
            Action::Audit,
        )?;
        self.store
            .audit(
                actor.tenant_id(),
                &registered.app,
                &registered.metadata.name,
                id,
            )
            .await
    }
}
