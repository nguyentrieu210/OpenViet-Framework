use crate::error::{EngineError, Result};
use serde_json::Value;
use uuid::Uuid;

pub const MAX_BACKUP_BYTES: usize = 64 * 1024 * 1024;
pub const MAX_BACKUP_ROWS: usize = 50_000;

// Dependency order is required for foreign keys during an insert-only recovery.
pub(crate) const TABLES: &[(&str, &[&str])] = &[
    ("custom_doctype", &["tenant_id", "name"]),
    ("custom_doctype_history", &["tenant_id", "name", "version"]),
    ("tenant_user", &["tenant_id", "user_id"]),
    ("installed_app", &["tenant_id", "app_id"]),
    ("doctype_permission", &["tenant_id", "id"]),
    ("saved_report", &["tenant_id", "id"]),
    ("naming_counter", &["tenant_id", "series_key"]),
    ("document", &["tenant_id", "id"]),
    ("document_audit", &["tenant_id", "document_id", "version"]),
    (
        "document_unique",
        &["tenant_id", "app", "doctype", "field_name", "field_value"],
    ),
    ("attachment", &["tenant_id", "id"]),
    ("webhook_subscription", &["tenant_id", "id"]),
    ("document_outbox", &["tenant_id", "id"]),
    ("outbox_delivery", &["tenant_id", "id"]),
    ("notification", &["tenant_id", "id"]),
    ("background_job", &["tenant_id", "id"]),
    ("platform_record", &["tenant_id", "kind", "key"]),
    ("site_content", &["tenant_id", "kind", "key"]),
    (
        "site_content_history",
        &["tenant_id", "kind", "key", "version"],
    ),
];

pub(crate) fn validate_rows(tenant_id: Uuid, rows: &Value) -> Result<()> {
    validate_rows_with_limits(tenant_id, rows, true)
}

pub(crate) fn validate_rows_with_limits(
    tenant_id: Uuid,
    rows: &Value,
    bounded: bool,
) -> Result<()> {
    let tables = rows
        .as_object()
        .ok_or_else(|| EngineError::BadRequest("invalid backup table payload".into()))?;
    if tables.len() != TABLES.len()
        || tables
            .keys()
            .any(|key| !TABLES.iter().any(|(t, _)| t == key))
    {
        return Err(EngineError::BadRequest(
            "backup table inventory does not match this framework version".into(),
        ));
    }
    let mut total = 0usize;
    for (table, keys) in TABLES {
        let values = tables
            .get(*table)
            .and_then(Value::as_array)
            .ok_or_else(|| EngineError::BadRequest(format!("missing backup table {table}")))?;
        total = total.saturating_add(values.len());
        if bounded && total > MAX_BACKUP_ROWS {
            return Err(EngineError::BadRequest(
                "tenant backup exceeds row limit; use infrastructure backup".into(),
            ));
        }
        let mut seen = std::collections::BTreeSet::new();
        for row in values {
            if row.get("tenant_id").and_then(Value::as_str) != Some(tenant_id.to_string().as_str())
            {
                return Err(EngineError::Denied);
            }
            let key: Vec<_> = keys
                .iter()
                .map(|k| row.get(*k).cloned().unwrap_or(Value::Null))
                .collect();
            if key.iter().any(Value::is_null)
                || !seen.insert(
                    serde_json::to_string(&key)
                        .map_err(|e| EngineError::BadRequest(e.to_string()))?,
                )
            {
                return Err(EngineError::BadRequest(format!(
                    "missing or duplicate primary key in {table}"
                )));
            }
        }
    }
    if bounded && rows.to_string().len() > MAX_BACKUP_BYTES {
        return Err(EngineError::BadRequest(
            "tenant backup exceeds 64 MiB; use infrastructure backup".into(),
        ));
    }
    Ok(())
}

pub(crate) fn table_count(rows: &Value, name: &str) -> usize {
    rows.get(name).and_then(Value::as_array).map_or(0, Vec::len)
}
