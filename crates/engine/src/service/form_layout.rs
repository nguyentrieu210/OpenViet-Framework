use super::{permissions::hidden_fields_for_actor, DocumentService};
use crate::{auth::Principal, authz::Action, platform::PlatformRecord, EngineError, Result};
use chrono::Utc;
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct FormFieldDisplay {
    pub label: Option<String>,
    pub section: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub position: Option<u16>,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct FormLayoutInput {
    #[serde(default)]
    pub add_fields: Vec<CustomField>,
    pub expected_revision: Option<i64>,
    pub schema_version: u32,
    pub fields: BTreeMap<String, FormFieldDisplay>,
}

#[derive(Debug, Deserialize, Serialize)]
pub struct FormLayout {
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub custom_fields: Vec<CustomField>,
    pub revision: Option<i64>,
    pub schema_version: u32,
    pub stale: bool,
    pub fields: BTreeMap<String, FormFieldDisplay>,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct CustomField {
    pub name: String,
    pub label: String,
    pub field_type: ovf_core::FieldType,
}

fn to_fields(fields: &[CustomField]) -> Result<Vec<ovf_core::Field>> {
    use ovf_core::FieldType::*;
    if fields.len() > 64 {
        return Err(EngineError::BadRequest("too many custom fields".into()));
    }
    fields
        .iter()
        .map(|f| {
            if !f.name.starts_with("custom_")
                || f.name.len() <= 7
                || f.label.trim().is_empty()
                || f.label.chars().count() > 120
                || f.label.chars().any(char::is_control)
                || !matches!(
                    f.field_type,
                    Text | Textarea | Integer | Boolean | Date | Email | Phone | Url
                )
            {
                return Err(EngineError::BadRequest(
                    "expected a custom_ prefixed scalar field".into(),
                ));
            }
            serde_json::from_value(serde_json::json!(f))
                .map_err(|e| EngineError::BadRequest(e.to_string()))
        })
        .collect()
}

impl DocumentService {
    pub(super) fn extend_standard(
        &self,
        app: &str,
        name: &str,
        fields: &[CustomField],
    ) -> Result<ovf_core::AppRegistry> {
        if app == ovf_core::CUSTOM_APP_ID || self.marketplace.current(app).is_some() {
            return Err(EngineError::BadRequest(
                "only built-in DocTypes accept extension fields".into(),
            ));
        }
        self.registry
            .with_additional_fields(app, name, to_fields(fields)?)
            .map_err(EngineError::Conflict)
    }

    pub(super) async fn registry_for_layout(
        &self,
        tenant: uuid::Uuid,
        app: &str,
        name: &str,
    ) -> Result<Option<ovf_core::AppRegistry>> {
        let Some(record) = self
            .store
            .platform_record(tenant, "form_layout", &format!("{app}:{name}"))
            .await?
        else {
            return Ok(None);
        };
        let layout: FormLayout = serde_json::from_value(record.payload)
            .map_err(|e| EngineError::Internal(e.to_string()))?;
        if layout.custom_fields.is_empty() {
            return Ok(None);
        }
        self.extend_standard(app, name, &layout.custom_fields)
            .map(Some)
    }

    pub(super) async fn apply_form_extensions(
        &self,
        tenant: uuid::Uuid,
        apps: &mut [ovf_core::AppManifest],
    ) -> Result<()> {
        for row in self
            .store
            .platform_records(tenant, "form_layout", "", u32::MAX)
            .await?
        {
            let Some((app, name)) = row.key.split_once(':') else {
                continue;
            };
            let Some(doc) = apps
                .iter_mut()
                .find(|a| a.id == app)
                .and_then(|a| a.doctypes.iter_mut().find(|d| d.name == name))
            else {
                continue;
            };
            let layout: FormLayout = serde_json::from_value(row.payload)
                .map_err(|e| EngineError::Internal(e.to_string()))?;
            if !layout.custom_fields.is_empty() {
                let registry = self.extend_standard(app, name, &layout.custom_fields)?;
                *doc = registry
                    .doctype(app, name)
                    .ok_or_else(|| EngineError::Conflict("DocType changed".into()))?
                    .metadata;
            }
        }
        Ok(())
    }

    pub async fn read_form_layout(
        &self,
        actor: &Principal,
        app: &str,
        name: &str,
    ) -> Result<FormLayout> {
        let (_, doc) = self
            .resolve_standalone_doctype(actor.tenant_id(), app, name)
            .await?;
        self.authorizer
            .authorize(actor, actor.tenant_id(), app, name, None, Action::Read)?;
        if !actor.can_access_workbench() {
            return Err(EngineError::Denied);
        }
        let permissions = self
            .store
            .list_permissions_for_doctype(actor.tenant_id(), app, name)
            .await?;
        let hidden = hidden_fields_for_actor(actor, &permissions)?;
        let current = self
            .store
            .platform_record(actor.tenant_id(), "form_layout", &format!("{app}:{name}"))
            .await?;
        let mut layout = match current {
            Some(record) => {
                let mut saved: FormLayout = serde_json::from_value(record.payload)
                    .map_err(|error| EngineError::Internal(error.to_string()))?;
                saved.revision = Some(record.revision);
                saved
            }
            None => FormLayout {
                custom_fields: vec![],
                revision: None,
                schema_version: doc.metadata.version,
                stale: false,
                fields: BTreeMap::new(),
            },
        };
        layout.stale = layout.schema_version != doc.metadata.version;
        if layout.stale {
            layout.fields.clear();
            layout.schema_version = doc.metadata.version;
        }
        layout.fields.retain(|field, _| !hidden.contains(field));
        layout
            .custom_fields
            .retain(|field| !hidden.contains(&field.name));
        Ok(layout)
    }

    pub async fn save_form_layout(
        &self,
        actor: &Principal,
        app: &str,
        name: &str,
        mut input: FormLayoutInput,
    ) -> Result<FormLayout> {
        self.authorizer.authorize(
            actor,
            actor.tenant_id(),
            app,
            name,
            None,
            Action::ManageSchema,
        )?;
        let (_, doc) = self
            .resolve_standalone_doctype(actor.tenant_id(), app, name)
            .await?;
        if input.schema_version != doc.metadata.version {
            return Err(EngineError::Conflict(
                "DocType version changed; reload form layout".into(),
            ));
        }
        if input.fields.len() > doc.metadata.fields.len() {
            return Err(EngineError::BadRequest(
                "form layout exceeds the DocType field count".into(),
            ));
        }
        for (name, display) in &mut input.fields {
            if !doc.metadata.fields.iter().any(|field| field.name == *name) {
                return Err(EngineError::BadRequest(format!(
                    "unknown form field '{name}'"
                )));
            }
            for value in [&mut display.label, &mut display.section]
                .into_iter()
                .flatten()
            {
                *value = value.trim().into();
                if value.is_empty()
                    || value.chars().any(char::is_control)
                    || value.chars().count() > 120
                {
                    return Err(EngineError::BadRequest(
                        "form labels and sections must contain 1–120 characters".into(),
                    ));
                }
            }
        }
        input.fields.retain(|_, display| {
            display.label.is_some() || display.section.is_some() || display.position.is_some()
        });
        let current = self
            .store
            .platform_record(actor.tenant_id(), "form_layout", &format!("{app}:{name}"))
            .await?;
        if input.expected_revision != current.as_ref().map(|row| row.revision) {
            return Err(EngineError::Conflict("form layout revision changed".into()));
        }
        let mut custom_fields = match current {
            Some(row) => {
                serde_json::from_value::<FormLayout>(row.payload)
                    .map_err(|e| EngineError::Internal(e.to_string()))?
                    .custom_fields
            }
            None => vec![],
        };
        if !input.add_fields.is_empty() {
            custom_fields.extend(input.add_fields);
            self.extend_standard(app, name, &custom_fields)?;
        }
        let mut layout = FormLayout {
            custom_fields,
            revision: None,
            schema_version: input.schema_version,
            stale: false,
            fields: input.fields,
        };
        let saved = self
            .store
            .save_platform_record(
                PlatformRecord {
                    tenant_id: actor.tenant_id(),
                    kind: "form_layout".into(),
                    key: format!("{app}:{name}"),
                    scope: String::new(),
                    revision: 1,
                    payload: serde_json::to_value(&layout)
                        .map_err(|error| EngineError::Internal(error.to_string()))?,
                    updated_by: actor.user_id().into(),
                    updated_at: Utc::now(),
                },
                input.expected_revision,
                None,
            )
            .await?;
        layout.revision = Some(saved.revision);
        Ok(layout)
    }
}
