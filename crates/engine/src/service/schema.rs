use super::DocumentService;
use crate::auth::Principal;
use crate::authz::Action;
use crate::error::{EngineError, Result};
use crate::model::{OperationPermissions, SchemaVersionEntry, UpsertPermissionInput};
use ovf_core::{
    dry_run_frappe_import, DocType, FrappeDocTypeInput, FrappeImportReport, RegisteredDocType,
    CUSTOM_APP_ID,
};
use serde_json::Value;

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

/// Submission stores filled defaults without reserving unique values. Only a draft save can
/// check those, so a default that takes part in a unique rule must be saved first.
pub(super) fn reject_unsaved_unique_defaults(doc: &DocType, stored: &Value) -> Result<()> {
    let unsaved = doc.fields.iter().find(|field| {
        field.default.is_some()
            && stored.get(&field.name).is_none()
            && (field.unique || doc.unique_together.iter().flatten().any(|key| *key == field.name))
    });
    match unsaved {
        Some(field) => Err(EngineError::Conflict(format!(
            "Trường '{}' vừa có giá trị mặc định cần kiểm tra trùng. Hãy lưu lại bản nháp trước khi nộp.",
            field.label
        ))),
        None => Ok(()),
    }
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
        let saved = self
            .store
            .create_custom_doctype(actor.tenant_id(), doc, actor.user_id(), &self.registry)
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
        let expected_version = doc.version;
        self.update_custom_doctype_at(actor, name, doc, expected_version, change_note).await
    }

    pub async fn update_custom_doctype_at(
        &self,
        actor: &Principal,
        name: &str,
        doc: DocType,
        expected_version: u32,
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
        if expected_version == 0 {
            return Err(EngineError::BadRequest("expected_version must be positive".into()));
        }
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
            .update_custom_doctype(
                actor.tenant_id(),
                doc,
                expected_version,
                actor.user_id(),
                note.as_deref(),
                &self.registry,
            )
            .await?;
        Ok(RegisteredDocType {
            app: CUSTOM_APP_ID.into(),
            metadata: saved,
        })
    }

    pub async fn delete_custom_doctype(
        &self,
        actor: &Principal,
        name: &str,
        expected_version: u32,
    ) -> Result<()> {
        self.authorizer.authorize(
            actor,
            actor.tenant_id(),
            CUSTOM_APP_ID,
            name,
            None,
            Action::ManageSchema,
        )?;
        if expected_version == 0 {
            return Err(EngineError::BadRequest("expected_version must be positive".into()));
        }
        self.store
            .delete_custom_doctype(actor.tenant_id(), name, expected_version)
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
        let mut report = dry_run_frappe_import(&self.registry, &existing, input);
        let mut revisions = Vec::new();
        for rule in &report.permission_plan {
            let Some(required) = &rule.required_capability else { continue };
            let role = self.store.platform_record(actor.tenant_id(), "role", &rule.role).await?;
            if let Some(row) = role {
                let profile: crate::platform::RoleProfile = serde_json::from_value(row.payload)
                    .map_err(|_| EngineError::Internal("invalid role profile".into()))?;
                if profile.enabled && profile.name == rule.role && profile.capability_roles.as_slice() == std::slice::from_ref(required) {
                    revisions.push((rule.role.clone(),row.revision));
                    continue;
                }
            }
            report.conflicts.push(format!("role '{}' must be enabled with only the '{}' capability in this tenant", rule.role, required));
            report.dry_run_valid = false;
        }
        if apply && report.dry_run_valid {
            if !report.permission_plan.is_empty() {
                self.authorizer.authorize(
                    actor, actor.tenant_id(), "_system", "permissions", None, Action::ManageSchema,
                )?;
            }
            let rules = report.permission_plan.iter().map(|rule| UpsertPermissionInput {
                app: CUSTOM_APP_ID.into(),
                doctype: report.doctype.name.clone(),
                role: rule.role.clone(),
                allow_read: rule.allow_read,
                allow_create: rule.allow_create,
                allow_update: rule.allow_update,
                allow_submit: rule.allow_submit,
                allow_cancel: rule.allow_cancel,
                owner_only: rule.owner_only,
                hidden_fields: rule.hidden_fields.clone(),
                readonly_fields: rule.readonly_fields.clone(),
                operation_permissions: Some(OperationPermissions {
                    import: Some(rule.import),
                    export: Some(rule.export),
                    print: Some(rule.print),
                    report: Some(rule.report),
                    copy: Some(false),
                    amend: Some(false),
                    share: Some(false),
                }),
            }).collect();
            self.store
                .create_custom_doctype_with_rules(
                    actor.tenant_id(), report.doctype.clone(), actor.user_id(), &self.registry, rules, revisions,
                )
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
        let mut data = data.clone();
        apply_schema_defaults(&registered.metadata, &mut data);
        super::documents::calculate(&registered.metadata, &mut data)?;
        self.active_registry(&custom_reg)
            .validate_document(&registered.app, &registered.metadata.name, &data)
            .map_err(EngineError::Validation)?;
        Ok(registered)
    }
}
