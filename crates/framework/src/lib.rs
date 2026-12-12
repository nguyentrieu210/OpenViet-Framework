pub mod conditions;
mod field_values;
pub mod frappe;
pub mod registry;
pub mod workflow;

pub use conditions::{
    compare_decimal_strings, conditions_match, validate_conditions, ConditionOp, FieldCondition,
};
pub use frappe::{
    dry_run_frappe_import, normalize_doctype_name, FrappeDocTypeInput, FrappeFieldInput,
    FrappeImportReport,
};
pub use registry::{AppManifest, AppRegistry, RegisteredDocType, CUSTOM_APP_ID};
pub use workflow::{
    WorkflowAfterAction, WorkflowRoutingRule, WorkflowSpec, WorkflowStateSpec, WorkflowTransitionSpec,
};

use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::BTreeSet;

pub const MAX_CHILD_ROWS: usize = 500;

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum FieldType {
    Text,
    Textarea,
    Integer,
    Decimal,
    Boolean,
    Date,
    Datetime,
    Time,
    Email,
    Url,
    Phone,
    Color,
    Json,
    RichText,
    Attach,
    Image,
    Geolocation,
    Select,
    Link,
    Table,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum Arithmetic { Add, Subtract, Multiply }

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum RuleAction { Reject, NamingSeries }

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(deny_unknown_fields)]
pub struct BusinessRule {
    pub when: Vec<FieldCondition>,
    pub action: RuleAction,
    pub value: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(deny_unknown_fields)]
pub struct Formula {
    pub target: String,
    pub left: String,
    pub operator: Arithmetic,
    pub right: String,
}

impl FieldType {
    pub fn supports_unique(self) -> bool {
        matches!(
            self,
            Self::Text
                | Self::Integer
                | Self::Date
                | Self::Datetime
                | Self::Time
                | Self::Email
                | Self::Phone
                | Self::Link
        )
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct Field {
    pub name: String,
    pub label: String,
    pub field_type: FieldType,
    #[serde(default)]
    pub required: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub description: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub default: Option<Value>,
    #[serde(default)]
    pub read_only: bool,
    #[serde(default)]
    pub in_list_view: bool,
    #[serde(default)]
    pub unique: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub section: Option<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub options: Vec<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub target_doctype: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub child_doctype: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub scale: Option<u8>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub visible_when: Vec<FieldCondition>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub required_when: Vec<FieldCondition>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub read_only_when: Vec<FieldCondition>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct DocType {
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub business_rules: Vec<BusinessRule>,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub is_single: bool,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub unique_together: Vec<Vec<String>>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub formulas: Vec<Formula>,
    pub name: String,
    pub label: String,
    pub version: u32,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub description: Option<String>,
    #[serde(default)]
    pub is_submittable: bool,
    #[serde(default)]
    pub is_child: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub naming_series: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub title_field: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub workflow: Option<WorkflowSpec>,
    pub fields: Vec<Field>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct ValidationError {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub field: Option<String>,
    pub code: String,
    pub message: String,
}

impl ValidationError {
    fn root(code: &str, message: impl Into<String>) -> Self {
        Self {
            field: None,
            code: code.into(),
            message: message.into(),
        }
    }

    fn for_field(field: &str, code: &str, message: impl Into<String>) -> Self {
        Self {
            field: Some(field.into()),
            code: code.into(),
            message: message.into(),
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct NamingSeriesSpec {
    pub prefix_template: String,
    pub digits: usize,
}

/// Validates patterns like `EXP-.YYYY.-.####`, `INV-.YYYY.-.MM.-.#####`, or `EMP-.####`.
pub fn parse_naming_series(pattern: &str) -> Result<NamingSeriesSpec, String> {
    let trimmed = pattern.trim();
    if trimmed.is_empty() || trimmed != pattern || trimmed.len() > 72 {
        return Err("invalid naming_series length or whitespace".into());
    }
    let Some((prefix_part, hashes)) = trimmed.rsplit_once('.') else {
        return Err("naming_series must end with .###..########".into());
    };
    if hashes.len() < 3 || hashes.len() > 8 || !hashes.bytes().all(|b| b == b'#') {
        return Err("naming_series sequence suffix must be 3 to 8 '#' characters".into());
    }
    if prefix_part.is_empty() || prefix_part.len() > 60 {
        return Err("naming_series prefix must be 1 to 60 characters".into());
    }
    if !prefix_part
        .bytes()
        .all(|b| b.is_ascii_uppercase() || b.is_ascii_digit() || matches!(b, b'-' | b'_' | b'.'))
    {
        return Err("naming_series prefix allows only A-Z, 0-9, '-', '_', '.'".into());
    }
    // Validate any `.TOKEN.` placeholders inside prefix_part
    let mut rest = prefix_part;
    while let Some(start) = rest.find('.') {
        let after_start = &rest[start + 1..];
        let Some(end) = after_start.find('.') else {
            return Err("unclosed placeholder '.' in naming_series".into());
        };
        let token = &after_start[..end];
        if token != "YYYY" && token != "MM" {
            return Err(format!("unsupported naming_series placeholder: .{token}."));
        }
        rest = &after_start[end + 1..];
    }
    Ok(NamingSeriesSpec {
        prefix_template: prefix_part.to_string(),
        digits: hashes.len(),
    })
}

/// Expands a validated naming_series into `(series_key, formatted_doc_no)`.
pub fn render_naming_series(
    pattern: &str,
    year: i32,
    month: u32,
    seq: i64,
) -> Result<(String, String), String> {
    if seq <= 0 {
        return Err("sequence value must be positive".into());
    }
    let spec = parse_naming_series(pattern)?;
    let series_key = spec
        .prefix_template
        .replace(".YYYY.", &format!("{year:04}"))
        .replace(".MM.", &format!("{month:02}"));
    let formatted = format!("{series_key}{seq:0width$}", width = spec.digits);
    Ok((series_key, formatted))
}

fn is_valid_decimal(raw: &str, max_scale: Option<u8>) -> Result<(), &'static str> {
    let trimmed = raw.trim();
    if trimmed.is_empty() || trimmed != raw {
        return Err("decimal must not have leading or trailing whitespace");
    }
    let unsigned = trimmed
        .strip_prefix('-')
        .or_else(|| trimmed.strip_prefix('+'))
        .unwrap_or(trimmed);
    if unsigned.is_empty() {
        return Err("invalid decimal");
    }
    let mut parts = unsigned.split('.');
    let int_part = parts.next().unwrap_or("");
    let frac_part = parts.next();
    if parts.next().is_some() {
        return Err("invalid decimal");
    }
    if int_part.is_empty() || !int_part.bytes().all(|b| b.is_ascii_digit()) {
        return Err("invalid decimal");
    }
    let frac_len = match frac_part {
        None => 0,
        Some(f) => {
            if f.is_empty() || !f.bytes().all(|b| b.is_ascii_digit()) {
                return Err("invalid decimal");
            }
            f.len()
        }
    };
    if int_part.len() + frac_len > 38 {
        return Err("decimal exceeds maximum precision");
    }
    if let Some(limit) = max_scale {
        if frac_len > usize::from(limit) {
            return Err("decimal exceeds allowed scale");
        }
    }
    Ok(())
}

fn is_valid_iso_date(raw: &str) -> bool {
    let bytes = raw.as_bytes();
    if bytes.len() != 10 || bytes[4] != b'-' || bytes[7] != b'-' {
        return false;
    }
    let Ok(year) = raw[0..4].parse::<u32>() else {
        return false;
    };
    let Ok(month) = raw[5..7].parse::<u32>() else {
        return false;
    };
    let Ok(day) = raw[8..10].parse::<u32>() else {
        return false;
    };
    if year == 0 || !(1..=12).contains(&month) || day == 0 {
        return false;
    }
    let is_leap = (year % 4 == 0 && year % 100 != 0) || year % 400 == 0;
    let max_day = match month {
        1 | 3 | 5 | 7 | 8 | 10 | 12 => 31,
        4 | 6 | 9 | 11 => 30,
        2 if is_leap => 29,
        2 => 28,
        _ => return false,
    };
    day <= max_day
}

impl Field {
    pub fn validate_value(&self, value: &Value) -> Result<(), ValidationError> {
        match self.field_type {
            FieldType::Text | FieldType::Textarea | FieldType::RichText => {
                let Some(s) = value.as_str() else {
                    return Err(ValidationError::for_field(
                        &self.name,
                        "invalid_type",
                        format!("{} must be a string", self.label),
                    ));
                };
                if self.required && s.trim().is_empty() {
                    return Err(ValidationError::for_field(
                        &self.name,
                        "required",
                        format!("{} is required", self.label),
                    ));
                }
                Ok(())
            }
            FieldType::Datetime
            | FieldType::Time
            | FieldType::Email
            | FieldType::Url
            | FieldType::Phone
            | FieldType::Color
            | FieldType::Json
            | FieldType::Attach
            | FieldType::Image
            | FieldType::Geolocation => {
                field_values::validate_extended(self.field_type, value, &self.name, &self.label)
            }
            FieldType::Integer => {
                if value.as_i64().is_some() {
                    Ok(())
                } else {
                    Err(ValidationError::for_field(
                        &self.name,
                        "invalid_type",
                        format!("{} must be an integer", self.label),
                    ))
                }
            }
            FieldType::Decimal => {
                let Some(s) = value.as_str() else {
                    return Err(ValidationError::for_field(
                        &self.name,
                        "invalid_type",
                        format!("{} must be an exact decimal string", self.label),
                    ));
                };
                if let Err(reason) = is_valid_decimal(s, self.scale) {
                    let code = if reason.contains("scale") {
                        "invalid_scale"
                    } else {
                        "invalid_format"
                    };
                    return Err(ValidationError::for_field(
                        &self.name,
                        code,
                        format!("{}: {reason}", self.label),
                    ));
                }
                Ok(())
            }
            FieldType::Boolean => {
                if value.is_boolean() {
                    Ok(())
                } else {
                    Err(ValidationError::for_field(
                        &self.name,
                        "invalid_type",
                        format!("{} must be a boolean", self.label),
                    ))
                }
            }
            FieldType::Date => {
                let Some(s) = value.as_str() else {
                    return Err(ValidationError::for_field(
                        &self.name,
                        "invalid_type",
                        format!("{} must be an ISO date string (YYYY-MM-DD)", self.label),
                    ));
                };
                if !is_valid_iso_date(s) {
                    return Err(ValidationError::for_field(
                        &self.name,
                        "invalid_format",
                        format!("{} must be a valid date (YYYY-MM-DD)", self.label),
                    ));
                }
                Ok(())
            }
            FieldType::Select => {
                let Some(s) = value.as_str() else {
                    return Err(ValidationError::for_field(
                        &self.name,
                        "invalid_type",
                        format!("{} must be a string option", self.label),
                    ));
                };
                if !self.options.iter().any(|opt| opt == s) {
                    return Err(ValidationError::for_field(
                        &self.name,
                        "invalid_option",
                        format!("{} must be one of the configured options", self.label),
                    ));
                }
                Ok(())
            }
            FieldType::Link => {
                let Some(s) = value.as_str() else {
                    return Err(ValidationError::for_field(
                        &self.name,
                        "invalid_type",
                        format!("{} must be a document reference string", self.label),
                    ));
                };
                if s.trim().is_empty() || s.chars().count() > 200 {
                    return Err(ValidationError::for_field(
                        &self.name,
                        "invalid_format",
                        format!("{} must be a non-empty reference", self.label),
                    ));
                }
                Ok(())
            }
            FieldType::Table => {
                let Some(arr) = value.as_array() else {
                    return Err(ValidationError::for_field(
                        &self.name,
                        "invalid_type",
                        format!("{} must be a list of child rows", self.label),
                    ));
                };
                if self.required && arr.is_empty() {
                    return Err(ValidationError::for_field(
                        &self.name,
                        "required",
                        format!("{} requires at least one row", self.label),
                    ));
                }
                if arr.len() > MAX_CHILD_ROWS {
                    return Err(ValidationError::for_field(
                        &self.name,
                        "invalid_format",
                        format!("{} exceeds maximum {MAX_CHILD_ROWS} rows", self.label),
                    ));
                }
                Ok(())
            }
        }
    }
}

impl DocType {
    pub fn validate(&self, value: &Value) -> Result<(), Vec<ValidationError>> {
        self.validate_with(value, &|_| None)
    }

    pub fn validate_with<'a>(
        &self,
        value: &Value,
        resolve_child: &dyn Fn(&str) -> Option<&'a DocType>,
    ) -> Result<(), Vec<ValidationError>> {
        let Some(object) = value.as_object() else {
            return Err(vec![ValidationError::root(
                "not_object",
                "document must be a JSON object",
            )]);
        };
        let mut errors = Vec::new();
        let known: BTreeSet<&str> = self.fields.iter().map(|f| f.name.as_str()).collect();
        let mut unknown: Vec<&str> = object
            .keys()
            .map(String::as_str)
            .filter(|key| !known.contains(key))
            .collect();
        unknown.sort_unstable();
        for key in unknown {
            errors.push(ValidationError::for_field(
                key,
                "unknown_field",
                format!("unknown field: {key}"),
            ));
        }
        for field in &self.fields {
            let required = field.required
                || (!field.required_when.is_empty()
                    && conditions_match(&field.required_when, &self.fields, value));
            match object.get(&field.name) {
                None | Some(Value::Null) if required => {
                    errors.push(ValidationError::for_field(
                        &field.name,
                        "required",
                        format!("{} is required", field.label),
                    ));
                }
                None | Some(Value::Null) => {}
                Some(v)
                    if required
                        && (v.as_str().is_some_and(|s| s.trim().is_empty())
                            || v.as_array().is_some_and(Vec::is_empty)) =>
                {
                    errors.push(ValidationError::for_field(
                        &field.name,
                        "required",
                        format!("{} is required", field.label),
                    ));
                }
                Some(v) => {
                    if let Err(err) = field.validate_value(v) {
                        errors.push(err);
                        continue;
                    }
                    if field.field_type == FieldType::Table {
                        if let Some(rows) = v.as_array() {
                            let child_doc = field.child_doctype.as_deref().and_then(resolve_child);
                            for (idx, row) in rows.iter().enumerate() {
                                match child_doc {
                                    Some(child) => {
                                        if let Err(child_errs) = child.validate_with(row, &|_| None)
                                        {
                                            for ce in child_errs {
                                                let path = match ce.field {
                                                    Some(sub) => {
                                                        format!("{}[{idx}].{sub}", field.name)
                                                    }
                                                    None => format!("{}[{idx}]", field.name),
                                                };
                                                errors.push(ValidationError {
                                                    field: Some(path),
                                                    code: ce.code,
                                                    message: ce.message,
                                                });
                                            }
                                        }
                                    }
                                    None => {
                                        if !row.is_object() {
                                            errors.push(ValidationError::for_field(
                                                &format!("{}[{idx}]", field.name),
                                                "not_object",
                                                "child row must be a JSON object",
                                            ));
                                        }
                                    }
                                }
                            }
                        }
                    }
                }
            }
        }
        for rule in &self.business_rules {
            if rule.action == RuleAction::Reject && conditions_match(&rule.when, &self.fields, value) {
                errors.push(ValidationError::root("business_rule", rule.value.clone()));
            }
        }
        if errors.is_empty() {
            Ok(())
        } else {
            Err(errors)
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum DocumentState {
    Draft,
    Submitted,
    Cancelled,
}

impl DocumentState {
    pub fn can_transition_to(self, next: Self) -> bool {
        matches!(
            (self, next),
            (Self::Draft, Self::Submitted) | (Self::Submitted, Self::Cancelled)
        )
    }
}

pub fn sample_record_metadata() -> DocType {
    DocType {
        business_rules: vec![], is_single: false, unique_together: vec![], formulas: vec![],
        name: "CatalogItem".into(),
        label: "Mục danh mục".into(),
        version: 1,
        description: Some("Bản ghi mẫu phục vụ kiểm định metadata".into()),
        is_submittable: false,
        is_child: false,
        naming_series: Some("ITEM-.####".into()),
        title_field: Some("display_name".into()),
        workflow: None,
        fields: vec![
            Field {
                name: "item_code".into(),
                label: "Mã định danh".into(),
                field_type: FieldType::Text,
                required: true,
                description: None,
                default: None,
                read_only: false,
                in_list_view: true,
                unique: true,
                section: None,
                options: vec![],
                target_doctype: None,
                child_doctype: None,
                scale: None,
                visible_when: Vec::new(),
                required_when: Vec::new(),
                read_only_when: Vec::new(),
            },
            Field {
                name: "display_name".into(),
                label: "Tên hiển thị".into(),
                field_type: FieldType::Text,
                required: true,
                description: None,
                default: None,
                read_only: false,
                in_list_view: true,
                unique: false,
                section: None,
                options: vec![],
                target_doctype: None,
                child_doctype: None,
                scale: None,
                visible_when: Vec::new(),
                required_when: Vec::new(),
                read_only_when: Vec::new(),
            },
            Field {
                name: "group_name".into(),
                label: "Nhóm".into(),
                field_type: FieldType::Text,
                required: false,
                description: None,
                default: None,
                read_only: false,
                in_list_view: true,
                unique: false,
                section: None,
                options: vec![],
                target_doctype: None,
                child_doctype: None,
                scale: None,
                visible_when: Vec::new(),
                required_when: Vec::new(),
                read_only_when: Vec::new(),
            },
            Field {
                name: "active".into(),
                label: "Đang hoạt động".into(),
                field_type: FieldType::Boolean,
                required: false,
                description: None,
                default: Some(Value::Bool(true)),
                read_only: false,
                in_list_view: true,
                unique: false,
                section: None,
                options: vec![],
                target_doctype: None,
                child_doctype: None,
                scale: None,
                visible_when: Vec::new(),
                required_when: Vec::new(),
                read_only_when: Vec::new(),
            },
        ],
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn valid_document() {
        assert!(sample_record_metadata()
            .validate(&json!({"item_code":"ITEM-1","display_name":"Demo","active":true}))
            .is_ok());
    }

    #[test]
    fn reject_missing_blank_wrong_and_unknown() {
        let errors = sample_record_metadata()
            .validate(&json!({"display_name":" ","active":"yes","unexpected":1}))
            .unwrap_err();
        assert_eq!(errors.len(), 4);
        assert!(errors
            .iter()
            .any(|e| e.code == "unknown_field" && e.field.as_deref() == Some("unexpected")));
        assert!(errors
            .iter()
            .any(|e| e.code == "required" && e.field.as_deref() == Some("item_code")));
        assert!(errors
            .iter()
            .any(|e| e.code == "required" && e.field.as_deref() == Some("display_name")));
        assert!(errors
            .iter()
            .any(|e| e.code == "invalid_type" && e.field.as_deref() == Some("active")));
    }

    #[test]
    fn reject_non_object() {
        let errors = sample_record_metadata().validate(&json!([])).unwrap_err();
        assert_eq!(errors.len(), 1);
        assert_eq!(errors[0].code, "not_object");
        assert!(errors[0].field.is_none());
    }

    #[test]
    fn validate_rich_field_types() {
        let doc: DocType = serde_json::from_value(json!({
            "name": "ApprovalRequest",
            "label": "Phiếu đề xuất",
            "version": 1,
            "is_submittable": true,
            "fields": [
                {"name": "category", "label": "Danh mục", "field_type": "link", "required": true, "target_doctype": "Category"},
                {"name": "request_date", "label": "Ngày lập", "field_type": "date", "required": true},
                {"name": "priority", "label": "Ưu tiên", "field_type": "select", "required": true, "options": ["normal", "high"]},
                {"name": "amount", "label": "Giá trị", "field_type": "decimal", "required": true, "scale": 0},
                {"name": "rate", "label": "Hệ số", "field_type": "decimal", "required": false, "scale": 2},
                {"name": "notes", "label": "Ghi chú", "field_type": "textarea", "required": false}
            ]
        }))
        .unwrap();

        assert!(doc
            .validate(&json!({
                "category": "CAT-001",
                "request_date": "2024-02-29",
                "priority": "normal",
                "amount": "1500000",
                "rate": "25450.50",
                "notes": "Ghi chú kiểm thử"
            }))
            .is_ok());

        let errs = doc
            .validate(&json!({
                "category": "  ",
                "request_date": "2026-02-29",
                "priority": "other",
                "amount": 1500000,
                "rate": "25450.123"
            }))
            .unwrap_err();
        assert_eq!(errs.len(), 5);
    }

    #[test]
    fn parse_and_render_naming_series() {
        let (key, no) = render_naming_series("EXP-.YYYY.-.####", 2026, 12, 7).unwrap();
        assert_eq!(key, "EXP-2026-");
        assert_eq!(no, "EXP-2026-0007");

        let (key2, no2) = render_naming_series("INV-.YYYY.-.MM.-.#####", 2026, 3, 42).unwrap();
        assert_eq!(key2, "INV-2026-03-");
        assert_eq!(no2, "INV-2026-03-00042");

        for bad in [
            "",
            "EXP",
            "EXP-.##",
            "exp-.####",
            "EXP-.DD.-.####",
            "EXP-.YYYY.####",
        ] {
            assert!(parse_naming_series(bad).is_err(), "expected err for {bad}");
        }
    }

    #[test]
    fn document_state_transitions() {
        use DocumentState::*;
        assert!(Draft.can_transition_to(Submitted));
        assert!(Submitted.can_transition_to(Cancelled));
        assert!(!Submitted.can_transition_to(Draft));
        assert!(!Cancelled.can_transition_to(Submitted));
        assert!(!Draft.can_transition_to(Cancelled));
    }
}
