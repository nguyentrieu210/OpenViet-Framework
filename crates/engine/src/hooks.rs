//! Application validation adapters run after authorization and before any durable write.
use crate::{Principal, Result};
use async_trait::async_trait;
use serde::Serialize;
use serde_json::Value;
use uuid::Uuid;

#[derive(Debug, Clone, Serialize)]
pub struct DocumentHookContext {
    pub tenant_id: Uuid,
    pub actor_id: String,
    pub app: String,
    pub doctype: String,
    pub phase: String,
    pub data: Value,
}
#[async_trait]
pub trait DocumentValidationHooks: Send + Sync {
    async fn validate(&self, context: DocumentHookContext) -> Result<()>;
}

impl crate::DocumentService {
    pub(super) async fn validate_extensions(
        &self,
        actor: &Principal,
        app: &str,
        doctype: &str,
        phase: &str,
        data: &Value,
    ) -> Result<()> {
        if let Some(hooks) = &self.validation_hooks {
            hooks
                .validate(DocumentHookContext {
                    tenant_id: actor.tenant_id(),
                    actor_id: actor.user_id().into(),
                    app: app.into(),
                    doctype: doctype.into(),
                    phase: phase.into(),
                    data: data.clone(),
                })
                .await?;
        }
        Ok(())
    }
}
