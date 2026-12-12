use super::{memory_backup_rows_with_limits, MemoryDocumentStore};
use crate::archives::*;
use crate::error::{EngineError, Result};
use async_trait::async_trait;
use chrono::Utc;
use serde_json::Value;
use std::collections::{BTreeMap, BTreeSet};
use uuid::Uuid;

#[derive(Default)]
pub(super) struct MemoryArchives {
    job_locks: BTreeMap<(Uuid, Uuid), std::sync::Weak<tokio::sync::Mutex<()>>>,
    records: BTreeMap<(Uuid, Uuid), BackupArchive>,
    chunks: BTreeMap<(Uuid, Uuid, u64), ArchiveChunk>,
    restore_blobs: BTreeSet<(Uuid, Uuid, Uuid, u64)>,
}

#[async_trait]
impl ArchiveStore for MemoryDocumentStore {
    async fn try_lock_archive_job(&self, tenant: Uuid, id: Uuid) -> Result<Option<Box<dyn Send>>> {
        let lock = {
            let mut state = self.archives.write().await;
            state.job_locks.retain(|_, lock| lock.strong_count() > 0);
            if let Some(lock) = state
                .job_locks
                .get(&(tenant, id))
                .and_then(std::sync::Weak::upgrade)
            {
                lock
            } else {
                let lock = std::sync::Arc::new(tokio::sync::Mutex::new(()));
                state
                    .job_locks
                    .insert((tenant, id), std::sync::Arc::downgrade(&lock));
                lock
            }
        };
        Ok(lock
            .try_lock_owned()
            .ok()
            .map(|guard| Box::new(guard) as Box<dyn Send>))
    }
    async fn archive_create(&self, record: BackupArchive) -> Result<BackupArchive> {
        let mut state = self.archives.write().await;
        if state.records.contains_key(&(record.tenant_id, record.id)) {
            return Err(EngineError::Conflict("archive exists".into()));
        }
        state
            .records
            .insert((record.tenant_id, record.id), record.clone());
        Ok(record)
    }
    async fn archive_read(&self, tenant: Uuid, id: Uuid) -> Result<BackupArchive> {
        self.archives
            .read()
            .await
            .records
            .get(&(tenant, id))
            .cloned()
            .ok_or(EngineError::NotFound)
    }
    async fn archive_list(
        &self,
        tenant: Uuid,
        offset: u32,
        limit: u32,
    ) -> Result<Vec<BackupArchive>> {
        let state = self.archives.read().await;
        let mut rows: Vec<_> = state
            .records
            .values()
            .filter(|r| r.tenant_id == tenant)
            .collect();
        rows.sort_by(|a, b| {
            b.created_at
                .cmp(&a.created_at)
                .then_with(|| a.id.cmp(&b.id))
        });
        Ok(rows
            .into_iter()
            .skip(offset as usize)
            .take(limit.min(100) as usize)
            .cloned()
            .collect())
    }
    async fn archive_save(
        &self,
        mut record: BackupArchive,
        expected_revision: i64,
    ) -> Result<BackupArchive> {
        let mut state = self.archives.write().await;
        let old = state
            .records
            .get(&(record.tenant_id, record.id))
            .ok_or(EngineError::NotFound)?;
        if old.revision != expected_revision {
            return Err(EngineError::Conflict(
                "archive changed; refresh and retry".into(),
            ));
        }
        record.revision = expected_revision + 1;
        record.updated_at = Utc::now();
        state
            .records
            .insert((record.tenant_id, record.id), record.clone());
        Ok(record)
    }
    async fn archive_delete(&self, tenant: Uuid, id: Uuid) -> Result<()> {
        let mut state = self.archives.write().await;
        if state
            .records
            .get(&(tenant, id))
            .is_some_and(|r| matches!(r.status.as_str(), "running" | "queued" | "restore_queued"))
        {
            return Err(EngineError::Conflict(
                "cancel archive before deleting".into(),
            ));
        }
        state.records.remove(&(tenant, id));
        state
            .chunks
            .retain(|(tid, aid, _), _| *tid != tenant || *aid != id);
        state
            .restore_blobs
            .retain(|(tid, aid, _, _)| *tid != tenant || *aid != id);
        Ok(())
    }
    async fn archive_chunks(
        &self,
        tenant: Uuid,
        id: Uuid,
        offset: u64,
        limit: u32,
    ) -> Result<Vec<ArchiveChunkInfo>> {
        Ok(self
            .archives
            .read()
            .await
            .chunks
            .iter()
            .filter(|((tid, aid, index), _)| *tid == tenant && *aid == id && *index >= offset)
            .take(limit.min(100) as usize)
            .map(|(_, chunk)| chunk.info.clone())
            .collect())
    }
    async fn archive_chunk(&self, tenant: Uuid, id: Uuid, index: u64) -> Result<ArchiveChunk> {
        self.archives
            .read()
            .await
            .chunks
            .get(&(tenant, id, index))
            .cloned()
            .ok_or(EngineError::NotFound)
    }
    async fn archive_blob(&self, tenant: Uuid, id: Uuid, key: &str) -> Result<ArchiveChunk> {
        let state = self.archives.read().await;
        let mut found = state.chunks.iter().filter(|((tid, aid, _), c)| {
            *tid == tenant && *aid == id && c.info.kind == "blob" && c.info.name == key
        });
        let chunk = found
            .next()
            .map(|(_, c)| c.clone())
            .ok_or_else(|| EngineError::BadRequest("missing archive attachment".into()))?;
        if found.next().is_some() {
            return Err(EngineError::BadRequest(
                "duplicate archive attachment".into(),
            ));
        }
        Ok(chunk)
    }
    async fn archive_put_chunk(
        &self,
        tenant: Uuid,
        id: Uuid,
        chunk: ArchiveChunk,
        lease: Option<Uuid>,
    ) -> Result<()> {
        validate_chunk(tenant, &chunk)?;
        let mut state = self.archives.write().await;
        let record = state
            .records
            .get(&(tenant, id))
            .ok_or(EngineError::NotFound)?;
        if (lease.is_some() && (record.lease_token != lease || record.status != "running"))
            || (lease.is_none() && record.status != "uploading")
        {
            return Err(EngineError::Conflict("archive is not writable".into()));
        }
        if let Some(old) = state.chunks.get(&(tenant, id, chunk.info.index)) {
            if serde_json::to_value(&old.info).ok() != serde_json::to_value(&chunk.info).ok()
                || old.data != chunk.data
            {
                return Err(EngineError::Conflict("archive chunk retry differs".into()));
            }
            return Ok(());
        }
        let mut count = 0;
        let mut bytes = 0;
        let mut rows = 0;
        for ((tid, aid, _), c) in &state.chunks {
            if *tid == tenant && *aid == id {
                count += 1;
                bytes += c.info.bytes;
                rows += c.info.rows;
            }
        }
        if count != chunk.info.index {
            return Err(EngineError::Conflict(
                "upload the next sequential archive chunk".into(),
            ));
        }
        if bytes + chunk.info.bytes > archive_storage_quota() {
            return Err(EngineError::BadRequest(
                "archive storage quota exceeded".into(),
            ));
        }
        let record = state
            .records
            .get_mut(&(tenant, id))
            .ok_or(EngineError::NotFound)?;
        record.chunks = count + 1;
        record.bytes = bytes + chunk.info.bytes;
        record.rows = rows + chunk.info.rows;
        record.revision += 1;
        record.updated_at = Utc::now();
        state.chunks.insert((tenant, id, chunk.info.index), chunk);
        Ok(())
    }
    async fn archive_clear_chunks(&self, tenant: Uuid, id: Uuid, lease: Uuid) -> Result<()> {
        let mut state = self.archives.write().await;
        let record = state
            .records
            .get(&(tenant, id))
            .ok_or(EngineError::NotFound)?;
        if record.lease_token != Some(lease) || record.status != "running" {
            return Err(EngineError::Conflict("archive lease replaced".into()));
        }
        state
            .chunks
            .retain(|(tid, aid, _), _| *tid != tenant || *aid != id);
        state
            .restore_blobs
            .retain(|(tid, aid, _, _)| *tid != tenant || *aid != id);
        Ok(())
    }
    async fn archive_capture_tables(&self, tenant: Uuid, id: Uuid, lease: Uuid) -> Result<()> {
        let rows = memory_backup_rows_with_limits(&*self.state.read().await, tenant, false)?;
        let (mut index, mut total, mut bytes) = (0, 0, 0);
        for (table, _) in crate::backup::TABLES {
            let mut data = Vec::new();
            let mut count = 0;
            let table_start = index;
            for row in rows[*table]
                .as_array()
                .ok_or_else(|| EngineError::Internal("archive table missing".into()))?
            {
                let mut line =
                    serde_json::to_vec(row).map_err(|e| EngineError::Internal(e.to_string()))?;
                line.push(b'\n');
                if count > 0
                    && (data.len() + line.len() > ARCHIVE_CHUNK_BYTES
                        || count >= ARCHIVE_BATCH_ROWS as u64)
                {
                    self.archive_put_chunk(
                        tenant,
                        id,
                        ArchiveChunk {
                            info: ArchiveChunkInfo {
                                index,
                                kind: "table".into(),
                                name: (*table).into(),
                                rows: count,
                                bytes: data.len() as u64,
                                sha256: crate::blob::sha256_hex(&data),
                            },
                            data: std::mem::take(&mut data),
                        },
                        Some(lease),
                    )
                    .await?;
                    index += 1;
                    count = 0;
                }
                total += 1;
                bytes += line.len() as u64;
                data.extend(line);
                count += 1;
            }
            if count > 0 || index == table_start {
                self.archive_put_chunk(
                    tenant,
                    id,
                    ArchiveChunk {
                        info: ArchiveChunkInfo {
                            index,
                            kind: "table".into(),
                            name: (*table).into(),
                            rows: count,
                            bytes: data.len() as u64,
                            sha256: crate::blob::sha256_hex(&data),
                        },
                        data,
                    },
                    Some(lease),
                )
                .await?;
                index += 1;
            }
        }
        let mut record = self.archive_read(tenant, id).await?;
        let rev = record.revision;
        if record.lease_token != Some(lease) || record.status != "running" {
            return Err(EngineError::Conflict("archive cancelled".into()));
        }
        record.rows = total;
        record.bytes = bytes;
        record.chunks = index;
        self.archive_save(record, rev).await?;
        Ok(())
    }
    async fn archive_record_restore_blob(
        &self,
        tenant: Uuid,
        id: Uuid,
        lease: Uuid,
        index: u64,
    ) -> Result<()> {
        let mut state = self.archives.write().await;
        let record = state
            .records
            .get(&(tenant, id))
            .ok_or(EngineError::NotFound)?;
        if record.status != "running"
            || record.phase != "restore"
            || record.lease_token != Some(lease)
        {
            return Err(EngineError::Conflict(
                "archive restore cancelled or lease lost".into(),
            ));
        }
        if state
            .chunks
            .get(&(tenant, id, index))
            .is_none_or(|chunk| chunk.info.kind != "blob")
        {
            return Err(EngineError::NotFound);
        }
        if !state.restore_blobs.insert((tenant, id, lease, index)) {
            return Err(EngineError::Conflict(
                "archive blob write was not journaled".into(),
            ));
        }
        Ok(())
    }

    async fn archive_unreferenced_restore_blobs(
        &self,
        tenant: Uuid,
        id: Uuid,
        lease: Uuid,
        offset: u64,
        limit: u32,
    ) -> Result<Vec<(u64, String)>> {
        let archives = self.archives.read().await;
        let state = self.state.read().await;
        Ok(archives
            .restore_blobs
            .range((tenant, id, lease, offset)..=(tenant, id, lease, u64::MAX))
            .filter_map(|(_, _, _, index)| archives.chunks.get(&(tenant, id, *index)))
            .filter(|chunk| {
                !state.attachments.values().any(|attachment| {
                    attachment.tenant_id == tenant && attachment.storage_key == chunk.info.name
                })
            })
            .take(limit.min(100) as usize)
            .map(|chunk| (chunk.info.index, chunk.info.name.clone()))
            .collect())
    }

    async fn archive_clear_restore_blobs(&self, tenant: Uuid, id: Uuid, lease: Uuid) -> Result<()> {
        self.archives
            .write()
            .await
            .restore_blobs
            .retain(|(tid, aid, attempt, _)| (*tid, *aid, *attempt) != (tenant, id, lease));
        Ok(())
    }

    async fn archive_restore_tables(&self, tenant: Uuid, id: Uuid, lease: Uuid) -> Result<()> {
        let mut tables: serde_json::Map<String, Value> = crate::backup::TABLES
            .iter()
            .map(|(name, _)| ((*name).into(), Value::Array(Vec::new())))
            .collect();
        let mut state = self.archives.write().await;
        let record = state
            .records
            .get(&(tenant, id))
            .ok_or(EngineError::NotFound)?;
        if record.status != "running" || record.lease_token != Some(lease) {
            return Err(EngineError::Conflict("restore lease replaced".into()));
        }
        for ((tid, aid, _), chunk) in &state.chunks {
            if *tid != tenant || *aid != id || chunk.info.kind != "table" {
                continue;
            }
            validate_chunk(tenant, chunk)?;
            let target = tables
                .get_mut(&chunk.info.name)
                .and_then(Value::as_array_mut)
                .ok_or_else(|| EngineError::BadRequest("unknown table".into()))?;
            for line in chunk.data.split(|b| *b == b'\n').filter(|v| !v.is_empty()) {
                target.push(
                    serde_json::from_slice(line)
                        .map_err(|e| EngineError::BadRequest(e.to_string()))?,
                );
            }
        }
        self.restore_memory_backup(tenant, &Value::Object(tables), false, false)
            .await?;
        let record = state
            .records
            .get_mut(&(tenant, id))
            .ok_or(EngineError::NotFound)?;
        record.status = "restored".into();
        record.lease_token = None;
        record.lease_until = None;
        record.revision += 1;
        record.updated_at = Utc::now();
        state
            .restore_blobs
            .retain(|(tid, aid, _, _)| *tid != tenant || *aid != id);
        Ok(())
    }
}
