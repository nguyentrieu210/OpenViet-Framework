//! Reviewed DocPerm subset. The source never chooses tenant, app, or identities.
use super::{normalize_field_name, DocType, FrappeDocTypeInput};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::{BTreeMap, BTreeSet};

const ROLES: [&str; 3] = ["viewer", "editor", "approver"];

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Default)]
pub struct ImportedPermission {
    pub role: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub required_capability: Option<String>,
    pub allow_read: bool,
    pub allow_create: bool,
    pub allow_update: bool,
    pub allow_submit: bool,
    pub allow_cancel: bool,
    pub owner_only: bool,
    pub hidden_fields: Vec<String>,
    pub readonly_fields: Vec<String>,
    pub print: bool,
    pub report: bool,
    pub export: bool,
    pub import: bool,
}

pub(super) fn level(v: Option<&Value>) -> Option<u8> {
    match v {
        None | Some(Value::Null | Value::Bool(false)) => Some(0),
        Some(Value::Number(n)) => n.as_u64().filter(|n| *n <= 9).map(|n| n as u8),
        Some(Value::String(s)) if matches!(s.trim(), "" | "false") => Some(0),
        Some(Value::String(s)) if s.trim().len() == 1 => s.trim().parse().ok(),
        _ => None,
    }
}

fn flag(v: &Value) -> Result<bool, String> {
    match v {
        Value::Bool(b) => Ok(*b),
        Value::Null => Ok(false),
        _ => match level(Some(v)) {
            Some(0) => Ok(false),
            Some(1) => Ok(true),
            _ => Err("expected a 0/1 permission flag".into()),
        },
    }
}

pub(super) fn plan(
    input: &FrappeDocTypeInput,
    doc: &DocType,
) -> Result<Vec<ImportedPermission>, String> {
    let Some(raw) = input.unmapped.get("openviet_role_map") else {
        if input.unmapped.contains_key("openviet_role_profiles") {
            return Err("role profiles require openviet_role_map".into());
        }
        return Ok(vec![]);
    };
    let roles: BTreeMap<String, String> = serde_json::from_value(raw.clone())
        .map_err(|_| "expected a source role to native role map")?;
    let targets: BTreeSet<_> = roles.values().collect();
    let profiles: BTreeMap<String,String> = input.unmapped.get("openviet_role_profiles")
        .map(|value| serde_json::from_value(value.clone())).transpose()
        .map_err(|_| "expected a named role to capability map")?.unwrap_or_default();
    if profiles.len()>32 || profiles.iter().any(|(name,cap)| {
        !targets.contains(name) || !ROLES.contains(&cap.as_str()) || targets.contains(cap)
        || ROLES.contains(&name.as_str()) || name=="admin" || name.starts_with("system")
        || name.len()>64 || !name.starts_with(|c:char|c.is_ascii_lowercase())
        || !name.bytes().all(|b|b.is_ascii_lowercase()||b.is_ascii_digit()||b==b'_'||b==b'-')
    }) {
        return Err("require distinct, non-admin named roles without a mapped built-in fallback".into());
    }
    if roles.is_empty()
        || targets.len() != roles.len()
        || roles
            .iter()
            .any(|(k, v)| k.trim().is_empty() || k.trim() != k || (!ROLES.contains(&v.as_str()) && !profiles.contains_key(v)))
    {
        return Err("map distinct source roles to viewer, editor or approver".into());
    }
    if doc.is_child || doc.is_single {
        return Err("permission mapping requires a standalone regular DocType".into());
    }
    let mut protected = BTreeMap::new();
    for f in &input.fields {
        let l = level(f.unmapped.get("permlevel")).ok_or("invalid field level")?;
        if l == 0 {
            continue;
        }
        let name = normalize_field_name(&f.fieldname);
        if !doc.fields.iter().any(|field| field.name == name)
            || doc.title_field.as_ref() == Some(&name)
        {
            return Err("protected fields must map to supported non-title fields".into());
        }
        protected.insert(name, l);
    }
    let rows = input
        .unmapped
        .get("permissions")
        .and_then(Value::as_array)
        .ok_or("missing permissions array")?;
    if rows.is_empty() || rows.len() > 10 * roles.len() {
        return Err("expected at most ten permission rows per mapped role".into());
    }
    let mut grants = BTreeMap::new();
    for row in rows {
        let obj = row.as_object().ok_or("expected DocPerm object")?;
        let source = row["role"].as_str().ok_or("missing role")?;
        let role = roles
            .get(source)
            .ok_or("every source role requires an explicit mapping")?;
        let l = level(obj.get("permlevel")).ok_or("invalid permission level")?;
        if l > 0 && !protected.values().any(|e| *e == l) {
            return Err("unused permission level".into());
        }
        let mut active = BTreeSet::new();
        for (key, value) in obj {
            match key.as_str() {
                "role" | "permlevel" | "idx" | "name" | "parent" | "parenttype" | "parentfield"
                | "creation" | "modified" | "modified_by" | "owner" => continue,
                "doctype" if value == "DocPerm" => continue,
                "read" | "write" | "create" | "submit" | "cancel" | "if_owner" | "print"
                | "report" | "export" | "import" | "share" | "delete" | "email" | "amend"
                | "select" => {}
                _ => return Err(format!("unsupported DocPerm attribute '{key}'")),
            }
            if !flag(value)? {
                continue;
            }
            if matches!(
                key.as_str(),
                "share" | "delete" | "email" | "amend" | "select"
            ) || (l > 0 && !matches!(key.as_str(), "read" | "write"))
            {
                return Err(format!("unsupported '{key}' at permission level {l}"));
            }
            active.insert(key.as_str());
        }
        if !active.is_empty() && !active.contains("read") {
            return Err("grants require read at the same level".into());
        }
        if grants.insert((role.as_str(), l), active).is_some() {
            return Err("duplicate role and permission level".into());
        }
    }
    for target in targets {
        if !grants.contains_key(&(target.as_str(), 0)) {
            return Err("each mapped role requires one level 0 row".into());
        }
    }
    let mut plan = Vec::new();
    for role in ROLES.into_iter().chain(profiles.keys().map(String::as_str)) {
        let capability = profiles.get(role).map(String::as_str).unwrap_or(role);
        let base = grants.get(&(role, 0));
        let has = |op: &str| base.is_some_and(|ops| ops.contains(op));
        if (capability != "editor" && (has("write") || has("create") || has("import")))
            || ((capability != "approver" || !doc.is_submittable) && (has("submit") || has("cancel")))
        {
            return Err(format!("operations exceed the native '{role}' capability"));
        }
        let mut rule = ImportedPermission {
            role: role.into(),
            required_capability: profiles.get(role).cloned(),
            allow_read: has("read"),
            allow_update: has("write"),
            allow_create: has("create"),
            allow_submit: has("submit"),
            allow_cancel: has("cancel"),
            owner_only: has("if_owner"),
            print: has("print"),
            report: has("report"),
            import: has("import"),
            export: has("export"),
            ..Default::default()
        };
        for (name, l) in &protected {
            let scope = grants.get(&(role, *l));
            if !rule.allow_read || !scope.is_some_and(|s| s.contains("read")) {
                rule.hidden_fields.push(name.clone());
            } else if !scope.is_some_and(|s| s.contains("write")) {
                rule.readonly_fields.push(name.clone());
            } else if !rule.allow_update {
                return Err("field write requires document write".into());
            }
        }
        for field in &doc.fields {
            if let Some(mask) = &field.mask_preview {
                if mask.roles.iter().any(|r| !roles.values().any(|t| t == r)) {
                    return Err("mask preview roles must be explicit native targets".into());
                }
                if mask.roles.contains(&rule.role) && !rule.allow_read {
                    return Err("mask preview requires read permission".into());
                }
                rule.hidden_fields.push(field.name.clone());
            }
        }
        plan.push(rule);
    }
    // A source role must keep the same identity through review and transition.
    if let Some(workflow) = &doc.workflow {
        use crate::DocumentState;
        let source_roles = input.unmapped["openviet_workflow"]["role_map"]
            .as_object()
            .ok_or("missing workflow role map")?;
        for (source, target) in source_roles {
            if roles.get(source).map(String::as_str) != target.as_str() {
                return Err("workflow roles must match the reviewed permission map".into());
            }
        }
        for step in &workflow.transitions {
            let rule = plan
                .iter()
                .find(|r| step.allowed_roles.contains(&r.role))
                .ok_or("missing transition role rule")?;
            let state = workflow
                .states
                .iter()
                .find(|state| state.name == step.to_state)
                .ok_or("missing workflow destination")?;
            let allowed = match state.doc_status {
                DocumentState::Submitted => rule.allow_submit,
                DocumentState::Cancelled => rule.allow_cancel,
                DocumentState::Draft => rule.allow_update || rule.allow_submit || rule.allow_cancel,
            };
            if !rule.allow_read || !allowed {
                return Err(format!(
                    "insufficient document permissions for transition '{}'",
                    step.action
                ));
            }
        }
    }
    Ok(plan)
}
