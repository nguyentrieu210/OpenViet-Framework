use crate::error::{EngineError, Result};
use ovf_core::{AppRegistry, DocType, DocumentState, FieldType, CUSTOM_APP_ID};
use std::collections::{BTreeMap, BTreeSet};

pub(super) fn require_revision(expected: u32, current: u32) -> Result<()> {
    if expected != current {
        return Err(EngineError::Conflict(format!(
            "schema version conflict: expected {expected}, current {current}"
        )));
    }
    Ok(())
}

pub(super) fn require_native_writer(settings: &serde_json::Value, doctype: &str, expected: u32) -> Result<()> {
    if settings["ovf_write_floor"][doctype].as_u64().is_some_and(|min| u64::from(expected) < min) {
        return Err(EngineError::Conflict("application schema is stale; retry on a current writer".into()));
    }
    Ok(())
}

pub(super) fn require_current_schema(expected: u32, current: Option<u32>) -> Result<()> {
    let current = current.ok_or_else(|| {
        EngineError::Conflict("custom DocType was removed; reload metadata before writing".into())
    })?;
    require_revision(expected, current)
}

pub(super) fn validate_catalog(registry: &AppRegistry, definitions: Vec<DocType>) -> Result<()> {
    registry
        .with_custom_doctypes(definitions)
        .map(|_| ())
        .map_err(EngineError::BadRequest)
}

fn references_custom(name: &str, reference: &str) -> bool {
    match reference.split_once('.') {
        Some((app, doctype)) => app == CUSTOM_APP_ID && doctype == name,
        None => reference == name,
    }
}

pub(super) fn check_schema_delete(existing: &[DocType], name: &str) -> Result<()> {
    for source in existing.iter().filter(|source| source.name != name) {
        for field in &source.fields {
            let dynamic = field.target_doctype.as_deref().and_then(|t| t.strip_prefix('@'))
                .and_then(|key|source.fields.iter().find(|f|f.name == key))
                .is_some_and(|f| f.options.iter().any(|target| references_custom(name,target)));
            if dynamic || field
                .target_doctype
                .as_deref()
                .or(field.child_doctype.as_deref())
                .is_some_and(|reference| references_custom(name, reference))
            {
                return Err(EngineError::Conflict(format!(
                    "cannot delete custom DocType '{name}': referenced by custom.{}.{}",
                    source.name, field.name
                )));
            }
        }
    }
    Ok(())
}

pub(super) fn check_schema_update(
    existing: &[DocType],
    old: &DocType,
    new: &mut DocType,
    has_documents: bool,
    active_states: &BTreeSet<(Option<String>, String)>,
) -> Result<()> {
    let embedded = old.is_child
        && existing.iter().any(|source| {
            source.fields.iter().any(|field| {
                field.field_type == FieldType::Table
                    && field
                        .child_doctype
                        .as_deref()
                        .is_some_and(|r| references_custom(&old.name, r))
            })
        });
    if has_documents || embedded {
        if old.is_child != new.is_child || old.is_submittable != new.is_submittable {
            return Err(EngineError::Conflict("changing child or submission mode requires data migration".into()));
        }
        if old.is_single != new.is_single || old.unique_together != new.unique_together || old.formulas != new.formulas {
            return Err(EngineError::Conflict("changing cardinality, composite keys or formulas requires migration".into()));
        }
        enforce_field_compatibility(old, new)?;
    }
    enforce_workflow_compatibility(old, new, active_states)?;
    if let Some(next) = new.workflow.as_mut() {
        if next.version == 0 {
            return Err(EngineError::BadRequest(
                "workflow version must be positive".into(),
            ));
        }
        let previous = old.workflow.as_ref();
        next.version = previous.map_or(1, |workflow| workflow.version);
        if previous.is_some_and(|workflow| workflow != &*next) {
            next.version = next
                .version
                .checked_add(1)
                .ok_or_else(|| EngineError::Conflict("workflow version exhausted".into()))?;
        }
    }
    Ok(())
}

fn enforce_field_compatibility(old: &DocType, new: &DocType) -> Result<()> {
    let old_fields: BTreeMap<_, _> = old.fields.iter().map(|f| (f.name.as_str(), f)).collect();
    let new_fields: BTreeMap<_, _> = new.fields.iter().map(|f| (f.name.as_str(), f)).collect();

    for (&name, &old_field) in &old_fields {
        let Some(&new_field) = new_fields.get(name) else {
            return Err(EngineError::Conflict(format!(
                "cannot remove field '{name}' while documents or parent table references exist"
            )));
        };
        if new_field.field_type != old_field.field_type
            || new_field.target_doctype != old_field.target_doctype
            || new_field.child_doctype != old_field.child_doctype
            || old_field.unique != new_field.unique
            || old_field.scale != new_field.scale
            || (old_field.field_type == FieldType::Select
                && old_field.options.iter().any(|v| !new_field.options.contains(v)))
        {
            return Err(EngineError::Conflict(format!(
                "cannot change the type, reference, scale, unique index or remove options of field '{name}' while documents or parent table references exist"
            )));
        }
    }
    for (&name, &field) in &new_fields {
        if field.required
            && field.default.is_none()
            && !old_fields.get(name).is_some_and(|old| old.required)
        {
            return Err(EngineError::Conflict(format!(
                "making field '{name}' required requires a default value while documents or parent table references exist"
            )));
        }
    }
    Ok(())
}

fn enforce_workflow_compatibility(
    old: &DocType,
    new: &DocType,
    active_states: &BTreeSet<(Option<String>, String)>,
) -> Result<()> {
    if old.workflow.is_none() && new.workflow.is_some() && !active_states.is_empty() {
        return Err(EngineError::Conflict(
            "cannot introduce a workflow while active documents lack a workflow state".into(),
        ));
    }
    for (active, status) in active_states {
        let Some(active) = active else { continue };
        let conflict = || {
            EngineError::Conflict(format!(
                "cannot change workflow state or actions for active documents in '{active}'"
            ))
        };
        let next = new.workflow.as_ref().ok_or_else(conflict)?;
        let next_state = next.state(active).ok_or_else(conflict)?;
        if !matches!(
            (&next_state.doc_status, status.as_str()),
            (DocumentState::Draft, "draft") | (DocumentState::Submitted, "submitted")
        ) {
            return Err(conflict());
        }
        let Some(previous) = old.workflow.as_ref() else {
            continue;
        };
        if previous.state(active).is_some_and(|state| {
            state.is_initial != next_state.is_initial || state.is_terminal != next_state.is_terminal
        }) {
            return Err(conflict());
        }
        let old_count = previous
            .transitions
            .iter()
            .filter(|edge| &edge.from_state == active)
            .count();
        let new_count = next
            .transitions
            .iter()
            .filter(|edge| &edge.from_state == active)
            .count();
        if old_count != new_count {
            return Err(conflict());
        }
        for previous_edge in previous
            .transitions
            .iter()
            .filter(|edge| &edge.from_state == active)
        {
            let edge = next
                .find_transition(active, &previous_edge.action)
                .ok_or_else(conflict)?;
            let old_roles: BTreeSet<_> = previous_edge.allowed_roles.iter().collect();
            let new_roles: BTreeSet<_> = edge.allowed_roles.iter().collect();
            if edge.to_state != previous_edge.to_state
                || old_roles != new_roles
                || edge.forbid_creator != previous_edge.forbid_creator
                || edge.enforce_required_role != previous_edge.enforce_required_role
                || edge.require_comment != previous_edge.require_comment
                || edge.conditions != previous_edge.conditions
                || next.state(&edge.to_state).map(|state| state.doc_status)
                    != previous
                        .state(&previous_edge.to_state)
                        .map(|state| state.doc_status)
            {
                return Err(conflict());
            }
        }
    }
    Ok(())
}
