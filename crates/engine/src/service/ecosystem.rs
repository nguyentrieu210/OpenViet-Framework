use super::DocumentService;
use crate::{
    auth::Principal,
    authz::Action,
    ecosystem::{EventReceipt, IntakeStatus, SourceEvent},
    platform::PlatformRecord,
    EngineError, Result,
};
use chrono::Utc;
use uuid::Uuid;

impl DocumentService {
    pub fn authorize_ecosystem_operator(&self, actor: &Principal) -> Result<()> {
        self.authorizer.authorize(
            actor,
            actor.tenant_id(),
            "_system",
            "ecosystem",
            None,
            Action::Outbox,
        )
    }

    /// The adapter binds and authenticates the caller before supplying the tenant.
    pub async fn record_ecosystem_event(
        &self,
        tenant: Uuid,
        binding: &str,
        event: SourceEvent,
    ) -> Result<IntakeStatus> {
        if event.version != 1
            || event.id.is_nil()
            || event.resource_id.is_nil()
            || event.source_tenant_id.is_nil()
            || event.resource_version < 1
        {
            return Err(EngineError::BadRequest("invalid ecosystem event".into()));
        }
        let key = format!("{binding}:{}", event.id);
        let payload = serde_json::to_value(event)
            .map_err(|error| EngineError::Internal(error.to_string()))?;
        let result = self
            .store
            .save_platform_record(
                PlatformRecord {
                    tenant_id: tenant,
                    kind: "ecosystem_event".into(),
                    scope: binding.into(),
                    key: key.clone(),
                    revision: 1,
                    payload: payload.clone(),
                    updated_by: format!("ecosystem:{binding}"),
                    updated_at: Utc::now(),
                },
                None,
                None,
            )
            .await;
        match result {
            Ok(_) => Ok(IntakeStatus::Recorded),
            Err(EngineError::Conflict(_)) => {
                let stored = self
                    .store
                    .platform_record(tenant, "ecosystem_event", &key)
                    .await?;
                if stored.is_some_and(|record| record.payload == payload) {
                    Ok(IntakeStatus::Replay)
                } else {
                    Err(EngineError::Conflict(
                        "event identity or resource revision already recorded with different content".into(),
                    ))
                }
            }
            Err(error) => Err(error),
        }
    }

    pub async fn list_ecosystem_receipts(
        &self,
        actor: &Principal,
        binding: &str,
        limit: u32,
    ) -> Result<Vec<EventReceipt>> {
        self.authorize_ecosystem_operator(actor)?;
        self.store
            .platform_records(
                actor.tenant_id(),
                "ecosystem_event",
                binding,
                limit.clamp(1, 100),
            )
            .await?
            .into_iter()
            .map(|record| {
                let event: SourceEvent = serde_json::from_value(record.payload)
                    .map_err(|error| EngineError::Internal(error.to_string()))?;
                Ok(EventReceipt {
                    event_id: event.id,
                    received_at: record.updated_at,
                })
            })
            .collect()
    }
}
