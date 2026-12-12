use super::permissions::{hidden_fields_for_actor, mask_record_fields, owner_only_for_actor};
use super::schema::apply_schema_defaults;
use super::DocumentService;
use crate::auth::Principal;
use crate::authz::Action;
use crate::error::{EngineError, Result};
use crate::query::{DocumentQuery, PreparedDocumentQuery};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::BTreeMap;
use uuid::Uuid;

const MAX_SEARCH_DOCTYPES: usize = 64;

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(default, deny_unknown_fields)]
pub struct GlobalSearchInput {
    pub q: String,
    pub limit: Option<u32>,
    pub app: Option<String>,
    pub doctype: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct GlobalSearchItem {
    pub app: String,
    pub doctype: String,
    pub id: Uuid,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub doc_no: Option<String>,
    pub title: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct GlobalSearchResult {
    pub items: Vec<GlobalSearchItem>,
    pub has_more: bool,
    /// False means the bounded DocType scan could not cover the entire requested scope.
    pub complete: bool,
    pub scanned_doctypes: usize,
}

impl DocumentService {
    pub async fn global_search(
        &self,
        actor: &Principal,
        mut input: GlobalSearchInput,
    ) -> Result<GlobalSearchResult> {
        input.q = input.q.trim().to_owned();
        if !(2..=200).contains(&input.q.chars().count()) {
            return Err(EngineError::BadRequest(
                "global search requires 2..200 characters".into(),
            ));
        }
        if input.doctype.is_some() && input.app.is_none() {
            return Err(EngineError::BadRequest("doctype scope requires app".into()));
        }
        let limit = input.limit.unwrap_or(20).clamp(1, 50);
        let custom = self.store.list_custom_doctypes(actor.tenant_id()).await?;
        let registry = self
            .registry
            .with_custom_doctypes(custom)
            .map_err(EngineError::Internal)?;
        let mut doctypes = registry.doctypes();
        doctypes.retain(|registered| {
            !registered.metadata.is_child
                && input.app.as_ref().is_none_or(|app| registered.app == *app)
                && input
                    .doctype
                    .as_ref()
                    .is_none_or(|doctype| registered.metadata.name == *doctype)
        });
        let mut enabled_apps = BTreeMap::new();
        let mut available = Vec::new();
        for registered in doctypes {
            let enabled = if let Some(enabled) = enabled_apps.get(&registered.app) {
                *enabled
            } else {
                let enabled = self
                    .application_is_enabled(actor.tenant_id(), &registered.app)
                    .await?;
                enabled_apps.insert(registered.app.clone(), enabled);
                enabled
            };
            if enabled {
                available.push(registered);
            }
        }
        let mut doctypes = available;
        doctypes.sort_by(|a, b| {
            a.app
                .cmp(&b.app)
                .then_with(|| a.metadata.name.cmp(&b.metadata.name))
        });
        let complete = doctypes.len() <= MAX_SEARCH_DOCTYPES;
        let mut candidates = Vec::new();
        let mut matched_rows = 0u64;
        let mut scanned_doctypes = 0;
        for registered in doctypes.into_iter().take(MAX_SEARCH_DOCTYPES) {
            if let Err(error) = self.authorizer.authorize(
                actor,
                actor.tenant_id(),
                &registered.app,
                &registered.metadata.name,
                None,
                Action::List,
            ) {
                if matches!(error, EngineError::Denied) {
                    continue;
                }
                return Err(error);
            }
            let rules = self
                .store
                .list_permissions_for_doctype(
                    actor.tenant_id(),
                    &registered.app,
                    &registered.metadata.name,
                )
                .await?;
            let hidden = match hidden_fields_for_actor(actor, &rules) {
                Ok(hidden) => hidden,
                Err(EngineError::Denied) => continue,
                Err(error) => return Err(error),
            };
            let owner = match owner_only_for_actor(actor, &rules, Action::List) {
                Ok(own) => own.then(|| actor.user_id().to_owned()),
                Err(EngineError::Denied) => continue,
                Err(error) => return Err(error),
            };
            let query = PreparedDocumentQuery::prepare(
                &registered.metadata,
                &hidden,
                DocumentQuery {
                    q: Some(input.q.clone()),
                    limit: Some(limit),
                    ..DocumentQuery::default()
                },
                owner,
            )?
            .with_actor_access(&registered.metadata, &registered.app, actor)?;
            let result = self
                .store
                .query_documents(
                    actor.tenant_id(),
                    &registered.app,
                    &registered.metadata.name,
                    query,
                    false,
                )
                .await?;
            scanned_doctypes += 1;
            matched_rows = matched_rows.saturating_add(result.total);
            for mut record in result.items {
                apply_schema_defaults(&registered.metadata, &mut record.data);
                mask_record_fields(&mut record, &hidden);
                let title = registered
                    .metadata
                    .title_field
                    .as_deref()
                    .and_then(|field| record.data.get(field))
                    .and_then(Value::as_str)
                    .filter(|value| !value.trim().is_empty())
                    .or_else(|| {
                        registered
                            .metadata
                            .fields
                            .iter()
                            .filter(|field| field.in_list_view)
                            .find_map(|field| {
                                record
                                    .data
                                    .get(&field.name)
                                    .and_then(Value::as_str)
                                    .filter(|value| !value.trim().is_empty())
                            })
                    })
                    .map(str::to_owned)
                    .or_else(|| record.doc_no.clone())
                    .unwrap_or_else(|| record.id.to_string());
                candidates.push((
                    record.updated_at,
                    GlobalSearchItem {
                        app: registered.app.clone(),
                        doctype: registered.metadata.name.clone(),
                        id: record.id,
                        doc_no: record.doc_no,
                        title: title.chars().take(200).collect(),
                    },
                ));
            }
        }
        candidates.sort_by(|(time_a, a), (time_b, b)| {
            time_b
                .cmp(time_a)
                .then_with(|| a.app.cmp(&b.app))
                .then_with(|| a.doctype.cmp(&b.doctype))
                .then_with(|| a.id.cmp(&b.id))
        });
        let items = candidates
            .into_iter()
            .take(limit as usize)
            .map(|(_, item)| item)
            .collect();
        Ok(GlobalSearchResult {
            items,
            has_more: matched_rows > u64::from(limit) || !complete,
            complete,
            scanned_doctypes,
        })
    }
}
