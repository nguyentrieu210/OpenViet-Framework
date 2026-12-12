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
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct FormLayoutInput {
    pub expected_revision: Option<i64>,
    pub schema_version: u32,
    pub fields: BTreeMap<String, FormFieldDisplay>,
}

#[derive(Debug, Deserialize, Serialize)]
pub struct FormLayout {
    pub revision: Option<i64>,
    pub schema_version: u32,
    pub stale: bool,
    pub fields: BTreeMap<String, FormFieldDisplay>,
}

impl DocumentService {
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
        input
            .fields
            .retain(|_, display| display.label.is_some() || display.section.is_some());
        let mut layout = FormLayout {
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
