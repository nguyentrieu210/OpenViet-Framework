use super::DocumentService;
use crate::{
    auth::Principal,
    authz::Action,
    ecosystem::{DeliveryClaim, DeliveryDestination, DeliveryResult, DeliveryStatus, EventKind, EventReceipt, IntakeStatus, SourceEvent, WorkspaceEventRow, WorkspaceLink, WorkspaceLinkInput, WorkspaceTask},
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
        self.record_ecosystem_event_with_delivery(tenant, binding, event, None).await
    }

    pub async fn record_ecosystem_event_with_delivery(
        &self,
        tenant: Uuid,
        binding: &str,
        event: SourceEvent,
        destination: Option<&DeliveryDestination>,
    ) -> Result<IntakeStatus> {
        if event.version != 1
            || event.id.is_nil()
            || event.resource_id.is_nil()
            || event.source_tenant_id.is_nil()
            || event.resource_version < 1
        {
            return Err(EngineError::BadRequest("invalid ecosystem event".into()));
        }
        if destination.is_some_and(|destination| {
            destination.tenant_id != tenant
                || destination.binding != binding
                || destination.source_tenant_id != event.source_tenant_id
                || event.kind != EventKind::SurveyCompleted
        }) {
            return Err(EngineError::Denied);
        }
        let key = format!("{binding}:{}", event.id);
        let payload = serde_json::to_value(&event)
            .map_err(|error| EngineError::Internal(error.to_string()))?;
        let record = PlatformRecord {
            tenant_id: tenant,
            kind: "ecosystem_event".into(),
            scope: binding.into(),
            key: key.clone(),
            revision: 1,
            payload: payload.clone(),
            updated_by: format!("ecosystem:{binding}"),
            updated_at: Utc::now(),
        };
        let result = match destination {
            Some(destination) => self.store.create_forwarded_ecosystem_receipt(record, destination, event.id).await,
            None => self.store.save_platform_record(record, None, None).await.map(|_| ()),
        };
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

    pub async fn claim_ecosystem_delivery(
        &self,
        destination: &DeliveryDestination,
    ) -> Result<Option<DeliveryClaim>> {
        self.store.claim_ecosystem_delivery(destination).await
    }

    pub async fn finish_ecosystem_delivery(
        &self,
        destination: &DeliveryDestination,
        claim: &DeliveryClaim,
        result: DeliveryResult,
    ) -> Result<()> {
        self.store.finish_ecosystem_delivery(destination.tenant_id, &destination.binding, claim, result).await
    }

    pub async fn ecosystem_deliveries(
        &self,
        actor: &Principal,
        binding: &str,
        source_tenant: Uuid,
        limit: u32,
    ) -> Result<Vec<DeliveryStatus>> {
        self.authorize_ecosystem_operator(actor)?;
        self.store.ecosystem_deliveries(actor.tenant_id(), binding, source_tenant, limit.clamp(1, 100)).await
    }

    pub async fn retry_ecosystem_delivery(
        &self,
        actor: &Principal,
        destination: &DeliveryDestination,
        event_id: Uuid,
    ) -> Result<()> {
        self.authorize_ecosystem_operator(actor)?;
        if actor.tenant_id() != destination.tenant_id {
            return Err(EngineError::NotFound);
        }
        if !self.store.retry_ecosystem_delivery(destination, event_id, actor.user_id()).await? {
            return Err(EngineError::Conflict("delivery is not retryable on the configured route".into()));
        }
        Ok(())
    }

    pub async fn save_ecosystem_workspace_link(
        &self,
        actor: &Principal,
        binding: &str,
        source_tenant: Uuid,
        resource_id: Uuid,
        input: WorkspaceLinkInput,
    ) -> Result<WorkspaceLink> {
        self.authorize_ecosystem_operator(actor)?;
        if resource_id.is_nil()
            || input.expected_revision.is_some_and(|revision| revision < 1)
            || input.assignee_user_id.as_deref().is_some_and(|user| {
                user.trim() != user || user.is_empty()
                    || user.chars().count() > 200 || user.chars().any(char::is_control)
            })
        {
            return Err(EngineError::BadRequest("invalid ecosystem workspace link".into()));
        }
        self.store.save_ecosystem_workspace_link(actor.tenant_id(), binding, source_tenant, resource_id, actor.user_id(), input).await
    }

    pub async fn ecosystem_workspace_inbox(
        &self,
        actor: &Principal,
        bindings: &[String],
        limit: u32,
    ) -> Result<Vec<WorkspaceTask>> {
        if !actor.can_access_workbench() {
            return Err(EngineError::Denied);
        }
        workspace_tasks(self.store.ecosystem_workspace_inbox(actor.tenant_id(), actor.user_id(), bindings, limit.clamp(1, 100)).await?)
    }

    pub async fn ecosystem_workspace_timeline(
        &self,
        actor: &Principal,
        binding: &str,
        source_tenant: Uuid,
        resource_id: Uuid,
        limit: u32,
    ) -> Result<Vec<WorkspaceTask>> {
        if !actor.can_access_workbench() {
            return Err(EngineError::Denied);
        }
        workspace_tasks(self.store.ecosystem_workspace_timeline(actor.tenant_id(), binding, source_tenant, actor.user_id(), resource_id, limit.clamp(1, 100)).await?)
    }

}

fn workspace_tasks(rows: Vec<WorkspaceEventRow>) -> Result<Vec<WorkspaceTask>> {
    rows.into_iter().map(|row| {
        let event = serde_json::from_value(row.payload)
            .map_err(|error| EngineError::Internal(error.to_string()))?;
        Ok(WorkspaceTask { binding: row.binding, event, received_at: row.received_at })
    }).collect()
}
