//! Notification Center and Durable Background Job Engine (v1.1.0).
use super::DocumentService;
use crate::auth::Principal;
use crate::authz::Action;
use crate::error::{EngineError, Result};
use crate::model::{
    BackgroundJobRecord, CreateNotificationInput, EnqueueJobInput, JobRunSummary,
    NotificationRecord, ReportQuery,
};
use uuid::Uuid;

impl DocumentService {
    // --- Notification Center ---

    pub async fn list_notifications(
        &self,
        actor: &Principal,
        unread_only: bool,
        limit: Option<u32>,
    ) -> Result<Vec<NotificationRecord>> {
        self.authorizer.authorize(
            actor,
            actor.tenant_id(),
            "_system",
            "notifications",
            None,
            Action::List,
        )?;
        let bounded = limit.unwrap_or(50).clamp(1, 100);
        self.store
            .list_notifications(actor.tenant_id(), actor.user_id(), unread_only, bounded)
            .await
    }

    pub async fn create_notification(
        &self,
        actor: &Principal,
        mut input: CreateNotificationInput,
    ) -> Result<NotificationRecord> {
        self.authorizer.authorize(
            actor,
            actor.tenant_id(),
            "_system",
            "notifications",
            None,
            Action::Outbox,
        )?;
        input.recipient_user_id = input.recipient_user_id.trim().to_string();
        input.title = input.title.trim().to_string();
        input.body = input.body.trim().to_string();
        if input.recipient_user_id.is_empty() || input.recipient_user_id.len() > 200 {
            return Err(EngineError::BadRequest(
                "recipient_user_id must be 1..=200 characters".into(),
            ));
        }
        if input.title.is_empty() || input.title.len() > 200 {
            return Err(EngineError::BadRequest(
                "notification title must be 1..=200 characters".into(),
            ));
        }
        if input.body.is_empty() || input.body.len() > 2000 {
            return Err(EngineError::BadRequest(
                "notification body must be 1..=2000 characters".into(),
            ));
        }
        if !matches!(
            input.severity.as_str(),
            "info" | "success" | "warning" | "error"
        ) {
            return Err(EngineError::BadRequest(
                "severity must be info, success, warning, or error".into(),
            ));
        }
        let send_email = self
            .notification_email_enabled(actor.tenant_id(), &input.recipient_user_id)
            .await?;
        let created = self
            .store
            .create_notification_with_email(actor.tenant_id(), input, send_email)
            .await?;
        self.track_tenant(actor.tenant_id()).await;
        Ok(created)
    }

    pub async fn mark_notification_read(&self, actor: &Principal, id: Uuid) -> Result<()> {
        self.authorizer.authorize(
            actor,
            actor.tenant_id(),
            "_system",
            "notifications",
            Some(id),
            Action::Read,
        )?;
        self.store
            .mark_notification_read(actor.tenant_id(), actor.user_id(), id)
            .await
    }

    pub async fn mark_all_notifications_read(&self, actor: &Principal) -> Result<u64> {
        self.authorizer.authorize(
            actor,
            actor.tenant_id(),
            "_system",
            "notifications",
            None,
            Action::Read,
        )?;
        self.store
            .mark_all_notifications_read(actor.tenant_id(), actor.user_id())
            .await
    }

    // --- Durable Background Job Engine ---

    pub async fn list_jobs(
        &self,
        actor: &Principal,
        limit: Option<u32>,
    ) -> Result<Vec<BackgroundJobRecord>> {
        self.authorizer.authorize(
            actor,
            actor.tenant_id(),
            "_system",
            "jobs",
            None,
            Action::Outbox,
        )?;
        let bounded = limit.unwrap_or(50).clamp(1, 100);
        self.store.list_jobs(actor.tenant_id(), bounded).await
    }

    pub async fn enqueue_job(
        &self,
        actor: &Principal,
        mut input: EnqueueJobInput,
    ) -> Result<BackgroundJobRecord> {
        self.authorizer.authorize(
            actor,
            actor.tenant_id(),
            "_system",
            "jobs",
            None,
            Action::Outbox,
        )?;
        input.job_type = input.job_type.trim().to_string();
        if !matches!(
            input.job_type.as_str(),
            "outbox.dispatch" | "blobs.reconcile" | "report.snapshot" | "backup.snapshot"
        ) {
            return Err(EngineError::BadRequest(format!(
                "unsupported job_type '{}'; supported: outbox.dispatch, blobs.reconcile, report.snapshot, backup.snapshot",
                input.job_type
            )));
        }
        let actor = self.ensure_background_creator(actor).await?;
        let job = self
            .store
            .enqueue_job(actor.tenant_id(), input, actor.user_id())
            .await?;
        self.track_tenant(actor.tenant_id()).await;
        Ok(job)
    }

    pub async fn run_pending_jobs(
        &self,
        actor: &Principal,
        limit: Option<u32>,
    ) -> Result<JobRunSummary> {
        self.authorizer.authorize(
            actor,
            actor.tenant_id(),
            "_system",
            "jobs",
            None,
            Action::Outbox,
        )?;
        let mut summary = JobRunSummary {
            jobs_claimed: 0,
            jobs_completed: 0,
            jobs_failed: 0,
        };
        for _ in 0..limit.unwrap_or(20).clamp(1, 50) {
            let Some(job) = self
                .store
                .claim_queued_jobs(actor.tenant_id(), 1)
                .await?
                .into_iter()
                .next()
            else {
                break;
            };
            summary.jobs_claimed += 1;
            let lease = job
                .lease_token
                .ok_or_else(|| EngineError::Internal("claimed job has no lease".into()))?;
            let result = tokio::time::timeout(
                std::time::Duration::from_secs(240),
                self.execute_background_job(actor, &job),
            )
            .await
            .unwrap_or_else(|_| {
                Err(EngineError::Internal(
                    "job exceeded 240 second execution deadline".into(),
                ))
            });
            match result {
                Ok(result) => {
                    self.store
                        .finish_job(actor.tenant_id(), job.id, lease, Some(result), None)
                        .await?;
                    summary.jobs_completed += 1;
                }
                Err(error) => {
                    let message: String = error.to_string().chars().take(500).collect();
                    self.store
                        .finish_job(actor.tenant_id(), job.id, lease, None, Some(&message))
                        .await?;
                    summary.jobs_failed += 1;
                }
            }
        }
        Ok(summary)
    }

    async fn execute_background_job(
        &self,
        actor: &Principal,
        job: &BackgroundJobRecord,
    ) -> Result<serde_json::Value> {
        if job.tenant_id != actor.tenant_id() {
            return Err(EngineError::Denied);
        }
        // Internal notification delivery is transactionally generated and is not an
        // accepted public/scheduled job type. All business jobs use their creator.
        let creator = if job.job_type == "notification.email" {
            None
        } else {
            Some(
                self.authoritative_background_creator(job.tenant_id, &job.created_by)
                    .await?,
            )
        };
        let actor = creator.as_ref().unwrap_or(actor);
        match job.job_type.as_str() {
            "notification.email" => {
                let id = job
                    .payload
                    .get("notification_id")
                    .and_then(serde_json::Value::as_str)
                    .and_then(|s| Uuid::parse_str(s).ok())
                    .ok_or_else(|| {
                        EngineError::BadRequest("invalid notification email job".into())
                    })?;
                self.deliver_notification_email(actor.tenant_id(), id).await
            }
            "outbox.dispatch" => {
                let limit = job
                    .payload
                    .get("limit")
                    .and_then(serde_json::Value::as_u64)
                    .and_then(|v| u32::try_from(v).ok());
                serde_json::to_value(self.dispatch_outbox(actor, limit).await?)
                    .map_err(|e| EngineError::Internal(e.to_string()))
            }
            "blobs.reconcile" => serde_json::to_value(self.reconcile_orphan_blobs(actor).await?)
                .map_err(|e| EngineError::Internal(e.to_string())),
            "report.snapshot" => {
                let query: ReportQuery = serde_json::from_value(job.payload.clone())
                    .map_err(|e| EngineError::BadRequest(format!("invalid report payload: {e}")))?;
                self.run_scheduled_report(actor, query, job.id).await
            }
            "backup.snapshot" => {
                let label = job
                    .payload
                    .get("label")
                    .and_then(serde_json::Value::as_str)
                    .map(str::to_string);
                serde_json::to_value(
                    self.create_backup_archive(
                        actor,
                        crate::archives::ArchiveCreateInput {
                            label,
                            import_manifest: None,
                        },
                    )
                    .await?,
                )
                .map_err(|e| EngineError::Internal(e.to_string()))
            }
            other => Err(EngineError::BadRequest(format!(
                "unsupported job_type '{other}'"
            ))),
        }
    }
}
