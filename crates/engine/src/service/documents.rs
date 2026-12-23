use crate::controller::{Before, Change};
use super::permissions::{
    check_record_access, data_action_rules, enforce_action_and_field_write_rules, enforce_readonly_fields,
    enforce_record_access, hidden_fields_for_actor, mask_record_fields, mask_value_fields,
    mask_write_response, owner_only_for_actor,
};
use super::schema::{apply_schema_defaults, reject_unsaved_unique_defaults};
use super::DocumentService;
use crate::auth::Principal;
use crate::authz::Action;
use crate::error::{EngineError, Result};
use crate::model::{
    AuditEntry, DataAction, DocumentRecord, LinkOption, ListQuery, ListResult, PermissionReadReason,
};
use crate::query::{DocumentQuery, FilterOp, PreparedDocumentQuery, QueryFilter};
use crate::store::{CreateDocumentParams, TransitionDocumentParams, UpdateDocumentParams};
use ovf_core::{
    AppRegistry, DocType, DocumentState, FieldType, RegisteredDocType, ValidationError,
};
use serde_json::Value;
use std::collections::BTreeSet;
use uuid::Uuid;

pub(super) struct AuthorizedDocument {
    pub(super) registered: RegisteredDocType,
    record: DocumentRecord,
    hidden_fields: BTreeSet<String>,
}

pub(super) struct DocumentPatch {
    pub(super) id: Uuid,
    pub(super) expected_version: i64,
    pub(super) data: Value,
}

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
    if doc.is_single { pairs.push(("@single".into(),"1".into())); }
    for (index,group) in doc.unique_together.iter().enumerate() {
        let values: Vec<_> = group.iter().map(|key| value_as_display(obj.get(key)).unwrap_or_default()).collect();
        let bytes = serde_json::to_vec(&values).expect("string keys serialize");
        pairs.push((format!("@group_{index}"), crate::blob::sha256_hex(&bytes)));
    }
    pairs
}

pub(super) fn calculate(doc: &DocType, data: &mut Value) -> Result<()> {
    use bigdecimal::BigDecimal;
    use ovf_core::Arithmetic;
    for formula in &doc.formulas {
        let number = |data: &Value, field:&str| -> Result<BigDecimal> {
            let value = value_as_display(data.get(field)).unwrap_or_default();
            if value.len()>64 || !value.bytes().all(|c| c.is_ascii_digit() || c==b'.' || c==b'-') {
                return Err(EngineError::BadRequest("invalid formula input".into()));
            }
            value.parse().map_err(|_|EngineError::BadRequest(format!("numeric value required for {field}")))
        };
        let value = match formula.operator {
            Arithmetic::Sum | Arithmetic::SumProduct => {
                let rows = data.get(&formula.left).and_then(Value::as_array)
                    .ok_or_else(|| EngineError::BadRequest(format!("missing table {}", formula.left)))?;
                let (column, factor) = match formula.right.split_once(',') {
                    Some((a,b)) => (a, Some(b)),
                    None => (formula.right.as_str(), None),
                };
                let mut total = BigDecimal::from(0);
                for row in rows {
                    let mut amount = number(row, column)?;
                    if let Some(key) = factor {
                        amount *= number(row, key)?;
                    }
                    total += amount;
                }
                total
            }
            Arithmetic::Add => number(data, &formula.left)? + number(data, &formula.right)?,
            Arithmetic::Subtract => number(data, &formula.left)? - number(data, &formula.right)?,
            Arithmetic::Multiply => number(data, &formula.left)? * number(data, &formula.right)?,
        };
        data[&formula.target]=Value::String(value.normalized().to_plain_string());
    }
    Ok(())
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
    /// Only authorize the declared draft column. No stored values leave the engine.
    pub async fn authorize_table_selection(
        &self,
        actor: &Principal,
        app: &str,
        doctype: &str,
        document: Option<Uuid>,
        table: &str,
        column: &str,
    ) -> Result<FieldType> {
        let (custom, doc) = self.resolve_standalone_doctype(actor.tenant_id(), app, doctype).await?;
        let action = if document.is_some() { Action::Update } else { Action::Create };
        self.authorizer.authorize(actor, actor.tenant_id(), app, doctype, document, action)?;
        let rules = data_action_rules(actor, self.store.list_permissions_for_doctype(
            actor.tenant_id(), app, doctype,
        ).await?, &[DataAction::Export])?;
        if hidden_fields_for_actor(actor, &rules)?.contains(table) {
            return Err(EngineError::Denied);
        }
        if let Some(id) = document {
            let authorized = self.read_authorized_document_with_operations(
                actor, app, doctype, id, &[DataAction::Export],
            ).await.map_err(|(_, err)| err)?;
            if authorized.hidden_fields.contains(table) || authorized.record.status != DocumentState::Draft {
                return Err(EngineError::Denied);
            }
            enforce_record_access(actor, &rules, &authorized.record, action)?;
        }
        // Force the write mask to check this field, independent of the actual cell values.
        enforce_action_and_field_write_rules(
            actor, &rules, action, None, Some(&serde_json::json!({(table): []})),
        )?;
        let field = doc.metadata.fields.iter().find(|f| f.name == table && f.field_type == FieldType::Table)
            .ok_or(EngineError::Denied)?;
        let child = self.active_registry(&custom)
            .resolve_target_ref(app, field.child_doctype.as_deref().ok_or(EngineError::Denied)?)
            .ok_or(EngineError::Denied)?;
        let cell = child.fields.iter().find(|f| f.name == column).ok_or(EngineError::Denied)?;
        if !child.is_child || cell.unique || [field, cell].iter().any(|f|
            f.read_only || !f.visible_when.is_empty() || !f.read_only_when.is_empty()
        ) || !matches!(cell.field_type, FieldType::Text | FieldType::Textarea | FieldType::Decimal | FieldType::Integer) {
            return Err(EngineError::Denied);
        }
        Ok(cell.field_type)
    }

    /// A scoped user may only reference targets inside their data scope.
    async fn check_link_scope(&self, actor: &Principal, app: &str, doctype: &str, value: &str) -> Result<()> {
        if actor.record_scopes().iter().any(|s| s.app == app && s.doctype == doctype) {
            let id = self.store.unique_link_target(actor.tenant_id(), app, doctype, value)
                .await?.ok_or(EngineError::Denied)?;
            let linked = self.store.read(actor.tenant_id(), app, doctype, id).await?;
            actor.check_record_scopes(app, doctype, &linked.data)?;
        }
        Ok(())
    }

    /// P1-02: Verify that every non-empty `FieldType::Link` reference (top-level and child table
    /// rows) points to an existing, non-cancelled record inside the actor's tenant.
    pub(super) async fn verify_link_references(
        &self,
        actor: &Principal,
        registry: &AppRegistry,
        app: &str,
        doc: &DocType,
        data: &Value,
    ) -> Result<Vec<(String, String)>> {
        let Some(obj) = data.as_object() else {
            return Ok(Vec::new());
        };
        let tenant_id = actor.tenant_id();
        let mut reservations = Vec::new();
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
                    if let Some(selector) = target.strip_prefix('@') {
                        let selected = obj.get(selector).and_then(Value::as_str).ok_or(EngineError::Denied)?;
                        if !doc.fields.iter().any(|f| f.name == selector && f.options.iter().any(|option|option == selected)) {
                            return Err(EngineError::Denied);
                        }
                        let (target_app,target_dt) = selected.split_once('.').unwrap_or((app,selected));
                        let id = Uuid::parse_str(val).map_err(|_| EngineError::BadRequest("dynamic link requires a document UUID".into()))?;
                        let target_doc = self.read(actor,target_app,target_dt,id).await.map_err(|_| EngineError::Denied)?;
                        if target_doc.status == DocumentState::Cancelled { return Err(EngineError::Denied); }
                        continue;
                    }
                    let (target_app, target_dt) = target.split_once('.').unwrap_or((app, target));
                    self.check_link_scope(actor, target_app, target_dt, val).await?;
                    let found = if field.unique {
                        match self.store.unique_link_target(tenant_id, target_app, target_dt, val).await? {
                            Some(id) => {
                                reservations.push((crate::store::link_key(&field.name), id.to_string()));
                                true
                            }
                            None => false,
                        }
                    } else {
                        self.store.link_target_exists(tenant_id, target_app, target_dt, val).await?
                    };
                    if !found {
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
                            self.check_link_scope(actor, target_app, target_dt, val).await?;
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
        Ok(reservations)
    }

    pub async fn list(
        &self,
        actor: &Principal,
        app: &str,
        doctype: &str,
        query: ListQuery,
    ) -> Result<ListResult> {
        self.query_documents(actor, app, doctype, query.into())
            .await
    }

    pub async fn query_documents(
        &self,
        actor: &Principal,
        app: &str,
        doctype: &str,
        query: DocumentQuery,
    ) -> Result<ListResult> {
        let (registered, hidden, prepared) =
            self.prepare_document_list(actor, app, doctype, query).await?;
        let mut result = self
            .store
            .query_documents(
                actor.tenant_id(),
                &registered.app,
                &registered.metadata.name,
                prepared,
                false,
            )
            .await?;
        for record in &mut result.items {
            apply_schema_defaults(&registered.metadata, &mut record.data);
            mask_record_fields(record, &hidden);
        }
        Ok(result)
    }

    pub(super) async fn prepare_document_list(
        &self,
        actor: &Principal,
        app: &str,
        doctype: &str,
        query: DocumentQuery,
    ) -> Result<(RegisteredDocType, BTreeSet<String>, PreparedDocumentQuery)> {
        self.prepare_document_list_with_operations(actor, app, doctype, query, &[]).await
    }

    pub(super) async fn prepare_document_list_with_operations(
        &self,
        actor: &Principal,
        app: &str,
        doctype: &str,
        query: DocumentQuery,
        actions: &[DataAction],
    ) -> Result<(RegisteredDocType, BTreeSet<String>, PreparedDocumentQuery)> {
        let (_, registered) = self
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
        let rules = self
            .store
            .list_permissions_for_doctype(
                actor.tenant_id(),
                &registered.app,
                &registered.metadata.name,
            )
            .await?;
        let rules = data_action_rules(actor, rules, actions)?;
        let hidden = hidden_fields_for_actor(actor, &rules)?;
        let owner =
            owner_only_for_actor(actor, &rules, Action::List)?.then(|| actor.user_id().to_owned());
        let prepared = PreparedDocumentQuery::prepare(&registered.metadata, &hidden, query, owner)?
            .with_actor_access(&registered.metadata, &registered.app, actor)?;
        Ok((registered, hidden, prepared))
    }

    pub async fn lookup(
        &self,
        actor: &Principal,
        app: &str,
        doctype: &str,
        query_text: Option<&str>,
        limit: Option<u32>,
    ) -> Result<Vec<LinkOption>> {
        let (_, registered) = self
            .resolve_standalone_doctype(actor.tenant_id(), app, doctype)
            .await?;
        let result = self
            .query_documents(
                actor,
                app,
                doctype,
                DocumentQuery {
                    q: query_text.map(str::to_owned),
                    limit: Some(limit.unwrap_or(20).clamp(1, 20)),
                    filters: vec![QueryFilter {
                        field: "status".into(),
                        op: FilterOp::Ne,
                        value: Value::String("cancelled".into()),
                    }],
                    ..DocumentQuery::default()
                },
            )
            .await?;
        Ok(result
            .items
            .into_iter()
            .map(|r| to_link_option(&registered.metadata, r))
            .collect())
    }

    pub async fn read(
        &self,
        actor: &Principal,
        app: &str,
        doctype: &str,
        id: Uuid,
    ) -> Result<DocumentRecord> {
        self.read_with_operations(actor, app, doctype, id, &[]).await
    }

    /// Only return bounded display hints, never a value suitable for PATCH.
    pub async fn masked_values(&self, actor: &Principal, app: &str, doctype: &str, id: Uuid) -> Result<Value> {
        let AuthorizedDocument { registered, record, hidden_fields } =
            self.read_authorized_document(actor,app,doctype,id).await.map_err(|(_,e)|e)?;
        let rules = self.store.list_permissions_for_doctype(actor.tenant_id(),&registered.app,&registered.metadata.name).await?;
        let roles = actor.role_names();
        let mut values = serde_json::Map::new();
        for field in &registered.metadata.fields {
            let Some(mask) = &field.mask_preview else { continue };
            if !hidden_fields.contains(&field.name) || !rules.iter().any(|r|
                roles.contains(&r.role.as_str()) && mask.roles.contains(&r.role)
                && r.allow_read && r.hidden_fields.contains(&field.name)
                && (!r.owner_only || record.created_by == actor.user_id())
            ) { continue; }
            let Some(value) = record.data[&field.name].as_str() else { continue };
            let length = value.chars().count();
            let suffix = usize::from(mask.suffix);
            let tail = if length >= suffix+4 && (1..=4).contains(&suffix) {
                value.chars().skip(length-suffix).collect::<String>()
            } else { String::new() };
            values.insert(field.name.clone(), Value::String(format!("••••{tail}")));
        }
        Ok(serde_json::json!({"version":record.version, "values":values}))
    }

    pub async fn read_print_source(&self, actor: &Principal, app: &str, doctype: &str, id: Uuid) -> Result<DocumentRecord> {
        self.read_with_operations(actor, app, doctype, id, &[DataAction::Print]).await
    }

    pub async fn read_export_page(
        &self,
        actor: &Principal,
        app: &str,
        doctype: &str,
        ids: Vec<Uuid>,
    ) -> Result<Vec<DocumentRecord>> {
        if ids.is_empty() || ids.len() > 100 || ids.iter().collect::<BTreeSet<_>>().len() != ids.len() {
            return Err(EngineError::BadRequest("export page must contain 1..100 distinct documents".into()));
        }
        let mut records = Vec::with_capacity(ids.len());
        for id in ids {
            records.push(self.read_with_operations(actor, app, doctype, id, &[DataAction::Export]).await?);
        }
        Ok(records)
    }

    pub(super) async fn read_with_operations(
        &self,
        actor: &Principal,
        app: &str,
        doctype: &str,
        id: Uuid,
        actions: &[DataAction],
    ) -> Result<DocumentRecord> {
        let AuthorizedDocument {
            registered,
            mut record,
            hidden_fields,
        } = self
            .read_authorized_document_with_operations(actor, app, doctype, id, actions)
            .await
            .map_err(|(_, error)| error)?;
        apply_schema_defaults(&registered.metadata, &mut record.data);
        mask_record_fields(&mut record, &hidden_fields);
        Ok(record)
    }

    pub(super) async fn read_authorized_document(
        &self,
        actor: &Principal,
        app: &str,
        doctype: &str,
        id: Uuid,
    ) -> std::result::Result<AuthorizedDocument, (PermissionReadReason, EngineError)> {
        self.read_authorized_document_with_operations(actor, app, doctype, id, &[]).await
    }

    async fn read_authorized_document_with_operations(
        &self,
        actor: &Principal,
        app: &str,
        doctype: &str,
        id: Uuid,
        actions: &[DataAction],
    ) -> std::result::Result<AuthorizedDocument, (PermissionReadReason, EngineError)> {
        use PermissionReadReason as Reason;

        let (_custom_reg, registered) = self
            .resolve_standalone_doctype(actor.tenant_id(), app, doctype)
            .await
            .map_err(|error| (Reason::DocumentUnavailable, error))?;
        self.authorizer
            .authorize(
                actor,
                actor.tenant_id(),
                &registered.app,
                &registered.metadata.name,
                Some(id),
                Action::Read,
            )
            .map_err(|error| (Reason::CedarPolicy, error))?;
        let perm_rules = self
            .store
            .list_permissions_for_doctype(
                actor.tenant_id(),
                &registered.app,
                &registered.metadata.name,
            )
            .await
            .map_err(|error| (Reason::DocTypePermission, error))?;
        let perm_rules = data_action_rules(actor, perm_rules, actions)
            .map_err(|error| (Reason::DocTypePermission, error))?;
        let hidden_fields = hidden_fields_for_actor(actor, &perm_rules)
            .map_err(|error| (Reason::DocTypePermission, error))?;
        let record = self
            .store
            .read(
                actor.tenant_id(),
                &registered.app,
                &registered.metadata.name,
                id,
            )
            .await
            .map_err(|error| (Reason::DocumentUnavailable, error))?;
        self.authorizer
            .authorize(
                actor,
                record.tenant_id,
                &registered.app,
                &registered.metadata.name,
                Some(record.id),
                Action::Read,
            )
            .map_err(|error| (Reason::CedarPolicy, error))?;
        check_record_access(actor, &perm_rules, &record, Action::Read)
            .map_err(|reason| (reason, EngineError::Denied))?;
        Ok(AuthorizedDocument {
            registered,
            record,
            hidden_fields,
        })
    }

    pub(super) async fn prepare_create_params(
        &self,
        actor: &Principal,
        app: &str,
        doctype: &str,
        data: Value,
        idempotency_key: Option<String>,
    ) -> Result<(
        CreateDocumentParams,
        Vec<crate::model::DocTypePermissionRule>,
    )> {
        self.prepare_create_with_operations(actor, app, doctype, data, idempotency_key, &[]).await
    }

    pub(super) async fn prepare_create_with_operations(
        &self,
        actor: &Principal,
        app: &str,
        doctype: &str,
        mut data: Value,
        idempotency_key: Option<String>,
        actions: &[DataAction],
    ) -> Result<(CreateDocumentParams, Vec<crate::model::DocTypePermissionRule>)> {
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
        let rules = self
            .store
            .list_permissions_for_doctype(
                actor.tenant_id(),
                &registered.app,
                &registered.metadata.name,
            )
            .await?;
        let rules = data_action_rules(actor, rules, actions)?;
        enforce_action_and_field_write_rules(actor, &rules, Action::Create, None, Some(&data))?;
        apply_schema_defaults(&registered.metadata, &mut data);
        enforce_readonly_fields(actor, &registered.metadata, None, &data)?;
        actor.check_record_scopes(&registered.app, &registered.metadata.name, &data)?;
        calculate(&registered.metadata, &mut data)?;
        let change = Change { actor, app: &registered.app, doctype: &registered.metadata.name, data: &data, previous: None };
        if actions.contains(&DataAction::Copy) { self.before_change(Before::Copy, &change)?; }
        if actions.contains(&DataAction::Amend) { self.before_change(Before::Amend, &change)?; }
        self.before_change(Before::Insert, &change)?;
        self.before_change(Before::Validate, &change)?;
        if idempotency_key
            .as_ref()
            .is_some_and(|key| key.trim().is_empty() || key.trim().chars().count() > 200)
        {
            return Err(EngineError::BadRequest(
                "Idempotency-Key must be 1..=200 non-blank characters".into(),
            ));
        }
        self.active_registry(&custom_reg)
            .validate_document(&registered.app, &registered.metadata.name, &data)
            .map_err(EngineError::Validation)?;
        let link_keys = self.verify_link_references(
            actor,
            self.active_registry(&custom_reg),
            &registered.app,
            &registered.metadata,
            &data,
        )
        .await?;
        self.verify_attachment_references(
            actor,
            self.active_registry(&custom_reg),
            &registered.app,
            &registered.metadata,
            &data,
        )
        .await?;
        actor.check_record_scopes(&registered.app, &registered.metadata.name, &data)?;
        let marketplace_pin = self.validate_extensions(
            actor,
            &registered.app,
            &registered.metadata.name,
            "create",
            &data,
        )
        .await?;
        self.before_change(Before::Validated, &change)?;
        self.before_change(Before::Save, &change)?;
        let mut unique_values = extract_unique_values(&registered.metadata, &data);
        unique_values.extend(link_keys);
        let naming_series = registered.metadata.business_rules.iter()
            .find(|rule|rule.action == ovf_core::RuleAction::NamingSeries
                && ovf_core::conditions_match(&rule.when, &registered.metadata.fields, &data))
            .map(|rule|rule.value.clone()).or(registered.metadata.naming_series);
        let initial_workflow_state = registered
            .metadata
            .workflow
            .as_ref()
            .and_then(|wf| wf.initial_state().map(|s| s.name.clone()));
        Ok((
            CreateDocumentParams {
                source: None,
                marketplace_pin,
                tenant_id: actor.tenant_id(),
                app: registered.app,
                doctype: registered.metadata.name,
                doctype_version: registered.metadata.version,
                naming_series,
                initial_workflow_state,
                unique_values,
                data,
                actor_id: actor.user_id().to_owned(),
                idempotency_key: idempotency_key.map(|key| key.trim().to_owned()),
            },
            rules,
        ))
    }

    pub async fn create(
        &self,
        actor: &Principal,
        app: &str,
        doctype: &str,
        data: Value,
        idempotency_key: Option<String>,
    ) -> Result<DocumentRecord> {
        let (params, rules) = self
            .prepare_create_params(actor, app, doctype, data, idempotency_key)
            .await?;
        self.persist_create(actor, params, &rules).await
    }

    pub(super) async fn persist_create(
        &self,
        actor: &Principal,
        params: CreateDocumentParams,
        rules: &[crate::model::DocTypePermissionRule],
    ) -> Result<DocumentRecord> {
        use crate::store::CreateOutcome;
        let mut record = match self.store.create_with_outcome(params).await? {
            CreateOutcome::Created(record) => {
                self.emit_event(&record, "document.created", actor.user_id()).await;
                record
            }
            // The request authorizes the initial payload only. A later revision
            // can contain fields or belong to a scope the creator cannot read.
            CreateOutcome::Replay(record) if record.version > 1 => {
                self.read(actor, &record.app, &record.doctype, record.id).await?
            }
            CreateOutcome::Replay(record) => record,
        };
        mask_write_response(actor, rules, &mut record);
        Ok(record)
    }

    pub(super) async fn prepare_update(
        &self,
        actor: &Principal,
        app: &str,
        doctype: &str,
        patch: DocumentPatch,
        actions: &[DataAction],
    ) -> Result<(
        UpdateDocumentParams,
        Vec<crate::model::DocTypePermissionRule>,
    )> {
        self.prepare_draft_write(actor, app, doctype, patch, actions, false).await
    }

    async fn prepare_draft_write(
        &self,
        actor: &Principal,
        app: &str,
        doctype: &str,
        patch: DocumentPatch,
        actions: &[DataAction],
        restore: bool,
    ) -> Result<(
        UpdateDocumentParams,
        Vec<crate::model::DocTypePermissionRule>,
    )> {
        let DocumentPatch {
            id,
            expected_version,
            mut data,
        } = patch;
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
        let perm_rules = data_action_rules(actor, perm_rules, actions)?;
        let mut existing = if restore {
            self.store.deleted_drafts(actor.tenant_id(), &registered.app, &registered.metadata.name, Some(id), None)
                .await?.pop().ok_or(EngineError::NotFound)?
        } else {
            self.store.read(actor.tenant_id(), &registered.app, &registered.metadata.name, id).await?
        };
        if restore {
            hidden_fields_for_actor(actor, &perm_rules)?;
            enforce_record_access(actor, &perm_rules, &existing, Action::Read)?;
            if existing.doctype_version != registered.metadata.version {
                return Err(EngineError::Conflict("restore requires the original schema version".into()));
            }
        }
        enforce_record_access(actor, &perm_rules, &existing, Action::Update)?;
        let required_workflow_state = registered
            .metadata
            .workflow
            .as_ref()
            .and_then(|workflow| workflow.initial_state().map(|state| state.name.clone()));
        if expected_version <= 0 {
            return Err(EngineError::BadRequest(
                "expected_version must be positive".into(),
            ));
        }
        if existing.version != expected_version {
            return Err(EngineError::Conflict(format!(
                "version conflict: expected {expected_version}, current {}",
                existing.version
            )));
        }
        if existing.status != DocumentState::Draft {
            return Err(EngineError::Conflict(
                "submitted or cancelled documents cannot be edited".into(),
            ));
        }
        if let Some(required) = &required_workflow_state {
            if existing.workflow_state.as_ref() != Some(required) {
                return Err(EngineError::Conflict(format!(
                    "document in workflow state '{}' cannot be edited directly; must be in '{required}'",
                    existing.workflow_state.as_deref().unwrap_or("none")
                )));
            }
        }
        apply_schema_defaults(&registered.metadata, &mut existing.data);
        // PATCH preserves omitted fields, so a masked form can edit visible fields without
        // deleting values it cannot read. Explicit changes still pass field write checks.
        if let (Some(old), Some(new)) = (existing.data.as_object(), data.as_object_mut()) {
            for (key, value) in old {
                new.entry(key.clone()).or_insert_with(|| value.clone());
            }
        }
        apply_schema_defaults(&registered.metadata, &mut data);
        enforce_action_and_field_write_rules(
            actor,
            &perm_rules,
            Action::Update,
            Some(&existing.data),
            Some(&data),
        )?;
        enforce_readonly_fields(actor, &registered.metadata, Some(&existing.data), &data)?;
        actor.check_record_scopes(&registered.app, &registered.metadata.name, &data)?;
        calculate(&registered.metadata, &mut data)?;
        let change = Change { actor, app: &registered.app, doctype: &registered.metadata.name, data: &data, previous: Some(&existing) };
        self.before_change(Before::Validate, &change)?;
        self.active_registry(&custom_reg)
            .validate_document(&registered.app, &registered.metadata.name, &data)
            .map_err(EngineError::Validation)?;
        let link_keys = self.verify_link_references(
            actor,
            self.active_registry(&custom_reg),
            &registered.app,
            &registered.metadata,
            &data,
        )
        .await?;

        self.verify_attachment_references(
            actor,
            self.active_registry(&custom_reg),
            &registered.app,
            &registered.metadata,
            &data,
        )
        .await?;
        actor.check_record_scopes(&registered.app, &registered.metadata.name, &data)?;
        let marketplace_pin = self.validate_extensions(
            actor,
            &registered.app,
            &registered.metadata.name,
            "update",
            &data,
        )
        .await?;
        self.before_change(Before::Validated, &change)?;
        self.before_change(Before::Save, &change)?;
        let mut unique_values = extract_unique_values(&registered.metadata, &data);
        unique_values.extend(link_keys);
        Ok((
            UpdateDocumentParams {
                marketplace_pin,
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
            },
            perm_rules,
        ))
    }

    fn authorize_trash(&self, actor: &Principal, app: &str, doctype: &str, id: Option<Uuid>) -> Result<()> {
        for action in [Action::ManageSchema, Action::Read, Action::Update] {
            self.authorizer.authorize(actor, actor.tenant_id(), app, doctype, id, action)?;
        }
        if self.marketplace.current(app).is_some() {
            return Err(EngineError::Denied);
        }
        Ok(())
    }

    /// Return only identifiers and deletion metadata. Never return raw tombstones.
    pub async fn list_deleted_drafts(
        &self, actor: &Principal, app: &str, doctype: &str, mut after: Option<Uuid>,
    ) -> Result<Value> {
        self.authorize_trash(actor, app, doctype, None)?;
        self.resolve_standalone_doctype(actor.tenant_id(), app, doctype).await?;
        let rules = self.store.list_permissions_for_doctype(actor.tenant_id(), app, doctype).await?;
        hidden_fields_for_actor(actor, &rules)?;
        enforce_action_and_field_write_rules(actor, &rules, Action::Update, None, None)?;
        let mut items = Vec::new();
        let mut last_visible = None;
        loop {
            let rows = self.store.deleted_drafts(actor.tenant_id(), app, doctype, None, after).await?;
            if rows.is_empty() {
                return Ok(serde_json::json!({"items":items, "next":null}));
            }
            for row in rows {
                after = Some(row.id);
                if self.authorize_trash(actor, app, doctype, Some(row.id)).is_err()
                    || enforce_record_access(actor, &rules, &row, Action::Read).is_err()
                    || enforce_record_access(actor, &rules, &row, Action::Update).is_err() {
                    continue;
                }
                if items.len() == 25 {
                    return Ok(serde_json::json!({"items":items, "next":last_visible}));
                }
                last_visible = Some(row.id);
                items.push(serde_json::json!({"id":row.id, "version":row.version,
                    "deleted_at":row.updated_at, "doctype_version":row.doctype_version}));
            }
        }
    }

    pub async fn restore_draft(
        &self, actor: &Principal, app: &str, doctype: &str, id: Uuid, expected_version: i64,
    ) -> Result<DocumentRecord> {
        self.authorize_trash(actor, app, doctype, Some(id))?;
        let patch = DocumentPatch { id, expected_version, data: serde_json::json!({}) };
        let (params, rules) = self.prepare_draft_write(actor, app, doctype, patch, &[], true).await?;
        let mut record = self.store.restore_draft(params).await?;
        self.emit_event(&record, "document.restored", actor.user_id()).await;
        mask_write_response(actor, &rules, &mut record);
        Ok(record)
    }

    /// Logical removal is reserved for schema administrators on native apps.
    pub async fn delete_draft(
        &self,
        actor: &Principal,
        app: &str,
        doctype: &str,
        id: Uuid,
        expected_version: i64,
    ) -> Result<()> {
        self.authorizer.authorize(actor, actor.tenant_id(), app, doctype, Some(id), Action::ManageSchema)?;
        if self.marketplace.current(app).is_some() {
            return Err(EngineError::Denied);
        }
        let authorized = self.read_authorized_document(actor, app, doctype, id)
            .await.map_err(|(_, error)| error)?;
        let source = &authorized.record;
        let doc = &authorized.registered.metadata;
        let initial = doc.workflow.as_ref().and_then(|w| w.initial_state()).map(|s| s.name.as_str());
        if source.status != DocumentState::Draft || source.version != expected_version
            || source.workflow_state.as_deref() != initial
        {
            return Err(EngineError::Conflict("expected current editable draft".into()));
        }
        self.store.delete_draft(crate::store::DeleteDraft {
            source, actor: actor.user_id(), schema_version: doc.version, registry: &self.registry,
        }).await
    }

    pub async fn update(
        &self,
        actor: &Principal,
        app: &str,
        doctype: &str,
        id: Uuid,
        expected_version: i64,
        data: Value,
    ) -> Result<DocumentRecord> {
        let (params, perm_rules) = self
            .prepare_update(
                actor,
                app,
                doctype,
                DocumentPatch {
                    id,
                    expected_version,
                    data,
                },
                &[],
            )
            .await?;
        self.commit_update(actor, params, &perm_rules).await
    }

    pub(super) async fn commit_update(
        &self,
        actor: &Principal,
        params: UpdateDocumentParams,
        perm_rules: &[crate::model::DocTypePermissionRule],
    ) -> Result<DocumentRecord> {
        let mut rec = self.store.update(params).await?;
        self.emit_event(&rec, "document.updated", actor.user_id())
            .await;
        mask_write_response(actor, perm_rules, &mut rec);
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
        if self.workflow_only.contains(&registered.app) && registered.metadata.workflow.is_some() {
            return Err(EngineError::Conflict("workflow_required".into()));
        }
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
        enforce_record_access(actor, &perm_rules, &existing, Action::Submit)?;
        if existing.status != DocumentState::Draft || existing.version != expected_version {
            return Err(EngineError::Conflict("submit requires the current draft version".into()));
        }
        reject_unsaved_unique_defaults(&registered.metadata, &existing.data)?;
        apply_schema_defaults(&registered.metadata, &mut existing.data);
        let change = Change { actor, app: &registered.app, doctype: &registered.metadata.name, data: &existing.data, previous: Some(&existing) };
        self.before_change(Before::Validate, &change)?;
        self.active_registry(&custom_reg)
            .validate_document(&registered.app, &registered.metadata.name, &existing.data)
            .map_err(EngineError::Validation)?;

        self.verify_link_references(actor, self.active_registry(&custom_reg), &registered.app, &registered.metadata, &existing.data).await?;
        self.verify_attachment_references(
            actor,
            self.active_registry(&custom_reg),
            &registered.app,
            &registered.metadata,
            &existing.data,
        )
        .await?;

        let marketplace_pin = self.validate_extensions(
            actor,
            &registered.app,
            &registered.metadata.name,
            "submit",
            &existing.data,
        )
        .await?;
        self.before_change(Before::Validated, &change)?;
        self.before_change(Before::Submit, &change)?;
        let rec = self
            .store
            .transition(TransitionDocumentParams {
                marketplace_pin,
                tenant_id: actor.tenant_id(),
                app: registered.app,
                doctype: registered.metadata.name,
                doctype_version: registered.metadata.version,
                id,
                expected_version,
                target_state: DocumentState::Submitted,
                data: Some(existing.data),
                actor_id: actor.user_id().to_string(),
            })
            .await?;
        self.emit_event(&rec, "document.submitted", actor.user_id())
            .await;
        let mut rec = rec;
        mask_write_response(actor, &perm_rules, &mut rec);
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
        if self.workflow_only.contains(&registered.app) && registered.metadata.workflow.is_some() {
            return Err(EngineError::Conflict("workflow_required".into()));
        }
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

        let existing = self
            .store
            .read(
                actor.tenant_id(),
                &registered.app,
                &registered.metadata.name,
                id,
            )
            .await?;
        enforce_record_access(actor, &perm_rules, &existing, Action::Cancel)?;
        if existing.status != DocumentState::Submitted || existing.version != expected_version {
            return Err(EngineError::Conflict("cancel requires the current submitted version".into()));
        }
        self.before_change(Before::Cancel, &Change { actor, app: &registered.app, doctype: &registered.metadata.name, data: &existing.data, previous: Some(&existing) })?;
        let marketplace_pin = self.marketplace_write_pin(actor.tenant_id(), &registered.app).await?;

        let rec = self
            .store
            .transition(TransitionDocumentParams {
                marketplace_pin,
                tenant_id: actor.tenant_id(),
                app: registered.app,
                doctype: registered.metadata.name,
                doctype_version: registered.metadata.version,
                id,
                expected_version,
                target_state: DocumentState::Cancelled,
                data: None,
                actor_id: actor.user_id().to_string(),
            })
            .await?;
        self.emit_event(&rec, "document.cancelled", actor.user_id())
            .await;
        let mut rec = rec;
        mask_write_response(actor, &perm_rules, &mut rec);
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
        let existing = self
            .store
            .read(
                actor.tenant_id(),
                &registered.app,
                &registered.metadata.name,
                id,
            )
            .await?;
        enforce_record_access(actor, &perm_rules, &existing, Action::Audit)?;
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
