use super::DocumentService;
use crate::auth::Principal;
use crate::authz::Action;
use crate::error::{EngineError, Result};
use crate::platform::{allowed_job, JobSchedule, JobScheduleInput, PlatformRecord};
use chrono::Utc;
use uuid::Uuid;

impl DocumentService {
    pub async fn list_schedules(&self, actor: &Principal) -> Result<Vec<JobSchedule>> {
        self.authorizer.authorize(
            actor,
            actor.tenant_id(),
            "_system",
            "schedules",
            None,
            Action::Outbox,
        )?;
        self.store
            .platform_records(actor.tenant_id(), "schedule", "", 1000)
            .await?
            .into_iter()
            .map(|r| {
                let mut s: JobSchedule = serde_json::from_value(r.payload)
                    .map_err(|e| EngineError::Internal(e.to_string()))?;
                s.revision = r.revision;
                Ok(s)
            })
            .collect()
    }

    pub async fn upsert_schedule(
        &self,
        actor: &Principal,
        mut input: JobScheduleInput,
    ) -> Result<JobSchedule> {
        self.authorizer.authorize(
            actor,
            actor.tenant_id(),
            "_system",
            "schedules",
            None,
            Action::Outbox,
        )?;
        crate::platform::validate_revision(input.expected_revision)?;
        input.name = input.name.trim().into();
        if input.name.is_empty()
            || input.name.len() > 200
            || !(60..=31_536_000).contains(&input.interval_seconds)
        {
            return Err(EngineError::BadRequest(
                "schedule needs a name and interval_seconds between 60 and 31536000".into(),
            ));
        }
        if !allowed_job(&input.job_type)
            || !input.payload.is_object()
            || input.payload.to_string().len() > 64 * 1024
        {
            return Err(EngineError::BadRequest(
                "unsupported scheduled job or invalid payload".into(),
            ));
        }
        if input.job_type == "report.snapshot" {
            let query: crate::model::ReportQuery = serde_json::from_value(input.payload.clone())
                .map_err(|e| EngineError::BadRequest(e.to_string()))?;
            self.resolve_standalone_doctype(actor.tenant_id(), &query.app, &query.doctype)
                .await?;
        }
        let id = input.id.unwrap_or_else(Uuid::new_v4);
        let previous = self
            .store
            .platform_record(actor.tenant_id(), "schedule", &id.to_string())
            .await?;
        if previous.as_ref().map(|r| r.revision) != input.expected_revision {
            return Err(EngineError::Conflict("schedule revision changed".into()));
        }
        let old: Option<JobSchedule> = previous
            .map(|r| serde_json::from_value(r.payload))
            .transpose()
            .map_err(|e| EngineError::Internal(e.to_string()))?;
        let actor = self.ensure_background_creator(actor).await?;
        let schedule = JobSchedule {
            id,
            name: input.name,
            job_type: input.job_type,
            payload: input.payload,
            interval_seconds: input.interval_seconds,
            enabled: input.enabled,
            next_run_at: input.next_run_at.unwrap_or_else(|| {
                Utc::now() + chrono::Duration::seconds(i64::from(input.interval_seconds))
            }),
            last_job_id: old.and_then(|s| s.last_job_id),
            revision: input.expected_revision.unwrap_or(0) + 1,
            created_by: actor.user_id().into(),
        };
        let rec = PlatformRecord {
            tenant_id: actor.tenant_id(),
            kind: "schedule".into(),
            key: id.to_string(),
            scope: "".into(),
            revision: schedule.revision,
            payload: serde_json::to_value(&schedule)
                .map_err(|e| EngineError::Internal(e.to_string()))?,
            updated_by: actor.user_id().into(),
            updated_at: Utc::now(),
        };
        self.store
            .save_platform_record(rec, input.expected_revision, None)
            .await?;
        self.track_tenant(actor.tenant_id()).await;
        Ok(schedule)
    }

    pub async fn enqueue_due_schedules(&self, actor: &Principal) -> Result<usize> {
        self.authorizer.authorize(
            actor,
            actor.tenant_id(),
            "_system",
            "schedules",
            None,
            Action::Outbox,
        )?;
        self.store
            .enqueue_due_schedules(actor.tenant_id(), 50)
            .await
    }
}
