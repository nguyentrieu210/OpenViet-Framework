//! Versioned website content and explicitly published forms.
use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use uuid::Uuid;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SiteContent {
    pub tenant_id: Uuid,
    pub kind: String,
    pub key: String,
    pub version: i64,
    pub payload: Value,
    pub published_payload: Option<Value>,
    pub published_version: Option<i64>,
    pub updated_by: String,
    pub updated_at: DateTime<Utc>,
}
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SiteContentHistory {
    pub tenant_id: Uuid,
    pub kind: String,
    pub key: String,
    pub version: i64,
    pub payload: Value,
    pub publish: Option<bool>,
    pub actor_id: String,
    pub created_at: DateTime<Utc>,
}
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct SiteContentInput {
    pub expected_version: Option<i64>,
    pub payload: Value,
    /// None preserves the last publication; true publishes this revision; false withdraws it.
    #[serde(default)]
    pub publish: Option<bool>,
}
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case", deny_unknown_fields)]
pub enum PageBlock {
    Heading {
        text: String,
    },
    Paragraph {
        text: String,
    },
    Image {
        url: String,
        alt: String,
    },
    Link {
        url: String,
        label: String,
    },
    Form {
        slug: String,
    },
    Hero {
        heading: String,
        #[serde(default)]
        text: String,
        #[serde(default)]
        image_url: String,
        #[serde(default)]
        action_label: String,
        #[serde(default)]
        action_url: String,
    },
    Section {
        columns: Vec<Vec<PageBlock>>,
        tone: String,
        spacing: String,
    },
    Quote {
        text: String,
        #[serde(default)]
        attribution: String,
    },
    Divider,
    Spacer {
        size: String,
    },
}
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct WebPage {
    pub title: String,
    #[serde(default)]
    pub description: String,
    pub blocks: Vec<PageBlock>,
}
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct WebForm {
    /// Server-stamped metadata version; clients cannot choose the published schema.
    #[serde(default)]
    pub schema_version: Option<u32>,
    pub title: String,
    #[serde(default)]
    pub description: String,
    pub app: String,
    pub doctype: String,
    pub fields: Vec<String>,
    #[serde(default)]
    pub allow_anonymous: bool,
    #[serde(default = "empty_object")]
    pub fixed_values: Value,
    #[serde(default)]
    pub success_message: String,
}
fn empty_object() -> Value {
    serde_json::json!({})
}
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct PortalCollection {
    pub title: String,
    pub app: String,
    pub doctype: String,
    #[serde(default)]
    pub description: String,
}
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ExternalApplication {
    pub title: String,
    pub url: String,
    #[serde(default)]
    pub description: String,
    #[serde(default)]
    pub roles: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct RoleWorkspace {
    pub title: String,
    #[serde(default)]
    pub description: String,
    pub roles: Vec<String>,
    pub shortcuts: Vec<WorkspaceShortcut>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq, PartialOrd, Ord)]
#[serde(deny_unknown_fields)]
pub struct WorkspaceShortcut {
    pub app: String,
    pub doctype: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PublicContent {
    pub kind: String,
    pub key: String,
    pub version: i64,
    pub payload: Value,
}
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct WebSubmission {
    pub submission_id: Uuid,
    pub data: Value,
    #[serde(default)]
    pub website: String,
}
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct WebSubmissionResult {
    pub document_id: Uuid,
    pub message: String,
}

pub fn valid_content_key(value: &str) -> bool {
    !value.is_empty()
        && value.len() <= 80
        && value.as_bytes()[0].is_ascii_alphanumeric()
        && value
            .bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-' || b == b'_')
}
pub fn safe_public_url(raw: &str) -> bool {
    if raw.starts_with('/')
        && !raw.starts_with("//")
        && !raw.chars().any(|c| c.is_control() || c == '\\')
    {
        return true;
    }
    url::Url::parse(raw).is_ok_and(|url| {
        url.scheme() == "https"
            && url.host_str().is_some()
            && url.username().is_empty()
            && url.password().is_none()
    }) && !raw.chars().any(|c| c.is_control() || c == '\\')
}
