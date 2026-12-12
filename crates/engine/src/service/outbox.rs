use super::DocumentService;
use crate::auth::Principal;
use crate::authz::Action;
use crate::error::{EngineError, Result};
use crate::model::{
    CreateWebhookInput, DispatchSummary, OutboxDeliveryRecord, OutboxEvent, WebhookSubscription,
};
use crate::store::{CreateWebhookParams, RecordDeliveryParams};
use crate::webhooks::{sign_webhook_payload, validate_webhook_url};
use uuid::Uuid;

impl DocumentService {
    pub async fn list_outbox(
        &self,
        actor: &Principal,
        limit: Option<u32>,
    ) -> Result<Vec<OutboxEvent>> {
        self.authorizer.authorize(
            actor,
            actor.tenant_id(),
            "_system",
            "outbox",
            None,
            Action::Outbox,
        )?;
        let bounded = limit.unwrap_or(50).clamp(1, 100);
        self.store.list_outbox(actor.tenant_id(), bounded).await
    }

    pub async fn list_webhooks(&self, actor: &Principal) -> Result<Vec<WebhookSubscription>> {
        self.authorizer.authorize(
            actor,
            actor.tenant_id(),
            "_system",
            "webhooks",
            None,
            Action::Outbox,
        )?;
        self.store.list_webhooks(actor.tenant_id()).await
    }

    pub async fn create_webhook(
        &self,
        actor: &Principal,
        input: CreateWebhookInput,
    ) -> Result<WebhookSubscription> {
        self.authorizer.authorize(
            actor,
            actor.tenant_id(),
            "_system",
            "webhooks",
            None,
            Action::Outbox,
        )?;
        let name = input.name.trim().to_string();
        if name.is_empty() || name.len() > 120 {
            return Err(EngineError::BadRequest(
                "webhook name must be 1..=120 characters".into(),
            ));
        }
        let target_url = validate_webhook_url(&input.target_url)?;
        let secret = input.signing_secret.trim().to_string();
        if secret.len() < 16 || secret.len() > 256 {
            return Err(EngineError::BadRequest(
                "signing_secret must be 16..=256 characters".into(),
            ));
        }
        let event_types: Vec<String> = input
            .event_types
            .into_iter()
            .map(|e| e.trim().to_string())
            .filter(|e| !e.is_empty())
            .collect();
        if event_types.is_empty() {
            return Err(EngineError::BadRequest(
                "at least one event_type (or '*') is required".into(),
            ));
        }
        let sub = self
            .store
            .create_webhook(CreateWebhookParams {
                tenant_id: actor.tenant_id(),
                name,
                target_url,
                event_types,
                signing_secret: secret,
                actor_id: actor.user_id().to_string(),
            })
            .await?;
        self.track_tenant(actor.tenant_id()).await;
        Ok(sub)
    }

    pub async fn delete_webhook(&self, actor: &Principal, webhook_id: Uuid) -> Result<()> {
        self.authorizer.authorize(
            actor,
            actor.tenant_id(),
            "_system",
            "webhooks",
            Some(webhook_id),
            Action::Outbox,
        )?;
        self.store
            .delete_webhook(actor.tenant_id(), webhook_id)
            .await
    }

    pub async fn dispatch_outbox(
        &self,
        actor: &Principal,
        limit: Option<u32>,
    ) -> Result<DispatchSummary> {
        self.authorizer.authorize(
            actor,
            actor.tenant_id(),
            "_system",
            "outbox",
            None,
            Action::Outbox,
        )?;
        let bounded = limit.unwrap_or(50).clamp(1, 100);
        let events = self
            .store
            .lease_pending_outbox(actor.tenant_id(), bounded, 60)
            .await?;
        let webhooks: Vec<WebhookSubscription> = self
            .store
            .list_webhooks(actor.tenant_id())
            .await?
            .into_iter()
            .filter(|w| w.is_active)
            .collect();

        let mut succeeded = 0usize;
        let mut failed = 0usize;

        for ev in &events {
            let already_delivered: std::collections::HashSet<_> = self
                .store
                .successful_outbox_subscriptions(actor.tenant_id(), ev.id)
                .await?
                .into_iter()
                .collect();
            let body = serde_json::to_vec(ev).map_err(|e| EngineError::Internal(e.to_string()))?;
            let mut event_failed = false;
            let mut last_err: Option<String> = None;

            if self.after_change(ev).await.is_err() {
                self.store.mark_outbox_failed(actor.tenant_id(), ev.id, "document controller failed", 5, self.outbox_retry_delay_secs).await?;
                failed += 1;
                continue;
            }

            for sub in &webhooks {
                let matches = sub
                    .event_types
                    .iter()
                    .any(|et| et == "*" || et == &ev.event_type);
                if !matches || already_delivered.contains(&sub.id) {
                    continue;
                }
                let sig = sign_webhook_payload(&sub.signing_secret, &body);
                match self
                    .webhook_sender
                    .send(&sub.target_url, &sig, &ev.event_type, ev.id, body.clone())
                    .await
                {
                    Ok(code) => {
                        succeeded += 1;
                        self.store
                            .record_outbox_delivery(RecordDeliveryParams {
                                tenant_id: actor.tenant_id(),
                                outbox_id: ev.id,
                                subscription_id: sub.id,
                                status: "delivered".into(),
                                http_status: Some(i32::from(code)),
                                last_error: None,
                            })
                            .await?;
                    }
                    Err(err_msg) => {
                        failed += 1;
                        event_failed = true;
                        let truncated: String = err_msg.chars().take(500).collect();
                        last_err = Some(truncated.clone());
                        self.store
                            .record_outbox_delivery(RecordDeliveryParams {
                                tenant_id: actor.tenant_id(),
                                outbox_id: ev.id,
                                subscription_id: sub.id,
                                status: "failed".into(),
                                http_status: None,
                                last_error: Some(truncated),
                            })
                            .await?;
                    }
                }
            }

            if event_failed {
                self.store
                    .mark_outbox_failed(
                        actor.tenant_id(),
                        ev.id,
                        last_err.as_deref().unwrap_or("webhook delivery failed"),
                        5,
                        self.outbox_retry_delay_secs,
                    )
                    .await?;
            } else {
                self.store
                    .mark_outbox_dispatched(actor.tenant_id(), ev.id)
                    .await?;
            }
        }

        Ok(DispatchSummary {
            events_claimed: events.len(),
            deliveries_succeeded: succeeded,
            deliveries_failed: failed,
        })
    }

    pub async fn list_outbox_deliveries(
        &self,
        actor: &Principal,
        limit: Option<u32>,
    ) -> Result<Vec<OutboxDeliveryRecord>> {
        self.authorizer.authorize(
            actor,
            actor.tenant_id(),
            "_system",
            "outbox",
            None,
            Action::Outbox,
        )?;
        let bounded = limit.unwrap_or(50).clamp(1, 100);
        self.store
            .list_outbox_deliveries(actor.tenant_id(), bounded)
            .await
    }
}
