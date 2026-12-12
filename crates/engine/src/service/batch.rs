use super::DocumentService;
use crate::{
    blob::sha256_hex,
    store::{BatchOutcome, PreparedBatch},
    EngineError, Principal, Result,
};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use uuid::Uuid;

#[derive(Debug, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct DraftInput {
    pub app: String,
    pub doctype: String,
    pub data: Value,
}

#[derive(Debug, Serialize)]
pub struct BatchReceipt {
    pub ids: Vec<Uuid>,
    pub replayed: bool,
}

impl DocumentService {
    /// All drafts use the same authenticated actor. References must already exist.
    /// A retry also passes current authorization and returns only the original IDs.
    pub async fn create_drafts(
        &self,
        actor: &Principal,
        key: &str,
        drafts: Vec<DraftInput>,
    ) -> Result<BatchReceipt> {
        if !(1..=32).contains(&drafts.len()) || key.trim().is_empty() || key.len() > 150 {
            return Err(EngineError::BadRequest(
                "expected 1..32 drafts and an Idempotency-Key of 1..150 bytes".into(),
            ));
        }
        let payload = serde_json::to_vec(&(actor.user_id(), &drafts))
            .map_err(|e| EngineError::BadRequest(e.to_string()))?;
        let mut batch = PreparedBatch {
            tenant: actor.tenant_id(),
            actor: actor.user_id().into(),
            key: sha256_hex(key.trim().as_bytes()),
            digest: sha256_hex(&payload),
            entries: Vec::with_capacity(drafts.len()),
        };
        for draft in drafts {
            let (params, _) = self
                .prepare_create_params(actor, &draft.app, &draft.doctype, draft.data, None)
                .await?;
            batch.entries.push(params);
        }
        match self.store.create_batch(batch).await? {
            BatchOutcome::Replay(ids) => Ok(BatchReceipt {
                ids,
                replayed: true,
            }),
            BatchOutcome::Created(records) => {
                for record in &records {
                    self.emit_event(record, "document.created", actor.user_id())
                        .await;
                }
                Ok(BatchReceipt {
                    ids: records.iter().map(|r| r.id).collect(),
                    replayed: false,
                })
            }
        }
    }
}
