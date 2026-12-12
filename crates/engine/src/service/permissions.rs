use super::{security::DirectoryAuthority, DocumentService};
use crate::auth::Principal;
use crate::authz::Action;
use crate::error::{EngineError, Result};
use crate::model::{
    DataAction, DocTypePermissionRule, DocumentRecord, PermissionReadDiagnosis, PermissionReadDiagnosisInput,
    PermissionReadReason, UpsertPermissionInput,
};
use crate::platform::PlatformRecord;
use chrono::Utc;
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

/// Preserve Cedar's legacy defaults when there is no matching tenant rule. When
/// rules exist, only the same role can supply all requested operation grants.
pub(super) fn data_action_rules(
    actor: &Principal,
    rules: Vec<DocTypePermissionRule>,
    actions: &[DataAction],
) -> Result<Vec<DocTypePermissionRule>> {
    if actions.contains(&DataAction::Share) && !actor.capability_role_names().contains(&"admin")
        && actor_matching_rules(actor, &rules).is_empty() {
        return Err(EngineError::Denied);
    }
    if actions.is_empty() || actor_matching_rules(actor, &rules).is_empty() {
        return Ok(rules);
    }
    let roles = actor.role_names();
    let applicable: Vec<_> = rules.into_iter().filter(|rule| {
        roles.contains(&rule.role.as_str())
            && actions.iter().all(|action| rule.operation_permissions.permits(*action))
    }).collect();
    if applicable.is_empty() {
        Err(EngineError::Denied)
    } else {
        Ok(applicable)
    }
}

pub(super) fn hidden_fields_for_actor(
    actor: &Principal,
    rules: &[DocTypePermissionRule],
) -> Result<BTreeSet<String>> {
    let matched = actor_matching_rules(actor, rules);
    if matched.is_empty() {
        return if actor.user_type() == "website" {
            Err(EngineError::Denied)
        } else {
            Ok(BTreeSet::new())
        };
    }
    let matched: Vec<_> = matched.into_iter().filter(|r| r.allow_read).collect();
    if matched.is_empty() {
        return Err(EngineError::Denied);
    }
    // A query may return both owned and unowned rows. Use conservative projection
    // when row scopes differ, preventing owner-only roles from exposing fields.
    if matched.iter().any(|r| r.owner_only) && matched.iter().any(|r| !r.owner_only) {
        return Ok(matched
            .iter()
            .flat_map(|r| r.hidden_fields.iter().cloned())
            .collect());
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

pub(super) fn mask_write_response(
    actor: &Principal,
    rules: &[DocTypePermissionRule],
    record: &mut DocumentRecord,
) {
    match hidden_fields_for_actor(actor, rules) {
        Ok(hidden) => mask_record_fields(record, &hidden),
        Err(_) => record.data = serde_json::json!({}),
    }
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
                if !field.read_only
                    && (field.read_only_when.is_empty()
                        || !ovf_core::conditions_match(
                            &field.read_only_when,
                            &doc.fields,
                            new_data,
                        ))
                {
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
                if !field.read_only
                    && (field.read_only_when.is_empty()
                        || (!ovf_core::conditions_match(
                            &field.read_only_when,
                            &doc.fields,
                            new_data,
                        ) && !ovf_core::conditions_match(
                            &field.read_only_when,
                            &doc.fields,
                            existing_data.unwrap_or(&Value::Null),
                        )))
                {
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
        return if actor.user_type() == "website" {
            Err(EngineError::Denied)
        } else {
            Ok(())
        };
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
    let matched: Vec<_> = matched
        .into_iter()
        .filter(|r| rule_allows(r, action))
        .collect();
    if matched.is_empty() {
        return Err(EngineError::Denied);
    }
    // Only rules granting this action contribute write capabilities.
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
    if matched.iter().any(|r| r.owner_only) && matched.iter().any(|r| !r.owner_only) {
        restricted = matched
            .iter()
            .flat_map(|r| {
                r.hidden_fields
                    .iter()
                    .chain(r.readonly_fields.iter())
                    .cloned()
            })
            .collect();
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

fn rule_allows(rule: &DocTypePermissionRule, action: Action) -> bool {
    match action {
        Action::Create => rule.allow_create,
        Action::Update => rule.allow_update,
        Action::Submit => rule.allow_submit,
        Action::Cancel => rule.allow_cancel,
        Action::Workflow => {
            rule.allow_read && (rule.allow_update || rule.allow_submit || rule.allow_cancel)
        }
        _ => rule.allow_read,
    }
}

pub(super) fn owner_only_for_actor(
    actor: &Principal,
    rules: &[DocTypePermissionRule],
    action: Action,
) -> Result<bool> {
    if actor.role_names().contains(&"admin") {
        return Ok(false);
    }
    let matched = actor_matching_rules(actor, rules);
    if matched.is_empty() {
        return if actor.user_type() == "website" {
            Err(EngineError::Denied)
        } else {
            Ok(false)
        };
    }
    let allowed: Vec<_> = matched
        .into_iter()
        .filter(|r| rule_allows(r, action))
        .collect();
    if allowed.is_empty() {
        return Err(EngineError::Denied);
    }
    Ok(actor.user_type() == "website" || allowed.iter().all(|r| r.owner_only))
}

pub(super) fn enforce_record_access(
    actor: &Principal,
    rules: &[DocTypePermissionRule],
    record: &DocumentRecord,
    action: Action,
) -> Result<()> {
    check_record_access(actor, rules, record, action).map_err(|_| EngineError::Denied)
}

pub(super) fn check_record_access(
    actor: &Principal,
    rules: &[DocTypePermissionRule],
    record: &DocumentRecord,
    action: Action,
) -> std::result::Result<(), PermissionReadReason> {
    if record.tenant_id != actor.tenant_id() {
        return Err(PermissionReadReason::CedarPolicy);
    }
    actor
        .check_record_scopes(&record.app, &record.doctype, &record.data)
        .map_err(|_| PermissionReadReason::DataScope)?;
    let shared_read = matches!(action, Action::Read | Action::List | Action::Audit)
        && actor.shared_read_document_ids().contains(&record.id);
    if owner_only_for_actor(actor, rules, action)
        .map_err(|_| PermissionReadReason::DocTypePermission)?
        && record.created_by != actor.user_id()
        && !shared_read
    {
        return Err(PermissionReadReason::Ownership);
    }
    Ok(())
}

impl DocumentService {
    /// Check the operation override before the caller's ordinary Read/Create/Update gate.
    pub async fn authorize_data_action(
        &self,
        actor: &Principal,
        app: &str,
        doctype: &str,
        action: DataAction,
    ) -> Result<()> {
        let (_, registered) = self.resolve_standalone_doctype(actor.tenant_id(), app, doctype).await?;
        let rules = self.store.list_permissions_for_doctype(
            actor.tenant_id(), &registered.app, &registered.metadata.name,
        ).await?;
        data_action_rules(actor, rules, &[action])?;
        Ok(())
    }

    pub async fn diagnose_document_read(
        &self,
        actor: &Principal,
        input: PermissionReadDiagnosisInput,
    ) -> Result<PermissionReadDiagnosis> {
        use PermissionReadReason as Reason;

        let tenant_id = actor.tenant_id();
        self.authorizer.authorize(
            actor,
            tenant_id,
            "_system",
            "permissions",
            None,
            Action::ManageSchema,
        )?;
        let user_id = input.user_id.trim();
        if user_id.is_empty() || user_id.len() > 200 {
            return Err(EngineError::BadRequest("invalid directory user ID".into()));
        }

        // A caller's own row scopes still apply when diagnosing another user.
        let registered = self
            .read_authorized_document(actor, &input.app, &input.doctype, input.document_id)
            .await
            .map_err(|(_, error)| error)?
            .registered;
        let app = &registered.app;
        let doctype = &registered.metadata.name;
        let reason = match self.directory_authority(tenant_id, user_id).await? {
            DirectoryAuthority::Active(subject) => match self
                .read_authorized_document(&subject, app, doctype, input.document_id)
                .await
            {
                Ok(_) => Reason::Allowed,
                Err((
                    reason,
                    EngineError::Denied
                    | EngineError::NotFound
                    | EngineError::DocTypeNotFound { .. },
                )) => reason,
                Err((_, error)) => return Err(error),
            },
            DirectoryAuthority::Missing { .. } => {
                return Err(EngineError::BadRequest(
                    "user is unavailable in the current tenant directory".into(),
                ));
            }
            DirectoryAuthority::Inactive => Reason::DirectoryInactive,
            DirectoryAuthority::NoActiveGrants => Reason::NoActiveGrants,
            DirectoryAuthority::RecordSecurity => Reason::RecordSecurity,
        };
        let diagnosis = PermissionReadDiagnosis {
            allowed: reason == Reason::Allowed,
            reason,
            audit_id: Uuid::new_v4(),
        };
        self.store
            .save_platform_record(
                PlatformRecord {
                    tenant_id,
                    kind: "security_audit".into(),
                    key: diagnosis.audit_id.to_string(),
                    scope: "permission_read_diagnosis".into(),
                    revision: 1,
                    payload: serde_json::json!({
                        "user_id": user_id,
                        "app": app,
                        "doctype": doctype,
                        "document_id": input.document_id,
                        "allowed": diagnosis.allowed,
                        "reason": diagnosis.reason,
                    }),
                    updated_by: actor.user_id().into(),
                    updated_at: Utc::now(),
                },
                None,
                None,
            )
            .await?;
        Ok(diagnosis)
    }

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
        if !self
            .role_is_assignable(actor.tenant_id(), &input.role)
            .await?
        {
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
        // A computed total can reveal a hidden price or quantity. Keep the same
        // projection for persisted values, reports and document responses.
        for rule in &registered.metadata.formulas {
            if (input.hidden_fields.contains(&rule.left) || input.hidden_fields.contains(&rule.right))
                && !input.hidden_fields.contains(&rule.target) {
                input.hidden_fields.push(rule.target.clone());
            }
        }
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
        self.store.delete_permission(actor.tenant_id(), id, actor.user_id()).await
    }
}
#[cfg(test)]
mod security_tests {
    use super::*;
    use crate::auth::Role;

    fn rule(tenant: Uuid, role: &str) -> DocTypePermissionRule {
        DocTypePermissionRule {
            tenant_id: tenant,
            id: Uuid::new_v4(),
            app: "demo".into(),
            doctype: "Category".into(),
            role: role.into(),
            allow_read: true,
            allow_create: true,
            allow_update: true,
            allow_submit: false,
            allow_cancel: false,
            hidden_fields: vec![],
            readonly_fields: vec![],
            owner_only: false,
            operation_permissions: Default::default(),
            created_by: "admin".into(),
            updated_at: Utc::now(),
        }
    }
    #[test]
    fn denied_roles_do_not_unhide_fields_or_remove_write_restrictions() {
        let tenant = Uuid::new_v4();
        let actor =
            Principal::from_verified(tenant, "alice".into(), [Role::Viewer, Role::Editor]).unwrap();
        let mut reader = rule(tenant, "viewer");
        reader.hidden_fields = vec!["cost".into()];
        reader.readonly_fields = vec!["cost".into()];
        let mut denied = rule(tenant, "editor");
        denied.allow_read = false;
        denied.allow_update = false;
        denied.allow_create = false;
        let rules = vec![reader, denied];
        assert!(hidden_fields_for_actor(&actor, &rules)
            .unwrap()
            .contains("cost"));
        assert!(enforce_action_and_field_write_rules(
            &actor,
            &rules,
            Action::Update,
            Some(&serde_json::json!({"cost":1})),
            Some(&serde_json::json!({"cost":2}))
        )
        .is_err());
    }
    #[test]
    fn owned_role_does_not_expose_fields_on_other_role_scope() {
        let tenant = Uuid::new_v4();
        let actor =
            Principal::from_verified(tenant, "alice".into(), [Role::Viewer, Role::Editor]).unwrap();
        let mut reader = rule(tenant, "viewer");
        reader.hidden_fields = vec!["cost".into()];
        let mut owned = rule(tenant, "editor");
        owned.owner_only = true;
        assert!(
            !owner_only_for_actor(&actor, &[reader.clone(), owned.clone()], Action::Read).unwrap()
        );
        assert!(hidden_fields_for_actor(&actor, &[reader, owned])
            .unwrap()
            .contains("cost"));
        let mut website = actor.with_directory(BTreeSet::new(), "website".into());
        assert!(owner_only_for_actor(&website, &[rule(tenant, "viewer")], Action::Read).unwrap());
        assert!(hidden_fields_for_actor(&website, &[]).is_err());
        website = website.with_directory(BTreeSet::new(), "system".into());
        assert!(hidden_fields_for_actor(&website, &[]).unwrap().is_empty());
    }
}
