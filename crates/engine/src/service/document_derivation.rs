use super::permissions::mask_write_response;
use super::DocumentService;
use crate::auth::Principal;
use crate::error::{EngineError, Result};
use crate::model::DocumentRecord;
use crate::store::CreationSource;
use ovf_core::DocumentState;
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};
use uuid::Uuid;

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(default, deny_unknown_fields)]
pub struct DeriveDocumentInput {
    /// Explicit values replace fields in the permitted source snapshot.
    pub data: Map<String, Value>,
    pub expected_source_version: Option<i64>,
}

impl DocumentService {
    pub async fn copy_document(
        &self,
        actor: &Principal,
        app: &str,
        doctype: &str,
        id: Uuid,
        input: DeriveDocumentInput,
        idempotency_key: Option<String>,
    ) -> Result<DocumentRecord> {
        self.derive_document(actor, app, doctype, id, input, idempotency_key, false)
            .await
    }

    pub async fn amend_document(
        &self,
        actor: &Principal,
        app: &str,
        doctype: &str,
        id: Uuid,
        input: DeriveDocumentInput,
        idempotency_key: Option<String>,
    ) -> Result<DocumentRecord> {
        self.derive_document(actor, app, doctype, id, input, idempotency_key, true)
            .await
    }

    // Shares the authenticated route context and request across copy/amend commands.
    #[allow(clippy::too_many_arguments)]
    async fn derive_document(
        &self,
        actor: &Principal,
        app: &str,
        doctype: &str,
        id: Uuid,
        input: DeriveDocumentInput,
        idempotency_key: Option<String>,
        amend: bool,
    ) -> Result<DocumentRecord> {
        // Source access uses the normal owner and field checks. Hidden fields are never copied.
        let action = if amend { crate::model::DataAction::Amend } else { crate::model::DataAction::Copy };
        let source = self.read_with_operations(actor, app, doctype, id, &[action]).await?;
        if amend && source.status != DocumentState::Cancelled {
            return Err(EngineError::Conflict(
                "only a cancelled document can be amended".into(),
            ));
        }
        let expected_version = input.expected_source_version.unwrap_or(source.version);
        if expected_version <= 0 || expected_version != source.version {
            return Err(EngineError::Conflict(
                "source document version changed".into(),
            ));
        }
        let (_, registered) = self
            .resolve_standalone_doctype(actor.tenant_id(), app, doctype)
            .await?;
        let mut data = source
            .data
            .as_object()
            .cloned()
            .ok_or_else(|| EngineError::Internal("source data must be an object".into()))?;
        // Unique identifiers and generated fields must be supplied afresh or use schema defaults.
        for field in &registered.metadata.fields {
            if field.unique || field.read_only {
                data.remove(&field.name);
            }
        }
        data.extend(input.data);
        if idempotency_key
            .as_ref()
            .is_some_and(|key| key.trim().is_empty() || key.trim().chars().count() > 150)
        {
            return Err(EngineError::BadRequest(
                "copy/amend Idempotency-Key must be 1..150 nonblank characters".into(),
            ));
        }
        let operation = if amend { "amend" } else { "copy" };
        let key = idempotency_key.map(|key| format!("{operation}:{id}:{}", key.trim()));
        let (mut params, rules) = self
            .prepare_create_with_operations(actor, app, doctype, Value::Object(data), key, &[action])
            .await?;
        params.source = Some(CreationSource {
            document_id: id,
            expected_version,
            amend,
        });
        // Store verifies the source under its transaction lock, then appends provenance to
        // the new draft's immutable create audit entry and outbox in the same transaction.
        let mut record = self.store.create(params).await?;
        self.emit_event(&record, "document.created", actor.user_id())
            .await;
        mask_write_response(actor, &rules, &mut record);
        Ok(record)
    }
}
