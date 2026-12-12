//! Small, typed predicates used by forms and workflows. No executable expressions.
use crate::{Field, FieldType};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::cmp::Ordering;

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum ConditionOp {
    Eq,
    Ne,
    Gt,
    Gte,
    Lt,
    Lte,
    In,
    NotIn,
    IsSet,
    IsNotSet,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(deny_unknown_fields)]
pub struct FieldCondition {
    pub field: String,
    pub op: ConditionOp,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub value: Option<Value>,
}

/// Compare arbitrary precision decimal strings without a floating-point conversion.
pub fn compare_decimal_strings(left: &str, right: &str) -> Option<Ordering> {
    fn parts(raw: &str) -> Option<(bool, String, String)> {
        if crate::is_valid_decimal(raw, None).is_err() {
            return None;
        }
        let negative = raw.starts_with('-');
        let unsigned = raw.trim_start_matches(['-', '+']);
        let (whole, fraction) = unsigned.split_once('.').unwrap_or((unsigned, ""));
        let whole = whole.trim_start_matches('0');
        let fraction = fraction.trim_end_matches('0');
        Some((
            negative && (!whole.is_empty() || !fraction.is_empty()),
            whole.to_string(),
            fraction.to_string(),
        ))
    }
    let (ln, lw, lf) = parts(left)?;
    let (rn, rw, rf) = parts(right)?;
    if ln != rn {
        return Some(if ln {
            Ordering::Less
        } else {
            Ordering::Greater
        });
    }
    let mut order = lw.len().cmp(&rw.len()).then_with(|| lw.cmp(&rw));
    if order == Ordering::Equal {
        let width = lf.len().max(rf.len());
        order = lf
            .bytes()
            .chain(std::iter::repeat(b'0'))
            .take(width)
            .cmp(rf.bytes().chain(std::iter::repeat(b'0')).take(width));
    }
    Some(if ln { order.reverse() } else { order })
}

fn compare(kind: FieldType, left: &Value, right: &Value) -> Option<Ordering> {
    match kind {
        FieldType::Decimal => compare_decimal_strings(left.as_str()?, right.as_str()?),
        FieldType::Integer => Some(left.as_i64()?.cmp(&right.as_i64()?)),
        FieldType::Datetime => Some(
            chrono::DateTime::parse_from_rfc3339(left.as_str()?)
                .ok()?
                .cmp(&chrono::DateTime::parse_from_rfc3339(right.as_str()?).ok()?),
        ),
        FieldType::Time => {
            let parse = |v: &Value| {
                chrono::NaiveTime::parse_from_str(v.as_str().unwrap_or(""), "%H:%M:%S")
                    .or_else(|_| {
                        chrono::NaiveTime::parse_from_str(v.as_str().unwrap_or(""), "%H:%M")
                    })
                    .ok()
            };
            Some(parse(left)?.cmp(&parse(right)?))
        }
        _ => Some(left.as_str()?.cmp(right.as_str()?)),
    }
}

pub fn validate_conditions(conditions: &[FieldCondition], fields: &[Field]) -> Result<(), String> {
    if conditions.len() > 20 {
        return Err("at most 20 conditions are allowed".into());
    }
    for c in conditions {
        let field = fields
            .iter()
            .find(|f| f.name == c.field)
            .ok_or_else(|| format!("condition references unknown field: {}", c.field))?;
        if matches!(
            field.field_type,
            FieldType::Table | FieldType::Json | FieldType::Geolocation
        ) {
            return Err(format!("conditions require a scalar field: {}", c.field));
        }
        match c.op {
            ConditionOp::IsSet | ConditionOp::IsNotSet => {
                if c.value.is_some() {
                    return Err("is_set/is_not_set cannot have a value".into());
                }
            }
            ConditionOp::In | ConditionOp::NotIn => {
                let values = c
                    .value
                    .as_ref()
                    .and_then(Value::as_array)
                    .ok_or_else(|| "in/not_in require a nonempty array".to_string())?;
                if values.is_empty() || values.len() > 100 {
                    return Err("in/not_in allow 1..100 values".into());
                }
                for value in values {
                    field.validate_value(value).map_err(|e| e.message)?;
                }
            }
            op => {
                let value = c
                    .value
                    .as_ref()
                    .ok_or_else(|| "condition requires a value".to_string())?;
                field.validate_value(value).map_err(|e| e.message)?;
                if matches!(
                    op,
                    ConditionOp::Gt | ConditionOp::Gte | ConditionOp::Lt | ConditionOp::Lte
                ) && !matches!(
                    field.field_type,
                    FieldType::Integer
                        | FieldType::Decimal
                        | FieldType::Date
                        | FieldType::Datetime
                        | FieldType::Time
                ) {
                    return Err("ordered comparisons require a number, date or time field".into());
                }
            }
        }
    }
    Ok(())
}

pub fn conditions_match(conditions: &[FieldCondition], fields: &[Field], data: &Value) -> bool {
    conditions.iter().all(|c| {
        let Some(field) = fields.iter().find(|f| f.name == c.field) else {
            return false;
        };
        let current = data.get(&c.field).unwrap_or(&Value::Null);
        let set = !current.is_null() && current.as_str().is_none_or(|s| !s.trim().is_empty());
        if c.op == ConditionOp::IsSet {
            return set;
        }
        if c.op == ConditionOp::IsNotSet {
            return !set;
        }
        if !set {
            return false;
        }
        let Some(expected) = c.value.as_ref() else {
            return false;
        };
        let equal = |value: &Value| {
            if matches!(
                field.field_type,
                FieldType::Decimal | FieldType::Datetime | FieldType::Time
            ) {
                compare(field.field_type, current, value) == Some(Ordering::Equal)
            } else {
                current == value
            }
        };
        match c.op {
            ConditionOp::Eq => equal(expected),
            ConditionOp::Ne => !equal(expected),
            ConditionOp::In => expected
                .as_array()
                .is_some_and(|items| items.iter().any(equal)),
            ConditionOp::NotIn => expected
                .as_array()
                .is_some_and(|items| !items.iter().any(equal)),
            ConditionOp::Gt => {
                compare(field.field_type, current, expected) == Some(Ordering::Greater)
            }
            ConditionOp::Gte => {
                compare(field.field_type, current, expected).is_some_and(|x| x != Ordering::Less)
            }
            ConditionOp::Lt => compare(field.field_type, current, expected) == Some(Ordering::Less),
            ConditionOp::Lte => {
                compare(field.field_type, current, expected).is_some_and(|x| x != Ordering::Greater)
            }
            ConditionOp::IsSet | ConditionOp::IsNotSet => false,
        }
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    #[test]
    fn decimal_predicates_do_not_round_money() {
        assert_eq!(
            compare_decimal_strings("999999999999999999.01", "999999999999999999.02"),
            Some(Ordering::Less)
        );
        assert_eq!(
            compare_decimal_strings("-0.00", "+0"),
            Some(Ordering::Equal)
        );
        assert_eq!(
            compare_decimal_strings("-100.00", "-99.999"),
            Some(Ordering::Less)
        );
        assert_eq!(
            compare_decimal_strings("001.20", "1.2"),
            Some(Ordering::Equal)
        );
        assert_eq!(compare_decimal_strings("NaN", "1"), None);
    }
    #[test]
    fn conditions_are_typed_and_fail_closed() {
        let fields: Vec<Field> = serde_json::from_value(json!([
            {"name":"amount","label":"Amount","field_type":"decimal"},
            {"name":"enabled","label":"Enabled","field_type":"boolean"}
        ]))
        .unwrap();
        let c: Vec<FieldCondition> = serde_json::from_value(json!([
            {"field":"amount","op":"gte","value":"1000000.01"},
            {"field":"enabled","op":"eq","value":true}
        ]))
        .unwrap();
        assert!(validate_conditions(&c, &fields).is_ok());
        assert!(conditions_match(
            &c,
            &fields,
            &json!({"amount":"1000000.01","enabled":true})
        ));
        assert!(!conditions_match(
            &c,
            &fields,
            &json!({"amount":"1000000.00","enabled":true})
        ));
        assert!(!conditions_match(
            &c,
            &fields,
            &json!({"amount":"1000000.01"})
        ));
        let bad = vec![FieldCondition {
            field: "secret".into(),
            op: ConditionOp::Eq,
            value: Some(json!(1)),
        }];
        assert!(validate_conditions(&bad, &fields).is_err());
    }
}
