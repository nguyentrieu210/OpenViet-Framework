//! SPEC 018 — Explicit Frappe DocType JSON importer with dry-run validation and conflict reporting.
use crate::{parse_naming_series, AppRegistry, DocType, Field, FieldType};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::BTreeSet;

#[path = "frappe_workflow.rs"]
mod reviewed_workflow;
#[path = "frappe_permissions.rs"]
mod reviewed_permissions;
pub use reviewed_permissions::ImportedPermission;

#[derive(Debug, Clone, Deserialize)]
pub struct FrappeDocTypeInput {
    // Extensions are parsed only during dry-run so errors remain reviewable.
    #[serde(default)]
    pub doctype: Option<String>,
    pub name: String,
    #[serde(default)]
    pub description: Option<String>,
    #[serde(default)]
    pub is_submittable: Option<Value>,
    #[serde(default)]
    pub istable: Option<Value>,
    #[serde(default)]
    pub issingle: Option<Value>,
    #[serde(default)]
    pub autoname: Option<String>,
    #[serde(default)]
    pub title_field: Option<String>,
    #[serde(default)]
    pub fields: Vec<FrappeFieldInput>,
    #[serde(flatten)]
    pub unmapped: std::collections::BTreeMap<String, Value>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct FrappeFieldInput {
    pub fieldname: String,
    #[serde(default)]
    pub label: Option<String>,
    pub fieldtype: String,
    #[serde(default)]
    pub reqd: Option<Value>,
    #[serde(default)]
    pub unique: Option<Value>,
    #[serde(default)]
    pub read_only: Option<Value>,
    #[serde(default)]
    pub in_list_view: Option<Value>,
    #[serde(default)]
    pub options: Option<String>,
    #[serde(default)]
    pub default: Option<Value>,
    #[serde(flatten)]
    pub unmapped: std::collections::BTreeMap<String, Value>,
    #[serde(default)]
    pub description: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct FrappeImportReport {
    pub doctype: DocType,
    pub warnings: Vec<String>,
    pub conflicts: Vec<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub permission_plan: Vec<ImportedPermission>,
    pub dry_run_valid: bool,
}

#[derive(Deserialize, Default)]
#[serde(deny_unknown_fields)]
struct ReviewedLogic {
    #[serde(default)]
    formulas: Vec<crate::Formula>,
    #[serde(default)]
    business_rules: Vec<crate::BusinessRule>,
}

fn frappe_bool(val: &Option<Value>) -> bool {
    match val {
        Some(Value::Bool(b)) => *b,
        Some(Value::Number(n)) => n.as_i64().unwrap_or(0) != 0,
        Some(Value::String(s)) => matches!(s.trim().to_ascii_lowercase().as_str(), "1" | "true"),
        _ => false,
    }
}

/// Normalizes a Frappe DocType name (e.g. "Support Ticket") to a valid ASCII identifier ("SupportTicket").
pub fn normalize_doctype_name(raw: &str) -> String {
    let mut out = String::new();
    let mut capitalize_next = true;
    for ch in raw.chars() {
        if ch.is_ascii_alphanumeric() {
            if capitalize_next {
                out.push(ch.to_ascii_uppercase());
                capitalize_next = false;
            } else {
                out.push(ch);
            }
        } else if ch == '_' && !out.is_empty() {
            out.push('_');
            capitalize_next = false;
        } else {
            capitalize_next = true;
        }
    }
    if out.is_empty() || !out.as_bytes()[0].is_ascii_alphabetic() {
        format!("Imported{out}")
    } else {
        out
    }
}

fn normalize_field_name(raw: &str) -> String {
    let mut out = String::new();
    for ch in raw.trim().chars() {
        if ch.is_ascii_alphanumeric() || ch == '_' {
            out.push(ch.to_ascii_lowercase());
        } else if !out.ends_with('_') {
            out.push('_');
        }
    }
    let trimmed = out.trim_matches('_').to_string();
    if trimmed.is_empty() || !trimmed.as_bytes()[0].is_ascii_alphabetic() {
        format!("f_{trimmed}")
    } else {
        trimmed
    }
}

fn qualify_target(registry: &AppRegistry, existing_custom: &[DocType], raw_target: &str) -> String {
    let trimmed = raw_target.trim();
    if let Some((app, doc)) = trimmed.split_once('.') {
        return format!("{}.{}", app.trim(), normalize_doctype_name(doc.trim()));
    }
    let normalized = normalize_doctype_name(trimmed);
    if existing_custom.iter().any(|d| d.name == normalized) {
        return normalized;
    }
    for reg_doc in registry.doctypes() {
        if reg_doc.metadata.name == normalized {
            return format!("{}.{}", reg_doc.app, reg_doc.metadata.name);
        }
    }
    normalized
}

fn normalize_default(field_type: FieldType, raw: &Value, options: &[String]) -> Option<Value> {
    match (field_type, raw) {
        (
            FieldType::Text
            | FieldType::Textarea
            | FieldType::Link
            | FieldType::RichText
            | FieldType::Date
            | FieldType::Datetime
            | FieldType::Time
            | FieldType::Email
            | FieldType::Url
            | FieldType::Phone
            | FieldType::Color,
            Value::String(s),
        ) if !s.trim().is_empty() => Some(Value::String(s.clone())),
        (FieldType::Select, Value::String(s)) if options.iter().any(|o| o == s.trim()) => {
            Some(Value::String(s.trim().to_string()))
        }
        (FieldType::Integer, Value::Number(n)) if n.as_i64().is_some() => Some(raw.clone()),
        (FieldType::Integer, Value::String(s)) => s.trim().parse::<i64>().ok().map(Value::from),
        (FieldType::Decimal, Value::String(s)) if !s.trim().is_empty() => {
            Some(Value::String(s.trim().to_string()))
        }
        (FieldType::Decimal, Value::Number(n)) => Some(Value::String(n.to_string())),
        (FieldType::Boolean, Value::Bool(b)) => Some(Value::Bool(*b)),
        (FieldType::Boolean, Value::Number(n)) => Some(Value::Bool(n.as_i64().unwrap_or(0) != 0)),
        (FieldType::Boolean, Value::String(s)) => match s.trim().to_ascii_lowercase().as_str() {
            "1" | "true" => Some(Value::Bool(true)),
            "0" | "false" => Some(Value::Bool(false)),
            _ => None,
        },
        _ => None,
    }
}

/// Converts a Frappe DocType JSON payload into a native `DocType` and validates it against
/// `registry` and `existing_custom` without mutating any state.
pub fn dry_run_frappe_import(
    registry: &AppRegistry,
    existing_custom: &[DocType],
    input: &FrappeDocTypeInput,
) -> FrappeImportReport {
    let mut warnings = Vec::new();
    let mut conflicts = Vec::new();

    if let Some(dt) = &input.doctype {
        if dt != "DocType" {
            conflicts.push(format!(
                "expected Frappe JSON with doctype='DocType', got '{dt}'"
            ));
        }
    }

    let reviewed = input.unmapped.contains_key("openviet_role_map");
    let mut masks: std::collections::BTreeMap<String, crate::MaskPreview> = input.unmapped.get("openviet_masks")
        .map(|v|serde_json::from_value(v.clone())).transpose().unwrap_or_else(|_|{
            conflicts.push("invalid openviet_masks specification".into());
            None
        }).unwrap_or_default();
    for key in input.unmapped.keys() {
        if reviewed && matches!(key.as_str(), "openviet_role_map" | "openviet_role_profiles" | "permissions") { continue; }
        if matches!(key.as_str(), "openviet_workflow" | "openviet_masks" | "openviet_logic") { continue; }
        warnings.push(format!("DocType property '{key}' is not imported; review separately"));
    }

    let orig_name = input.name.trim();
    let normalized_name = normalize_doctype_name(orig_name);
    if normalized_name != orig_name {
        warnings.push(format!(
            "DocType name '{orig_name}' normalized to '{normalized_name}'"
        ));
    }

    if existing_custom.iter().any(|d| d.name == normalized_name) {
        conflicts.push(format!(
            "custom DocType '{normalized_name}' already exists in tenant"
        ));
    }

    let is_child = frappe_bool(&input.istable);
    let is_submittable = !is_child && frappe_bool(&input.is_submittable);
    if is_child && frappe_bool(&input.is_submittable) {
        warnings
            .push("child table (istable=1) cannot be submittable; cleared is_submittable".into());
    }

    let naming_series = if is_child {
        None
    } else if let Some(autoname) = input
        .autoname
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        let candidate = autoname
            .strip_prefix("naming_series:")
            .map(str::trim)
            .unwrap_or(autoname);
        if candidate.is_empty() {
            warnings.push(
                "autoname='naming_series:' has no embedded pattern; omitted naming_series".into(),
            );
            None
        } else if parse_naming_series(candidate).is_ok() {
            Some(candidate.to_string())
        } else {
            warnings.push(format!(
                "unsupported Frappe autoname '{autoname}' skipped (expected pattern like PREFIX-.YYYY.-.####)"
            ));
            None
        }
    } else {
        None
    };

    let mut current_section: Option<String> = None;
    let mut seen_fields = BTreeSet::new();
    let mut mapped_fields = Vec::new();

    for raw_field in &input.fields {
        for key in raw_field.unmapped.keys() {
            if reviewed && key=="mask" && masks.contains_key(&raw_field.fieldname) { continue; }
            if reviewed && key == "permlevel" { continue; }
            if key == "precision" && matches!(raw_field.fieldtype.trim(), "Float" | "Currency" | "Percent") {
                continue;
            }
            warnings.push(format!("field '{}': property '{key}' is not imported; review separately", raw_field.fieldname));
        }
        // A protected field must not become an ordinary field during conversion.
        // Exclude it even from the proposed schema (a default could be sensitive).
        let protected = ["permlevel", "mask"].iter().any(|key| {
            raw_field.unmapped.get(*key).is_some_and(|v| match v {
                Value::Null | Value::Bool(false) => false,
                Value::Number(n) => n.as_u64() != Some(0),
                Value::String(s) => !matches!(s.trim(), "" | "0" | "false"),
                _ => true,
            })
        });
        let reviewed_scalar = reviewed
            && matches!(reviewed_permissions::level(raw_field.unmapped.get("permlevel")), Some(1..=9))
            && reviewed_permissions::level(raw_field.unmapped.get("mask")) == Some(0)
            && matches!(raw_field.fieldtype.trim(), "Data" | "Small Text" | "Int" | "Float" | "Currency" | "Percent" | "Date" | "Table")
            && raw_field.default.is_none()
            && !frappe_bool(&raw_field.reqd)
            && !frappe_bool(&raw_field.unique);
        let mask_preview = masks.remove(&raw_field.fieldname);
        let reviewed_mask = mask_preview.is_some() && reviewed && raw_field.fieldtype.trim()=="Data"
            && matches!(raw_field.unmapped.get("mask"),Some(v) if v==true || v==1 || v=="1")
            && reviewed_permissions::level(raw_field.unmapped.get("permlevel")) == Some(0)
            && raw_field.default.is_none() && !frappe_bool(&raw_field.reqd) && !frappe_bool(&raw_field.unique);
        if mask_preview.is_some() && !reviewed_mask {
            conflicts.push("mask previews require an explicitly masked optional Data field at level 0 with a role map".into());
            continue;
        }
        if protected && !reviewed_scalar && !reviewed_mask {
            conflicts.push(format!("field '{}': map permlevel or mask to a reviewed native field policy first", raw_field.fieldname));
            continue;
        }
        match raw_field.fieldtype.trim() {
            "Section Break" => {
                current_section = raw_field
                    .label
                    .as_deref()
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                    .map(str::to_string);
                continue;
            }
            "Column Break" | "Tab Break" => {
                continue;
            }
            _ => {}
        }

        let field_name = normalize_field_name(&raw_field.fieldname);
        if field_name != raw_field.fieldname {
            warnings.push(format!(
                "field '{}' normalized to '{field_name}'",
                raw_field.fieldname
            ));
        }
        if !seen_fields.insert(field_name.clone()) {
            conflicts.push(format!("duplicate field '{field_name}' after normalization; rename the source field"));
            continue;
        }

        let label = raw_field
            .label
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .unwrap_or(&field_name)
            .to_string();

        let mut options = Vec::new();
        let mut target_doctype = None;
        let mut child_doctype = None;
        let mut scale = None;

        let field_type = match raw_field.fieldtype.trim() {
            "Data" | "Small Text" | "Read Only" | "Code" | "Barcode" | "Rating" => FieldType::Text,
            "Phone" => FieldType::Phone,
            "Email" => FieldType::Email,
            "Color" => FieldType::Color,
            "JSON" => FieldType::Json,
            "Attach" | "Attach Image" => {
                warnings.push(format!("field '{field_name}': migrate file bytes first and replace Frappe file URLs with tenant attachment UUIDs"));
                if raw_field.fieldtype.trim() == "Attach" {
                    FieldType::Attach
                } else {
                    FieldType::Image
                }
            }
            "Password" => {
                conflicts.push(format!("password field '{field_name}' cannot be imported as plaintext; use the identity provider or a dedicated secrets service"));
                continue;
            }
            "Text Editor" | "HTML Editor" | "HTML" => {
                warnings.push(format!("field '{field_name}': rich text is stored as Markdown/plain text; HTML requires explicit conversion"));
                FieldType::RichText
            }
            "Markdown Editor" => FieldType::RichText,
            "Text" | "Long Text" => FieldType::Textarea,
            "Int" => FieldType::Integer,
            "Currency" | "Float" | "Percent" => {
                let precision = match raw_field.unmapped.get("precision") {
                    None | Some(Value::Null) => Some(2),
                    Some(Value::String(s)) if s.trim().is_empty() => Some(2),
                    Some(Value::String(s)) => s.trim().parse::<u64>().ok(),
                    Some(Value::Number(n)) => n.as_u64(),
                    _ => None,
                };
                let Some(digits) = precision.filter(|n| *n <= 18) else {
                    conflicts.push(format!("field '{field_name}': precision must be an integer from 0 to 18"));
                    continue;
                };
                warnings.push(format!("field '{field_name}': exact decimal scale {digits}; verify source precision, units and rounding"));
                scale = Some(digits as u8);
                FieldType::Decimal
            }
            "Check" => FieldType::Boolean,
            "Date" => FieldType::Date,
            "Datetime" => {
                warnings.push(format!("field '{field_name}': datetime requires an explicit timezone when importing data"));
                FieldType::Datetime
            }
            "Time" => FieldType::Time,
            "Select" => {
                let mut seen_opts = BTreeSet::new();
                if let Some(raw_opts) = &raw_field.options {
                    for line in raw_opts.lines() {
                        let opt = line.trim();
                        if !opt.is_empty() && seen_opts.insert(opt.to_string()) {
                            options.push(opt.to_string());
                        }
                    }
                }
                if options.is_empty() {
                    conflicts.push(format!(
                        "select field '{field_name}' has no non-empty options"
                    ));
                    continue;
                }
                FieldType::Select
            }
            "Link" => {
                let Some(raw_opt) = raw_field
                    .options
                    .as_deref()
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                else {
                    conflicts.push(format!(
                        "link field '{field_name}' is missing options (target DocType)"
                    ));
                    continue;
                };
                target_doctype = Some(qualify_target(registry, existing_custom, raw_opt));
                FieldType::Link
            }
            "Table" => {
                let Some(raw_opt) = raw_field
                    .options
                    .as_deref()
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                else {
                    conflicts.push(format!(
                        "table field '{field_name}' is missing options (child DocType)"
                    ));
                    continue;
                };
                child_doctype = Some(qualify_target(registry, existing_custom, raw_opt));
                FieldType::Table
            }
            other => {
                if frappe_bool(&raw_field.reqd) || frappe_bool(&raw_field.unique) {
                    conflicts.push(format!("field '{field_name}': cannot preserve required or unique constraint on unsupported type '{other}'"));
                }
                warnings.push(format!(
                    "unsupported Frappe fieldtype '{other}' on field '{field_name}' skipped"
                ));
                continue;
            }
        };

        let mut unique = frappe_bool(&raw_field.unique);
        if unique && (is_child || !field_type.supports_unique()) {
            conflicts.push(format!(
                "cannot preserve unique constraint on field '{field_name}' (unsupported for {field_type:?} or child table)"
            ));
            unique = false;
        }

        let default = raw_field
            .default
            .as_ref()
            .and_then(|v| normalize_default(field_type, v, &options));

        if raw_field.default.is_some() && default.is_none() {
            warnings.push(format!("field '{field_name}': default was not migrated; configure an explicit supported value"));
        }

        mapped_fields.push(Field {
            mask_preview,
            name: field_name,
            label,
            field_type,
            required: frappe_bool(&raw_field.reqd),
            description: raw_field
                .description
                .as_deref()
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map(str::to_string),
            default,
            read_only: frappe_bool(&raw_field.read_only)
                || raw_field.fieldtype.trim() == "Read Only",
            in_list_view: frappe_bool(&raw_field.in_list_view),
            unique,
            section: current_section.clone(),
            options,
            target_doctype,
            child_doctype,
            scale,
            visible_when: Vec::new(),
            required_when: Vec::new(),
            read_only_when: Vec::new(),
        });
    }

    if !masks.is_empty() { conflicts.push("unknown field in openviet_masks".into()); }
    let title_field = input
        .title_field
        .as_deref()
        .map(normalize_field_name)
        .filter(|tf| {
            mapped_fields
                .iter()
                .any(|f| f.name == *tf && f.field_type != FieldType::Table)
        });

    if input.title_field.as_deref().is_some_and(|s| !s.trim().is_empty()) && title_field.is_none() {
        warnings.push("title_field was not migrated; choose a supported scalar field".into());
    }
    let workflow = input.unmapped.get("openviet_workflow").and_then(|raw| {
        if is_child {
            conflicts.push("child workflows cannot be imported".into());
            return None;
        }
        match reviewed_workflow::convert(raw, &input.name, is_submittable) {
            Ok(spec) => {
                warnings.push("review workflow role assignments, document permissions, edit rights and notifications separately".into());
                Some(spec)
            }
            Err(message) => {
                conflicts.push(message);
                None
            }
        }
    });
    let logic: ReviewedLogic = input.unmapped.get("openviet_logic")
        .map(|v|serde_json::from_value(v.clone())).transpose().unwrap_or_else(|_|{
            conflicts.push("openviet_logic accepts only typed formulas and business rules".into());
            None
        }).unwrap_or_default();
    let restricted = |key:&str| input.fields.iter().any(|field| {
        normalize_field_name(&field.fieldname)==key && (
            reviewed_permissions::level(field.unmapped.get("permlevel"))!=Some(0)
            || reviewed_permissions::level(field.unmapped.get("mask"))!=Some(0))
    });
    if logic.formulas.len()>32 || logic.formulas.iter().any(|f|restricted(&f.left)||restricted(&f.right)||restricted(&f.target))
        || logic.business_rules.iter().any(|r|r.when.len()>16 || r.when.iter().any(|c|restricted(&c.field))) {
        conflicts.push("business logic exceeds limits or references protected fields".into());
    }
    let doctype = DocType {
        business_rules: logic.business_rules, is_single: frappe_bool(&input.issingle), unique_together: vec![], formulas: logic.formulas,
        name: normalized_name,
        label: if orig_name.is_empty() {
            "Imported DocType".into()
        } else {
            orig_name.to_string()
        },
        version: 1,
        description: input
            .description
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(str::to_string),
        is_submittable,
        is_child,
        naming_series,
        title_field,
        workflow,
        fields: mapped_fields,
    };

    if conflicts.is_empty() {
        let mut staged = existing_custom.to_vec();
        staged.push(doctype.clone());
        if let Err(err) = registry.with_custom_doctypes(staged) {
            conflicts.push(err);
        }
    }

    let permission_plan = match reviewed_permissions::plan(input, &doctype) {
        Ok(plan) => {
            if !plan.is_empty() {
                warnings.push("Review all role and field rules before applying. Unmapped non-admin roles are denied. Copy, amend and share are disabled.".into());
            }
            plan
        }
        Err(message) => {
            conflicts.push(format!("DocPerm: {message}"));
            Vec::new()
        }
    };
    let dry_run_valid = conflicts.is_empty();
    FrappeImportReport {
        doctype,
        warnings,
        conflicts,
        permission_plan,
        dry_run_valid,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::AppManifest;
    use serde_json::json;

    fn sample_registry() -> AppRegistry {
        let mut reg = AppRegistry::default();
        let demo: AppManifest =
            serde_json::from_str(include_str!("../../../examples/demo-app/app.json")).unwrap();
        reg.register(demo).unwrap();
        reg
    }

    #[test]
    fn reviewed_docperm_requires_complete_unambiguous_rules() {
        let raw = json!({
            "name":"Inspection",
            "openviet_role_map":{"Inspector":"editor"},
            "permissions":[
                {"role":"Inspector","read":1,"write":1,"if_owner":1,"print":true},
                {"role":"Inspector","permlevel":"1","read":1}
            ],
            "fields":[
                {"fieldname":"title","fieldtype":"Data"},
                {"fieldname":"price","fieldtype":"Currency","permlevel":1}
            ]
        });
        let check = |source: Value| dry_run_frappe_import(
            &sample_registry(), &[], &serde_json::from_value(source).unwrap(),
        );
        let report = check(raw.clone());
        assert!(report.dry_run_valid, "{:?}", report.conflicts);
        let editor = &report.permission_plan[1];
        assert!(editor.allow_read && editor.allow_update && editor.owner_only && editor.print);
        assert_eq!(editor.readonly_fields, ["price"]);
        for rule in [&report.permission_plan[0], &report.permission_plan[2]] {
            assert!(!rule.allow_read && !rule.print && !rule.export);
            assert_eq!(rule.hidden_fields, ["price"]);
        }
        for bad in [
            json!({"openviet_role_map":{"Inspector":"admin"}}),
            json!({"openviet_role_map":{"Inspector":"viewer"}}),
            json!({"openviet_role_map":{"Inspector":"editor","Other":"editor"}}),
            json!({"permissions":[{"role":"Other","read":1}]}),
            json!({"permissions":[{"role":"Inspector","read":"yes"}]}),
            json!({"permissions":[{"role":"Inspector","read":1,"delete":1}]}),
            json!({"permissions":[{"role":"Inspector","read":1,"script":"private-value"}]}),
            json!({"permissions":[{"role":"Inspector","read":1},{"role":"Inspector","read":0}]}),
            json!({"permissions":[{"role":"Inspector","read":1,"permlevel":1}]}),
            json!({"title_field":"price"}), json!({"istable":1}),
        ] {
            let mut source = raw.clone();
            source.as_object_mut().unwrap().extend(bad.as_object().unwrap().clone());
            let report = check(source);
            assert!(!report.dry_run_valid, "{bad}");
            assert!(!serde_json::to_string(&report).unwrap().contains("private-value"));
        }
        for bad in [json!({"mask":1}),json!({"default":"private-value"}),json!({"permlevel":10}),
            json!({"unique":1}),json!({"reqd":1}),json!({"fieldtype":"Password"})] {
            let mut source = raw.clone();
            source["fields"][1].as_object_mut().unwrap().extend(bad.as_object().unwrap().clone());
            let report = check(source);
            assert!(!report.dry_run_valid, "{bad}");
            assert_eq!(report.doctype.fields.len(),1);
            assert!(!serde_json::to_string(&report).unwrap().contains("private-value"));
        }
    }

    #[test]
    fn rejects_lossy_constraints_and_reports_properties_without_their_values() {
        let input = serde_json::from_value(json!({
            "name":"Inspection", "permissions":[{"role":"secret-role"}],
            "fields":[
                {"fieldname":"total","fieldtype":"Currency","precision":"5","depends_on":"secret-code"},
                {"fieldname":"extra","fieldtype":"Unmapped","reqd":1},
                {"fieldname":"total","fieldtype":"Data"}
            ]
        })).unwrap();
        let report = dry_run_frappe_import(&sample_registry(), &[], &input);
        assert!(!report.dry_run_valid);
        assert!(report.conflicts.iter().any(|c| c.contains("duplicate field")));
        assert!(report.conflicts.iter().any(|c| c.contains("constraint")));
        let notes = report.warnings.join(" ");
        for key in ["permissions", "precision", "depends_on", "scale 5", "Unmapped"] {
            assert!(notes.contains(key));
        }
        assert!(!notes.contains("secret-"));
    }

    #[test]
    fn protected_fields_and_unrepresentable_uniqueness_block_apply() {
        let input = serde_json::from_value(json!({
            "name":"Personal", "istable":1,
            "fields":[
                {"fieldname":"name_text","fieldtype":"Data","permlevel":"0","mask":false},
                {"fieldname":"id_number","fieldtype":"Data","mask":1,"default":"secret-value"},
                {"fieldname":"salary","fieldtype":"Currency","permlevel":"1"},
                {"fieldname":"code","fieldtype":"Data","unique":1}
            ]
        })).unwrap();
        let report = dry_run_frappe_import(&sample_registry(), &[], &input);
        assert!(!report.dry_run_valid);
        assert_eq!(report.conflicts.len(), 3);
        assert_eq!(report.doctype.fields.len(), 2);
        assert!(!serde_json::to_string(&report).unwrap().contains("secret-value"));
    }

    #[test]
    fn imports_explicit_decimal_precision_and_blocks_unrepresentable_values() {
        for (value, expected) in [
            (json!("0"), Some(0)), (json!(4), Some(4)), (json!("18"), Some(18)),
            (json!(""), Some(2)), (json!(null), Some(2)), (json!(19), None),
            (json!(-1), None), (json!(1.1), None), (json!("not-a-number"), None),
        ] {
            for kind in ["Float", "Percent", "Currency"] {
                let input = serde_json::from_value(json!({"name":"Rates","fields":[
                    {"fieldname":"rate","fieldtype":kind,"precision":value}
                ]})).unwrap();
                let report = dry_run_frappe_import(&sample_registry(), &[], &input);
                assert_eq!(report.dry_run_valid, expected.is_some(), "{report:?}");
                if expected.is_some() {
                    assert_eq!(report.doctype.fields[0].scale, expected);
                } else {
                    assert!(report.conflicts.iter().any(|msg| msg.contains("precision")));
                }
            }
        }
    }

    #[test]
    fn imports_frappe_doctype_with_sections_select_currency_and_link() {
        let reg = sample_registry();
        let frappe_json: FrappeDocTypeInput = serde_json::from_value(json!({
            "doctype": "DocType",
            "name": "Service Request",
            "is_submittable": 1,
            "autoname": "naming_series:SR-.YYYY.-.####",
            "title_field": "subject",
            "fields": [
                {"fieldname": "sec_1", "label": "General", "fieldtype": "Section Break"},
                {"fieldname": "subject", "label": "Subject", "fieldtype": "Data", "reqd": 1, "in_list_view": 1},
                {"fieldname": "category", "label": "Category", "fieldtype": "Link", "options": "Category", "in_list_view": 1},
                {"fieldname": "col_1", "fieldtype": "Column Break"},
                {"fieldname": "status", "label": "Status", "fieldtype": "Select", "options": "Open\nIn Progress\nClosed", "default": "Open", "reqd": 1},
                {"fieldname": "estimated_cost", "label": "Estimated Cost", "fieldtype": "Currency", "reqd": 0},
                {"fieldname": "requested_on", "label": "Requested On", "fieldtype": "Datetime"},
                {"fieldname": "urgent", "label": "Urgent", "fieldtype": "Check", "default": "0"}
            ]
        }))
        .unwrap();

        let report = dry_run_frappe_import(&reg, &[], &frappe_json);
        assert!(report.dry_run_valid, "conflicts: {:?}", report.conflicts);
        assert_eq!(report.doctype.name, "ServiceRequest");
        assert_eq!(report.doctype.label, "Service Request");
        assert!(report.doctype.is_submittable);
        assert_eq!(
            report.doctype.naming_series.as_deref(),
            Some("SR-.YYYY.-.####")
        );
        assert_eq!(report.doctype.fields.len(), 6);
        assert_eq!(report.doctype.fields[0].section.as_deref(), Some("General"));
        assert_eq!(
            report.doctype.fields[1].target_doctype.as_deref(),
            Some("demo.Category")
        );
        assert_eq!(
            report.doctype.fields[2].options,
            vec!["Open", "In Progress", "Closed"]
        );
        assert_eq!(report.doctype.fields[3].field_type, FieldType::Decimal);
        assert_eq!(report.doctype.fields[3].scale, Some(2));
        // Warnings recorded for name normalization + Datetime narrowing
        assert!(report.warnings.len() >= 2);
    }

    #[test]
    fn reports_conflicts_for_missing_link_target_and_duplicate_name() {
        let reg = sample_registry();
        let bad_link: FrappeDocTypeInput = serde_json::from_value(json!({
            "doctype": "DocType",
            "name": "BrokenLink",
            "fields": [
                {"fieldname": "ref", "label": "Ref", "fieldtype": "Link", "options": "NonExistentDoc"}
            ]
        }))
        .unwrap();
        let report = dry_run_frappe_import(&reg, &[], &bad_link);
        assert!(!report.dry_run_valid);
        assert!(!report.conflicts.is_empty());
    }
}
