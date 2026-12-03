use serde::{Deserialize, Serialize};
use serde_json::Value;

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum FieldType {
    Text,
    Integer,
    Boolean,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Field {
    pub name: String,
    pub label: String,
    pub field_type: FieldType,
    pub required: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DocType {
    pub name: String,
    pub label: String,
    pub version: u32,
    pub fields: Vec<Field>,
}

impl DocType {
    pub fn validate(&self, value: &Value) -> Result<(), Vec<String>> {
        let Some(object) = value.as_object() else {
            return Err(vec!["document must be an object".into()]);
        };
        let mut errors = Vec::new();
        for key in object.keys() {
            if !self.fields.iter().any(|f| f.name == *key) {
                errors.push(format!("unknown field: {key}"));
            }
        }
        for field in &self.fields {
            match object.get(&field.name) {
                None | Some(Value::Null) if field.required => {
                    errors.push(format!("required: {}", field.name));
                }
                None | Some(Value::Null) => {}
                Some(v) => {
                    let valid = match field.field_type {
                        FieldType::Text => v
                            .as_str()
                            .is_some_and(|s| !field.required || !s.trim().is_empty()),
                        FieldType::Integer => v.as_i64().is_some(),
                        FieldType::Boolean => v.is_boolean(),
                    };
                    if !valid {
                        errors.push(format!("invalid: {}", field.name));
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
        fields: vec![
            Field {
                name: "employee_code".into(),
                label: "Mã nhân viên".into(),
                field_type: FieldType::Text,
                required: true,
            },
            Field {
                name: "full_name".into(),
                label: "Họ và tên".into(),
                field_type: FieldType::Text,
                required: true,
            },
            Field {
                name: "department".into(),
                label: "Phòng ban".into(),
                field_type: FieldType::Text,
                required: false,
            },
            Field {
                name: "active".into(),
                label: "Đang làm việc".into(),
                field_type: FieldType::Boolean,
                required: false,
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
    }
    #[test]
    fn reject_non_object() {
        assert!(employee_metadata().validate(&json!([])).is_err());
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
