use super::permissions::enforce_record_access;
use super::DocumentService;
use crate::auth::{Principal, Role};
use crate::authz::Action;
use crate::error::{EngineError, Result};
use crate::model::CreateNotificationInput;
use crate::platform::{
    ActivityInput, DocumentActivity, DocumentTimelineEntry, PlatformRecord, WorkItem,
};
use chrono::Utc;
use uuid::Uuid;

impl DocumentService {
    pub async fn document_timeline(
        &self,
        actor: &Principal,
        app: &str,
        doctype: &str,
        id: Uuid,
    ) -> Result<Vec<DocumentTimelineEntry>> {
        let mut timeline: Vec<_> = self
            .list_document_activity(actor, app, doctype, id)
            .await?
            .into_iter()
            .map(|entry| DocumentTimelineEntry {
                id: entry.id.to_string(),
                kind: entry.kind,
                body: Some(entry.body),
                assignee_user_id: entry.assignee_user_id,
                created_by: entry.created_by,
                created_at: entry.created_at,
            })
            .collect();
        match self.audit(actor, app, doctype, id).await {
            Ok(entries) => {
                timeline.extend(entries.into_iter().map(|entry| DocumentTimelineEntry {
                    id: format!("audit:{}", entry.version),
                    kind: format!("audit:{}", entry.action),
                    body: None,
                    assignee_user_id: None,
                    created_by: entry.actor_id,
                    created_at: entry.created_at,
                }))
            }
            Err(EngineError::Denied) => {}
            Err(error) => return Err(error),
        }
        timeline.sort_by(|a, b| b.created_at.cmp(&a.created_at).then(a.id.cmp(&b.id)));
        timeline.truncate(200);
        Ok(timeline)
    }

    pub async fn list_work_inbox(&self, actor: &Principal) -> Result<Vec<DocumentActivity>> {
        Ok(self
            .list_work_queue(actor, false)
            .await?
            .into_iter()
            .map(|item| item.activity)
            .collect())
    }

    // Never trust an assignment as a grant. Recheck the underlying document on every read.
    pub async fn list_work_queue(&self, actor: &Principal, sent: bool) -> Result<Vec<WorkItem>> {
        let mut inbox = Vec::new();
        for record in self
            .store
            .recent_assignments(actor.tenant_id(), actor.user_id(), sent, 50)
            .await?
        {
            let activity: DocumentActivity = serde_json::from_value(record.payload)
                .map_err(|error| EngineError::Internal(error.to_string()))?;
            match self
                .read(
                    actor,
                    &activity.app,
                    &activity.doctype,
                    activity.document_id,
                )
                .await
            {
                Ok(doc) => inbox.push(WorkItem {
                    activity,
                    sender_name: None,
                    assignee_name: None,
                    doc_no: doc.doc_no,
                    status: doc.status,
                    workflow_state: doc.workflow_state,
                    due_date: doc
                        .data
                        .get("due_date")
                        .and_then(|value| value.as_str())
                        .map(str::to_owned),
                }),
                Err(
                    EngineError::Denied
                    | EngineError::NotFound
                    | EngineError::DocTypeNotFound { .. },
                ) => {}
                Err(error) => return Err(error),
            }
        }
        // Resolve only the participants of items the caller can read. Keep
        // immutable IDs for authorization and never return directory details.
        if !inbox.is_empty() {
            let mut ids = Vec::with_capacity(inbox.len() * 2);
            for item in &inbox {
                ids.push(item.activity.created_by.clone());
                ids.extend(item.activity.assignee_user_id.iter().cloned());
            }
            ids.sort_unstable();
            ids.dedup();
            let names = self.store.active_display_names(actor.tenant_id(), &ids).await?;
            for item in &mut inbox {
                item.sender_name = names.get(&item.activity.created_by).cloned();
                item.assignee_name = item.activity.assignee_user_id.as_ref()
                    .and_then(|id| names.get(id)).cloned();
            }
        }
        Ok(inbox)
    }

    pub async fn list_document_activity(
        &self,
        actor: &Principal,
        app: &str,
        doctype: &str,
        id: Uuid,
    ) -> Result<Vec<DocumentActivity>> {
        self.read(actor, app, doctype, id).await?;
        self.store
            .platform_records(actor.tenant_id(), "activity", &id.to_string(), 200)
            .await?
            .into_iter()
            .map(|r| {
                serde_json::from_value(r.payload).map_err(|e| EngineError::Internal(e.to_string()))
            })
            .collect()
    }

    pub async fn add_document_activity(
        &self,
        actor: &Principal,
        app: &str,
        doctype: &str,
        id: Uuid,
        mut input: ActivityInput,
    ) -> Result<DocumentActivity> {
        let doc = self.read(actor, app, doctype, id).await?;
        input.body = input.body.trim().into();
        input.assignee_user_id = input.assignee_user_id.map(|s| s.trim().to_string());
        if !matches!(input.kind.as_str(), "comment" | "assignment")
            || input.body.len() > 4000
            || (input.kind == "comment" && input.body.is_empty())
        {
            return Err(EngineError::BadRequest(
                "activity must be a comment or assignment, with at most 4000 bytes".into(),
            ));
        }
        let notification = if input.kind == "assignment" {
            self.authorizer.authorize(
                actor,
                actor.tenant_id(),
                app,
                doctype,
                Some(id),
                Action::Update,
            )?;
            let rules = self
                .store
                .list_permissions_for_doctype(actor.tenant_id(), app, doctype)
                .await?;
            enforce_record_access(actor, &rules, &doc, Action::Update)?;
            let target = input
                .assignee_user_id
                .as_deref()
                .map(str::trim)
                .filter(|v| !v.is_empty())
                .ok_or_else(|| EngineError::BadRequest("assignee_user_id is required".into()))?;
            let user = self
                .store
                .read_tenant_user(actor.tenant_id(), target)
                .await?
                .filter(|u| u.status == "active")
                .ok_or_else(|| {
                    EngineError::BadRequest("assignee must be an active tenant user".into())
                })?;
            let recipient = self
                .resolve_principal(Principal::from_verified(
                    actor.tenant_id(),
                    user.user_id.clone(),
                    [Role::Viewer],
                )?)
                .await?;
            self.read(&recipient, app, doctype, id).await.map_err(|_| {
                EngineError::BadRequest("assignee cannot read this document".into())
            })?;
            Some(CreateNotificationInput {
                recipient_user_id: user.user_id,
                title: "Document assigned".into(),
                body: format!(
                    "{} assigned {} {}",
                    actor.user_id(),
                    doctype,
                    doc.doc_no.as_deref().unwrap_or("")
                ),
                severity: "info".into(),
                app: Some(app.into()),
                doctype: Some(doctype.into()),
                document_id: Some(id),
            })
        } else {
            input.assignee_user_id = None;
            None
        };
        let activity = DocumentActivity {
            id: Uuid::new_v4(),
            app: app.into(),
            doctype: doctype.into(),
            document_id: id,
            kind: input.kind,
            body: input.body,
            assignee_user_id: input.assignee_user_id,
            created_by: actor.user_id().into(),
            created_at: Utc::now(),
        };
        let rec = PlatformRecord {
            tenant_id: actor.tenant_id(),
            kind: "activity".into(),
            key: activity.id.to_string(),
            scope: id.to_string(),
            revision: 1,
            payload: serde_json::to_value(&activity)
                .map_err(|e| EngineError::Internal(e.to_string()))?,
            updated_by: actor.user_id().into(),
            updated_at: activity.created_at,
        };
        let notification = match notification {
            Some(input) => Some(crate::platform::NotificationDelivery {
                send_email: self
                    .notification_email_enabled(actor.tenant_id(), &input.recipient_user_id)
                    .await?,
                input,
            }),
            None => None,
        };
        self.store
            .save_platform_record(rec, None, notification)
            .await?;
        self.track_tenant(actor.tenant_id()).await;
        Ok(activity)
    }
}
