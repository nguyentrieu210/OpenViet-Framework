//! Platform Administration Services (v1.2.0):
//! - Identity & User/Role Directory
//! - Application Installer & Upgrade Manager
//! - Tenant-Scoped Logical Backup & Restore Manager
use super::DocumentService;
use crate::auth::Principal;
use crate::authz::Action;
use crate::error::{EngineError, Result};
use crate::model::{
    AppCatalogStatus, BackupSnapshotRecord, BackupSnapshotSummary, CreateBackupInput,
    DocTypePermissionRule, InstallAppInput, InstalledAppRecord, RestoreSnapshotReport,
    SavedReport, TenantUserRecord, UpsertPermissionInput, UpsertSavedReportInput,
    UpsertTenantUserInput,
};
use crate::store::CreateBackupSnapshotParams;
use chrono::Utc;
use ovf_core::DocType;
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::collections::{BTreeMap, BTreeSet};
use std::fmt::Write;
use uuid::Uuid;

const ALLOWED_ROLES: [&str; 4] = ["viewer", "editor", "approver", "admin"];

fn write_canonical_json(value: &Value, buf: &mut Vec<u8>) -> Result<()> {
    match value {
        Value::Null | Value::Bool(_) | Value::Number(_) | Value::String(_) => {
            serde_json::to_writer(&mut *buf, value)
                .map_err(|e| EngineError::Internal(e.to_string()))?;
        }
        Value::Array(items) => {
            buf.push(b'[');
            for (idx, item) in items.iter().enumerate() {
                if idx > 0 {
                    buf.push(b',');
                }
                write_canonical_json(item, buf)?;
            }
            buf.push(b']');
        }
        Value::Object(map) => {
            buf.push(b'{');
            let mut keys: Vec<&String> = map.keys().collect();
            keys.sort();
            for (idx, k) in keys.into_iter().enumerate() {
                if idx > 0 {
                    buf.push(b',');
                }
                serde_json::to_writer(&mut *buf, k)
                    .map_err(|e| EngineError::Internal(e.to_string()))?;
                buf.push(b':');
                write_canonical_json(&map[k], buf)?;
            }
            buf.push(b'}');
        }
    }
    Ok(())
}

fn sha256_hex_json(payload: &Value) -> Result<String> {
    let mut bytes = Vec::new();
    write_canonical_json(payload, &mut bytes)?;
    let digest = Sha256::digest(&bytes);
    let mut out = String::with_capacity(64);
    for b in digest {
        let _ = write!(&mut out, "{b:02x}");
    }
    Ok(out)
}

impl DocumentService {
    // --- Identity & User/Role Directory ---

    pub async fn list_tenant_users(&self, actor: &Principal) -> Result<Vec<TenantUserRecord>> {
        self.authorizer.authorize(
            actor,
            actor.tenant_id(),
            "_system",
            "identity",
            None,
            Action::ManageSchema,
        )?;
        self.store.list_tenant_users(actor.tenant_id()).await
    }

    pub async fn upsert_tenant_user(
        &self,
        actor: &Principal,
        mut input: UpsertTenantUserInput,
    ) -> Result<TenantUserRecord> {
        self.authorizer.authorize(
            actor,
            actor.tenant_id(),
            "_system",
            "identity",
            None,
            Action::ManageSchema,
        )?;
        input.user_id = input.user_id.trim().to_string();
        input.display_name = input.display_name.trim().to_string();
        input.email = input
            .email
            .map(|e| e.trim().to_string())
            .filter(|e| !e.is_empty());
        if input.user_id.is_empty() || input.user_id.len() > 200 {
            return Err(EngineError::BadRequest(
                "user_id must be 1..=200 characters".into(),
            ));
        }
        if input.display_name.is_empty() || input.display_name.len() > 200 {
            return Err(EngineError::BadRequest(
                "display_name must be 1..=200 characters".into(),
            ));
        }
        if let Some(ref email) = input.email {
            if email.len() > 320 || !email.contains('@') {
                return Err(EngineError::BadRequest(
                    "email must be a valid address (<= 320 chars)".into(),
                ));
            }
        }
        if !matches!(input.status.as_str(), "active" | "suspended") {
            return Err(EngineError::BadRequest(
                "status must be 'active' or 'suspended'".into(),
            ));
        }
        let mut clean_roles = BTreeSet::new();
        for role in &input.roles {
            let r = role.trim().to_ascii_lowercase();
            if !ALLOWED_ROLES.contains(&r.as_str()) {
                return Err(EngineError::BadRequest(format!(
                    "unsupported role '{role}'; allowed: viewer, editor, approver, admin"
                )));
            }
            clean_roles.insert(r);
        }
        if clean_roles.is_empty() {
            clean_roles.insert("viewer".into());
        }
        input.roles = clean_roles.into_iter().collect();

        self.store
            .upsert_tenant_user(actor.tenant_id(), input, actor.user_id())
            .await
    }

    pub async fn delete_tenant_user(&self, actor: &Principal, user_id: &str) -> Result<()> {
        self.authorizer.authorize(
            actor,
            actor.tenant_id(),
            "_system",
            "identity",
            None,
            Action::ManageSchema,
        )?;
        let trimmed = user_id.trim();
        if trimmed.is_empty() {
            return Err(EngineError::BadRequest("user_id cannot be empty".into()));
        }
        if trimmed == actor.user_id() {
            return Err(EngineError::BadRequest(
                "cannot delete the currently authenticated admin user".into(),
            ));
        }
        self.store
            .delete_tenant_user(actor.tenant_id(), trimmed)
            .await
    }

    // --- Application Installer & Upgrade Manager ---

    pub async fn list_app_catalog(&self, actor: &Principal) -> Result<Vec<AppCatalogStatus>> {
        self.authorizer.authorize(
            actor,
            actor.tenant_id(),
            "_system",
            "apps",
            None,
            Action::List,
        )?;
        let installed: BTreeMap<String, InstalledAppRecord> = self
            .store
            .list_installed_apps(actor.tenant_id())
            .await?
            .into_iter()
            .map(|r| (r.app_id.clone(), r))
            .collect();

        let mut catalog = Vec::new();
        for manifest in self.registry.applications() {
            let available_version = manifest.version.to_string();
            let rec = installed.get(&manifest.id);
            let installed_version = rec.map(|r| r.installed_version.clone());
            let upgrade_available = installed_version
                .as_deref()
                .is_some_and(|v| v != available_version);
            catalog.push(AppCatalogStatus {
                app_id: manifest.id.clone(),
                name: manifest.label.clone(),
                available_version,
                doctype_count: manifest.doctypes.len(),
                installed: rec.is_some(),
                installed_version,
                upgrade_available,
                enabled: rec.map(|r| r.enabled).unwrap_or(false),
                settings: rec
                    .map(|r| r.settings.clone())
                    .unwrap_or_else(|| json!({})),
                upgraded_at: rec.map(|r| r.upgraded_at),
            });
        }
        Ok(catalog)
    }

    pub async fn install_or_upgrade_app(
        &self,
        actor: &Principal,
        input: InstallAppInput,
    ) -> Result<InstalledAppRecord> {
        self.authorizer.authorize(
            actor,
            actor.tenant_id(),
            "_system",
            "apps",
            None,
            Action::ManageSchema,
        )?;
        let app_id = input.app_id.trim();
        let manifest = self
            .registry
            .applications()
            .into_iter()
            .find(|a| a.id == app_id)
            .ok_or_else(|| {
                EngineError::BadRequest(format!("application '{app_id}' is not in registry"))
            })?;
        if !input.settings.is_object() {
            return Err(EngineError::BadRequest(
                "app settings must be a JSON object".into(),
            ));
        }
        let enabled = input.enabled.unwrap_or(true);
        let version_str = manifest.version.to_string();
        self.store
            .upsert_installed_app(
                actor.tenant_id(),
                &manifest.id,
                &version_str,
                enabled,
                input.settings,
                actor.user_id(),
            )
            .await
    }

    pub async fn uninstall_app(&self, actor: &Principal, app_id: &str) -> Result<()> {
        self.authorizer.authorize(
            actor,
            actor.tenant_id(),
            "_system",
            "apps",
            None,
            Action::ManageSchema,
        )?;
        self.store
            .delete_installed_app(actor.tenant_id(), app_id.trim())
            .await
    }

    // --- Backup & Restore Manager ---

    pub async fn list_backup_snapshots(
        &self,
        actor: &Principal,
        limit: Option<u32>,
    ) -> Result<Vec<BackupSnapshotSummary>> {
        self.authorizer.authorize(
            actor,
            actor.tenant_id(),
            "_system",
            "backups",
            None,
            Action::ManageSchema,
        )?;
        let bounded = limit.unwrap_or(30).clamp(1, 100);
        self.store
            .list_backup_snapshots(actor.tenant_id(), bounded)
            .await
    }

    pub async fn create_backup_snapshot(
        &self,
        actor: &Principal,
        input: CreateBackupInput,
    ) -> Result<BackupSnapshotSummary> {
        self.authorizer.authorize(
            actor,
            actor.tenant_id(),
            "_system",
            "backups",
            None,
            Action::ManageSchema,
        )?;
        let tenant_id = actor.tenant_id();
        let label = input
            .label
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty())
            .unwrap_or_else(|| format!("Snapshot {}", Utc::now().format("%Y-%m-%d %H:%M UTC")));
        if label.len() > 200 {
            return Err(EngineError::BadRequest(
                "backup label must be <= 200 characters".into(),
            ));
        }

        let custom_doctypes = self.store.list_custom_doctypes(tenant_id).await?;
        let permissions = self.store.list_permissions(tenant_id).await?;
        let saved_reports = self.store.list_saved_reports(tenant_id).await?;
        let tenant_users = self.store.list_tenant_users(tenant_id).await?;
        let installed_apps = self.store.list_installed_apps(tenant_id).await?;
        let document_count = self.store.count_tenant_documents(tenant_id).await?;

        let payload = json!({
            "format_version": "1.2.0",
            "tenant_id": tenant_id,
            "captured_at": Utc::now(),
            "document_count": document_count,
            "custom_doctypes": custom_doctypes,
            "permissions": permissions,
            "saved_reports": saved_reports,
            "tenant_users": tenant_users,
            "installed_apps": installed_apps,
        });
        let checksum = sha256_hex_json(&payload)?;
        let custom_count = i32::try_from(custom_doctypes.len()).unwrap_or(i32::MAX);

        self.store
            .create_backup_snapshot(CreateBackupSnapshotParams {
                tenant_id,
                label,
                checksum_sha256: checksum,
                document_count,
                custom_doctype_count: custom_count,
                payload,
                actor_id: actor.user_id().to_string(),
            })
            .await
    }

    pub async fn read_backup_snapshot(
        &self,
        actor: &Principal,
        id: Uuid,
    ) -> Result<BackupSnapshotRecord> {
        self.authorizer.authorize(
            actor,
            actor.tenant_id(),
            "_system",
            "backups",
            Some(id),
            Action::ManageSchema,
        )?;
        self.store
            .read_backup_snapshot(actor.tenant_id(), id)
            .await
    }

    pub async fn restore_backup_snapshot(
        &self,
        actor: &Principal,
        id: Uuid,
    ) -> Result<RestoreSnapshotReport> {
        self.authorizer.authorize(
            actor,
            actor.tenant_id(),
            "_system",
            "backups",
            Some(id),
            Action::ManageSchema,
        )?;
        let tenant_id = actor.tenant_id();
        let snapshot = self.store.read_backup_snapshot(tenant_id, id).await?;
        let computed = sha256_hex_json(&snapshot.payload)?;
        if computed != snapshot.summary.checksum_sha256 {
            return Err(EngineError::Conflict(
                "backup snapshot checksum verification failed".into(),
            ));
        }
        if snapshot
            .payload
            .get("tenant_id")
            .and_then(Value::as_str)
            .is_some_and(|tid| tid != tenant_id.to_string())
        {
            return Err(EngineError::Denied);
        }

        let custom_doctypes: Vec<DocType> = snapshot
            .payload
            .get("custom_doctypes")
            .cloned()
            .map(serde_json::from_value)
            .transpose()
            .map_err(|e| EngineError::BadRequest(format!("invalid custom_doctypes in snapshot: {e}")))?
            .unwrap_or_default();
        let permissions: Vec<DocTypePermissionRule> = snapshot
            .payload
            .get("permissions")
            .cloned()
            .map(serde_json::from_value)
            .transpose()
            .map_err(|e| EngineError::BadRequest(format!("invalid permissions in snapshot: {e}")))?
            .unwrap_or_default();
        let saved_reports: Vec<SavedReport> = snapshot
            .payload
            .get("saved_reports")
            .cloned()
            .map(serde_json::from_value)
            .transpose()
            .map_err(|e| EngineError::BadRequest(format!("invalid saved_reports in snapshot: {e}")))?
            .unwrap_or_default();
        let tenant_users: Vec<TenantUserRecord> = snapshot
            .payload
            .get("tenant_users")
            .cloned()
            .map(serde_json::from_value)
            .transpose()
            .map_err(|e| EngineError::BadRequest(format!("invalid tenant_users in snapshot: {e}")))?
            .unwrap_or_default();
        let installed_apps: Vec<InstalledAppRecord> = snapshot
            .payload
            .get("installed_apps")
            .cloned()
            .map(serde_json::from_value)
            .transpose()
            .map_err(|e| EngineError::BadRequest(format!("invalid installed_apps in snapshot: {e}")))?
            .unwrap_or_default();

        let existing_custom: BTreeSet<String> = self
            .store
            .list_custom_doctypes(tenant_id)
            .await?
            .into_iter()
            .map(|d| d.name)
            .collect();

        let mut custom_restored = 0usize;
        for doc in custom_doctypes {
            if existing_custom.contains(&doc.name) {
                self.store
                    .update_custom_doctype(
                        tenant_id,
                        doc,
                        actor.user_id(),
                        Some("restored from backup snapshot"),
                    )
                    .await?;
            } else {
                self.store
                    .create_custom_doctype(tenant_id, doc, actor.user_id())
                    .await?;
            }
            custom_restored += 1;
        }

        let mut perms_restored = 0usize;
        for p in permissions {
            self.store
                .upsert_permission(
                    tenant_id,
                    UpsertPermissionInput {
                        app: p.app,
                        doctype: p.doctype,
                        role: p.role,
                        allow_read: p.allow_read,
                        allow_create: p.allow_create,
                        allow_update: p.allow_update,
                        allow_submit: p.allow_submit,
                        allow_cancel: p.allow_cancel,
                        hidden_fields: p.hidden_fields,
                        readonly_fields: p.readonly_fields,
                    },
                    actor.user_id(),
                )
                .await?;
            perms_restored += 1;
        }

        let mut reports_restored = 0usize;
        for r in saved_reports {
            self.store
                .upsert_saved_report(
                    tenant_id,
                    UpsertSavedReportInput {
                        name: r.name,
                        label: r.label,
                        app: r.app,
                        doctype: r.doctype,
                        columns: r.columns,
                        group_by: r.group_by,
                        aggregate_field: r.aggregate_field,
                        aggregate_op: r.aggregate_op,
                        status_filter: r.status_filter,
                        chart_type: r.chart_type,
                    },
                    actor.user_id(),
                )
                .await?;
            reports_restored += 1;
        }

        let mut users_restored = 0usize;
        for u in tenant_users {
            self.store
                .upsert_tenant_user(
                    tenant_id,
                    UpsertTenantUserInput {
                        user_id: u.user_id,
                        display_name: u.display_name,
                        email: u.email,
                        roles: u.roles,
                        status: u.status,
                    },
                    actor.user_id(),
                )
                .await?;
            users_restored += 1;
        }

        let mut apps_restored = 0usize;
        for a in installed_apps {
            self.store
                .upsert_installed_app(
                    tenant_id,
                    &a.app_id,
                    &a.installed_version,
                    a.enabled,
                    a.settings,
                    actor.user_id(),
                )
                .await?;
            apps_restored += 1;
        }

        self.store
            .mark_backup_snapshot_status(tenant_id, id, "restored")
            .await?;

        Ok(RestoreSnapshotReport {
            snapshot_id: id,
            checksum_verified: true,
            custom_doctypes_restored: custom_restored,
            saved_reports_restored: reports_restored,
            permissions_restored: perms_restored,
            tenant_users_restored: users_restored,
            installed_apps_restored: apps_restored,
            restored_at: Utc::now(),
        })
    }

    pub async fn delete_backup_snapshot(&self, actor: &Principal, id: Uuid) -> Result<()> {
        self.authorizer.authorize(
            actor,
            actor.tenant_id(),
            "_system",
            "backups",
            Some(id),
            Action::ManageSchema,
        )?;
        self.store
            .delete_backup_snapshot(actor.tenant_id(), id)
            .await
    }
}
