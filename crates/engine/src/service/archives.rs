use super::DocumentService;
use crate::archives::*;
use crate::auth::{Principal, Role};
use crate::authz::Action;
use crate::error::{EngineError, Result};
use base64::{engine::general_purpose::STANDARD, Engine};
use chrono::{Duration, Utc};
use serde_json::Value;
use std::collections::BTreeMap;
use uuid::Uuid;

impl DocumentService {
    async fn authorize_archive(&self, actor: &Principal) -> Result<()> {
        let actor = self.resolve_principal(actor.clone()).await?;
        self.authorizer.authorize(
            &actor,
            actor.tenant_id(),
            "_system",
            "backups",
            None,
            Action::ManageSchema,
        )
    }

    async fn archive_requester(&self, record: &BackupArchive) -> Result<Principal> {
        if record.requester_directory_bound
            && self
                .store
                .read_tenant_user(record.tenant_id, &record.requested_by)
                .await?
                .is_none()
        {
            return Err(EngineError::Denied);
        }
        let actor = self
            .resolve_principal(Principal::from_verified(
                record.tenant_id,
                record.requested_by.clone(),
                [Role::Admin],
            )?)
            .await?;
        self.authorize_archive(&actor).await?;
        Ok(actor)
    }

    pub async fn create_backup_archive(
        &self,
        actor: &Principal,
        input: ArchiveCreateInput,
    ) -> Result<BackupArchive> {
        self.authorize_archive(actor).await?;
        let label = input
            .label
            .unwrap_or_else(|| "Tenant archive".into())
            .trim()
            .to_string();
        if label.is_empty() || label.len() > 200 {
            return Err(EngineError::BadRequest(
                "archive label must be 1..200 characters".into(),
            ));
        }
        if let Some(manifest) = &input.import_manifest {
            if manifest.format != ARCHIVE_FORMAT || manifest.tenant_id != actor.tenant_id() {
                return Err(EngineError::Denied);
            }
            let expected: Vec<_> = crate::backup::TABLES
                .iter()
                .map(|(t, _)| (*t).to_string())
                .collect();
            if manifest.tables.len() != expected.len()
                || expected.iter().any(|t| !manifest.tables.contains_key(t))
                || manifest.byte_count > archive_storage_quota()
                || manifest.chunk_count > 2_000_000
            {
                return Err(EngineError::BadRequest(
                    "unsupported archive inventory or deployment quota exceeded".into(),
                ));
            }
        }
        let now = Utc::now();
        let importing = input.import_manifest.is_some();
        let record = BackupArchive {
            tenant_id: actor.tenant_id(),
            id: Uuid::new_v4(),
            label,
            status: if importing { "uploading" } else { "queued" }.into(),
            phase: if importing { "import" } else { "capture" }.into(),
            revision: 1,
            requested_by: actor.user_id().into(),
            requester_directory_bound: self
                .store
                .read_tenant_user(actor.tenant_id(), actor.user_id())
                .await?
                .is_some(),
            created_at: now,
            updated_at: now,
            lease_token: None,
            lease_until: None,
            attempts: 0,
            rows: 0,
            bytes: 0,
            chunks: 0,
            error: None,
            manifest: input.import_manifest,
        };
        let record = self.store.archive_create(record).await?;
        self.track_tenant(actor.tenant_id()).await;
        Ok(record)
    }
    pub async fn list_backup_archives(
        &self,
        actor: &Principal,
        offset: u32,
        limit: u32,
    ) -> Result<Vec<BackupArchive>> {
        self.authorize_archive(actor).await?;
        self.store
            .archive_list(actor.tenant_id(), offset, limit.clamp(1, 100))
            .await
    }
    pub async fn read_backup_archive(&self, actor: &Principal, id: Uuid) -> Result<BackupArchive> {
        self.authorize_archive(actor).await?;
        self.store.archive_read(actor.tenant_id(), id).await
    }
    pub async fn backup_archive_chunks(
        &self,
        actor: &Principal,
        id: Uuid,
        offset: u64,
        limit: u32,
    ) -> Result<Vec<ArchiveChunkInfo>> {
        self.read_backup_archive(actor, id).await?;
        self.store
            .archive_chunks(actor.tenant_id(), id, offset, limit.clamp(1, 100))
            .await
    }
    pub async fn backup_archive_chunk(
        &self,
        actor: &Principal,
        id: Uuid,
        index: u64,
    ) -> Result<ArchiveChunkUpload> {
        let record = self.read_backup_archive(actor, id).await?;
        if !matches!(record.status.as_str(), "ready" | "restored") {
            return Err(EngineError::Conflict(
                "archive is not ready to download".into(),
            ));
        }
        let chunk = self
            .store
            .archive_chunk(actor.tenant_id(), id, index)
            .await?;
        validate_chunk(actor.tenant_id(), &chunk)?;
        Ok(ArchiveChunkUpload {
            info: chunk.info,
            data_base64: STANDARD.encode(chunk.data),
        })
    }
    pub async fn upload_backup_archive_chunk(
        &self,
        actor: &Principal,
        id: Uuid,
        input: ArchiveChunkUpload,
    ) -> Result<BackupArchive> {
        let record = self.read_backup_archive(actor, id).await?;
        if record.status != "uploading" {
            return Err(EngineError::Conflict(
                "archive is not accepting uploads".into(),
            ));
        }
        let manifest = record
            .manifest
            .as_ref()
            .ok_or_else(|| EngineError::BadRequest("import manifest missing".into()))?;
        if input.info.index >= manifest.chunk_count
            || input.data_base64.len() > ARCHIVE_MAX_ROW_BYTES * 4 / 3 + 4
        {
            return Err(EngineError::BadRequest(
                "archive chunk exceeds declared inventory".into(),
            ));
        }
        let bytes = STANDARD
            .decode(&input.data_base64)
            .map_err(|_| EngineError::BadRequest("invalid archive chunk encoding".into()))?;
        self.store
            .archive_put_chunk(
                actor.tenant_id(),
                id,
                ArchiveChunk {
                    info: input.info.clone(),
                    data: bytes,
                },
                None,
            )
            .await?;
        self.store.archive_read(actor.tenant_id(), id).await
    }
    pub async fn backup_archive_action(
        &self,
        actor: &Principal,
        id: Uuid,
        action: &str,
    ) -> Result<BackupArchive> {
        let mut record = self.read_backup_archive(actor, id).await?;
        let rev = record.revision;
        match action {
            "cancel" => {
                if !matches!(
                    record.status.as_str(),
                    "queued" | "running" | "uploading" | "restore_queued"
                ) {
                    return Err(EngineError::Conflict(
                        "archive cannot be cancelled in this state".into(),
                    ));
                }
                record.status = "cancelled".into();
                record.lease_token = None;
                record.lease_until = None;
            }
            "resume" => {
                if !matches!(record.status.as_str(), "cancelled" | "failed") {
                    return Err(EngineError::Conflict(
                        "archive is not resumable in this state".into(),
                    ));
                }
                record.status = match record.phase.as_str() {
                    "import" => "uploading",
                    "restore" => "restore_queued",
                    _ => "queued",
                }
                .into();
                record.error = None;
            }
            "finalize" => {
                if record.status != "uploading" {
                    return Err(EngineError::Conflict("archive is not uploading".into()));
                }
                record.status = "queued".into();
                record.phase = "verify".into();
            }
            "restore" => {
                if !matches!(record.status.as_str(), "ready" | "restored") {
                    return Err(EngineError::Conflict(
                        "only a complete verified archive can be restored".into(),
                    ));
                }
                record.status = "restore_queued".into();
                record.phase = "restore".into();
                record.error = None;
                record.requested_by = actor.user_id().into();
                record.requester_directory_bound = self
                    .store
                    .read_tenant_user(actor.tenant_id(), actor.user_id())
                    .await?
                    .is_some();
            }
            _ => return Err(EngineError::BadRequest("unknown archive action".into())),
        }
        self.store.archive_save(record, rev).await
    }
    pub async fn delete_backup_archive(&self, actor: &Principal, id: Uuid) -> Result<()> {
        let record = self.read_backup_archive(actor, id).await?;
        let Some(_job_guard) = self
            .store
            .try_lock_archive_job(actor.tenant_id(), id)
            .await?
        else {
            return Err(EngineError::Conflict(
                "archive worker is still active; retry deletion after it stops".into(),
            ));
        };
        let record = self.store.archive_read(record.tenant_id, record.id).await?;
        if matches!(
            record.status.as_str(),
            "running" | "queued" | "restore_queued"
        ) {
            return Err(EngineError::Conflict(
                "cancel archive before deleting".into(),
            ));
        }
        self.store.archive_delete(actor.tenant_id(), id).await
    }

    async fn inspect_archive(
        &self,
        tenant: Uuid,
        id: Uuid,
        captured_at: chrono::DateTime<Utc>,
    ) -> Result<ArchiveManifest> {
        let mut manifest = ArchiveManifest {
            format: ARCHIVE_FORMAT.into(),
            tenant_id: tenant,
            tables: BTreeMap::new(),
            chunk_count: 0,
            byte_count: 0,
            chain_sha256: empty_chain(),
            captured_at,
        };
        let mut table_position = 0usize;
        let mut blobs_started = false;
        loop {
            let infos = self
                .store
                .archive_chunks(tenant, id, manifest.chunk_count, 100)
                .await?;
            if infos.is_empty() {
                break;
            }
            for info in infos {
                if info.index != manifest.chunk_count {
                    return Err(EngineError::BadRequest("archive sequence has a gap".into()));
                }
                let chunk = self.store.archive_chunk(tenant, id, info.index).await?;
                validate_chunk(tenant, &chunk)?;
                if info.kind == "table" {
                    if blobs_started {
                        return Err(EngineError::BadRequest(
                            "archive tables must precede attachments".into(),
                        ));
                    }
                    let pos = crate::backup::TABLES
                        .iter()
                        .position(|(name, _)| *name == info.name)
                        .ok_or_else(|| EngineError::BadRequest("unknown archive table".into()))?;
                    if pos < table_position {
                        return Err(EngineError::BadRequest(
                            "archive table order differs".into(),
                        ));
                    }
                    table_position = pos;
                    *manifest.tables.entry(info.name.clone()).or_default() += info.rows;
                } else {
                    blobs_started = true;
                }
                manifest.chain_sha256 = next_chain(&manifest.chain_sha256, &info)?;
                manifest.chunk_count += 1;
                manifest.byte_count += info.bytes;
                if manifest.byte_count > archive_storage_quota() {
                    return Err(EngineError::BadRequest(
                        "archive storage quota exceeded".into(),
                    ));
                }
            }
        }
        if manifest.tables.len() != crate::backup::TABLES.len() {
            return Err(EngineError::BadRequest(
                "archive is missing one or more tables".into(),
            ));
        }
        Ok(manifest)
    }

    async fn ensure_archive_restore_active(
        &self,
        tenant: Uuid,
        id: Uuid,
        lease: Uuid,
    ) -> Result<()> {
        let current = self.store.archive_read(tenant, id).await?;
        if current.status != "running" || current.lease_token != Some(lease) {
            return Err(EngineError::Conflict(
                "archive restore cancelled or lease lost".into(),
            ));
        }
        self.archive_requester(&current).await?;
        Ok(())
    }

    async fn verify_archive_blobs(
        &self,
        tenant: Uuid,
        id: Uuid,
        restore_lease: Option<Uuid>,
    ) -> Result<()> {
        let mut offset = 0;
        let mut expected = 0;
        let mut actual = 0;
        loop {
            let infos = self.store.archive_chunks(tenant, id, offset, 100).await?;
            if infos.is_empty() {
                break;
            }
            for info in infos {
                if let Some(lease) = restore_lease {
                    self.ensure_archive_restore_active(tenant, id, lease)
                        .await?;
                }
                offset = info.index + 1;
                if info.kind == "blob" {
                    actual += 1;
                    continue;
                }
                if info.name != "attachment" {
                    continue;
                }
                let chunk = self.store.archive_chunk(tenant, id, info.index).await?;
                for line in chunk.data.split(|b| *b == b'\n').filter(|v| !v.is_empty()) {
                    if let Some(lease) = restore_lease {
                        self.ensure_archive_restore_active(tenant, id, lease)
                            .await?;
                    }
                    let row: Value = serde_json::from_slice(line)
                        .map_err(|e| EngineError::BadRequest(e.to_string()))?;
                    let key = row["storage_key"].as_str().ok_or_else(|| {
                        EngineError::BadRequest("archive attachment key missing".into())
                    })?;
                    let blob = self.store.archive_blob(tenant, id, key).await?;
                    validate_chunk(tenant, &blob)?;
                    if row["sha256_hex"].as_str() != Some(blob.info.sha256.as_str())
                        || row["size_bytes"].as_u64() != Some(blob.info.bytes)
                        || !crate::providers::matches_key(key, &format!("{}_{}", row["id"].as_str().unwrap_or(""), blob.info.sha256))
                    {
                        return Err(EngineError::Conflict(
                            "archive attachment metadata mismatch".into(),
                        ));
                    }
                    if let Some(lease) = restore_lease {
                        match self.blobs.get(tenant, key).await {
                            Ok(existing) if existing == blob.data => {}
                            Ok(_) => {
                                return Err(EngineError::Conflict(
                                    "existing attachment differs from archive".into(),
                                ))
                            }
                            Err(EngineError::NotFound) => {
                                // The preceding lookup may have blocked while a user
                                // cancelled the job or lost administrative access.
                                self.ensure_archive_restore_active(tenant, id, lease)
                                    .await?;
                                // Record the missing key before writing. A failed or
                                // interrupted object-store request can still create it.
                                self.store
                                    .archive_record_restore_blob(tenant, id, lease, blob.info.index)
                                    .await?;
                                self.ensure_archive_restore_active(tenant, id, lease)
                                    .await?;
                                self.blobs.put(tenant, key, blob.data).await?
                            }
                            Err(e) => return Err(e),
                        }
                    }
                    expected += 1;
                }
            }
        }
        if expected != actual {
            return Err(EngineError::BadRequest(
                "archive attachment inventory is incomplete or contains extras".into(),
            ));
        }
        Ok(())
    }

    async fn compensate_archive_blob_writes(
        &self,
        tenant: Uuid,
        id: Uuid,
        lease: Uuid,
    ) -> Result<()> {
        let mut offset = 0;
        let mut failed = 0;
        loop {
            let pending = self
                .store
                .archive_unreferenced_restore_blobs(tenant, id, lease, offset, 100)
                .await?;
            if pending.is_empty() {
                break;
            }
            for (index, key) in pending {
                match self.blobs.delete(tenant, &key).await {
                    Ok(()) | Err(EngineError::NotFound) => {}
                    Err(_) => failed += 1,
                }
                offset = index + 1;
            }
        }
        if failed > 0 {
            return Err(EngineError::Internal(format!(
                "failed to remove {failed} unreferenced archive blobs"
            )));
        }
        self.store
            .archive_clear_restore_blobs(tenant, id, lease)
            .await
    }

    async fn restore_archive_contents(&self, tenant: Uuid, id: Uuid, lease: Uuid) -> Result<()> {
        let _blob_guard = self.store.lock_blob_operations(tenant).await?;
        let result = async {
            self.verify_archive_blobs(tenant, id, Some(lease)).await?;
            self.ensure_archive_restore_active(tenant, id, lease)
                .await?;
            self.store.archive_restore_tables(tenant, id, lease).await
        }
        .await;
        if let Err(error) = result {
            if let Err(cleanup_error) = self.compensate_archive_blob_writes(tenant, id, lease).await
            {
                eprintln!("archive {id} blob cleanup incomplete in tenant {tenant}: {cleanup_error}; reconcile orphan blobs");
            }
            return Err(error);
        }
        Ok(())
    }

    async fn capture_archive(
        &self,
        record: &BackupArchive,
        lease: Uuid,
    ) -> Result<ArchiveManifest> {
        let _guard = self.store.lock_blob_operations(record.tenant_id).await?;
        self.store
            .archive_clear_chunks(record.tenant_id, record.id, lease)
            .await?;
        self.store
            .archive_capture_tables(record.tenant_id, record.id, lease)
            .await?;
        let current = self.store.archive_read(record.tenant_id, record.id).await?;
        let mut index = current.chunks;
        let mut offset = 0;
        while offset < current.chunks {
            let infos = self
                .store
                .archive_chunks(record.tenant_id, record.id, offset, 100)
                .await?;
            if infos.is_empty() {
                return Err(EngineError::Internal("archive table chunk missing".into()));
            }
            for info in infos {
                if info.index >= current.chunks {
                    break;
                }
                offset = info.index + 1;
                if info.kind != "table" || info.name != "attachment" {
                    continue;
                }
                let chunk = self
                    .store
                    .archive_chunk(record.tenant_id, record.id, info.index)
                    .await?;
                for line in chunk.data.split(|b| *b == b'\n').filter(|v| !v.is_empty()) {
                    self.archive_requester(record).await?;
                    let row: Value = serde_json::from_slice(line)
                        .map_err(|e| EngineError::BadRequest(e.to_string()))?;
                    let key = row["storage_key"]
                        .as_str()
                        .ok_or_else(|| EngineError::BadRequest("attachment key missing".into()))?;
                    let data = self.blobs.get(record.tenant_id, key).await?;
                    let sha = crate::blob::sha256_hex(&data);
                    if row["sha256_hex"].as_str() != Some(sha.as_str())
                        || row["size_bytes"].as_u64() != Some(data.len() as u64)
                    {
                        return Err(EngineError::Conflict(
                            "attachment content is corrupt".into(),
                        ));
                    }
                    let blob = ArchiveChunk {
                        info: ArchiveChunkInfo {
                            index,
                            kind: "blob".into(),
                            name: key.into(),
                            rows: 0,
                            bytes: data.len() as u64,
                            sha256: sha,
                        },
                        data,
                    };
                    self.store
                        .archive_put_chunk(record.tenant_id, record.id, blob, Some(lease))
                        .await?;
                    index += 1;
                    self.renew_archive_lease(record.tenant_id, record.id, lease)
                        .await?;
                }
            }
        }
        let manifest = self
            .inspect_archive(record.tenant_id, record.id, Utc::now())
            .await?;
        self.verify_archive_blobs(record.tenant_id, record.id, None)
            .await?;
        Ok(manifest)
    }

    async fn renew_archive_lease(&self, tenant: Uuid, id: Uuid, lease: Uuid) -> Result<()> {
        let mut current = self.store.archive_read(tenant, id).await?;
        let rev = current.revision;
        if current.status != "running" || current.lease_token != Some(lease) {
            return Err(EngineError::Conflict(
                "archive cancelled or lease lost".into(),
            ));
        }
        current.lease_until = Some(Utc::now() + Duration::minutes(15));
        self.store.archive_save(current, rev).await?;
        Ok(())
    }

    pub async fn run_backup_archives(&self, tenant: Uuid, limit: u32) -> Result<u32> {
        let Ok(_job_guard) = self.archive_jobs_lock.try_lock() else {
            return Ok(0);
        };
        let mut completed = 0;
        let mut offset = 0;
        loop {
            let candidates = self.store.archive_list(tenant, offset, 100).await?;
            if candidates.is_empty() {
                break;
            }
            offset += candidates.len() as u32;
            for mut record in candidates {
                if completed >= limit.clamp(1, 20) {
                    return Ok(completed);
                }
                // A live worker owns this database-backed guard even when its
                // timestamp lease expires during a long serializable restore.
                let Some(_archive_job_guard) =
                    self.store.try_lock_archive_job(tenant, record.id).await?
                else {
                    continue;
                };
                record = self.store.archive_read(tenant, record.id).await?;
                let eligible = matches!(record.status.as_str(), "queued" | "restore_queued")
                    || (record.status == "running"
                        && record.lease_until.is_none_or(|until| until < Utc::now()));
                if !eligible {
                    continue;
                }
                let rev = record.revision;
                let lease = Uuid::new_v4();
                record.status = "running".into();
                record.lease_token = Some(lease);
                record.lease_until = Some(Utc::now() + Duration::minutes(15));
                record.attempts += 1;
                record.error = None;
                match self.store.archive_save(record.clone(), rev).await {
                    Ok(claimed) => record = claimed,
                    Err(EngineError::Conflict(_)) => continue,
                    Err(e) => return Err(e),
                }
                let result = async {
                    self.archive_requester(&record).await?;
                    if record.phase == "verify" {
                        let expected = record.manifest.as_ref().ok_or_else(|| {
                            EngineError::BadRequest("archive manifest missing".into())
                        })?;
                        let actual = self
                            .inspect_archive(tenant, record.id, expected.captured_at)
                            .await?;
                        if serde_json::to_value(&actual).ok() != serde_json::to_value(expected).ok()
                        {
                            return Err(EngineError::Conflict(
                                "archive manifest or chunk checksum does not match".into(),
                            ));
                        }
                        self.verify_archive_blobs(tenant, record.id, None).await?;
                        Ok(actual)
                    } else if record.phase == "restore" {
                        let expected = record.manifest.as_ref().ok_or_else(|| {
                            EngineError::BadRequest("archive manifest missing".into())
                        })?;
                        let actual = self
                            .inspect_archive(tenant, record.id, expected.captured_at)
                            .await?;
                        if serde_json::to_value(&actual).ok() != serde_json::to_value(expected).ok()
                        {
                            return Err(EngineError::Conflict("archive checksum changed".into()));
                        }
                        self.restore_archive_contents(tenant, record.id, lease)
                            .await?;
                        Ok(expected.clone())
                    } else {
                        self.capture_archive(&record, lease).await
                    }
                }
                .await;
                let mut current = self.store.archive_read(tenant, record.id).await?;
                if current.status != "running" || current.lease_token != Some(lease) {
                    completed += 1;
                    continue;
                }
                let rev = current.revision;
                current.lease_token = None;
                current.lease_until = None;
                match result {
                    Ok(manifest) => {
                        if let Err(error) = self.archive_requester(&record).await {
                            current.status = "failed".into();
                            current.error = Some(error.to_string());
                        } else {
                            current.status = if record.phase == "restore" {
                                "restored"
                            } else {
                                "ready"
                            }
                            .into();
                            current.rows = manifest.tables.values().sum();
                            current.bytes = manifest.byte_count;
                            current.chunks = manifest.chunk_count;
                            current.manifest = Some(manifest);
                        }
                    }
                    Err(error) => {
                        current.status = "failed".into();
                        current.error = Some(error.to_string().chars().take(500).collect());
                    }
                }
                self.store.archive_save(current, rev).await?;
                completed += 1;
            }
        }
        Ok(completed)
    }
}
