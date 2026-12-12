//! Typed CMS, view configuration and print contracts. No user-supplied code or HTML.
use crate::website::PageBlock;
use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use serde_json::Value;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct SiteTheme {
    pub title: String,
    pub brand_name: String,
    pub primary_color: String,
    pub background_color: String,
    pub text_color: String,
    #[serde(default = "default_font")]
    pub font: String,
    #[serde(default = "default_width")]
    pub max_width: String,
    #[serde(default)]
    pub logo_url: String,
    #[serde(default)]
    pub footer_text: String,
    #[serde(default)]
    pub home_slug: String,
}
fn default_font() -> String {
    "sans".into()
}
fn default_width() -> String {
    "normal".into()
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct MenuItem {
    pub label: String,
    pub url: String,
    #[serde(default)]
    pub children: Vec<MenuItem>,
}
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct SiteMenu {
    pub title: String,
    pub items: Vec<MenuItem>,
}
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct BlogPost {
    pub title: String,
    #[serde(default)]
    pub description: String,
    pub author: String,
    pub published_at: DateTime<Utc>,
    #[serde(default)]
    pub tags: Vec<String>,
    #[serde(default)]
    pub cover_url: String,
    pub blocks: Vec<PageBlock>,
}
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct DocTypeView {
    pub title: String,
    pub app: String,
    pub doctype: String,
    pub view: String,
    pub title_field: String,
    #[serde(default)]
    pub start_field: String,
    #[serde(default)]
    pub end_field: String,
    #[serde(default)]
    pub status_field: String,
    #[serde(default)]
    pub parent_field: String,
    /// Empty means record UUID; otherwise a declared unique scalar field.
    #[serde(default)]
    pub identity_field: String,
    #[serde(default)]
    pub progress_field: String,
    /// Date fields remain calendar dates. Datetime fields use this IANA timezone.
    #[serde(default = "default_timezone")]
    pub timezone: String,
}
fn default_timezone() -> String {
    "UTC".into()
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct PrintRequest {
    #[serde(default)]
    pub format_key: Option<String>,
    #[serde(default)]
    pub expected_version: Option<i64>,
    #[serde(default)]
    pub fields: Option<Vec<String>>,
    #[serde(default)]
    pub title: Option<String>,
    #[serde(default)]
    pub page_size: Option<String>,
    #[serde(default)]
    pub landscape: Option<bool>,
    #[serde(default)]
    pub letterhead: Option<String>,
    #[serde(default)]
    pub footer: Option<String>,
}
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct PrintFormat {
    pub title: String,
    pub app: String,
    pub doctype: String,
    pub fields: Vec<String>,
    #[serde(default = "default_paper")]
    pub page_size: String,
    #[serde(default)]
    pub landscape: bool,
    #[serde(default)]
    pub letterhead: String,
    #[serde(default)]
    pub footer: String,
}
fn default_paper() -> String {
    "A4".into()
}

#[derive(Debug, Clone)]
pub struct PrintField {
    pub label: String,
    pub value: Value,
}
#[derive(Debug, Clone)]
pub struct PreparedPrint {
    pub title: String,
    pub reference: String,
    pub version: i64,
    pub state: String,
    pub updated_at: String,
    pub page_size: String,
    pub landscape: bool,
    pub letterhead: String,
    pub footer: String,
    pub fields: Vec<PrintField>,
}
