//! Native, trusted DocType controllers. No tenant-supplied code is evaluated.
use crate::{
    model::{DocumentRecord, OutboxEvent},
    DocumentService, Principal, Result,
};
use async_trait::async_trait;
use serde_json::Value;
use std::sync::Arc;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Before {
    Insert,
    Validate,
    Validated,
    Save,
    Submit,
    Cancel,
    Workflow,
    Copy,
    Amend,
}
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum After {
    Insert,
    Update,
    Submit,
    Cancel,
    Workflow,
    Change,
}
pub struct Change<'a> {
    pub actor: &'a Principal,
    pub app: &'a str,
    pub doctype: &'a str,
    pub data: &'a Value,
    pub previous: Option<&'a DocumentRecord>,
}

#[async_trait]
pub trait DocTypeController: Send + Sync {
    /// Synchronous validation only. The store may reject the operation or replay an earlier result.
    fn before(&self, _phase: Before, _change: &Change<'_>) -> Result<()> {
        Ok(())
    }
    /// At-least-once delivery. Deduplicate by tenant, outbox id and phase.
    async fn after(&self, _phase: After, _event: &OutboxEvent) -> Result<()> {
        Ok(())
    }
}

impl DocumentService {
    pub fn with_controller(
        mut self,
        app: &str,
        doctype: &str,
        controller: Arc<dyn DocTypeController>,
    ) -> Self {
        self.controllers
            .insert((app.to_owned(), doctype.to_owned()), controller);
        self
    }

    pub(crate) fn before_change(&self, phase: Before, change: &Change<'_>) -> Result<()> {
        if let Some(controller) = self
            .controllers
            .get(&(change.app.into(), change.doctype.into()))
        {
            controller.before(phase, change)?;
        }
        Ok(())
    }

    pub(crate) async fn after_change(&self, event: &OutboxEvent) -> Result<()> {
        use After::*;
        let Some(controller) = self
            .controllers
            .get(&(event.app.clone(), event.doctype.clone()))
        else {
            return Ok(());
        };
        let phases: &[After] = match event.event_type.as_str() {
            "document.created" => &[Insert, Update, Change],
            "document.updated" => &[Update, Change],
            "document.submitted" => &[Update, Submit, Change],
            "document.cancelled" => &[Cancel, Change],
            "document.workflow_transitioned" => match event.payload["status"].as_str() {
                Some("submitted") => &[Workflow, Update, Submit, Change],
                Some("cancelled") => &[Workflow, Cancel, Change],
                _ => &[Workflow, Update, Change],
            },
            _ => return Ok(()),
        };
        for phase in phases {
            controller.after(*phase, event).await?;
        }
        Ok(())
    }
}
