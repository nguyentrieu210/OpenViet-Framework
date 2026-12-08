//! Notification Center and Durable Background Job Engine (v1.1.0).
use super::DocumentService;
use crate::auth::Principal;
use crate::authz::Action;
use crate::error::{EngineError, Result};
use crate::model::{
    BackgroundJobRecord, CreateBackupInput, CreateNotificationInput, EnqueueJobInput,
    JobRunSummary, NotificationRecord, ReportQuery,
};
use serde_json::json;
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
            Action::Create,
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
        self.store
            .create_notification(actor.tenant_id(), input)
            .await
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
        let bounded = limit.unwrap_or(20).clamp(1, 50);
        let jobs = self
            .store
            .claim_queued_jobs(actor.tenant_id(), bounded)
            .await?;
        let mut completed = 0usize;
        let mut failed = 0usize;

        for job in &jobs {
            let outcome: Result<serde_json::Value> = match job.job_type.as_str() {
                "outbox.dispatch" => {
                    let lim = job
                        .payload
                        .get("limit")
                        .and_then(serde_json::Value::as_u64)
                        .and_then(|v| u32::try_from(v).ok());
                    let summary = self.dispatch_outbox(actor, lim).await?;
                    serde_json::to_value(summary)
                        .map_err(|e| EngineError::Internal(e.to_string()))
                }
                "blobs.reconcile" => {
                    let report = self.reconcile_orphan_blobs(actor).await?;
                    serde_json::to_value(report)
                        .map_err(|e| EngineError::Internal(e.to_string()))
                }
                "report.snapshot" => {
                    let query: ReportQuery = serde_json::from_value(job.payload.clone())
                        .map_err(|e| EngineError::BadRequest(format!("invalid report payload: {e}")))?;
                    let report = self.run_report(actor, query).await?;
                    Ok(json!({
                        "app": report.app,
                        "doctype": report.doctype,
                        "total_records": report.total_records,
                        "row_count": report.rows.len(),
                        "chart_series": report.chart_series,
                        "generated_at": report.generated_at,
                    }))
                }
                "backup.snapshot" => {
                    let label = job
                        .payload
                        .get("label")
                        .and_then(serde_json::Value::as_str)
                        .map(str::to_string);
                    let summary = self
                        .create_backup_snapshot(actor, CreateBackupInput { label })
                        .await?;
                    serde_json::to_value(summary)
                        .map_err(|e| EngineError::Internal(e.to_string()))
                }
                other => Err(EngineError::BadRequest(format!(
                    "unsupported job_type '{other}'"
                ))),
            };

            match outcome {
                Ok(val) => {
                    completed += 1;
                    self.store
                        .finish_job(actor.tenant_id(), job.id, Some(val), None)
                        .await?;
                }
                Err(err) => {
                    failed += 1;
                    let msg: String = err.to_string().chars().take(500).collect();
                    self.store
                        .finish_job(actor.tenant_id(), job.id, None, Some(&msg))
                        .await?;
                }
            }
        }

        Ok(JobRunSummary {
            jobs_claimed: jobs.len(),
            jobs_completed: completed,
            jobs_failed: failed,
        })
    }
}
