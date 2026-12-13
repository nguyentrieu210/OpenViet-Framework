//! Application metadata is a framework contract, not an ERP-specific model.
use crate::{parse_naming_series, DocType, FieldType, ValidationError};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::{BTreeMap, BTreeSet};
use std::path::Path;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct AppManifest {
    pub id: String,
    pub label: String,
    pub version: u32,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub description: Option<String>,
    #[serde(default)]
    pub dependencies: Vec<String>,
    pub doctypes: Vec<DocType>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct RegisteredDocType {
    pub app: String,
    #[serde(flatten)]
    pub metadata: DocType,
}

pub const CUSTOM_APP_ID: &str = "custom";

#[derive(Debug, Default, Clone)]
pub struct AppRegistry {
    apps: BTreeMap<String, AppManifest>,
}

fn identifier(value: &str) -> bool {
    !value.is_empty()
        && value.len() <= 100
        && value.as_bytes()[0].is_ascii_alphabetic()
        && value
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'_')
}

impl AppRegistry {
    /// Register trusted, code-reviewed manifests in dependency order. No side effects on rejection.
    pub fn register(&mut self, app: AppManifest) -> Result<(), String> {
        if !identifier(&app.id) || app.version == 0 || app.label.trim().is_empty() {
            return Err("invalid application identity".into());
        }
        if self.apps.contains_key(&app.id) {
            return Err(format!("duplicate application: {}", app.id));
        }
        let mut dependencies = BTreeSet::new();
        for dependency in &app.dependencies {
            if dependency == &app.id
                || !self.apps.contains_key(dependency)
                || !dependencies.insert(dependency.as_str())
            {
                return Err(format!("invalid or unavailable dependency: {dependency}"));
            }
        }

        // First pass: validate DocType identities and collect same-app definitions.
        let mut same_app_docs: BTreeMap<&str, &DocType> = BTreeMap::new();
        for doc in &app.doctypes {
            if !identifier(&doc.name)
                || doc.version == 0
                || doc.label.trim().is_empty()
                || same_app_docs.insert(doc.name.as_str(), doc).is_some()
            {
                return Err(format!("invalid or duplicate DocType: {}", doc.name));
            }
            if doc.is_child && doc.is_submittable {
                return Err(format!("child DocType cannot be submittable: {}", doc.name));
            }
            if doc.is_child && doc.naming_series.is_some() {
                return Err(format!(
                    "child DocType cannot declare naming_series: {}",
                    doc.name
                ));
            }
            if doc.is_child && doc.workflow.is_some() {
                return Err(format!(
                    "child DocType cannot declare workflow: {}",
                    doc.name
                ));
            }
            if let Some(series) = &doc.naming_series {
                parse_naming_series(series)
                    .map_err(|e| format!("DocType {} naming_series: {e}", doc.name))?;
            }
            if let Some(wf) = &doc.workflow {
                wf.validate(doc.is_submittable)
                    .map_err(|e| format!("DocType {} workflow: {e}", doc.name))?;
                for transition in &wf.transitions {
                    crate::validate_conditions(&transition.conditions, &doc.fields)
                        .map_err(|e| format!("workflow {}: {e}", transition.action))?;
                }
                for routing in &wf.routing_rules {
                    crate::validate_conditions(&routing.conditions, &doc.fields)?;
                }
            }
        }

        // Second pass: validate fields, constraints, defaults, title_field, Link & Table targets.
        for doc in &app.doctypes {
            let mut fields = BTreeMap::new();
            for field in &doc.fields {
                for conditions in [
                    &field.visible_when,
                    &field.required_when,
                    &field.read_only_when,
                ] {
                    crate::validate_conditions(conditions, &doc.fields)?;
                }
                if !identifier(&field.name)
                    || field.label.trim().is_empty()
                    || fields.insert(field.name.as_str(), field).is_some()
                {
                    return Err(format!("invalid or duplicate field: {}", field.name));
                }
                if let Some(section) = &field.section {
                    if section.trim().is_empty() {
                        return Err(format!("blank section on field: {}", field.name));
                    }
                }
                if field.unique {
                    if doc.is_child {
                        return Err(format!(
                            "unique is not supported on child DocType field: {}.{}",
                            doc.name, field.name
                        ));
                    }
                    if !field.field_type.supports_unique() {
                        return Err(format!(
                            "unique is not supported on {:?} field: {}",
                            field.field_type, field.name
                        ));
                    }
                }
                match field.field_type {
                    FieldType::Select => {
                        if field.options.is_empty() {
                            return Err(format!("select field requires options: {}", field.name));
                        }
                        let mut opts = BTreeSet::new();
                        for opt in &field.options {
                            if opt.trim().is_empty() || !opts.insert(opt.as_str()) {
                                return Err(format!(
                                    "invalid or duplicate option on field: {}",
                                    field.name
                                ));
                            }
                        }
                    }
                    _ => {
                        if !field.options.is_empty() {
                            return Err(format!(
                                "options are only allowed on select field: {}",
                                field.name
                            ));
                        }
                    }
                }

                match field.field_type {
                    FieldType::Link => {
                        let Some(target) = &field.target_doctype else {
                            return Err(format!(
                                "link field requires target_doctype: {}",
                                field.name
                            ));
                        };
                        let targets = if let Some(selector) = target.strip_prefix('@') {
                            if doc.is_child || field.unique || field.default.is_some() {
                                return Err("dynamic links must be standalone, non-unique and without defaults".into());
                            }
                            let select = doc.fields.iter().find(|f| f.name == selector && f.required && f.field_type == FieldType::Select)
                                .ok_or("dynamic link requires a mandatory Select of DocTypes")?;
                            select.options.as_slice()
                        } else { std::slice::from_ref(target) };
                        for target in targets {
                            let resolved = self.resolve_target_for_registration(&app.id, &dependencies, &same_app_docs, target)
                                .map_err(|reason| format!("field {}: {reason}", field.name))?;
                            if resolved.is_child {
                                return Err(format!("field {}: link cannot target child DocType {target}", field.name));
                            }
                        }
                    }
                    _ => {
                        if field.target_doctype.is_some() {
                            return Err(format!(
                                "target_doctype is only allowed on link field: {}",
                                field.name
                            ));
                        }
                    }
                }

                match field.field_type {
                    FieldType::Table => {
                        if doc.is_child {
                            return Err(format!(
                                "nested table field not allowed in child DocType: {}.{}",
                                doc.name, field.name
                            ));
                        }
                        let Some(child_target) = &field.child_doctype else {
                            return Err(format!(
                                "table field requires child_doctype: {}",
                                field.name
                            ));
                        };
                        let resolved = self
                            .resolve_target_for_registration(
                                &app.id,
                                &dependencies,
                                &same_app_docs,
                                child_target,
                            )
                            .map_err(|reason| format!("field {}: {reason}", field.name))?;
                        if !resolved.is_child {
                            return Err(format!(
                                "field {}: child_doctype {child_target} must have is_child = true",
                                field.name
                            ));
                        }
                    }
                    _ => {
                        if field.child_doctype.is_some() {
                            return Err(format!(
                                "child_doctype is only allowed on table field: {}",
                                field.name
                            ));
                        }
                    }
                }

                match field.field_type {
                    FieldType::Decimal => {
                        if let Some(scale) = field.scale {
                            if scale > 18 {
                                return Err(format!(
                                    "decimal scale exceeds 18 on field: {}",
                                    field.name
                                ));
                            }
                        }
                    }
                    _ => {
                        if field.scale.is_some() {
                            return Err(format!(
                                "scale is only allowed on decimal field: {}",
                                field.name
                            ));
                        }
                    }
                }

                if let Some(default_val) = &field.default {
                    if field.field_type == FieldType::Table {
                        return Err(format!(
                            "table field cannot declare default: {}",
                            field.name
                        ));
                    }
                    if matches!(default_val, Value::Null) {
                        return Err(format!("null default on field: {}", field.name));
                    }
                    field.validate_value(default_val).map_err(|e| {
                        format!("invalid default on field {}: {}", field.name, e.message)
                    })?;
                }
            }

            if (doc.is_single && (doc.is_child || doc.is_submittable || doc.workflow.is_some() || doc.naming_series.is_some()))
                || (doc.is_child && (!doc.formulas.is_empty() || !doc.unique_together.is_empty()))
                || doc.formulas.len() > 32 || doc.unique_together.len() > 16 {
                return Err(format!("unsupported document options for {}", doc.name));
            }
            for field in &doc.fields {
                if let Some(mask) = &field.mask_preview {
                    if doc.is_child || field.field_type != FieldType::Text
                        || field.required || field.unique || field.default.is_some()
                        || doc.title_field.as_ref() == Some(&field.name)
                        || !(1..=4).contains(&mask.suffix) || mask.roles.is_empty() || mask.roles.len()>32
                        || mask.roles.iter().any(|r|r.is_empty() || r.len()>64 || r=="admin") {
                        return Err("mask previews require a non-title optional text field, roles and 1..4 trailing characters".into());
                    }
                }
            }
            if doc.business_rules.len() > 32 || (doc.is_child && doc.business_rules.iter().any(|rule| rule.action != crate::RuleAction::Reject)) {
                return Err("expected at most 32 rules, only reject is valid on a child DocType".into());
            }
            for rule in &doc.business_rules {
                if rule.when.is_empty() || rule.value.trim().is_empty() || rule.value.len() > 500
                    || rule.value.chars().any(char::is_control) {
                    return Err("rule needs a condition and non-empty value of at most 500 bytes".into());
                }
                crate::validate_conditions(&rule.when, &doc.fields)?;
                if rule.action == crate::RuleAction::NamingSeries {
                    if doc.is_single {return Err("single documents have no naming series".into());}
                    parse_naming_series(&rule.value)?;
                }
            }
            let mut groups = BTreeSet::new();
            for group in &doc.unique_together {
                let keys: BTreeSet<_> = group.iter().collect();
                if !(2..=8).contains(&group.len()) || keys.len() != group.len() || !groups.insert(keys)
                    || group.iter().any(|key| !fields.get(key.as_str()).is_some_and(|f|f.required && f.field_type.supports_unique())) {
                    return Err("composite keys need 2..8 distinct required indexable fields".into());
                }
            }
            let mut outputs = BTreeSet::new();
            for formula in &doc.formulas {
                // A computed input must have been assigned earlier in the same pass.
                // Reject forward references and cycles, even if a client supplied a value.
                let aggregate = matches!(formula.operator, crate::Arithmetic::Sum | crate::Arithmetic::SumProduct);
                if aggregate {
                    let table = fields.get(formula.left.as_str())
                        .filter(|field| field.field_type == FieldType::Table && field.required)
                        .and_then(|field| field.child_doctype.as_deref())
                        .ok_or("sum requires a mandatory table")?;
                    let child = self.resolve_target_for_registration(&app.id, &dependencies, &same_app_docs, table)?;
                    let keys: Vec<_> = formula.right.split(',').collect();
                    let count = if formula.operator == crate::Arithmetic::Sum { 1 } else { 2 };
                    if keys.len() != count || keys.iter().any(|key| !child.fields.iter().any(|field|
                        field.name == *key && field.required &&
                        matches!(field.field_type, FieldType::Integer | FieldType::Decimal))) {
                        return Err("sum needs required numeric child columns".into());
                    }
                }
                if outputs.contains(&formula.target) || !fields.get(formula.target.as_str()).is_some_and(|f|
                    f.field_type == FieldType::Decimal && f.read_only && f.default.is_none())
                    || !aggregate && [&formula.left,&formula.right].iter().any(|k| !outputs.contains(k) &&
                        (!fields.get(k.as_str()).is_some_and(|f|
                            f.required && matches!(f.field_type, FieldType::Integer | FieldType::Decimal))
                        || doc.formulas.iter().any(|other|other.target == **k))) {
                    return Err("formulas need required numeric inputs and a separate read-only decimal output".into());
                }
                outputs.insert(&formula.target);
            }
            if let Some(title_field) = &doc.title_field {
                match fields.get(title_field.as_str()) {
                    Some(f) if f.field_type != FieldType::Table => {}
                    _ => {
                        return Err(format!(
                            "DocType {} has invalid title_field: {title_field}",
                            doc.name
                        ));
                    }
                }
            }
        }

        self.apps.insert(app.id.clone(), app);
        Ok(())
    }

    /// Registers a batch of manifests in deterministic topological dependency order.
    /// No side effects on failure (duplicate IDs, missing dependencies, cycles, or schema errors).
    pub fn register_all(&mut self, manifests: Vec<AppManifest>) -> Result<(), String> {
        let mut by_id: BTreeMap<String, AppManifest> = BTreeMap::new();
        for manifest in manifests {
            if !identifier(&manifest.id) {
                return Err(format!("invalid application identity: {}", manifest.id));
            }
            if self.apps.contains_key(&manifest.id) || by_id.contains_key(&manifest.id) {
                return Err(format!("duplicate application: {}", manifest.id));
            }
            by_id.insert(manifest.id.clone(), manifest);
        }

        let mut resolved: BTreeSet<String> = self.apps.keys().cloned().collect();
        let mut ordered: Vec<AppManifest> = Vec::with_capacity(by_id.len());
        let mut remaining = by_id;

        while !remaining.is_empty() {
            let ready_ids: Vec<String> = remaining
                .iter()
                .filter(|(_, m)| m.dependencies.iter().all(|dep| resolved.contains(dep)))
                .map(|(id, _)| id.clone())
                .collect();

            if ready_ids.is_empty() {
                let stuck: Vec<String> = remaining.keys().cloned().collect();
                return Err(format!(
                    "missing or cyclic application dependencies involving: {}",
                    stuck.join(", ")
                ));
            }

            for id in ready_ids {
                if let Some(manifest) = remaining.remove(&id) {
                    resolved.insert(id);
                    ordered.push(manifest);
                }
            }
        }

        // Validate against a staged clone so partial batches never mutate `self`.
        let mut staged = Self {
            apps: self.apps.clone(),
        };
        for manifest in ordered {
            staged.register(manifest)?;
        }
        self.apps = staged.apps;
        Ok(())
    }

    /// Loads `<subdir>/app.json` manifests from `dir` in deterministic directory order.
    pub fn load_manifests_from_dir(dir: &Path) -> Result<Vec<AppManifest>, String> {
        if !dir.exists() {
            return Ok(Vec::new());
        }
        let entries = std::fs::read_dir(dir)
            .map_err(|e| format!("failed to read modules dir {}: {e}", dir.display()))?;
        let mut paths = Vec::new();
        for entry in entries {
            let entry = entry.map_err(|e| format!("dir entry error: {e}"))?;
            let path = entry.path();
            if path.is_dir() {
                let manifest_path = path.join("app.json");
                if manifest_path.is_file() {
                    paths.push(manifest_path);
                }
            }
        }
        paths.sort();

        let mut manifests = Vec::with_capacity(paths.len());
        for path in paths {
            let raw = std::fs::read_to_string(&path)
                .map_err(|e| format!("failed to read {}: {e}", path.display()))?;
            let manifest: AppManifest = serde_json::from_str(&raw)
                .map_err(|e| format!("invalid manifest JSON in {}: {e}", path.display()))?;
            manifests.push(manifest);
        }
        Ok(manifests)
    }

    fn resolve_target_for_registration<'a>(
        &'a self,
        current_app: &str,
        dependencies: &BTreeSet<&str>,
        same_app_docs: &BTreeMap<&str, &'a DocType>,
        target: &str,
    ) -> Result<&'a DocType, String> {
        if let Some((target_app, target_doc)) = target.split_once('.') {
            if !identifier(target_app) || !identifier(target_doc) {
                return Err(format!("invalid target DocType: {target}"));
            }
            if target_app == current_app {
                return same_app_docs
                    .get(target_doc)
                    .copied()
                    .ok_or_else(|| format!("unknown target DocType: {target}"));
            }
            if !dependencies.contains(target_app) {
                return Err(format!(
                    "target {target} references undeclared dependency {target_app}"
                ));
            }
            self.doctype_ref(target_app, target_doc)
                .ok_or_else(|| format!("unknown target DocType: {target}"))
        } else {
            if !identifier(target) {
                return Err(format!("invalid target DocType: {target}"));
            }
            same_app_docs
                .get(target)
                .copied()
                .ok_or_else(|| format!("unknown target DocType: {target}"))
        }
    }

    pub fn applications(&self) -> Vec<AppManifest> {
        self.apps.values().cloned().collect()
    }

    pub fn application(&self, id: &str) -> Option<&AppManifest> {
        self.apps.get(id)
    }

    pub fn doctypes(&self) -> Vec<RegisteredDocType> {
        self.apps
            .values()
            .flat_map(|app| {
                app.doctypes.iter().map(|metadata| RegisteredDocType {
                    app: app.id.clone(),
                    metadata: metadata.clone(),
                })
            })
            .collect()
    }

    /// Build an isolated registry and recheck the entire defining manifest.
    pub fn with_additional_fields(&self, app: &str, name: &str, fields: Vec<crate::Field>) -> Result<Self, String> {
        let mut registry = self.clone();
        let mut manifest = registry.apps.remove(app).ok_or("unknown application")?;
        let doc = manifest.doctypes.iter_mut().find(|d| d.name == name && !d.is_child)
            .ok_or("expected a standalone DocType")?;
        doc.fields.extend(fields);
        registry.register(manifest)?;
        Ok(registry)
    }

    pub fn doctype_ref(&self, app: &str, name: &str) -> Option<&DocType> {
        self.apps.get(app)?.doctypes.iter().find(|d| d.name == name)
    }

    pub fn doctype(&self, app: &str, name: &str) -> Option<RegisteredDocType> {
        self.doctype_ref(app, name)
            .map(|metadata| RegisteredDocType {
                app: app.into(),
                metadata: metadata.clone(),
            })
    }

    pub fn resolve_target_ref(&self, current_app: &str, target: &str) -> Option<&DocType> {
        if let Some((target_app, target_doc)) = target.split_once('.') {
            self.doctype_ref(target_app, target_doc)
        } else {
            self.doctype_ref(current_app, target)
        }
    }

    /// Overlays tenant-scoped dynamic custom DocTypes under the `custom` namespace,
    /// validating all metadata invariants and link targets against existing base applications.
    pub fn with_custom_doctypes(&self, custom_doctypes: Vec<DocType>) -> Result<Self, String> {
        if custom_doctypes.is_empty() {
            return Ok(self.clone());
        }
        let mut staged = self.clone();
        let dependencies: Vec<String> = staged
            .apps
            .keys()
            .filter(|id| id.as_str() != CUSTOM_APP_ID)
            .cloned()
            .collect();
        staged.register(AppManifest {
            id: CUSTOM_APP_ID.into(),
            label: "Custom DocTypes".into(),
            version: 1,
            description: Some("Tenant-scoped dynamic DocTypes created at runtime.".into()),
            dependencies,
            doctypes: custom_doctypes,
        })?;
        Ok(staged)
    }

    /// Registry-aware validation that validates both parent fields and nested child-table rows.
    pub fn validate_document(
        &self,
        app: &str,
        name: &str,
        value: &Value,
    ) -> Result<(), Vec<ValidationError>> {
        let Some(doc) = self.doctype_ref(app, name) else {
            return Err(vec![ValidationError {
                field: None,
                code: "doctype_not_found".into(),
                message: format!("unknown DocType: {app}.{name}"),
            }]);
        };
        doc.validate_with(value, &|target| self.resolve_target_ref(app, target))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn demo(id: &str) -> AppManifest {
        serde_json::from_value(json!({
            "id": id,
            "label": "Test",
            "version": 1,
            "dependencies": [],
            "doctypes": [{
                "name": "Task",
                "label": "Task",
                "version": 1,
                "fields": [{"name": "title", "label": "Title", "field_type": "text", "required": true}]
            }]
        }))
        .unwrap()
    }

    #[test]
    fn aggregate_columns_belong_to_a_required_child_table() {
        let mut manifest = demo("pay");
        manifest.doctypes = serde_json::from_value(json!([
            {"name":"Line","label":"Line","is_child":true,"version":1,"fields":[
                {"name":"price","label":"Price","field_type":"decimal","required":true},
                {"name":"count","label":"Count","field_type":"integer","required":true}]},
            {"name":"Bill","label":"Bill","version":1,"fields":[
                {"name":"lines","label":"Lines","field_type":"table","child_doctype":"Line","required":true},
                {"name":"total","label":"Total","field_type":"decimal","read_only":true}],
             "formulas":[{"operator":"sum_product","left":"lines","right":"price,count","target":"total"}]}
        ])).unwrap();
        AppRegistry::default().register(manifest.clone()).unwrap();
        for invalid in ["price", "price,price,count", "price,missing", "price,total"] {
            manifest.doctypes[1].formulas[0].right = invalid.into();
            assert!(AppRegistry::default().register(manifest.clone()).is_err());
        }
        manifest.doctypes[1].formulas[0].operator = crate::Arithmetic::Sum;
        manifest.doctypes[1].formulas[0].right = "price".into();
        AppRegistry::default().register(manifest.clone()).unwrap();
        manifest.doctypes[0].fields[0].required = false;
        assert!(AppRegistry::default().register(manifest).is_err());
    }

    #[test]
    fn formulas_read_only_prior_outputs() {
        let mut manifest = demo("pay");
        let doc = &mut manifest.doctypes[0];
        for name in ["units", "rate", "gross", "net"] {
            let computed = matches!(name, "gross" | "net");
            doc.fields.push(serde_json::from_value(json!({
                "name":name,"label":name,"field_type":"decimal","required":!computed,"read_only":computed
            })).unwrap());
        }
        doc.formulas = serde_json::from_value(json!([
            {"target":"gross","left":"units","operator":"multiply","right":"rate"},
            {"target":"net","left":"gross","operator":"subtract","right":"rate"}
        ])).unwrap();
        AppRegistry::default().register(manifest.clone()).unwrap();
        manifest.doctypes[0].formulas.reverse();
        assert!(AppRegistry::default().register(manifest.clone()).is_err());
        manifest.doctypes[0].formulas[0].left = "net".into();
        assert!(AppRegistry::default().register(manifest).is_err());
    }

    #[test]
    fn namespaced_documents_and_dependencies() {
        let mut registry = AppRegistry::default();
        let mut dependent = demo("second");
        dependent.dependencies.push("first".into());
        assert!(registry.register(dependent.clone()).is_err());
        assert!(registry.applications().is_empty());
        registry.register(demo("first")).unwrap();
        registry.register(dependent).unwrap();
        assert_eq!(registry.doctypes().len(), 2);
        assert_eq!(registry.doctype("first", "Task").unwrap().app, "first");
        assert_eq!(registry.doctype("second", "Task").unwrap().app, "second");
        assert!(registry.doctype("missing", "Task").is_none());
    }

    #[test]
    fn reject_duplicate_apps_documents_fields() {
        let mut registry = AppRegistry::default();
        registry.register(demo("first")).unwrap();
        assert!(registry.register(demo("first")).is_err());
        let mut duplicate = demo("second");
        duplicate.doctypes.push(duplicate.doctypes[0].clone());
        assert!(registry.register(duplicate).is_err());
        let mut duplicate = demo("third");
        let field = duplicate.doctypes[0].fields[0].clone();
        duplicate.doctypes[0].fields.push(field);
        assert!(registry.register(duplicate).is_err());
        assert_eq!(registry.applications().len(), 1);
    }

    #[test]
    fn reject_invalid_identifiers_and_versions() {
        let mut registry = AppRegistry::default();
        assert!(registry.register(demo("bad/path")).is_err());
        let mut bad = demo("bad");
        bad.doctypes[0].version = 0;
        assert!(registry.register(bad).is_err());
    }

    #[test]
    fn validate_child_tables_unique_and_naming_series() {
        let mut registry = AppRegistry::default();
        let manifest: AppManifest = serde_json::from_value(json!({
            "id": "fin",
            "label": "Finance",
            "version": 1,
            "doctypes": [
                {
                    "name": "ClaimLine",
                    "label": "Line",
                    "version": 1,
                    "is_child": true,
                    "fields": [
                        {"name": "item", "label": "Item", "field_type": "text", "required": true},
                        {"name": "amount", "label": "Amount", "field_type": "decimal", "required": true, "scale": 0}
                    ]
                },
                {
                    "name": "Claim",
                    "label": "Claim",
                    "version": 1,
                    "is_submittable": true,
                    "naming_series": "CLM-.YYYY.-.####",
                    "title_field": "ref_code",
                    "fields": [
                        {"name": "ref_code", "label": "Ref", "field_type": "text", "required": true, "unique": true},
                        {"name": "lines", "label": "Lines", "field_type": "table", "required": true, "child_doctype": "ClaimLine"}
                    ]
                }
            ]
        }))
        .unwrap();
        registry.register(manifest).unwrap();

        // Valid parent with child rows
        assert!(registry
            .validate_document(
                "fin",
                "Claim",
                &json!({
                    "ref_code": "R-1",
                    "lines": [{"item": "Flight", "amount": "1500000"}]
                })
            )
            .is_ok());

        // Invalid child row reports indexed path
        let errs = registry
            .validate_document(
                "fin",
                "Claim",
                &json!({
                    "ref_code": "R-1",
                    "lines": [
                        {"item": "Flight", "amount": "1500000"},
                        {"item": " ", "amount": 99}
                    ]
                }),
            )
            .unwrap_err();
        assert_eq!(errs.len(), 2);
        assert!(errs
            .iter()
            .any(|e| e.field.as_deref() == Some("lines[1].item") && e.code == "required"));
        assert!(errs
            .iter()
            .any(|e| e.field.as_deref() == Some("lines[1].amount") && e.code == "invalid_type"));

        // Reject table pointing to non-child DocType
        let bad_table: AppManifest = serde_json::from_value(json!({
            "id": "bad",
            "label": "Bad",
            "version": 1,
            "doctypes": [
                {"name": "Normal", "label": "Normal", "version": 1, "fields": [{"name": "a", "label": "A", "field_type": "text"}]},
                {"name": "Parent", "label": "Parent", "version": 1, "fields": [{"name": "rows", "label": "Rows", "field_type": "table", "child_doctype": "Normal"}]}
            ]
        }))
        .unwrap();
        assert!(registry.register(bad_table).is_err());
    }

    #[test]
    fn register_all_orders_dependencies_and_rejects_cycles_atomically() {
        let mut registry = AppRegistry::default();
        let a = demo("app_a");
        let mut b = demo("app_b");
        b.dependencies.push("app_a".into());
        let mut c = demo("app_c");
        c.dependencies.push("app_b".into());

        // Pass in reverse order; register_all resolves A -> B -> C
        registry.register_all(vec![c, b, a]).unwrap();
        assert_eq!(registry.applications().len(), 3);

        // Cyclic batch leaves existing registry untouched
        let mut x = demo("cyc_x");
        x.dependencies.push("cyc_y".into());
        let mut y = demo("cyc_y");
        y.dependencies.push("cyc_x".into());
        assert!(registry.register_all(vec![x, y]).is_err());
        assert_eq!(registry.applications().len(), 3);
    }

    #[test]
    fn custom_doctypes_overlay_validates_and_links_to_base_apps() {
        let mut base = AppRegistry::default();
        base.register(demo("base_app")).unwrap();

        let custom_doc: DocType = serde_json::from_value(json!({
            "name": "SupportTicket",
            "label": "Support Ticket",
            "version": 1,
            "is_submittable": true,
            "naming_series": "TKT-.YYYY.-.####",
            "title_field": "subject",
            "fields": [
                {"name": "subject", "label": "Subject", "field_type": "text", "required": true, "in_list_view": true},
                {"name": "task", "label": "Related Task", "field_type": "link", "required": false, "target_doctype": "base_app.Task"}
            ]
        }))
        .unwrap();

        let overlaid = base.with_custom_doctypes(vec![custom_doc]).unwrap();
        assert!(overlaid.doctype(CUSTOM_APP_ID, "SupportTicket").is_some());
        assert!(base.doctype(CUSTOM_APP_ID, "SupportTicket").is_none());
        assert!(overlaid
            .validate_document(
                CUSTOM_APP_ID,
                "SupportTicket",
                &json!({"subject": "Login issue"})
            )
            .is_ok());

        let broken_link: DocType = serde_json::from_value(json!({
            "name": "Broken",
            "label": "Broken",
            "version": 1,
            "fields": [
                {"name": "bad", "label": "Bad", "field_type": "link", "target_doctype": "base_app.Missing"}
            ]
        }))
        .unwrap();
        assert!(base.with_custom_doctypes(vec![broken_link]).is_err());
    }
}
