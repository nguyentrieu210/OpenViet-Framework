use super::DocumentService;
use crate::auth::Principal;
use crate::authz::Action;
use crate::error::{EngineError, Result};
use crate::model::SchemaVersionEntry;
use ovf_core::{
    dry_run_frappe_import, DocType, FrappeDocTypeInput, FrappeImportReport, RegisteredDocType,
    CUSTOM_APP_ID,
};
use serde_json::Value;
use std::collections::BTreeMap;

/// P0-06: Fill missing fields with their schema default so legacy documents remain readable/editable
/// after non-breaking schema evolutions.
pub(super) fn apply_schema_defaults(doc: &DocType, data: &mut Value) {
    let Some(obj) = data.as_object_mut() else {
        return;
    };
    for field in &doc.fields {
        if let Some(ref default_val) = field.default {
            if !obj.contains_key(&field.name) {
                obj.insert(field.name.clone(), default_val.clone());
            }
        }
    }
}

/// P0-06: Prevent breaking schema mutations when documents already exist for a custom DocType.
pub(super) fn enforce_schema_compatibility(old: &DocType, new: &DocType) -> Result<()> {
    let old_map: BTreeMap<&str, &ovf_core::Field> =
        old.fields.iter().map(|f| (f.name.as_str(), f)).collect();
    let new_map: BTreeMap<&str, &ovf_core::Field> =
        new.fields.iter().map(|f| (f.name.as_str(), f)).collect();

    for (&name, &old_f) in &old_map {
        let Some(&new_f) = new_map.get(name) else {
            return Err(EngineError::Conflict(format!(
                "cannot remove field '{name}' while documents exist"
            )));
        };
        if new_f.field_type != old_f.field_type {
            return Err(EngineError::Conflict(format!(
                "cannot change field_type of '{name}' while documents exist"
            )));
        }
        if !old_f.required && new_f.required && new_f.default.is_none() {
            return Err(EngineError::Conflict(format!(
                "making field '{name}' required requires a default value while documents exist"
            )));
        }
    }
    for (&name, &new_f) in &new_map {
        if !old_map.contains_key(name) && new_f.required && new_f.default.is_none() {
            return Err(EngineError::Conflict(format!(
                "adding required field '{name}' requires a default value while documents exist"
            )));
        }
    }
    Ok(())
}

impl DocumentService {
    pub async fn list_custom_doctypes(&self, actor: &Principal) -> Result<Vec<RegisteredDocType>> {
        self.authorizer.authorize(
            actor,
            actor.tenant_id(),
            CUSTOM_APP_ID,
            "_schema",
            None,
            Action::List,
        )?;
        let docs = self.store.list_custom_doctypes(actor.tenant_id()).await?;
        Ok(docs
            .into_iter()
            .map(|metadata| RegisteredDocType {
                app: CUSTOM_APP_ID.into(),
                metadata,
            })
            .collect())
    }

    pub async fn create_custom_doctype(
        &self,
        actor: &Principal,
        doc: DocType,
    ) -> Result<RegisteredDocType> {
        self.authorizer.authorize(
            actor,
            actor.tenant_id(),
            CUSTOM_APP_ID,
            &doc.name,
            None,
            Action::ManageSchema,
        )?;
        let mut existing = self.store.list_custom_doctypes(actor.tenant_id()).await?;
        if existing.iter().any(|d| d.name == doc.name) {
            return Err(EngineError::Conflict(format!(
                "custom DocType '{}' already exists",
                doc.name
            )));
        }
        existing.push(doc.clone());
        self.registry
            .with_custom_doctypes(existing)
            .map_err(EngineError::BadRequest)?;
        let saved = self
            .store
            .create_custom_doctype(actor.tenant_id(), doc, actor.user_id())
            .await?;
        Ok(RegisteredDocType {
            app: CUSTOM_APP_ID.into(),
            metadata: saved,
        })
    }

    pub async fn update_custom_doctype(
        &self,
        actor: &Principal,
        name: &str,
        doc: DocType,
        change_note: Option<String>,
    ) -> Result<RegisteredDocType> {
        self.authorizer.authorize(
            actor,
            actor.tenant_id(),
            CUSTOM_APP_ID,
            name,
            None,
            Action::ManageSchema,
        )?;
        if doc.name != name {
            return Err(EngineError::BadRequest(format!(
                "custom DocType name '{}' cannot be renamed to '{}'",
                name, doc.name
            )));
        }
        let existing = self.store.list_custom_doctypes(actor.tenant_id()).await?;
        let Some(old_doc) = existing.iter().find(|d| d.name == name).cloned() else {
            return Err(EngineError::NotFound);
        };
        if self
            .store
            .has_documents(actor.tenant_id(), CUSTOM_APP_ID, name)
            .await?
        {
            enforce_schema_compatibility(&old_doc, &doc)?;
        }
        let staged: Vec<DocType> = existing
            .into_iter()
            .map(|d| if d.name == name { doc.clone() } else { d })
            .collect();
        self.registry
            .with_custom_doctypes(staged)
            .map_err(EngineError::BadRequest)?;
        let note = change_note
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty());
        if let Some(ref n) = note {
            if n.chars().count() > 500 {
                return Err(EngineError::BadRequest(
                    "change_note must be at most 500 characters".into(),
                ));
            }
        }
        let saved = self
            .store
            .update_custom_doctype(actor.tenant_id(), doc, actor.user_id(), note.as_deref())
            .await?;
        Ok(RegisteredDocType {
            app: CUSTOM_APP_ID.into(),
            metadata: saved,
        })
    }

    pub async fn delete_custom_doctype(&self, actor: &Principal, name: &str) -> Result<()> {
        self.authorizer.authorize(
            actor,
            actor.tenant_id(),
            CUSTOM_APP_ID,
            name,
            None,
            Action::ManageSchema,
        )?;
        self.store
            .delete_custom_doctype(actor.tenant_id(), name)
            .await
    }

    pub async fn list_custom_doctype_history(
        &self,
        actor: &Principal,
        name: &str,
    ) -> Result<Vec<SchemaVersionEntry>> {
        self.authorizer.authorize(
            actor,
            actor.tenant_id(),
            CUSTOM_APP_ID,
            name,
            None,
            Action::List,
        )?;
        self.store
            .list_custom_doctype_history(actor.tenant_id(), name)
            .await
    }

    pub async fn import_frappe_doctype(
        &self,
        actor: &Principal,
        input: &FrappeDocTypeInput,
        apply: bool,
    ) -> Result<FrappeImportReport> {
        let action = if apply {
            Action::ManageSchema
        } else {
            Action::List
        };
        self.authorizer.authorize(
            actor,
            actor.tenant_id(),
            CUSTOM_APP_ID,
            "_schema",
            None,
            action,
        )?;
        let existing = self.store.list_custom_doctypes(actor.tenant_id()).await?;
        let report = dry_run_frappe_import(&self.registry, &existing, input);
        if apply && report.dry_run_valid {
            self.store
                .create_custom_doctype(actor.tenant_id(), report.doctype.clone(), actor.user_id())
                .await?;
        }
        Ok(report)
    }

    pub async fn validate_document_for_actor(
        &self,
        actor: &Principal,
        app: &str,
        doctype: &str,
        data: &Value,
    ) -> Result<RegisteredDocType> {
        let (custom_reg, registered) = self
            .resolve_standalone_doctype(actor.tenant_id(), app, doctype)
            .await?;
        self.active_registry(&custom_reg)
            .validate_document(&registered.app, &registered.metadata.name, data)
            .map_err(EngineError::Validation)?;
        Ok(registered)
    }
}
