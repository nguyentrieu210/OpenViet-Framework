use super::DocumentService;
use crate::auth::Principal;
use crate::authz::Action;
use crate::error::{EngineError, Result};
use crate::model::{DocTypePermissionRule, DocumentRecord, UpsertPermissionInput};
use ovf_core::DocType;
use serde_json::Value;
use std::collections::BTreeSet;
use uuid::Uuid;

pub(super) fn actor_matching_rules<'a>(
    actor: &Principal,
    rules: &'a [DocTypePermissionRule],
) -> Vec<&'a DocTypePermissionRule> {
    let roles = actor.role_names();
    if roles.contains(&"admin") {
        return Vec::new();
    }
    rules
        .iter()
        .filter(|r| roles.contains(&r.role.as_str()))
        .collect()
}

pub(super) fn hidden_fields_for_actor(
    actor: &Principal,
    rules: &[DocTypePermissionRule],
) -> Result<BTreeSet<String>> {
    let matched = actor_matching_rules(actor, rules);
    if matched.is_empty() {
        return Ok(BTreeSet::new());
    }
    if !matched.iter().any(|r| r.allow_read) {
        return Err(EngineError::Denied);
    }
    // A field is hidden if EVERY matching role hides it.
    let mut hidden: BTreeSet<String> = matched[0].hidden_fields.iter().cloned().collect();
    for rule in &matched[1..] {
        let next: BTreeSet<String> = rule.hidden_fields.iter().cloned().collect();
        hidden.retain(|f| next.contains(f));
    }
    Ok(hidden)
}

pub(super) fn mask_value_fields(val: &mut Value, hidden: &BTreeSet<String>) {
    if hidden.is_empty() {
        return;
    }
    if let Some(obj) = val.as_object_mut() {
        for field in hidden {
            obj.remove(field);
        }
    }
}

pub(super) fn mask_record_fields(record: &mut DocumentRecord, hidden: &BTreeSet<String>) {
    mask_value_fields(&mut record.data, hidden);
}

/// P1-03: Enforce metadata `field.read_only` on the backend for non-admin actors.
pub(super) fn enforce_readonly_fields(
    actor: &Principal,
    doc: &DocType,
    existing_data: Option<&Value>,
    new_data: &Value,
) -> Result<()> {
    if actor.role_names().contains(&"admin") {
        return Ok(());
    }
    let Some(new_obj) = new_data.as_object() else {
        return Ok(());
    };
    match existing_data.and_then(|v| v.as_object()) {
        None => {
            for field in &doc.fields {
                if !field.read_only {
                    continue;
                }
                if let Some(val) = new_obj.get(&field.name) {
                    if !val.is_null() && field.default.as_ref() != Some(val) {
                        return Err(EngineError::Denied);
                    }
                }
            }
        }
        Some(old_obj) => {
            for field in &doc.fields {
                if !field.read_only {
                    continue;
                }
                if new_obj.get(&field.name) != old_obj.get(&field.name) {
                    return Err(EngineError::Denied);
                }
            }
        }
    }
    Ok(())
}

pub(super) fn enforce_action_and_field_write_rules(
    actor: &Principal,
    rules: &[DocTypePermissionRule],
    action: Action,
    existing_data: Option<&Value>,
    new_data: Option<&Value>,
) -> Result<()> {
    let matched = actor_matching_rules(actor, rules);
    if matched.is_empty() {
        return Ok(());
    }
    let allowed = match action {
        Action::Create => matched.iter().any(|r| r.allow_create),
        Action::Update => matched.iter().any(|r| r.allow_update),
        Action::Submit => matched.iter().any(|r| r.allow_submit),
        Action::Cancel => matched.iter().any(|r| r.allow_cancel),
        _ => true,
    };
    if !allowed {
        return Err(EngineError::Denied);
    }
    let Some(new_obj) = new_data.and_then(|v| v.as_object()) else {
        return Ok(());
    };
    // A field is write-restricted if EVERY matching role marks it hidden or readonly.
    let mut restricted: BTreeSet<String> = matched[0]
        .hidden_fields
        .iter()
        .chain(matched[0].readonly_fields.iter())
        .cloned()
        .collect();
    for rule in &matched[1..] {
        let next: BTreeSet<String> = rule
            .hidden_fields
            .iter()
            .chain(rule.readonly_fields.iter())
            .cloned()
            .collect();
        restricted.retain(|f| next.contains(f));
    }
    if restricted.is_empty() {
        return Ok(());
    }
    match existing_data.and_then(|v| v.as_object()) {
        None => {
            for field in &restricted {
                if let Some(val) = new_obj.get(field) {
                    if !val.is_null() {
                        return Err(EngineError::Denied);
                    }
                }
            }
        }
        Some(old_obj) => {
            for field in &restricted {
                if new_obj.get(field) != old_obj.get(field) {
                    return Err(EngineError::Denied);
                }
            }
        }
    }
    Ok(())
}

impl DocumentService {
    pub async fn list_permissions(&self, actor: &Principal) -> Result<Vec<DocTypePermissionRule>> {
        self.authorizer.authorize(
            actor,
            actor.tenant_id(),
            "_system",
            "permissions",
            None,
            Action::List,
        )?;
        let all = self.store.list_permissions(actor.tenant_id()).await?;
        let roles = actor.role_names();
        if roles.contains(&"admin") {
            Ok(all)
        } else {
            Ok(all
                .into_iter()
                .filter(|r| roles.contains(&r.role.as_str()))
                .collect())
        }
    }

    pub async fn upsert_permission(
        &self,
        actor: &Principal,
        mut input: UpsertPermissionInput,
    ) -> Result<DocTypePermissionRule> {
        self.authorizer.authorize(
            actor,
            actor.tenant_id(),
            "_system",
            "permissions",
            None,
            Action::ManageSchema,
        )?;
        input.app = input.app.trim().to_string();
        input.doctype = input.doctype.trim().to_string();
        input.role = input.role.trim().to_ascii_lowercase();
        if !matches!(
            input.role.as_str(),
            "viewer" | "editor" | "approver" | "admin"
        ) {
            return Err(EngineError::BadRequest(format!(
                "invalid role: {}",
                input.role
            )));
        }
        let (_custom_reg, registered) = self
            .resolve_standalone_doctype(actor.tenant_id(), &input.app, &input.doctype)
            .await?;
        let valid_fields: BTreeSet<&str> = registered
            .metadata
            .fields
            .iter()
            .map(|f| f.name.as_str())
            .collect();
        let clean_field_list = |fields: Vec<String>| -> Result<Vec<String>> {
            let mut seen = BTreeSet::new();
            let mut out = Vec::new();
            for raw in fields {
                let f = raw.trim().to_string();
                if f.is_empty() {
                    continue;
                }
                if !valid_fields.contains(f.as_str()) {
                    return Err(EngineError::BadRequest(format!(
                        "unknown field '{f}' on {}.{}",
                        registered.app, registered.metadata.name
                    )));
                }
                if seen.insert(f.clone()) {
                    out.push(f);
                }
            }
            Ok(out)
        };
        input.hidden_fields = clean_field_list(input.hidden_fields)?;
        input.readonly_fields = clean_field_list(input.readonly_fields)?;
        self.store
            .upsert_permission(actor.tenant_id(), input, actor.user_id())
            .await
    }

    pub async fn delete_permission(&self, actor: &Principal, id: Uuid) -> Result<()> {
        self.authorizer.authorize(
            actor,
            actor.tenant_id(),
            "_system",
            "permissions",
            Some(id),
            Action::ManageSchema,
        )?;
        self.store.delete_permission(actor.tenant_id(), id).await
    }
}