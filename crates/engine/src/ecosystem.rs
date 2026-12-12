use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use uuid::Uuid;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum SourceApp {
    Gis,
    Erp,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum EventKind {
    SurveyAssigned,
    SurveyCompleted,
    ExpenseReviewRequested,
    ExpenseApproved,
    ExpenseRejected,
    ExpenseReopened,
    ExpenseCancelled,
}

impl EventKind {
    pub fn source(self) -> SourceApp {
        match self {
            Self::SurveyAssigned | Self::SurveyCompleted => SourceApp::Gis,
            _ => SourceApp::Erp,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct SourceEvent {
    pub version: u8,
    pub source_tenant_id: Uuid,
    pub id: Uuid,
    pub resource_id: Uuid,
    pub resource_version: i64,
    pub kind: EventKind,
    pub occurred_at: DateTime<Utc>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum IntakeStatus {
    Recorded,
    Replay,
}

#[derive(Debug, Deserialize, Serialize)]
pub struct EventReceipt {
    pub event_id: Uuid,
    pub received_at: DateTime<Utc>,
}
