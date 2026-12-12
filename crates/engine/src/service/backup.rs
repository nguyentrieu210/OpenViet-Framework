use super::admin::sha256_hex_json;
use super::DocumentService;
use crate::auth::Principal;
use crate::authz::Action;
use crate::backup::{table_count, validate_rows, MAX_BACKUP_BYTES};
use crate::blob::sha256_hex;
use crate::error::{EngineError, Result};
use crate::model::{BackupSnapshotSummary, RestoreSnapshotReport};
use crate::store::CreateBackupSnapshotParams;
use base64::{engine::general_purpose::STANDARD, Engine};
use chrono::Utc;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::BTreeMap;
use uuid::Uuid;

#[derive(Debug, Clone, Serialize, Deserialize)]
struct BackupBlob {
    storage_key: String,
    sha256_hex: String,
    data_base64: String,
}

fn validated_blobs(tenant_id: Uuid, payload: &Value) -> Result<Vec<(String, Vec<u8>)>> {
    if payload.get("tenant_id").and_then(Value::as_str) != Some(tenant_id.to_string().as_str()) {
        return Err(EngineError::Denied);
    }
    if payload.get("format_version").and_then(Value::as_str) != Some("2.0.0")
        || payload.to_string().len() > MAX_BACKUP_BYTES
    {
        return Err(EngineError::BadRequest(
            "unsupported or oversized tenant backup".into(),
        ));
    }
    validate_rows(tenant_id, &payload["tables"])?;
    let attachments = payload["tables"]["attachment"]
        .as_array()
        .ok_or_else(|| EngineError::BadRequest("missing attachment inventory".into()))?;
    let blobs: Vec<BackupBlob> = serde_json::from_value(payload["blobs"].clone())
        .map_err(|e| EngineError::BadRequest(e.to_string()))?;
    let mut expected = BTreeMap::new();
    for attachment in attachments {
        let id = attachment["id"]
            .as_str()
            .and_then(|v| Uuid::parse_str(v).ok())
            .ok_or_else(|| EngineError::BadRequest("invalid attachment id".into()))?;
        let hash = attachment["sha256_hex"]
            .as_str()
            .filter(|s| s.len() == 64 && s.bytes().all(|b| b.is_ascii_hexdigit()))
            .ok_or_else(|| EngineError::BadRequest("invalid attachment checksum".into()))?;
        let key = attachment["storage_key"]
            .as_str()
            .ok_or_else(|| EngineError::BadRequest("missing attachment key".into()))?;
        if !crate::providers::matches_key(key, &format!("{id}_{hash}")) {
            return Err(EngineError::BadRequest(
                "attachment storage identity mismatch".into(),
            ));
        }
        let size = attachment["size_bytes"]
            .as_i64()
            .filter(|n| *n >= 0)
            .ok_or_else(|| EngineError::BadRequest("invalid attachment size".into()))?;
        if expected
            .insert(key.to_string(), (hash.to_string(), size))
            .is_some()
        {
            return Err(EngineError::BadRequest(
                "duplicate attachment storage key".into(),
            ));
        }
    }
    if blobs.len() != expected.len() {
        return Err(EngineError::BadRequest(
            "backup attachment bytes are incomplete".into(),
        ));
    }
    let mut decoded = Vec::new();
    for blob in blobs {
        let (hash, size) = expected
            .remove(&blob.storage_key)
            .ok_or_else(|| EngineError::BadRequest("unexpected or duplicate backup blob".into()))?;
        let bytes = STANDARD
            .decode(blob.data_base64)
            .map_err(|_| EngineError::BadRequest("invalid backup blob encoding".into()))?;
        if blob.sha256_hex != hash
            || sha256_hex(&bytes) != hash
            || i64::try_from(bytes.len()).ok() != Some(size)
        {
            return Err(EngineError::Conflict(
                "backup attachment checksum failed".into(),
            ));
        }
        decoded.push((blob.storage_key, bytes));
    }
    Ok(decoded)
}

impl DocumentService {
    pub(super) async fn capture_complete_backup(&self, tenant_id: Uuid) -> Result<Value> {
        let _blob_guard = self.store.lock_blob_operations(tenant_id).await?;
        let tables = self.store.export_tenant_backup(tenant_id).await?;
        let mut blobs = Vec::new();
        let mut size = tables.to_string().len();
        for attachment in tables["attachment"]
            .as_array()
            .ok_or_else(|| EngineError::Internal("missing attachment inventory".into()))?
        {
            let key = attachment["storage_key"]
                .as_str()
                .ok_or_else(|| EngineError::Internal("missing attachment key".into()))?;
            let bytes = self.blobs.get(tenant_id, key).await?;
            let digest = sha256_hex(&bytes);
            if attachment["sha256_hex"].as_str() != Some(digest.as_str())
                || attachment["size_bytes"].as_u64() != Some(bytes.len() as u64)
            {
                return Err(EngineError::Conflict(
                    "attachment changed or is corrupt; backup was not created".into(),
                ));
            }
            size = size.saturating_add(bytes.len().saturating_mul(4) / 3 + 128);
            if size > MAX_BACKUP_BYTES {
                return Err(EngineError::BadRequest(
                    "tenant backup exceeds 64 MiB; use infrastructure backup".into(),
                ));
            }
            blobs.push(BackupBlob {
                storage_key: key.into(),
                sha256_hex: digest,
                data_base64: STANDARD.encode(bytes),
            });
        }
        let payload = json!({"format_version":"2.0.0","tenant_id":tenant_id,"captured_at":Utc::now(),"tables":tables,"blobs":blobs});
        validated_blobs(tenant_id, &payload)?;
        Ok(payload)
    }

    pub async fn import_backup_snapshot(
        &self,
        actor: &Principal,
        label: Option<String>,
        checksum: &str,
        payload: Value,
    ) -> Result<BackupSnapshotSummary> {
        self.authorizer.authorize(
            actor,
            actor.tenant_id(),
            "_system",
            "backups",
            None,
            Action::ManageSchema,
        )?;
        if sha256_hex_json(&payload)? != checksum {
            return Err(EngineError::Conflict(
                "backup checksum verification failed".into(),
            ));
        }
        validated_blobs(actor.tenant_id(), &payload)?;
        let label = label.unwrap_or_else(|| "Imported complete tenant backup".into());
        if label.trim().is_empty() || label.len() > 200 {
            return Err(EngineError::BadRequest("invalid backup label".into()));
        }
        let document_count = table_count(&payload["tables"], "document") as i32;
        let custom_doctype_count = table_count(&payload["tables"], "custom_doctype") as i32;
        self.store
            .create_backup_snapshot(CreateBackupSnapshotParams {
                tenant_id: actor.tenant_id(),
                label,
                checksum_sha256: checksum.into(),
                document_count,
                custom_doctype_count,
                payload,
                actor_id: actor.user_id().into(),
            })
            .await
    }

    pub(super) async fn restore_complete_backup(
        &self,
        actor: &Principal,
        id: Uuid,
        payload: &Value,
    ) -> Result<RestoreSnapshotReport> {
        let blobs = validated_blobs(actor.tenant_id(), payload)?;
        let rows = &payload["tables"];
        let _blob_guard = self.store.lock_blob_operations(actor.tenant_id()).await?;
        self.store
            .restore_tenant_backup(actor.tenant_id(), rows, true)
            .await?;
        // File writes precede the database transaction. Failure can leave an orphan
        // with the original content address, but never a record pointing to missing bytes.
        for (key, bytes) in &blobs {
            match self.blobs.get(actor.tenant_id(), key).await {
                Ok(existing) if existing == *bytes => {}
                Ok(_) => {
                    return Err(EngineError::Conflict(
                        "existing attachment content differs from backup".into(),
                    ))
                }
                Err(EngineError::NotFound) => {
                    self.blobs
                        .put(actor.tenant_id(), key, bytes.clone())
                        .await?
                }
                Err(err) => return Err(err),
            }
        }
        self.store
            .restore_tenant_backup(actor.tenant_id(), rows, false)
            .await?;
        self.store
            .mark_backup_snapshot_status(actor.tenant_id(), id, "restored")
            .await?;
        self.track_tenant(actor.tenant_id()).await;
        Ok(RestoreSnapshotReport {
            snapshot_id: id,
            checksum_verified: true,
            documents_restored: table_count(rows, "document"),
            audits_restored: table_count(rows, "document_audit"),
            attachments_restored: blobs.len(),
            custom_doctypes_restored: table_count(rows, "custom_doctype"),
            saved_reports_restored: table_count(rows, "saved_report"),
            permissions_restored: table_count(rows, "doctype_permission"),
            tenant_users_restored: table_count(rows, "tenant_user"),
            installed_apps_restored: table_count(rows, "installed_app"),
            restored_at: Utc::now(),
        })
    }
}
