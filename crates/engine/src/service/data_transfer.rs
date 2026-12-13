//! Create and update imports use the ordinary document authorization and validation paths.
//! Rows commit independently. Create uses batch and row as its retry key. Update checks the exported document version.
use super::documents::DocumentPatch;
use super::permissions::{
    data_action_rules, enforce_action_and_field_write_rules, mask_value_fields,
};
use super::DocumentService;
use crate::auth::Principal;
use crate::authz::Action;
use crate::error::{EngineError, Result};
use crate::model::DataAction;
use crate::store::{UpdateDocumentParams, UpdateUniqueReservations};
use chrono::{DateTime, FixedOffset, NaiveDate, NaiveDateTime, TimeZone};
use ovf_core::{DocType, FieldType};
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};
use std::collections::{BTreeMap, BTreeSet};
use uuid::Uuid;

pub const MAX_IMPORT_ROWS: usize = 5000;

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct ImportInput {
    pub batch_id: Uuid,
    pub rows: Vec<Value>,
    #[serde(default)]
    pub mapping: Option<BTreeMap<String, String>>,
    #[serde(default)]
    pub source_utc_offset: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ImportError {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub field: Option<String>,
    pub code: String,
    pub message: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ImportRowResult {
    pub row: usize,
    pub status: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub data: Option<Value>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub document_id: Option<Uuid>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub doc_no: Option<String>,
    pub errors: Vec<ImportError>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ImportResult {
    pub batch_id: Uuid,
    pub mode: String,
    pub total_rows: usize,
    pub valid_rows: usize,
    pub applied_rows: usize,
    pub failed_rows: usize,
    pub rows: Vec<ImportRowResult>,
    pub warnings: Vec<String>,
}

enum PreviewReservation {
    Released(Uuid),
    Reserved(Uuid),
}

#[derive(Default)]
struct UpdateImportPreview {
    reservations: BTreeMap<(String, String), PreviewReservation>,
}

impl UpdateImportPreview {
    fn accept(
        &mut self,
        params: &UpdateDocumentParams,
        live: UpdateUniqueReservations,
    ) -> Result<()> {
        // Include aliases reserved by older documents without a canonical Link key.
        // A previous successful row may have released that exact textual reservation.
        let other_claims = live.iter().filter_map(|(key, owner)| (*owner != params.id).then_some(key));
        for key in params.unique_values.iter().chain(other_claims) {
            let live_owner = live.get(key).copied();
            let effective_owner = match self.reservations.get(key) {
                Some(PreviewReservation::Reserved(owner)) => Some(*owner),
                Some(PreviewReservation::Released(owner)) if live_owner == Some(*owner) => None,
                _ => live_owner,
            };
            if effective_owner.is_some_and(|owner| owner != params.id) {
                return Err(EngineError::Conflict(format!(
                    "duplicate value for unique field '{}'",
                    key.0
                )));
            }
        }

        // A row that fails any check leaves the simulated reservations untouched.
        // The store also releases all its previous reservations before claiming new ones.
        for (key, owner) in live {
            if owner == params.id {
                self.reservations
                    .insert(key, PreviewReservation::Released(owner));
            }
        }
        for key in &params.unique_values {
            self.reservations
                .insert(key.clone(), PreviewReservation::Reserved(params.id));
        }
        Ok(())
    }
}

pub(super) fn import_utc_offset(input: Option<&str>) -> Result<Option<FixedOffset>> {
    let Some(input) = input else { return Ok(None) };
    let (sign, hours, minutes) = match input.as_bytes() {
        [sign @ (b'+' | b'-'), h1 @ b'0'..=b'9', h2 @ b'0'..=b'9', b':', m1 @ b'0'..=b'9', m2 @ b'0'..=b'9'] => {
            (
                if *sign == b'-' { -1 } else { 1 },
                i32::from((h1 - b'0') * 10 + h2 - b'0'),
                i32::from((m1 - b'0') * 10 + m2 - b'0'),
            )
        }
        _ => (-1, 99, 99),
    };
    if minutes >= 60 || hours * 60 + minutes > 14 * 60 {
        return Err(EngineError::BadRequest(
            "source_utc_offset must be a UTC offset from -14:00 to +14:00".into(),
        ));
    }
    Ok(FixedOffset::east_opt(sign * (hours * 3600 + minutes * 60)))
}

pub(super) fn map_row(
    doc: &DocType,
    row: &Value,
    mapping: Option<&BTreeMap<String, String>>,
    offset: Option<FixedOffset>,
) -> Result<Value> {
    let source = row
        .as_object()
        .filter(|row| row.len() <= 100)
        .ok_or_else(|| {
            EngineError::BadRequest("each row must be an object with at most 100 columns".into())
        })?;
    let mut result = Map::new();
    for (column, value) in source {
        let target = match mapping {
            Some(mapping) => match mapping
                .get(column)
                .map(|v| v.trim())
                .filter(|v| !v.is_empty())
            {
                Some(target) => target,
                None => continue,
            },
            None => column.as_str(),
        };
        let field = doc
            .fields
            .iter()
            .find(|f| f.name == target)
            .ok_or_else(|| EngineError::BadRequest(format!("unknown mapped field '{target}'")))?;
        let value = match value {
            Value::String(text) => {
                let trimmed = text.trim();
                let type_name = serde_json::to_value(field.field_type)
                    .ok()
                    .and_then(|v| v.as_str().map(str::to_owned));
                let text_type = matches!(
                    type_name.as_deref(),
                    Some("text" | "textarea" | "rich_text")
                );
                if trimmed.is_empty() && !text_type {
                    continue;
                }
                match field.field_type {
                    FieldType::Integer => trimmed
                        .parse::<i64>()
                        .map(|v| Value::Number(v.into()))
                        .map_err(|_| {
                        EngineError::BadRequest(format!("field '{target}' requires an integer"))
                    })?,
                    FieldType::Boolean => match trimmed.to_ascii_lowercase().as_str() {
                        "true" | "1" | "yes" => Value::Bool(true),
                        "false" | "0" | "no" => Value::Bool(false),
                        _ => {
                            return Err(EngineError::BadRequest(format!(
                                "field '{target}' requires true/false"
                            )))
                        }
                    },
                    FieldType::Table => serde_json::from_str(trimmed).map_err(|_| {
                        EngineError::BadRequest(format!("field '{target}' requires a JSON array"))
                    })?,
                    _ if matches!(type_name.as_deref(), Some("json" | "geolocation")) => {
                        serde_json::from_str(trimmed).map_err(|_| {
                            EngineError::BadRequest(format!("field '{target}' requires valid JSON"))
                        })?
                    }
                    _ if type_name.as_deref() == Some("datetime")
                        && DateTime::parse_from_rfc3339(trimmed).is_err()
                        && offset.is_some() =>
                    {
                        let timestamp =
                            NaiveDateTime::parse_from_str(trimmed, "%Y-%m-%dT%H:%M:%S%.f")
                                .or_else(|_| {
                                    NaiveDateTime::parse_from_str(trimmed, "%Y-%m-%d %H:%M:%S%.f")
                                })
                                .or_else(|_| {
                                    NaiveDate::parse_from_str(trimmed, "%Y-%m-%d")
                                        .map(|day| day.and_time(chrono::NaiveTime::MIN))
                                })
                                .map_err(|_| {
                                    EngineError::BadRequest(format!(
                                        "field '{target}' requires a valid date and time"
                                    ))
                                })?;
                        let timestamp = offset
                            .and_then(|zone| zone.from_local_datetime(&timestamp).single())
                            .ok_or_else(|| {
                                EngineError::BadRequest(format!(
                                    "field '{target}' is outside the supported date range"
                                ))
                            })?;
                        Value::String(timestamp.to_rfc3339())
                    }
                    _ if text_type => Value::String(text.clone()),
                    _ => Value::String(trimmed.to_owned()),
                }
            }
            other => other.clone(),
        };
        if result.insert(target.to_owned(), value).is_some() {
            return Err(EngineError::BadRequest(format!(
                "multiple columns map to field '{target}'"
            )));
        }
    }
    Ok(Value::Object(result))
}

pub(super) fn row_errors(error: EngineError) -> Vec<ImportError> {
    match error {
        EngineError::Validation(errors) => errors
            .into_iter()
            .map(|error| ImportError {
                field: error.field,
                code: error.code,
                message: error.message,
            })
            .collect(),
        EngineError::Denied | EngineError::Unauthorized(_) => vec![ImportError {
            field: None,
            code: "permission_denied".into(),
            message: "row is not permitted for this account".into(),
        }],
        EngineError::Conflict(message) => vec![ImportError {
            field: None,
            code: "conflict".into(),
            message,
        }],
        EngineError::BadRequest(message) => vec![ImportError {
            field: None,
            code: "invalid_row".into(),
            message,
        }],
        EngineError::NotFound | EngineError::DocTypeNotFound { .. } => vec![ImportError {
            field: None,
            code: "not_found".into(),
            message: "referenced document or metadata was not found".into(),
        }],
        _ => vec![ImportError {
            field: None,
            code: "storage_error".into(),
            message: "row could not be stored; retry the unchanged batch".into(),
        }],
    }
}

impl DocumentService {
    pub async fn check_update_import_access(
        &self,
        actor: &Principal,
        app: &str,
        doctype: &str,
    ) -> Result<()> {
        let (_, doc) = self
            .resolve_standalone_doctype(actor.tenant_id(), app, doctype)
            .await?;
        self.authorizer.authorize(
            actor,
            actor.tenant_id(),
            &doc.app,
            &doc.metadata.name,
            None,
            Action::Update,
        )?;
        let rules = self
            .store
            .list_permissions_for_doctype(actor.tenant_id(), &doc.app, &doc.metadata.name)
            .await?;
        let rules = data_action_rules(actor, rules, &[DataAction::Import])?;
        enforce_action_and_field_write_rules(actor, &rules, Action::Update, None, None)
    }

    pub async fn update_import(
        &self,
        actor: &Principal,
        app: &str,
        doctype: &str,
        input: ImportInput,
        apply: bool,
    ) -> Result<ImportResult> {
        if input.batch_id.is_nil() || input.rows.is_empty() || input.rows.len() > MAX_IMPORT_ROWS {
            return Err(EngineError::BadRequest(
                "batch_id must be a non-nil UUID and rows must contain 1..5000 entries".into(),
            ));
        }
        let offset = import_utc_offset(input.source_utc_offset.as_deref())?;
        let (_, doc) = self
            .resolve_standalone_doctype(actor.tenant_id(), app, doctype)
            .await?;
        self.check_update_import_access(actor, app, doctype).await?;
        if input.mapping.as_ref().is_some_and(|mapping| {
            mapping.len() > 100 || mapping.contains_key("id") || mapping.contains_key("version")
        }) {
            return Err(EngineError::BadRequest(
                "id and version are reserved update columns".into(),
            ));
        }
        let mut result = ImportResult {
            batch_id: input.batch_id,
            mode: if apply { "apply" } else { "preview" }.into(),
            total_rows: input.rows.len(),
            valid_rows: 0,
            applied_rows: 0,
            failed_rows: 0,
            rows: Vec::with_capacity(input.rows.len()),
            warnings: vec!["Rows are processed in order. Preview does not reserve values. Apply checks current versions and uniqueness again. Already applied and stale rows report a version conflict on retry.".into()],
        };
        let mut seen = BTreeSet::new();
        let mut preview = UpdateImportPreview::default();
        for (index, source) in input.rows.into_iter().enumerate() {
            let mut row = ImportRowResult {
                row: index + 1,
                status: "invalid".into(),
                data: None,
                document_id: None,
                doc_no: None,
                errors: Vec::new(),
            };
            let checked = async {
                let mut columns = source.as_object().cloned().ok_or_else(|| {
                    EngineError::BadRequest("an update row must be an object".into())
                })?;
                let id = columns
                    .remove("id")
                    .and_then(|value| value.as_str().and_then(|id| Uuid::parse_str(id).ok()))
                    .filter(|id| !id.is_nil())
                    .ok_or_else(|| {
                        EngineError::BadRequest("update requires a valid id UUID".into())
                    })?;
                if !seen.insert(id) {
                    return Err(EngineError::BadRequest(
                        "duplicate document id in update batch".into(),
                    ));
                }
                let version = columns
                    .remove("version")
                    .and_then(|value| value.as_i64().or_else(|| value.as_str()?.parse().ok()))
                    .filter(|version| *version > 0)
                    .ok_or_else(|| {
                        EngineError::BadRequest(
                            "update requires a positive document version".into(),
                        )
                    })?;
                let data = map_row(
                    &doc.metadata,
                    &Value::Object(columns),
                    input.mapping.as_ref(),
                    offset,
                )?;
                if data.as_object().is_none_or(Map::is_empty) {
                    return Err(EngineError::BadRequest(
                        "map at least one field to update".into(),
                    ));
                }
                let (params, rules) = self
                    .prepare_update(
                        actor,
                        app,
                        doctype,
                        DocumentPatch {
                            id,
                            expected_version: version,
                            data,
                        },
                        &[DataAction::Import],
                    )
                    .await?;
                let saved = if apply {
                    Some(self.commit_update(actor, params, &rules).await?)
                } else {
                    let live = self.store.preflight_update_uniques(&params).await?;
                    preview.accept(&params, live)?;
                    None
                };
                Ok::<_, EngineError>((id, saved))
            }
            .await;
            match checked {
                Ok((id, saved)) => {
                    row.document_id = Some(id);
                    row.status = if apply { "applied" } else { "valid" }.into();
                    result.valid_rows += 1;
                    if let Some(saved) = saved {
                        row.doc_no = saved.doc_no;
                        result.applied_rows += 1;
                    }
                }
                Err(error) => {
                    row.errors = row_errors(error);
                    result.failed_rows += 1;
                }
            }
            result.rows.push(row);
        }
        Ok(result)
    }

    /// Authorization for file parsing before any untrusted upload is decoded.
    pub async fn check_import_access(
        &self,
        actor: &Principal,
        app: &str,
        doctype: &str,
    ) -> Result<()> {
        let (_, registered) = self
            .resolve_standalone_doctype(actor.tenant_id(), app, doctype)
            .await?;
        self.authorizer.authorize(
            actor,
            actor.tenant_id(),
            &registered.app,
            &registered.metadata.name,
            None,
            Action::Create,
        )?;
        let rules = self
            .store
            .list_permissions_for_doctype(
                actor.tenant_id(),
                &registered.app,
                &registered.metadata.name,
            )
            .await?;
        let rules = data_action_rules(actor, rules, &[DataAction::Import])?;
        enforce_action_and_field_write_rules(actor, &rules, Action::Create, None, None)
    }

    pub async fn preview_import(
        &self,
        actor: &Principal,
        app: &str,
        doctype: &str,
        input: ImportInput,
    ) -> Result<ImportResult> {
        self.execute_import(actor, app, doctype, input, false).await
    }

    pub async fn apply_import(
        &self,
        actor: &Principal,
        app: &str,
        doctype: &str,
        input: ImportInput,
    ) -> Result<ImportResult> {
        self.execute_import(actor, app, doctype, input, true).await
    }

    async fn execute_import(
        &self,
        actor: &Principal,
        app: &str,
        doctype: &str,
        input: ImportInput,
        apply: bool,
    ) -> Result<ImportResult> {
        self.check_import_access(actor, app, doctype).await?;
        let offset = import_utc_offset(input.source_utc_offset.as_deref())?;
        if input.batch_id.is_nil() || input.rows.is_empty() || input.rows.len() > MAX_IMPORT_ROWS {
            return Err(EngineError::BadRequest(
                "batch_id must be a non-nil UUID and rows must contain 1..5000 entries".into(),
            ));
        }
        let (_, registered) = self
            .resolve_standalone_doctype(actor.tenant_id(), app, doctype)
            .await?;
        if let Some(mapping) = &input.mapping {
            if mapping.len() > 100 {
                return Err(EngineError::BadRequest(
                    "mapping is limited to 100 columns".into(),
                ));
            }
            let mut targets = BTreeSet::new();
            for target in mapping.values().map(|v| v.trim()).filter(|v| !v.is_empty()) {
                if !registered.metadata.fields.iter().any(|f| f.name == target)
                    || !targets.insert(target)
                {
                    return Err(EngineError::BadRequest(
                        "mapping targets must be unique, known field names".into(),
                    ));
                }
            }
        }
        let mut result = ImportResult {
            batch_id: input.batch_id, mode: if apply { "apply" } else { "preview" }.into(),
            total_rows: input.rows.len(), valid_rows: 0, applied_rows: 0, failed_rows: 0, rows: Vec::with_capacity(input.rows.len()),
            warnings: vec!["Rows commit independently. Preview does not reserve unique values; concurrent changes are rechecked during apply. Retry with the same batch_id and unchanged row order/payload.".into()],
        };
        let mut unique_rows: BTreeSet<(String, String)> = BTreeSet::new();
        for (index, source) in input.rows.iter().enumerate() {
            let mut row = ImportRowResult {
                row: index + 1,
                status: "invalid".into(),
                data: None,
                document_id: None,
                doc_no: None,
                errors: Vec::new(),
            };
            let checked = async {
                let data = map_row(&registered.metadata, source, input.mapping.as_ref(), offset)?;
                let key = format!("import:{}:{}", input.batch_id, index + 1);
                let (params, rules) = self
                    .prepare_create_with_operations(
                        actor,
                        app,
                        doctype,
                        data,
                        Some(key),
                        &[DataAction::Import],
                    )
                    .await?;
                let uniques = params.unique_values.clone();
                for pair in &uniques {
                    if unique_rows.contains(pair) {
                        return Err(EngineError::Conflict(format!(
                            "duplicate value within this batch for unique field '{}'",
                            pair.0
                        )));
                    }
                }
                let mut visible_data = params.data.clone();
                // Create-only actors receive row outcomes but no document payload.
                match super::permissions::hidden_fields_for_actor(actor, &rules) {
                    Ok(hidden) => mask_value_fields(&mut visible_data, &hidden),
                    Err(_) => visible_data = Value::Object(Map::new()),
                }
                let stored = if apply {
                    let outcome = self.store.create_with_outcome(params).await?;
                    if let crate::store::CreateOutcome::Created(record) = &outcome {
                        self.emit_event(record, "document.created", actor.user_id()).await;
                    }
                    Some(outcome.into_record())
                } else {
                    self.store.preflight_create(&params).await?
                };
                if let Some(record) = &stored {
                    actor.check_record_scopes(app, doctype, &record.data)?;
                }
                Ok((visible_data, stored, uniques))
            }
            .await;
            match checked {
                Ok((data, stored, uniques)) => {
                    unique_rows.extend(uniques);
                    row.status = if apply { "applied" } else { "valid" }.into();
                    row.data = Some(data);
                    if let Some(record) = stored {
                        row.document_id = Some(record.id);
                        row.doc_no = record.doc_no;
                    }
                    result.valid_rows += 1;
                    if apply {
                        result.applied_rows += 1;
                    }
                }
                Err(error) => {
                    row.errors = row_errors(error);
                    result.failed_rows += 1;
                }
            }
            result.rows.push(row);
        }
        Ok(result)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn local_workbook_datetime_uses_explicit_offset_and_preserves_qualified_values() {
        let doc: DocType = serde_json::from_value(json!({
            "name":"TimelineImport","label":"Timeline import","version":1,"is_submittable":false,
            "fields":[
                {"name":"occurred","label":"Occurred","field_type":"datetime"},
                {"name":"due","label":"Due","field_type":"date"},
                {"name":"text","label":"Text","field_type":"text"}
            ]
        }))
        .unwrap();
        let offset = import_utc_offset(Some("+07:00")).unwrap();
        let input =
            json!({"occurred":"2026-12-11T13:25:07.125","due":"2026-12-11","text":"2026-12-11"});
        let mapped = map_row(&doc, &input, None, offset).unwrap();
        assert_eq!(mapped["occurred"], "2026-12-11T13:25:07.125+07:00");
        assert_eq!(mapped["due"], input["due"]);
        assert_eq!(mapped["text"], input["text"]);
        let midnight = map_row(&doc, &json!({"occurred":"2026-12-11"}), None, offset).unwrap();
        assert_eq!(midnight["occurred"], "2026-12-11T00:00:00+07:00");
        let already_qualified = json!({"occurred":"2026-12-11T02:30:00Z"});
        assert_eq!(
            map_row(&doc, &already_qualified, None, offset).unwrap(),
            already_qualified
        );
        assert_eq!(map_row(&doc, &input, None, None).unwrap(), input);
        for invalid in ["GMT+7", "+00:60", "+14:15", "+7:00"] {
            assert!(import_utc_offset(Some(invalid)).is_err());
        }
    }
}
