use super::permissions::{actor_matching_rules, hidden_fields_for_actor};
use super::DocumentService;
use crate::auth::Principal;
use crate::authz::Action;
use crate::blob::sha256_hex;
use crate::error::{EngineError, Result};
use crate::platform::{
    DocumentShare, DocumentShareInput, PlatformRecord, RecordScope, UserDataScope,
    UserDataScopeInput,
};
use chrono::Utc;
use ovf_core::FieldType;
use std::collections::BTreeSet;
use uuid::Uuid;

fn identity_key(parts: &[&str]) -> String {
    // JSON encoding keeps identifiers containing separators unambiguous.
    sha256_hex(
        serde_json::to_string(parts)
            .expect("string array serializes")
            .as_bytes(),
    )
}

impl DocumentService {
    async fn validate_record_scope(&self, tenant: Uuid, scope: &RecordScope) -> Result<()> {
        if scope.allowed_values.is_empty()
            || scope.allowed_values.len() > 100
            || scope
                .allowed_values
                .iter()
                .any(|v| v.is_empty() || v.len() > 200)
        {
            return Err(EngineError::BadRequest(
                "scope must contain 1..100 link values, each at most 200 bytes".into(),
            ));
        }
        let (_, registered) = self
            .resolve_standalone_doctype(tenant, &scope.app, &scope.doctype)
            .await?;
        if !registered
            .metadata
            .fields
            .iter()
            .any(|f| f.name == scope.field && f.field_type == FieldType::Link && !f.target_doctype.as_deref().is_some_and(|t|t.starts_with('@')))
        {
            return Err(EngineError::BadRequest(
                "data scope must reference a current Link field".into(),
            ));
        }
        Ok(())
    }

    pub(super) async fn apply_record_security(&self, actor: Principal) -> Result<Principal> {
        let records = self
            .store
            .platform_records_by_subject(actor.tenant_id(), "data_scope", actor.user_id(), 1001)
            .await?;
        if records.len() > 1000 {
            return Err(EngineError::Denied);
        }
        let mut scopes = self.organization_scopes(&actor).await?;
        for record in records {
            let scope: UserDataScope =
                serde_json::from_value(record.payload).map_err(|_| EngineError::Denied)?;
            if scope.user_id != actor.user_id() {
                return Err(EngineError::Denied);
            }
            if scope.enabled {
                // A disabled app denies its document APIs, but must not prevent
                // authentication or administration of the rest of the tenant.
                // Keep the stored scope so re-enabling never broadens access.
                if self
                    .application_is_enabled(actor.tenant_id(), &scope.scope.app)
                    .await?
                {
                    self.validate_record_scope(actor.tenant_id(), &scope.scope)
                        .await
                        .map_err(|_| EngineError::Denied)?;
                }
                scopes.push(scope.scope);
            }
        }
        if scopes.len() > 100 {
            return Err(EngineError::Denied);
        }
        let records = self
            .store
            .platform_records_by_subject(actor.tenant_id(), "share", actor.user_id(), 1001)
            .await?;
        if records.len() > 1000 {
            return Err(EngineError::Denied);
        }
        let mut shares = BTreeSet::new();
        for record in records {
            let share: DocumentShare =
                serde_json::from_value(record.payload).map_err(|_| EngineError::Denied)?;
            if share.user_id != actor.user_id() {
                return Err(EngineError::Denied);
            }
            if share.enabled && share.expires_at.is_none_or(|t| t > Utc::now()) {
                let rules = self
                    .store
                    .list_permissions_for_doctype(actor.tenant_id(), &share.app, &share.doctype)
                    .await?;
                if actor_matching_rules(&actor, &rules)
                    .iter()
                    .any(|r| r.allow_read)
                {
                    shares.insert(share.document_id);
                }
            }
        }
        Ok(actor.with_record_security(scopes, shares))
    }

    pub async fn list_user_data_scopes(
        &self,
        actor: &Principal,
        user_id: &str,
    ) -> Result<Vec<UserDataScope>> {
        self.authorizer.authorize(
            actor,
            actor.tenant_id(),
            "_system",
            "data_scopes",
            None,
            Action::ManageSchema,
        )?;
        if user_id.trim().is_empty() || user_id.len() > 200 {
            return Err(EngineError::BadRequest("user_id is required".into()));
        }
        let rows = self
            .store
            .platform_records_by_subject(actor.tenant_id(), "data_scope", user_id, 1001)
            .await?;
        if rows.len() > 1000 {
            return Err(EngineError::BadRequest(
                "scope directory exceeds supported limit".into(),
            ));
        }
        rows.into_iter()
            .map(|row| {
                let mut scope: UserDataScope = serde_json::from_value(row.payload)
                    .map_err(|e| EngineError::Internal(e.to_string()))?;
                scope.revision = row.revision;
                Ok(scope)
            })
            .collect()
    }

    pub async fn upsert_user_data_scope(
        &self,
        actor: &Principal,
        mut input: UserDataScopeInput,
    ) -> Result<UserDataScope> {
        self.authorizer.authorize(
            actor,
            actor.tenant_id(),
            "_system",
            "data_scopes",
            None,
            Action::ManageSchema,
        )?;
        crate::platform::validate_revision(input.expected_revision)?;
        input.user_id = input.user_id.trim().into();
        let user = self
            .store
            .read_tenant_user(actor.tenant_id(), &input.user_id)
            .await?
            .ok_or_else(|| {
                EngineError::BadRequest("scope recipient must be a tenant member".into())
            })?;
        if input.enabled && user.status != "active" {
            return Err(EngineError::BadRequest(
                "scope recipient must be active".into(),
            ));
        }
        let values: BTreeSet<_> = input.allowed_values.into_iter().collect();
        let scope = RecordScope {
            app: input.app,
            doctype: input.doctype,
            field: input.field,
            allowed_values: values.into_iter().collect(),
        };
        if scope.app.is_empty()
            || scope.app.len() > 128
            || scope.doctype.is_empty()
            || scope.doctype.len() > 128
            || scope.field.is_empty()
            || scope.field.len() > 128
            || scope.allowed_values.len() > 100
            || scope
                .allowed_values
                .iter()
                .any(|v| v.is_empty() || v.len() > 200)
        {
            return Err(EngineError::BadRequest(
                "invalid data scope identifiers or values".into(),
            ));
        }
        if input.enabled {
            self.validate_record_scope(actor.tenant_id(), &scope)
                .await?;
        }
        let key = identity_key(&[&input.user_id, &scope.app, &scope.doctype, &scope.field]);
        let all = self
            .store
            .platform_records_by_subject(actor.tenant_id(), "data_scope", &input.user_id, 1001)
            .await?;
        if all.len() > 1000 || (all.len() == 1000 && !all.iter().any(|r| r.key == key)) {
            return Err(EngineError::BadRequest(
                "too many scope definitions for this user".into(),
            ));
        }
        if input.enabled
            && all
                .iter()
                .filter(|r| r.key != key && r.payload["enabled"] == true)
                .count()
                >= 100
        {
            return Err(EngineError::BadRequest(
                "at most 100 active field scopes per user".into(),
            ));
        }
        let result = UserDataScope {
            key: key.clone(),
            user_id: input.user_id.clone(),
            scope,
            enabled: input.enabled,
            revision: input.expected_revision.unwrap_or(0) + 1,
            updated_by: actor.user_id().into(),
            updated_at: Utc::now(),
        };
        let record = PlatformRecord {
            tenant_id: actor.tenant_id(),
            kind: "data_scope".into(),
            key,
            scope: input.user_id,
            revision: result.revision,
            payload: serde_json::to_value(&result)
                .map_err(|e| EngineError::Internal(e.to_string()))?,
            updated_by: actor.user_id().into(),
            updated_at: result.updated_at,
        };
        self.store
            .save_platform_record(record, input.expected_revision, None)
            .await?;
        Ok(result)
    }

    // Delegation is explicit and restricted to the original owner. Receiving
    // a read share never grants the right to forward that share.
    async fn share_source(&self, actor: &Principal, app: &str, doctype: &str, id: Uuid) -> Result<crate::model::DocumentRecord> {
        if actor.capability_role_names().contains(&"admin") {
            return self.read(actor, app, doctype, id).await;
        }
        if !actor.can_access_workbench() {return Err(EngineError::Denied);}
        let doc = self.read_with_operations(actor, app, doctype, id, &[crate::model::DataAction::Share]).await?;
        if doc.created_by != actor.user_id() {return Err(EngineError::Denied);}
        Ok(doc)
    }

    pub async fn list_document_shares(
        &self,
        actor: &Principal,
        app: &str,
        doctype: &str,
        id: Uuid,
    ) -> Result<Vec<DocumentShare>> {
        self.share_source(actor, app, doctype, id).await?;
        let rows = self
            .store
            .platform_records(actor.tenant_id(), "share", &id.to_string(), 1001)
            .await?;
        if rows.len() > 1000 {
            return Err(EngineError::BadRequest(
                "document share directory exceeds supported limit".into(),
            ));
        }
        rows.into_iter()
            .map(|row| {
                let mut share: DocumentShare = serde_json::from_value(row.payload)
                    .map_err(|e| EngineError::Internal(e.to_string()))?;
                share.revision = row.revision;
                Ok(share)
            })
            .collect()
    }

    pub async fn upsert_document_share(
        &self,
        actor: &Principal,
        app: &str,
        doctype: &str,
        id: Uuid,
        mut input: DocumentShareInput,
    ) -> Result<DocumentShare> {
        let doc = self.share_source(actor, app, doctype, id).await?;
        crate::platform::validate_revision(input.expected_revision)?;
        input.user_id = input.user_id.trim().into();
        let user = self
            .store
            .read_tenant_user(actor.tenant_id(), &input.user_id)
            .await?
            .ok_or_else(|| {
                EngineError::BadRequest("share recipient must be a tenant member".into())
            })?;
        if input.enabled {
            if user.status != "active" || input.expires_at.is_some_and(|t| t <= Utc::now()) {
                return Err(EngineError::BadRequest(
                    "enabled shares require an active recipient and a future expiration".into(),
                ));
            }
            let recipient = self
                .resolve_principal(Principal::from_verified(
                    actor.tenant_id(),
                    user.user_id.clone(),
                    [crate::auth::Role::Viewer],
                )?)
                .await?;
            self.authorizer.authorize(
                &recipient,
                actor.tenant_id(),
                app,
                doctype,
                Some(id),
                Action::Read,
            )?;
            let rules = self
                .store
                .list_permissions_for_doctype(actor.tenant_id(), app, doctype)
                .await?;
            if !actor_matching_rules(&recipient, &rules)
                .iter()
                .any(|r| r.allow_read)
            {
                return Err(EngineError::BadRequest(
                    "recipient requires an explicit DocType read grant".into(),
                ));
            }
            hidden_fields_for_actor(&recipient, &rules)?;
            recipient.check_record_scopes(app, doctype, &doc.data)?;
        }
        let key = identity_key(&[&input.user_id, &id.to_string()]);
        let all = self
            .store
            .platform_records_by_subject(actor.tenant_id(), "share", &input.user_id, 1001)
            .await?;
        if all.len() > 1000 || (all.len() == 1000 && !all.iter().any(|r| r.key == key)) {
            return Err(EngineError::BadRequest(
                "at most 1000 shares per user".into(),
            ));
        }
        let result = DocumentShare {
            key: key.clone(),
            user_id: input.user_id,
            app: app.into(),
            doctype: doctype.into(),
            document_id: id,
            enabled: input.enabled,
            expires_at: input.expires_at,
            revision: input.expected_revision.unwrap_or(0) + 1,
            created_by: actor.user_id().into(),
            updated_at: Utc::now(),
        };
        let record = PlatformRecord {
            tenant_id: actor.tenant_id(),
            kind: "share".into(),
            key,
            scope: id.to_string(),
            revision: result.revision,
            payload: serde_json::to_value(&result)
                .map_err(|e| EngineError::Internal(e.to_string()))?,
            updated_by: actor.user_id().into(),
            updated_at: result.updated_at,
        };
        self.store
            .save_platform_record(record, input.expected_revision, None)
            .await?;
        Ok(result)
    }
}
