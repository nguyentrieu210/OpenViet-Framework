use super::permissions::{
    actor_matching_rules, enforce_action_and_field_write_rules, enforce_readonly_fields,
    hidden_fields_for_actor, mask_record_fields, mask_value_fields,
};
use super::schema::apply_schema_defaults;
use super::DocumentService;
use crate::auth::Principal;
use crate::authz::Action;
use crate::error::{EngineError, Result};
use crate::model::{AuditEntry, DocumentRecord, LinkOption, ListQuery, ListResult};
use crate::store::{CreateDocumentParams, TransitionDocumentParams, UpdateDocumentParams};
use ovf_core::{AppRegistry, DocType, DocumentState, FieldType, ValidationError};
use serde_json::Value;
use uuid::Uuid;

fn extract_unique_values(doc: &DocType, data: &Value) -> Vec<(String, String)> {
    let Some(obj) = data.as_object() else {
        return Vec::new();
    };
    let mut pairs = Vec::new();
    for field in &doc.fields {
        if !field.unique {
            continue;
        }
        let Some(val) = obj.get(&field.name) else {
            continue;
        };
        let normalized = match val {
            Value::Null => continue,
            Value::String(s) => s.trim().to_string(),
            Value::Number(n) => n.to_string(),
            _ => continue,
        };
        if !normalized.is_empty() {
            pairs.push((field.name.clone(), normalized));
        }
    }
    pairs
}

fn value_as_display(val: Option<&Value>) -> Option<String> {
    match val? {
        Value::Null => None,
        Value::String(s) if !s.trim().is_empty() => Some(s.trim().to_string()),
        Value::Number(n) => Some(n.to_string()),
        _ => None,
    }
}

fn to_link_option(doc: &DocType, record: DocumentRecord) -> LinkOption {
    let first_unique = doc
        .fields
        .iter()
        .find(|f| f.unique)
        .and_then(|f| value_as_display(record.data.get(&f.name)));
    let value = record
        .doc_no
        .clone()
        .or(first_unique)
        .unwrap_or_else(|| record.id.to_string());

    let title = doc
        .title_field
        .as_deref()
        .and_then(|tf| value_as_display(record.data.get(tf)));
    let label = match title {
        Some(t) if t != value => format!("{value} — {t}"),
        _ => value.clone(),
    };

    LinkOption {
        id: record.id,
        value,
        label,
        status: record.status,
    }
}

impl DocumentService {
    /// P1-02: Verify that every non-empty `FieldType::Link` reference (top-level and child table
    /// rows) points to an existing, non-cancelled record inside the actor's tenant.
    async fn verify_link_references(
        &self,
        tenant_id: Uuid,
        registry: &AppRegistry,
        app: &str,
        doc: &DocType,
        data: &Value,
    ) -> Result<()> {
        let Some(obj) = data.as_object() else {
            return Ok(());
        };
        let mut errors = Vec::new();
        for field in &doc.fields {
            match field.field_type {
                FieldType::Link => {
                    let Some(target) = field.target_doctype.as_deref() else {
                        continue;
                    };
                    let Some(val) = obj
                        .get(&field.name)
                        .and_then(Value::as_str)
                        .map(str::trim)
                        .filter(|s| !s.is_empty())
                    else {
                        continue;
                    };
                    let (target_app, target_dt) = target.split_once('.').unwrap_or((app, target));
                    if !self
                        .store
                        .link_target_exists(tenant_id, target_app, target_dt, val)
                        .await?
                    {
                        errors.push(ValidationError {
                            field: Some(field.name.clone()),
                            code: "broken_link".into(),
                            message: format!(
                                "referenced {target_app}.{target_dt} '{val}' does not exist or is cancelled"
                            ),
                        });
                    }
                }
                FieldType::Table => {
                    let Some(child_ref) = field.child_doctype.as_deref() else {
                        continue;
                    };
                    let (child_app, child_name) =
                        child_ref.split_once('.').unwrap_or((app, child_ref));
                    let Some(child_reg) = registry.doctype(child_app, child_name) else {
                        continue;
                    };
                    let Some(rows) = obj.get(&field.name).and_then(Value::as_array) else {
                        continue;
                    };
                    for (idx, row) in rows.iter().enumerate() {
                        let Some(row_obj) = row.as_object() else {
                            continue;
                        };
                        for col in &child_reg.metadata.fields {
                            if col.field_type != FieldType::Link {
                                continue;
                            }
                            let Some(target) = col.target_doctype.as_deref() else {
                                continue;
                            };
                            let Some(val) = row_obj
                                .get(&col.name)
                                .and_then(Value::as_str)
                                .map(str::trim)
                                .filter(|s| !s.is_empty())
                            else {
                                continue;
                            };
                            let (target_app, target_dt) =
                                target.split_once('.').unwrap_or((child_app, target));
                            if !self
                                .store
                                .link_target_exists(tenant_id, target_app, target_dt, val)
                                .await?
                            {
                                errors.push(ValidationError {
                                    field: Some(format!("{}[{idx}].{}", field.name, col.name)),
                                    code: "broken_link".into(),
                                    message: format!(
                                        "referenced {target_app}.{target_dt} '{val}' does not exist or is cancelled"
                                    ),
                                });
                            }
                        }
                    }
                }
                _ => {}
            }
        }
        if !errors.is_empty() {
            return Err(EngineError::Validation(errors));
        }
        Ok(())
    }

    pub async fn list(
        &self,
        actor: &Principal,
        app: &str,
        doctype: &str,
        query: ListQuery,
    ) -> Result<ListResult> {
        let (_custom_reg, registered) = self
            .resolve_standalone_doctype(actor.tenant_id(), app, doctype)
            .await?;
        self.authorizer.authorize(
            actor,
            actor.tenant_id(),
            &registered.app,
            &registered.metadata.name,
            None,
            Action::List,
        )?;
        let perm_rules = self
            .store
            .list_permissions_for_doctype(
                actor.tenant_id(),
                &registered.app,
                &registered.metadata.name,
            )
            .await?;
        let hidden = hidden_fields_for_actor(actor, &perm_rules)?;
        let mut result = self
            .store
            .list(
                actor.tenant_id(),
                &registered.app,
                &registered.metadata.name,
                query,
            )
            .await?;
        for item in &mut result.items {
            apply_schema_defaults(&registered.metadata, &mut item.data);
            mask_record_fields(item, &hidden);
        }
        Ok(result)
    }

    pub async fn lookup(
        &self,
        actor: &Principal,
        app: &str,
        doctype: &str,
        query_text: Option<&str>,
        limit: Option<u32>,
    ) -> Result<Vec<LinkOption>> {
        let (_custom_reg, registered) = self
            .resolve_standalone_doctype(actor.tenant_id(), app, doctype)
            .await?;
        self.authorizer.authorize(
            actor,
            actor.tenant_id(),
            &registered.app,
            &registered.metadata.name,
            None,
            Action::List,
        )?;
        let perm_rules = self
            .store
            .list_permissions_for_doctype(
                actor.tenant_id(),
                &registered.app,
                &registered.metadata.name,
            )
            .await?;
        let hidden = hidden_fields_for_actor(actor, &perm_rules)?;
        let bounded = limit.unwrap_or(20).clamp(1, 20);
        let rows = self
            .store
            .search(
                actor.tenant_id(),
                &registered.app,
                &registered.metadata.name,
                query_text,
                bounded,
            )
            .await?;
        Ok(rows
            .into_iter()
            .map(|mut r| {
                apply_schema_defaults(&registered.metadata, &mut r.data);
                mask_record_fields(&mut r, &hidden);
                to_link_option(&registered.metadata, r)
            })
            .collect())
    }

    pub async fn read(
        &self,
        actor: &Principal,
        app: &str,
        doctype: &str,
        id: Uuid,
    ) -> Result<DocumentRecord> {
        let (_custom_reg, registered) = self
            .resolve_standalone_doctype(actor.tenant_id(), app, doctype)
            .await?;
        self.authorizer.authorize(
            actor,
            actor.tenant_id(),
            &registered.app,
            &registered.metadata.name,
            Some(id),
            Action::Read,
        )?;
        let perm_rules = self
            .store
            .list_permissions_for_doctype(
                actor.tenant_id(),
                &registered.app,
                &registered.metadata.name,
            )
            .await?;
        let hidden = hidden_fields_for_actor(actor, &perm_rules)?;
        let mut record = self
            .store
            .read(
                actor.tenant_id(),
                &registered.app,
                &registered.metadata.name,
                id,
            )
            .await?;
        self.authorizer.authorize(
            actor,
            record.tenant_id,
            &registered.app,
            &registered.metadata.name,
            Some(record.id),
            Action::Read,
        )?;
        apply_schema_defaults(&registered.metadata, &mut record.data);
        mask_record_fields(&mut record, &hidden);
        Ok(record)
    }

    pub async fn create(
        &self,
        actor: &Principal,
        app: &str,
        doctype: &str,
        mut data: Value,
        idempotency_key: Option<String>,
    ) -> Result<DocumentRecord> {
        let (custom_reg, registered) = self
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
        let perm_rules = self
            .store
            .list_permissions_for_doctype(
                actor.tenant_id(),
                &registered.app,
                &registered.metadata.name,
            )
            .await?;
        apply_schema_defaults(&registered.metadata, &mut data);
        enforce_action_and_field_write_rules(actor, &perm_rules, Action::Create, None, Some(&data))?;
        enforce_readonly_fields(actor, &registered.metadata, None, &data)?;
        if let Some(ref key) = idempotency_key {
            let trimmed = key.trim();
            if trimmed.is_empty() || trimmed.chars().count() > 200 {
                return Err(EngineError::BadRequest(
                    "Idempotency-Key must be 1..=200 non-blank characters".into(),
                ));
            }
        }
        self.active_registry(&custom_reg)
            .validate_document(&registered.app, &registered.metadata.name, &data)
            .map_err(EngineError::Validation)?;
        self.verify_link_references(
            actor.tenant_id(),
            self.active_registry(&custom_reg),
            &registered.app,
            &registered.metadata,
            &data,
        )
        .await?;

        let unique_values = extract_unique_values(&registered.metadata, &data);
        let initial_workflow_state = registered
            .metadata
            .workflow
            .as_ref()
            .and_then(|wf| wf.initial_state().map(|s| s.name.clone()));

        let rec = self
            .store
            .create(CreateDocumentParams {
                tenant_id: actor.tenant_id(),
                app: registered.app,
                doctype: registered.metadata.name,
                doctype_version: registered.metadata.version,
                naming_series: registered.metadata.naming_series,
                initial_workflow_state,
                unique_values,
                data,
                actor_id: actor.user_id().to_string(),
                idempotency_key: idempotency_key.map(|k| k.trim().to_string()),
            })
            .await?;
        self.emit_event(&rec, "document.created", actor.user_id()).await;
        Ok(rec)
    }

    pub async fn update(
        &self,
        actor: &Principal,
        app: &str,
        doctype: &str,
        id: Uuid,
        expected_version: i64,
        mut data: Value,
    ) -> Result<DocumentRecord> {
        let (custom_reg, registered) = self
            .resolve_standalone_doctype(actor.tenant_id(), app, doctype)
            .await?;
        self.authorizer.authorize(
            actor,
            actor.tenant_id(),
            &registered.app,
            &registered.metadata.name,
            Some(id),
            Action::Update,
        )?;
        let perm_rules = self
            .store
            .list_permissions_for_doctype(
                actor.tenant_id(),
                &registered.app,
                &registered.metadata.name,
            )
            .await?;
        apply_schema_defaults(&registered.metadata, &mut data);
        let has_perm_rules = !actor_matching_rules(actor, &perm_rules).is_empty();
        let has_readonly_meta = !actor.role_names().contains(&"admin")
            && registered.metadata.fields.iter().any(|f| f.read_only);
        if has_perm_rules || has_readonly_meta {
            let mut existing = self
                .store
                .read(
                    actor.tenant_id(),
                    &registered.app,
                    &registered.metadata.name,
                    id,
                )
                .await?;
            apply_schema_defaults(&registered.metadata, &mut existing.data);
            if has_perm_rules {
                enforce_action_and_field_write_rules(
                    actor,
                    &perm_rules,
                    Action::Update,
                    Some(&existing.data),
                    Some(&data),
                )?;
            }
            if has_readonly_meta {
                enforce_readonly_fields(actor, &registered.metadata, Some(&existing.data), &data)?;
            }
        }
        if expected_version <= 0 {
            return Err(EngineError::BadRequest(
                "expected_version must be positive".into(),
            ));
        }
        self.active_registry(&custom_reg)
            .validate_document(&registered.app, &registered.metadata.name, &data)
            .map_err(EngineError::Validation)?;
        self.verify_link_references(
            actor.tenant_id(),
            self.active_registry(&custom_reg),
            &registered.app,
            &registered.metadata,
            &data,
        )
        .await?;

        let unique_values = extract_unique_values(&registered.metadata, &data);
        let required_workflow_state = registered
            .metadata
            .workflow
            .as_ref()
            .and_then(|wf| wf.initial_state().map(|s| s.name.clone()));

        let rec = self
            .store
            .update(UpdateDocumentParams {
                tenant_id: actor.tenant_id(),
                app: registered.app,
                doctype: registered.metadata.name,
                id,
                doctype_version: registered.metadata.version,
                expected_version,
                required_workflow_state,
                unique_values,
                data,
                actor_id: actor.user_id().to_string(),
            })
            .await?;
        self.emit_event(&rec, "document.updated", actor.user_id()).await;
        Ok(rec)
    }

    pub async fn submit(
        &self,
        actor: &Principal,
        app: &str,
        doctype: &str,
        id: Uuid,
        expected_version: i64,
    ) -> Result<DocumentRecord> {
        let (custom_reg, registered) = self
            .resolve_standalone_doctype(actor.tenant_id(), app, doctype)
            .await?;
        if !registered.metadata.is_submittable {
            return Err(EngineError::Conflict(format!(
                "{}.{} is not submittable",
                registered.app, registered.metadata.name
            )));
        }
        self.authorizer.authorize(
            actor,
            actor.tenant_id(),
            &registered.app,
            &registered.metadata.name,
            Some(id),
            Action::Submit,
        )?;
        let perm_rules = self
            .store
            .list_permissions_for_doctype(
                actor.tenant_id(),
                &registered.app,
                &registered.metadata.name,
            )
            .await?;
        enforce_action_and_field_write_rules(actor, &perm_rules, Action::Submit, None, None)?;
        if expected_version <= 0 {
            return Err(EngineError::BadRequest(
                "expected_version must be positive".into(),
            ));
        }
        let mut existing = self
            .store
            .read(
                actor.tenant_id(),
                &registered.app,
                &registered.metadata.name,
                id,
            )
            .await?;
        apply_schema_defaults(&registered.metadata, &mut existing.data);
        self.active_registry(&custom_reg)
            .validate_document(&registered.app, &registered.metadata.name, &existing.data)
            .map_err(EngineError::Validation)?;

        let rec = self
            .store
            .transition(TransitionDocumentParams {
                tenant_id: actor.tenant_id(),
                app: registered.app,
                doctype: registered.metadata.name,
                id,
                expected_version,
                target_state: DocumentState::Submitted,
                actor_id: actor.user_id().to_string(),
            })
            .await?;
        self.emit_event(&rec, "document.submitted", actor.user_id()).await;
        Ok(rec)
    }

    pub async fn cancel(
        &self,
        actor: &Principal,
        app: &str,
        doctype: &str,
        id: Uuid,
        expected_version: i64,
    ) -> Result<DocumentRecord> {
        let (_custom_reg, registered) = self
            .resolve_standalone_doctype(actor.tenant_id(), app, doctype)
            .await?;
        if !registered.metadata.is_submittable {
            return Err(EngineError::Conflict(format!(
                "{}.{} is not submittable",
                registered.app, registered.metadata.name
            )));
        }
        self.authorizer.authorize(
            actor,
            actor.tenant_id(),
            &registered.app,
            &registered.metadata.name,
            Some(id),
            Action::Cancel,
        )?;
        let perm_rules = self
            .store
            .list_permissions_for_doctype(
                actor.tenant_id(),
                &registered.app,
                &registered.metadata.name,
            )
            .await?;
        enforce_action_and_field_write_rules(actor, &perm_rules, Action::Cancel, None, None)?;
        if expected_version <= 0 {
            return Err(EngineError::BadRequest(
                "expected_version must be positive".into(),
            ));
        }

        let rec = self
            .store
            .transition(TransitionDocumentParams {
                tenant_id: actor.tenant_id(),
                app: registered.app,
                doctype: registered.metadata.name,
                id,
                expected_version,
                target_state: DocumentState::Cancelled,
                actor_id: actor.user_id().to_string(),
            })
            .await?;
        self.emit_event(&rec, "document.cancelled", actor.user_id()).await;
        Ok(rec)
    }

    pub async fn audit(
        &self,
        actor: &Principal,
        app: &str,
        doctype: &str,
        id: Uuid,
    ) -> Result<Vec<AuditEntry>> {
        let (_custom_reg, registered) = self
            .resolve_standalone_doctype(actor.tenant_id(), app, doctype)
            .await?;
        self.authorizer.authorize(
            actor,
            actor.tenant_id(),
            &registered.app,
            &registered.metadata.name,
            Some(id),
            Action::Audit,
        )?;
        let perm_rules = self
            .store
            .list_permissions_for_doctype(
                actor.tenant_id(),
                &registered.app,
                &registered.metadata.name,
            )
            .await?;
        let hidden = hidden_fields_for_actor(actor, &perm_rules)?;
        let mut entries = self
            .store
            .audit(
                actor.tenant_id(),
                &registered.app,
                &registered.metadata.name,
                id,
            )
            .await?;
        if !hidden.is_empty() {
            for entry in &mut entries {
                mask_value_fields(&mut entry.data_snapshot, &hidden);
            }
        }
        Ok(entries)
    }
}