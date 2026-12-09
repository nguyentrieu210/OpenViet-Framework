use super::DocumentService;
use crate::auth::{Principal, Role};
use crate::error::{EngineError, Result};
use crate::mail::OutboundEmail;
use serde_json::{json, Value};
use uuid::Uuid;

impl DocumentService {
    pub(super) async fn notification_email_enabled(
        &self,
        tenant: Uuid,
        user_id: &str,
    ) -> Result<bool> {
        if !self.mail_sender.configured() {
            return Ok(false);
        }
        Ok(self
            .store
            .read_tenant_user(tenant, user_id)
            .await?
            .is_some_and(|u| {
                u.status == "active" && u.email.as_deref().is_some_and(crate::mail::valid_mailbox)
            }))
    }

    pub(super) async fn deliver_notification_email(&self, tenant: Uuid, id: Uuid) -> Result<Value> {
        let notification = self
            .store
            .read_notification(tenant, id)
            .await?
            .ok_or(EngineError::NotFound)?;
        let user = self
            .store
            .read_tenant_user(tenant, &notification.recipient_user_id)
            .await?
            .ok_or(EngineError::Denied)?;
        if user.status != "active" {
            return Err(EngineError::Denied);
        }
        let recipient = self
            .resolve_principal(Principal::from_verified(
                tenant,
                user.user_id.clone(),
                [Role::Viewer],
            )?)
            .await?;
        match (
            &notification.app,
            &notification.doctype,
            notification.document_id,
        ) {
            (Some(app), Some(doctype), Some(id)) => {
                self.read(&recipient, app, doctype, id).await?;
            }
            (None, None, None) => {}
            _ => {
                return Err(EngineError::BadRequest(
                    "incomplete notification document reference".into(),
                ))
            }
        }
        let email = user
            .email
            .filter(|v| crate::mail::valid_mailbox(v))
            .ok_or_else(|| {
                EngineError::BadRequest("recipient has no valid directory email".into())
            })?;
        self.mail_sender
            .send(OutboundEmail {
                message_id: format!("<ovf.{tenant}.{id}@openviet.invalid>"),
                recipient: email,
                subject: notification.title,
                body: format!("{}\n\nOpenViet notification: {id}", notification.body),
            })
            .await?;
        // SMTP acceptance is not a guarantee of delivery into the recipient's inbox.
        Ok(json!({"notification_id":id,"smtp_accepted":true}))
    }
}
