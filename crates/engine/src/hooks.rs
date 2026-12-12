//! Application validation adapters run after authorization and before any durable write.
use crate::{marketplace::MarketplaceWritePin, EngineError, Principal, Result};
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
    #[serde(skip)]
    pub marketplace_digest: Option<String>,
}
#[async_trait]
pub trait DocumentValidationHooks: Send + Sync {
    async fn validate(&self, context: DocumentHookContext) -> Result<()>;
}

impl crate::DocumentService {
    pub(super) async fn marketplace_write_pin(
        &self,
        tenant: Uuid,
        app: &str,
    ) -> Result<Option<MarketplaceWritePin>> {
        if self.marketplace.current(app).is_none() {
            return Ok(None);
        }
        let package = self
            .active_marketplace_release(tenant, app)
            .await?
            .ok_or(EngineError::Denied)?;
        if !package.payload.plugins.is_empty() && self.validation_hooks.is_none() {
            return Err(EngineError::Denied);
        }
        Ok(Some(package.write_pin()))
    }

    pub(super) async fn validate_extensions(
        &self,
        actor: &Principal,
        app: &str,
        doctype: &str,
        phase: &str,
        data: &Value,
    ) -> Result<Option<MarketplaceWritePin>> {
        let pin = self.marketplace_write_pin(actor.tenant_id(), app).await?;
        if let Some(hooks) = &self.validation_hooks {
            hooks
                .validate(DocumentHookContext {
                    tenant_id: actor.tenant_id(),
                    actor_id: actor.user_id().into(),
                    app: app.into(),
                    doctype: doctype.into(),
                    phase: phase.into(),
                    data: data.clone(),
                    marketplace_digest: pin.as_ref().map(|pin| pin.digest.clone()),
                })
                .await?;
        }
        Ok(pin)
    }
}
