//! Atomic, bounded, forward-only data patches for installed native DocTypes.
use super::{documents::DocumentPatch, DocumentService};
use crate::{
    auth::Principal,
    authz::Action,
    error::{EngineError, Result},
    model::DataAction,
};
use serde::Deserialize;
use serde_json::Value;
use uuid::Uuid;

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct DraftMigration {
    pub source_version: u32,
    pub target_version: u32,
    pub rows: Vec<MigrationRow>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct MigrationRow {
    pub id: Uuid,
    pub expected_version: i64,
    pub data: Value,
}

impl DocumentService {
    pub async fn migrate_drafts(
        &self,
        actor: &Principal,
        app: &str,
        doctype: &str,
        mut input: DraftMigration,
    ) -> Result<usize> {
        self.authorizer.authorize(
            actor,
            actor.tenant_id(),
            app,
            doctype,
            None,
            Action::ManageSchema,
        )?;
        if self.marketplace.current(app).is_some() {
            return Err(EngineError::Denied);
        }
        self.check_update_import_access(actor, app, doctype).await?;
        if input.source_version == 0
            || input.target_version <= input.source_version
            || !(1..=100).contains(&input.rows.len())
        {
            return Err(EngineError::BadRequest(
                "expected a forward migration of 1 to 100 drafts".into(),
            ));
        }
        // A consistent lock order avoids deadlocks between overlapping batches.
        input.rows.sort_unstable_by_key(|r| r.id);
        if input.rows.windows(2).any(|pair| pair[0].id == pair[1].id) {
            return Err(EngineError::BadRequest(
                "duplicate draft in migration".into(),
            ));
        }
        let mut prepared = Vec::with_capacity(input.rows.len());
        for row in input.rows {
            if !row.data.is_object() {
                return Err(EngineError::BadRequest(
                    "migration data must be an object".into(),
                ));
            }
            self.read_authorized_document(actor, app, doctype, row.id)
                .await
                .map_err(|(_, error)| error)?;
            let (params, _) = self
                .prepare_update(
                    actor,
                    app,
                    doctype,
                    DocumentPatch {
                        id: row.id,
                        expected_version: row.expected_version,
                        data: row.data,
                    },
                    &[DataAction::Import],
                )
                .await?;
            if params.doctype_version != input.target_version {
                return Err(EngineError::Conflict("target schema is not current".into()));
            }
            prepared.push(params);
        }
        // Source schema and record version are checked again with each row locked.
        let saved = self
            .store
            .migrate_drafts(input.source_version, prepared)
            .await?;
        for doc in &saved {
            self.emit_event(doc, "document.updated", actor.user_id())
                .await;
        }
        Ok(saved.len())
    }
}
