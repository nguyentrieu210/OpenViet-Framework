pub mod registry;

pub use registry::{AppManifest, AppRegistry, RegisteredDocType};

use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::BTreeSet;

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum FieldType {
    Text,
    Textarea,
    Integer,
    Decimal,
    Boolean,
    Date,
    Select,
    Link,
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
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub section: Option<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub options: Vec<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub target_doctype: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub scale: Option<u8>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct DocType {
    pub name: String,
    pub label: String,
    pub version: u32,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub description: Option<String>,
    #[serde(default)]
    pub is_submittable: bool,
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
            FieldType::Text | FieldType::Textarea => {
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
        }
    }
}

impl DocType {
    pub fn validate(&self, value: &Value) -> Result<(), Vec<ValidationError>> {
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
            match object.get(&field.name) {
                None | Some(Value::Null) if field.required => {
                    errors.push(ValidationError::for_field(
                        &field.name,
                        "required",
                        format!("{} is required", field.label),
                    ));
                }
                None | Some(Value::Null) => {}
                Some(v) => {
                    if let Err(err) = field.validate_value(v) {
                        errors.push(err);
                    }
                }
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

pub fn employee_metadata() -> DocType {
    DocType {
        name: "Employee".into(),
        label: "Nhân viên".into(),
        version: 1,
        description: Some("Hồ sơ nhân sự mẫu".into()),
        is_submittable: false,
        fields: vec![
            Field {
                name: "employee_code".into(),
                label: "Mã nhân viên".into(),
                field_type: FieldType::Text,
                required: true,
                description: None,
                default: None,
                read_only: false,
                in_list_view: true,
                section: None,
                options: vec![],
                target_doctype: None,
                scale: None,
            },
            Field {
                name: "full_name".into(),
                label: "Họ và tên".into(),
                field_type: FieldType::Text,
                required: true,
                description: None,
                default: None,
                read_only: false,
                in_list_view: true,
                section: None,
                options: vec![],
                target_doctype: None,
                scale: None,
            },
            Field {
                name: "department".into(),
                label: "Phòng ban".into(),
                field_type: FieldType::Text,
                required: false,
                description: None,
                default: None,
                read_only: false,
                in_list_view: true,
                section: None,
                options: vec![],
                target_doctype: None,
                scale: None,
            },
            Field {
                name: "active".into(),
                label: "Đang làm việc".into(),
                field_type: FieldType::Boolean,
                required: false,
                description: None,
                default: Some(Value::Bool(true)),
                read_only: false,
                in_list_view: true,
                section: None,
                options: vec![],
                target_doctype: None,
                scale: None,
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
        assert!(employee_metadata()
            .validate(&json!({"employee_code":"EMP-1","full_name":"Demo","active":true}))
            .is_ok());
    }

    #[test]
    fn reject_missing_blank_wrong_and_unknown() {
        let errors = employee_metadata()
            .validate(&json!({"full_name":" ","active":"yes","unexpected":1}))
            .unwrap_err();
        assert_eq!(errors.len(), 4);
        assert!(errors.iter().any(|e| e.code == "unknown_field" && e.field.as_deref() == Some("unexpected")));
        assert!(errors.iter().any(|e| e.code == "required" && e.field.as_deref() == Some("employee_code")));
        assert!(errors.iter().any(|e| e.code == "required" && e.field.as_deref() == Some("full_name")));
        assert!(errors.iter().any(|e| e.code == "invalid_type" && e.field.as_deref() == Some("active")));
    }

    #[test]
    fn reject_non_object() {
        let errors = employee_metadata().validate(&json!([])).unwrap_err();
        assert_eq!(errors.len(), 1);
        assert_eq!(errors[0].code, "not_object");
        assert!(errors[0].field.is_none());
    }

    #[test]
    fn validate_rich_field_types() {
        let doc: DocType = serde_json::from_value(json!({
            "name": "ExpenseClaim",
            "label": "Đề nghị thanh toán",
            "version": 1,
            "is_submittable": true,
            "fields": [
                {"name": "employee", "label": "Nhân viên", "field_type": "link", "required": true, "target_doctype": "Employee"},
                {"name": "claim_date", "label": "Ngày lập", "field_type": "date", "required": true},
                {"name": "category", "label": "Loại chi phí", "field_type": "select", "required": true, "options": ["travel", "supplies"]},
                {"name": "amount_vnd", "label": "Số tiền (VND)", "field_type": "decimal", "required": true, "scale": 0},
                {"name": "exchange_rate", "label": "Tỷ giá", "field_type": "decimal", "required": false, "scale": 2},
                {"name": "notes", "label": "Ghi chú", "field_type": "textarea", "required": false}
            ]
        })).unwrap();

        assert!(doc.validate(&json!({
            "employee": "EMP-001",
            "claim_date": "2024-02-29",
            "category": "travel",
            "amount_vnd": "1500000",
            "exchange_rate": "25450.50",
            "notes": "Công tác Hà Nội"
        })).is_ok());

        // Reject float number for decimal, invalid leap date, bad option, bad scale, blank link
        let errs = doc.validate(&json!({
            "employee": "  ",
            "claim_date": "2026-02-29",
            "category": "other",
            "amount_vnd": 1500000,
            "exchange_rate": "25450.123"
        })).unwrap_err();
        assert_eq!(errs.len(), 5);
        assert!(errs.iter().any(|e| e.field.as_deref() == Some("employee") && e.code == "invalid_format"));
        assert!(errs.iter().any(|e| e.field.as_deref() == Some("claim_date") && e.code == "invalid_format"));
        assert!(errs.iter().any(|e| e.field.as_deref() == Some("category") && e.code == "invalid_option"));
        assert!(errs.iter().any(|e| e.field.as_deref() == Some("amount_vnd") && e.code == "invalid_type"));
        assert!(errs.iter().any(|e| e.field.as_deref() == Some("exchange_rate") && e.code == "invalid_scale"));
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
