use crate::{FieldType, ValidationError};
use serde_json::Value;

pub(crate) fn validate_extended(
    kind: FieldType,
    value: &Value,
    name: &str,
    label: &str,
) -> Result<(), ValidationError> {
    let invalid = |reason: &str| {
        ValidationError::for_field(name, "invalid_format", format!("{label}: {reason}"))
    };
    match kind {
        FieldType::Json => {
            if value.is_object() || value.is_array() {
                Ok(())
            } else {
                Err(invalid("must be a JSON object or array"))
            }
        }
        FieldType::Geolocation => {
            let obj = value
                .as_object()
                .ok_or_else(|| invalid("must contain latitude and longitude"))?;
            let lat = obj
                .get("lat")
                .and_then(Value::as_f64)
                .filter(|v| v.is_finite() && (-90.0..=90.0).contains(v));
            let lon = obj
                .get("lon")
                .and_then(Value::as_f64)
                .filter(|v| v.is_finite() && (-180.0..=180.0).contains(v));
            if obj.len() == 2 && lat.is_some() && lon.is_some() {
                Ok(())
            } else {
                Err(invalid("expected {lat: -90..90, lon: -180..180}"))
            }
        }
        _ => {
            let raw = value.as_str().ok_or_else(|| invalid("must be a string"))?;
            let valid = match kind {
                FieldType::Datetime => chrono::DateTime::parse_from_rfc3339(raw).is_ok_and(|dt| {
                    let nanos = chrono::Timelike::nanosecond(&dt);
                    nanos < 1_000_000_000 && nanos % 1000 == 0
                }),
                FieldType::Time => {
                    (raw.len() == 5 && chrono::NaiveTime::parse_from_str(raw, "%H:%M").is_ok())
                        || (raw.len() == 8
                            && chrono::NaiveTime::parse_from_str(raw, "%H:%M:%S").is_ok())
                }
                FieldType::Email => {
                    let parts: Vec<_> = raw.split('@').collect();
                    raw.len() <= 254
                        && !raw.chars().any(|c| c.is_whitespace() || c.is_control())
                        && parts.len() == 2
                        && !parts[0].is_empty()
                        && parts[1].contains('.')
                        && !parts[1].starts_with('.')
                        && !parts[1].ends_with('.')
                }
                FieldType::Url => {
                    url::Url::parse(raw).is_ok_and(|u| {
                        matches!(u.scheme(), "http" | "https")
                            && u.host_str().is_some()
                            && u.username().is_empty()
                            && u.password().is_none()
                    }) && !raw.chars().any(char::is_control)
                }
                FieldType::Phone => {
                    (3..=40).contains(&raw.len())
                        && raw.chars().all(|c| {
                            c.is_ascii_digit() || matches!(c, '+' | '-' | '(' | ')' | ' ' | '.')
                        })
                        && raw.bytes().any(|c| c.is_ascii_digit())
                }
                FieldType::Color => {
                    raw.len() == 7
                        && raw.starts_with('#')
                        && raw.as_bytes()[1..].iter().all(u8::is_ascii_hexdigit)
                }
                FieldType::Attach | FieldType::Image => {
                    uuid::Uuid::parse_str(raw).is_ok_and(|id| !id.is_nil())
                }
                _ => false,
            };
            if valid {
                Ok(())
            } else {
                Err(invalid(match kind {
                FieldType::Datetime=>"must be an RFC3339 timestamp with timezone and at most microsecond precision",
                FieldType::Time=>"must be HH:MM or HH:MM:SS",
                FieldType::Email=>"must be an email address",
                FieldType::Url=>"must be an HTTP(S) URL without credentials",
                FieldType::Phone=>"must be a phone number",
                FieldType::Color=>"must be #RRGGBB",
                FieldType::Attach|FieldType::Image=>"must reference an uploaded attachment UUID",
                _=>"invalid value",
            }))
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    #[test]
    fn formats_reject_lossy_or_executable_values() {
        assert!(validate_extended(
            FieldType::Datetime,
            &json!("2026-12-09T10:00:00+07:00"),
            "v",
            "V"
        )
        .is_ok());
        assert!(
            validate_extended(FieldType::Datetime, &json!("2026-12-09T10:00:00"), "v", "V")
                .is_err()
        );
        assert!(validate_extended(FieldType::Time, &json!("25:00"), "v", "V").is_err());
        assert!(
            validate_extended(FieldType::Url, &json!("javascript:alert(1)"), "v", "V").is_err()
        );
        assert!(validate_extended(
            FieldType::Url,
            &json!("https://user:pass@example.com"),
            "v",
            "V"
        )
        .is_err());
        assert!(validate_extended(
            FieldType::Geolocation,
            &json!({"lat":10.1,"lon":106.2}),
            "v",
            "V"
        )
        .is_ok());
        assert!(validate_extended(
            FieldType::Geolocation,
            &json!({"lat":91,"lon":106}),
            "v",
            "V"
        )
        .is_err());
        assert!(validate_extended(FieldType::Attach, &json!("../../secret"), "v", "V").is_err());
    }
}
