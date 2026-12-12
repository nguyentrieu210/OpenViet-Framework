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

#[derive(Debug, Clone)]
pub struct DeliveryDestination {
    pub binding: String,
    pub tenant_id: Uuid,
    pub source_tenant_id: Uuid,
    pub digest: String,
}

#[derive(Debug, Deserialize, Serialize, sqlx::FromRow)]
pub struct DeliveryStatus {
    pub event_id: Uuid,
    pub status: String,
    pub attempts: i32,
    pub http_status: Option<i32>,
    pub error_code: Option<String>,
    pub next_attempt_at: DateTime<Utc>,
    pub updated_at: DateTime<Utc>,
}

#[derive(Debug, sqlx::FromRow)]
pub struct DeliveryClaim {
    pub event_id: Uuid,
    pub attempts: i32,
    pub lease_token: Uuid,
    pub payload: serde_json::Value,
}

pub struct DeliveryResult {
    pub status: &'static str,
    pub http_status: Option<i32>,
    pub error_code: Option<&'static str>,
    pub retry_seconds: i64,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct WorkspaceLinkInput {
    #[serde(deserialize_with = "required_assignee")]
    pub assignee_user_id: Option<String>,
    pub expected_revision: Option<i64>,
}

fn required_assignee<'de, D>(deserializer: D) -> Result<Option<String>, D::Error>
where
    D: serde::Deserializer<'de>,
{
    Option::<String>::deserialize(deserializer)
}

#[derive(Debug, Deserialize, Serialize, sqlx::FromRow)]
pub struct WorkspaceLink {
    pub binding: String,
    pub resource_id: Uuid,
    pub assignee_user_id: Option<String>,
    pub revision: i64,
}

#[derive(Debug, Deserialize, Serialize)]
pub struct WorkspaceTask {
    pub binding: String,
    pub event: SourceEvent,
    pub received_at: DateTime<Utc>,
}

#[derive(sqlx::FromRow)]
pub struct WorkspaceEventRow {
    pub binding: String,
    pub payload: serde_json::Value,
    pub received_at: DateTime<Utc>,
}

pub const DELIVERY_ATTEMPT_LIMIT: i32 = 8;
pub const ERP_SURVEY_EVENT_PATH: &str = "/api/erp/integrations/survey-events";

pub fn destination_digest(url: &str) -> String {
    use sha2::{Digest, Sha256};
    format!("{:x}", Sha256::digest(url.as_bytes()))
}

#[derive(Deserialize)]
struct DeliveryAck {
    event_id: Uuid,
}

async fn confirms_delivery(mut response: reqwest::Response, event_id: Uuid) -> bool {
    const MAX_ACK_BYTES: usize = 8 * 1024;
    if response.content_length().is_some_and(|length| length > MAX_ACK_BYTES as u64) {
        return false;
    }
    let mut body = Vec::new();
    loop {
        match response.chunk().await {
            Ok(Some(bytes)) if bytes.len() <= MAX_ACK_BYTES - body.len() => body.extend_from_slice(&bytes),
            Ok(None) => break,
            _ => return false,
        }
    }
    serde_json::from_slice::<DeliveryAck>(&body).is_ok_and(|ack| ack.event_id == event_id)
}
pub struct EcosystemHttpSender(reqwest::Client);

impl EcosystemHttpSender {
    pub fn new() -> crate::Result<Self> {
        let client = reqwest::Client::builder()
            .timeout(std::time::Duration::from_secs(5))
            .redirect(reqwest::redirect::Policy::none())
            .no_proxy()
            .build()
            .map_err(|_| crate::EngineError::Internal("ecosystem HTTP client unavailable".into()))?;
        Ok(Self(client))
    }

    pub async fn deliver(
        &self,
        endpoint: &str,
        secret: &str,
        destination: &DeliveryDestination,
        claim: &DeliveryClaim,
    ) -> DeliveryResult {
        let terminal = |error_code| DeliveryResult {
            status: "failed", http_status: None, error_code: Some(error_code), retry_seconds: 0,
        };
        if claim.attempts > DELIVERY_ATTEMPT_LIMIT {
            return terminal("attempt_budget_exhausted");
        }
        let Ok(event) = serde_json::from_value::<SourceEvent>(claim.payload.clone()) else {
            return terminal("invalid_receipt");
        };
        if event.id != claim.event_id
            || event.kind != EventKind::SurveyCompleted
            || event.source_tenant_id != destination.source_tenant_id
        {
            return terminal("invalid_receipt");
        }
        let Ok(body) = serde_json::to_vec(&event) else {
            return terminal("invalid_receipt");
        };
        let timestamp = Utc::now().timestamp().to_string();
        let mut signed = timestamp.as_bytes().to_vec();
        signed.push(b'.');
        signed.extend_from_slice(&body);
        let signature = crate::webhooks::sign_webhook_payload(secret, &signed);
        let response = self.0.post(endpoint)
            .header("content-type", "application/json")
            .header("x-ovf-timestamp", timestamp.as_str())
            .header("x-ovf-signature", signature)
            .header("x-ovf-delivery", event.id.to_string())
            .body(body)
            .send()
            .await;
        let (status, error_code, retryable, retry_after) = match response {
            Ok(response) if response.status().is_success() => {
                let code = Some(i32::from(response.status().as_u16()));
                if confirms_delivery(response, event.id).await {
                    return DeliveryResult {
                        status: "delivered", http_status: code, error_code: None, retry_seconds: 0,
                    };
                }
                (code, "receiver_ack_invalid", false, 0)
            }
            Ok(response) => {
                let code = response.status().as_u16();
                let retryable = response.status().is_server_error()
                    || matches!(code, 404 | 408 | 425 | 429);
                let retry_after = response.headers().get(reqwest::header::RETRY_AFTER)
                    .and_then(|value| value.to_str().ok())
                    .and_then(|value| value.parse::<i64>().ok())
                    .unwrap_or_default();
                (Some(i32::from(code)), "receiver_http", retryable, retry_after)
            }
            Err(_) => (None, "transport_unavailable", true, 0),
        };
        let retry = retryable && claim.attempts < DELIVERY_ATTEMPT_LIMIT;
        DeliveryResult {
            status: if retry { "pending" } else { "failed" },
            http_status: status,
            error_code: Some(error_code),
            retry_seconds: if retry {
                (5_i64 << claim.attempts.saturating_sub(1).clamp(0, 7))
                    .max(retry_after)
                    .clamp(5, 900)
            } else {
                0
            },
        }
    }
}
