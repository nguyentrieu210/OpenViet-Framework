use super::PgDocumentStore;
use crate::archives::*;
use crate::error::{EngineError, Result};
use async_trait::async_trait;
use chrono::{Duration, Utc};
use serde_json::Value;
use sqlx::{Postgres, Transaction};
use uuid::Uuid;

fn decode<T: serde::de::DeserializeOwned>(value: Value) -> Result<T> {
    serde_json::from_value(value).map_err(|e| EngineError::Internal(e.to_string()))
}
fn encode<T: serde::Serialize>(value: &T) -> Result<Value> {
    serde_json::to_value(value).map_err(|e| EngineError::Internal(e.to_string()))
}

impl PgDocumentStore {
    async fn archive_transaction(&self, tenant: Uuid) -> Result<Transaction<'_, Postgres>> {
        let mut tx = self.pool.begin().await?;
        sqlx::query("SELECT set_config('app.tenant_id',$1,true)")
            .bind(tenant.to_string())
            .execute(&mut *tx)
            .await?;
        Ok(tx)
    }

    async fn archive_progress(
        &self,
        tenant: Uuid,
        id: Uuid,
        lease: Uuid,
        rows: u64,
        bytes: u64,
        chunks: u64,
    ) -> Result<()> {
        let mut record = self.archive_read(tenant, id).await?;
        if record.status != "running" || record.lease_token != Some(lease) {
            return Err(EngineError::Conflict(
                "archive cancelled or lease replaced".into(),
            ));
        }
        let revision = record.revision;
        record.rows = rows;
        record.bytes = bytes;
        record.chunks = chunks;
        record.lease_until = Some(Utc::now() + Duration::minutes(15));
        self.archive_save(record, revision).await?;
        Ok(())
    }
}

// The service authorizes before starting work. This storage fence repeats the
// relevant directory checks in the SERIALIZABLE transaction so revocation during
// a long restore cannot race the final commit. Updated rows cause serialization
// failure; the final row locks last only for the commit, not the whole restore.
async fn verify_restore_requester(
    tx: &mut Transaction<'_, Postgres>,
    record: &BackupArchive,
    lock: bool,
) -> Result<()> {
    let suffix = if lock { " FOR UPDATE" } else { "" };
    let membership: Option<String> = sqlx::query_scalar(&format!(
        "SELECT status FROM ovf.identity_membership WHERE tenant_id=$1 AND user_id=$2{suffix}"
    ))
    .bind(record.tenant_id)
    .bind(&record.requested_by)
    .fetch_optional(&mut **tx)
    .await?;
    if membership
        .as_deref()
        .is_some_and(|status| status != "active")
    {
        return Err(EngineError::Denied);
    }
    let user: Option<Value> = sqlx::query_scalar(&format!(
        "SELECT to_jsonb(u) FROM ovf.tenant_user u WHERE tenant_id=$1 AND user_id=$2{suffix}"
    ))
    .bind(record.tenant_id)
    .bind(&record.requested_by)
    .fetch_optional(&mut **tx)
    .await?;
    let Some(user) = user else {
        return if record.requester_directory_bound || membership.is_some() {
            Err(EngineError::Denied)
        } else {
            Ok(())
        };
    };
    if user["status"].as_str() != Some("active") || user["user_type"].as_str() != Some("system") {
        return Err(EngineError::Denied);
    }
    let roles = user["roles"].as_array().ok_or(EngineError::Denied)?;
    let mut administrator = false;
    for role in roles {
        let role = role.as_str().ok_or(EngineError::Denied)?;
        if role == "admin" {
            administrator = true;
        } else if crate::auth::Role::parse(role).is_none() {
            let profile: Option<Value> = sqlx::query_scalar(&format!(
                "SELECT payload FROM ovf.platform_record WHERE tenant_id=$1 AND kind='role' AND key=$2{suffix}"
            )).bind(record.tenant_id).bind(role).fetch_optional(&mut **tx).await?;
            let profile = profile.ok_or(EngineError::Denied)?;
            administrator |= profile["enabled"].as_bool() == Some(true)
                && profile["capability_roles"]
                    .as_array()
                    .is_some_and(|roles| roles.iter().any(|r| r.as_str() == Some("admin")));
        }
    }
    if administrator {
        Ok(())
    } else {
        Err(EngineError::Denied)
    }
}

async fn write_chunk(
    tx: &mut Transaction<'_, Postgres>,
    tenant: Uuid,
    id: Uuid,
    chunk: &ArchiveChunk,
) -> Result<()> {
    validate_chunk(tenant, chunk)?;
    sqlx::query("INSERT INTO ovf.backup_archive_chunk (tenant_id,archive_id,chunk_index,info,payload) VALUES($1,$2,$3,$4,$5)")
        .bind(tenant).bind(id).bind(chunk.info.index as i64).bind(encode(&chunk.info)?).bind(&chunk.data)
        .execute(&mut **tx).await?;
    Ok(())
}

fn make_chunk(index: u64, name: &str, data: Vec<u8>, rows: u64) -> ArchiveChunk {
    ArchiveChunk {
        info: ArchiveChunkInfo {
            index,
            kind: "table".into(),
            name: name.into(),
            rows,
            bytes: data.len() as u64,
            sha256: crate::blob::sha256_hex(&data),
        },
        data,
    }
}

#[async_trait]
impl ArchiveStore for PgDocumentStore {
    async fn try_lock_archive_job(&self, tenant: Uuid, id: Uuid) -> Result<Option<Box<dyn Send>>> {
        // This transaction touches no archive rows. Heartbeats therefore cannot
        // invalidate the SERIALIZABLE restore snapshot. Drop/crash releases it.
        let mut tx = self.pool.begin().await?;
        let acquired: bool =
            sqlx::query_scalar("SELECT pg_try_advisory_xact_lock(hashtextextended($1,0))")
                .bind(format!("ovf.archive-job:{tenant}:{id}"))
                .fetch_one(&mut *tx)
                .await?;
        if !acquired {
            return Ok(None);
        }
        Ok(Some(Box::new(tx)))
    }
    async fn archive_create(&self, record: BackupArchive) -> Result<BackupArchive> {
        let mut tx = self.archive_transaction(record.tenant_id).await?;
        // A first archive must remain discoverable after a crash immediately
        // following this commit, before any best-effort service notification.
        sqlx::query("INSERT INTO ovf.tenant_index(tenant_id,last_seen_at) VALUES($1,now()) ON CONFLICT(tenant_id) DO UPDATE SET last_seen_at=now()")
            .bind(record.tenant_id).execute(&mut *tx).await?;
        sqlx::query(
            "INSERT INTO ovf.backup_archive(tenant_id,id,data,revision) VALUES($1,$2,$3,$4)",
        )
        .bind(record.tenant_id)
        .bind(record.id)
        .bind(encode(&record)?)
        .bind(record.revision)
        .execute(&mut *tx)
        .await?;
        tx.commit().await?;
        Ok(record)
    }
    async fn archive_read(&self, tenant: Uuid, id: Uuid) -> Result<BackupArchive> {
        let mut tx = self.archive_transaction(tenant).await?;
        let value: Option<Value> =
            sqlx::query_scalar("SELECT data FROM ovf.backup_archive WHERE tenant_id=$1 AND id=$2")
                .bind(tenant)
                .bind(id)
                .fetch_optional(&mut *tx)
                .await?;
        tx.commit().await?;
        decode(value.ok_or(EngineError::NotFound)?)
    }
    async fn archive_list(
        &self,
        tenant: Uuid,
        offset: u32,
        limit: u32,
    ) -> Result<Vec<BackupArchive>> {
        let mut tx = self.archive_transaction(tenant).await?;
        let values: Vec<Value> = sqlx::query_scalar("SELECT data FROM ovf.backup_archive WHERE tenant_id=$1 ORDER BY data->>'created_at' DESC,id LIMIT $2 OFFSET $3")
            .bind(tenant).bind(i64::from(limit.min(100))).bind(i64::from(offset)).fetch_all(&mut *tx).await?;
        tx.commit().await?;
        values.into_iter().map(decode).collect()
    }
    async fn archive_save(
        &self,
        mut record: BackupArchive,
        expected_revision: i64,
    ) -> Result<BackupArchive> {
        record.revision = expected_revision + 1;
        record.updated_at = Utc::now();
        let mut tx = self.archive_transaction(record.tenant_id).await?;
        let result = sqlx::query("UPDATE ovf.backup_archive SET data=$3,revision=$4 WHERE tenant_id=$1 AND id=$2 AND revision=$5")
            .bind(record.tenant_id).bind(record.id).bind(encode(&record)?).bind(record.revision).bind(expected_revision).execute(&mut *tx).await?;
        if result.rows_affected() != 1 {
            return Err(EngineError::Conflict(
                "archive changed; refresh and retry".into(),
            ));
        }
        tx.commit().await?;
        Ok(record)
    }
    async fn archive_delete(&self, tenant: Uuid, id: Uuid) -> Result<()> {
        let mut tx = self.archive_transaction(tenant).await?;
        sqlx::query("DELETE FROM ovf.backup_archive WHERE tenant_id=$1 AND id=$2 AND data->>'status' NOT IN ('running','queued','restore_queued')")
            .bind(tenant).bind(id).execute(&mut *tx).await?;
        tx.commit().await?;
        Ok(())
    }
    async fn archive_chunks(
        &self,
        tenant: Uuid,
        id: Uuid,
        offset: u64,
        limit: u32,
    ) -> Result<Vec<ArchiveChunkInfo>> {
        let mut tx = self.archive_transaction(tenant).await?;
        let rows: Vec<Value> = sqlx::query_scalar("SELECT info FROM ovf.backup_archive_chunk WHERE tenant_id=$1 AND archive_id=$2 AND chunk_index >= $3 ORDER BY chunk_index LIMIT $4")
            .bind(tenant).bind(id).bind(offset.min(i64::MAX as u64) as i64).bind(i64::from(limit.min(100))).fetch_all(&mut *tx).await?;
        tx.commit().await?;
        rows.into_iter().map(decode).collect()
    }
    async fn archive_chunk(&self, tenant: Uuid, id: Uuid, index: u64) -> Result<ArchiveChunk> {
        let mut tx = self.archive_transaction(tenant).await?;
        let row: Option<(Value, Vec<u8>)> = sqlx::query_as("SELECT info,payload FROM ovf.backup_archive_chunk WHERE tenant_id=$1 AND archive_id=$2 AND chunk_index=$3")
            .bind(tenant).bind(id).bind(index.min(i64::MAX as u64) as i64).fetch_optional(&mut *tx).await?;
        tx.commit().await?;
        let (info, data) = row.ok_or(EngineError::NotFound)?;
        Ok(ArchiveChunk {
            info: decode(info)?,
            data,
        })
    }
    async fn archive_blob(&self, tenant: Uuid, id: Uuid, key: &str) -> Result<ArchiveChunk> {
        let mut tx = self.archive_transaction(tenant).await?;
        let rows: Vec<(Value,Vec<u8>)> = sqlx::query_as("SELECT info,payload FROM ovf.backup_archive_chunk WHERE tenant_id=$1 AND archive_id=$2 AND info->>'kind'='blob' AND info->>'name'=$3 LIMIT 2")
            .bind(tenant).bind(id).bind(key).fetch_all(&mut *tx).await?;
        tx.commit().await?;
        if rows.len() != 1 {
            return Err(EngineError::BadRequest(
                "missing or duplicate archive attachment".into(),
            ));
        }
        let (info, data) = rows.into_iter().next().ok_or(EngineError::NotFound)?;
        Ok(ArchiveChunk {
            info: decode(info)?,
            data,
        })
    }
    async fn archive_put_chunk(
        &self,
        tenant: Uuid,
        id: Uuid,
        chunk: ArchiveChunk,
        lease: Option<Uuid>,
    ) -> Result<()> {
        validate_chunk(tenant, &chunk)?;
        let mut tx = self.archive_transaction(tenant).await?;
        let value: Option<Value> = sqlx::query_scalar(
            "SELECT data FROM ovf.backup_archive WHERE tenant_id=$1 AND id=$2 FOR UPDATE",
        )
        .bind(tenant)
        .bind(id)
        .fetch_optional(&mut *tx)
        .await?;
        let mut record: BackupArchive = decode(value.ok_or(EngineError::NotFound)?)?;
        if (lease.is_some() && (record.lease_token != lease || record.status != "running"))
            || (lease.is_none() && record.status != "uploading")
        {
            return Err(EngineError::Conflict("archive is not writable".into()));
        }
        let existing: Option<(Value,Vec<u8>)> = sqlx::query_as("SELECT info,payload FROM ovf.backup_archive_chunk WHERE tenant_id=$1 AND archive_id=$2 AND chunk_index=$3")
            .bind(tenant).bind(id).bind(chunk.info.index as i64).fetch_optional(&mut *tx).await?;
        if let Some((info, data)) = existing {
            if info != encode(&chunk.info)? || data != chunk.data {
                return Err(EngineError::Conflict("archive chunk retry differs".into()));
            }
        } else {
            let stats: (i64,i64,i64) = sqlx::query_as("SELECT count(*),coalesce(sum(octet_length(payload)),0)::bigint,coalesce(sum((info->>'rows')::bigint),0)::bigint FROM ovf.backup_archive_chunk WHERE tenant_id=$1 AND archive_id=$2")
                .bind(tenant).bind(id).fetch_one(&mut *tx).await?;
            if chunk.info.index != stats.0 as u64 {
                return Err(EngineError::Conflict(
                    "upload the next sequential archive chunk".into(),
                ));
            }
            if stats.1 as u64 + chunk.info.bytes > archive_storage_quota() {
                return Err(EngineError::BadRequest(
                    "archive storage quota exceeded".into(),
                ));
            }
            write_chunk(&mut tx, tenant, id, &chunk).await?;
            record.chunks = stats.0 as u64 + 1;
            record.bytes = stats.1 as u64 + chunk.info.bytes;
            record.rows = stats.2 as u64 + chunk.info.rows;
            record.revision += 1;
            record.updated_at = Utc::now();
            sqlx::query(
                "UPDATE ovf.backup_archive SET data=$3,revision=$4 WHERE tenant_id=$1 AND id=$2",
            )
            .bind(tenant)
            .bind(id)
            .bind(encode(&record)?)
            .bind(record.revision)
            .execute(&mut *tx)
            .await?;
        }
        tx.commit().await?;
        Ok(())
    }
    async fn archive_clear_chunks(&self, tenant: Uuid, id: Uuid, lease: Uuid) -> Result<()> {
        let mut tx = self.archive_transaction(tenant).await?;
        let value: Value = sqlx::query_scalar(
            "SELECT data FROM ovf.backup_archive WHERE tenant_id=$1 AND id=$2 FOR UPDATE",
        )
        .bind(tenant)
        .bind(id)
        .fetch_one(&mut *tx)
        .await?;
        let record: BackupArchive = decode(value)?;
        if record.lease_token != Some(lease) || record.status != "running" {
            return Err(EngineError::Conflict("archive lease replaced".into()));
        }
        sqlx::query("DELETE FROM ovf.backup_archive_chunk WHERE tenant_id=$1 AND archive_id=$2")
            .bind(tenant)
            .bind(id)
            .execute(&mut *tx)
            .await?;
        tx.commit().await?;
        Ok(())
    }
    async fn archive_capture_tables(&self, tenant: Uuid, id: Uuid, lease: Uuid) -> Result<()> {
        let mut tx = self.pool.begin().await?;
        sqlx::query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ")
            .execute(&mut *tx)
            .await?;
        sqlx::query("SELECT set_config('app.tenant_id',$1,true)")
            .bind(tenant.to_string())
            .execute(&mut *tx)
            .await?;
        let (mut index, mut total_rows, mut total_bytes) = (0u64, 0u64, 0u64);
        for (table, keys) in crate::backup::TABLES {
            sqlx::query(&format!("DECLARE ovf_backup_cursor NO SCROLL CURSOR FOR SELECT to_jsonb(t) FROM ovf.{table} t WHERE tenant_id=$1 ORDER BY {}",keys.join(",")))
                .bind(tenant).execute(&mut *tx).await?;
            let mut data = Vec::new();
            let mut count = 0u64;
            let table_start = index;
            loop {
                let batch: Vec<Value> =
                    sqlx::query_scalar("FETCH FORWARD 8 FROM ovf_backup_cursor")
                        .fetch_all(&mut *tx)
                        .await?;
                if batch.is_empty() {
                    break;
                }
                for row in batch {
                    validate_archive_row(tenant, table, &row)?;
                    let mut line = serde_json::to_vec(&row)
                        .map_err(|e| EngineError::Internal(e.to_string()))?;
                    line.push(b'\n');
                    if line.len() > ARCHIVE_MAX_ROW_BYTES {
                        return Err(EngineError::BadRequest(
                            "single archive row exceeds 8 MiB".into(),
                        ));
                    }
                    if count > 0
                        && (data.len() + line.len() > ARCHIVE_CHUNK_BYTES
                            || count >= ARCHIVE_BATCH_ROWS as u64)
                    {
                        let chunk = make_chunk(index, table, std::mem::take(&mut data), count);
                        write_chunk(&mut tx, tenant, id, &chunk).await?;
                        index += 1;
                        count = 0;
                    }
                    total_rows += 1;
                    total_bytes += line.len() as u64;
                    if total_bytes > archive_storage_quota() {
                        return Err(EngineError::BadRequest(
                            "archive storage quota exceeded".into(),
                        ));
                    }
                    data.extend(line);
                    count += 1;
                }
                self.archive_progress(tenant, id, lease, total_rows, total_bytes, index)
                    .await?;
            }
            if count > 0 || index == table_start {
                write_chunk(&mut tx, tenant, id, &make_chunk(index, table, data, count)).await?;
                index += 1;
            }
            sqlx::query("CLOSE ovf_backup_cursor")
                .execute(&mut *tx)
                .await?;
            self.archive_progress(tenant, id, lease, total_rows, total_bytes, index)
                .await?;
        }
        tx.commit().await?;
        self.archive_progress(tenant, id, lease, total_rows, total_bytes, index)
            .await?;
        Ok(())
    }
    async fn archive_record_restore_blob(
        &self,
        tenant: Uuid,
        id: Uuid,
        lease: Uuid,
        index: u64,
    ) -> Result<()> {
        let mut tx = self.archive_transaction(tenant).await?;
        let value: Value = sqlx::query_scalar(
            "SELECT data FROM ovf.backup_archive WHERE tenant_id=$1 AND id=$2 FOR UPDATE",
        )
        .bind(tenant)
        .bind(id)
        .fetch_one(&mut *tx)
        .await?;
        let current: BackupArchive = decode(value)?;
        if current.status != "running"
            || current.phase != "restore"
            || current.lease_token != Some(lease)
        {
            return Err(EngineError::Conflict(
                "archive restore cancelled or lease lost".into(),
            ));
        }
        let marked = sqlx::query(
            "INSERT INTO ovf.backup_archive_restore_blob (tenant_id, archive_id, lease_token, chunk_index)
             SELECT tenant_id, archive_id, $3, chunk_index FROM ovf.backup_archive_chunk
             WHERE tenant_id=$1 AND archive_id=$2 AND chunk_index=$4 AND info->>'kind'='blob'
             ON CONFLICT DO NOTHING",
        )
        .bind(tenant)
        .bind(id)
        .bind(lease)
        .bind(index.min(i64::MAX as u64) as i64)
        .execute(&mut *tx)
        .await?;
        if marked.rows_affected() != 1 {
            return Err(EngineError::Conflict(
                "archive blob write was not journaled".into(),
            ));
        }
        tx.commit().await?;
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
        let mut tx = self.archive_transaction(tenant).await?;
        let rows: Vec<(i64, String)> = sqlx::query_as(
            "SELECT journal.chunk_index, chunk.info->>'name'
             FROM ovf.backup_archive_restore_blob journal
             JOIN ovf.backup_archive_chunk chunk USING (tenant_id, archive_id, chunk_index)
             WHERE journal.tenant_id=$1 AND journal.archive_id=$2 AND journal.lease_token=$3
               AND journal.chunk_index >= $4
               AND NOT EXISTS (
                   SELECT 1 FROM ovf.attachment attachment
                   WHERE attachment.tenant_id=journal.tenant_id AND attachment.storage_key=chunk.info->>'name'
               )
             ORDER BY journal.chunk_index LIMIT $5",
        )
        .bind(tenant)
        .bind(id)
        .bind(lease)
        .bind(offset.min(i64::MAX as u64) as i64)
        .bind(i64::from(limit.min(100)))
        .fetch_all(&mut *tx)
        .await?;
        tx.commit().await?;
        Ok(rows
            .into_iter()
            .map(|(index, key)| (index as u64, key))
            .collect())
    }

    async fn archive_clear_restore_blobs(&self, tenant: Uuid, id: Uuid, lease: Uuid) -> Result<()> {
        let mut tx = self.archive_transaction(tenant).await?;
        sqlx::query("DELETE FROM ovf.backup_archive_restore_blob WHERE tenant_id=$1 AND archive_id=$2 AND lease_token=$3")
            .bind(tenant).bind(id).bind(lease).execute(&mut *tx).await?;
        tx.commit().await?;
        Ok(())
    }

    async fn archive_restore_tables(&self, tenant: Uuid, id: Uuid, lease: Uuid) -> Result<()> {
        let requester = self.archive_read(tenant, id).await?;
        let mut tx = self.pool.begin().await?;
        sqlx::query("SET TRANSACTION ISOLATION LEVEL SERIALIZABLE")
            .execute(&mut *tx)
            .await?;
        sqlx::query("SELECT set_config('app.tenant_id',$1,true)")
            .bind(tenant.to_string())
            .execute(&mut *tx)
            .await?;
        sqlx::query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))")
            .bind(format!("ovf.restore:{tenant}"))
            .execute(&mut *tx)
            .await?;

        verify_restore_requester(&mut tx, &requester, false).await?;
        for (table, keys) in crate::backup::TABLES {
            let columns:Vec<String>=sqlx::query_scalar("SELECT column_name::text FROM information_schema.columns WHERE table_schema='ovf' AND table_name=$1 ORDER BY column_name")
                .bind(table).fetch_all(&mut *tx).await?;
            sqlx::query(
                "CREATE TEMP TABLE ovf_archive_seen (key jsonb PRIMARY KEY) ON COMMIT DROP",
            )
            .execute(&mut *tx)
            .await?;
            sqlx::query("DECLARE ovf_restore_cursor NO SCROLL CURSOR FOR SELECT info,payload FROM ovf.backup_archive_chunk WHERE tenant_id=$1 AND archive_id=$2 AND info->>'kind'='table' AND info->>'name'=$3 ORDER BY chunk_index")
                .bind(tenant).bind(id).bind(table).execute(&mut *tx).await?;
            loop {
                let batch: Vec<(Value, Vec<u8>)> =
                    sqlx::query_as("FETCH FORWARD 1 FROM ovf_restore_cursor")
                        .fetch_all(&mut *tx)
                        .await?;
                if batch.is_empty() {
                    break;
                }
                for (info, data) in batch {
                    let chunk = ArchiveChunk {
                        info: decode(info)?,
                        data,
                    };
                    validate_chunk(tenant, &chunk)?;
                    let rows: Vec<Value> = chunk
                        .data
                        .split(|b| *b == b'\n')
                        .filter(|s| !s.is_empty())
                        .map(serde_json::from_slice)
                        .collect::<std::result::Result<_, _>>()
                        .map_err(|e| EngineError::BadRequest(e.to_string()))?;
                    let mut seen_keys = Vec::with_capacity(rows.len());
                    for row in &rows {
                        let mut names: Vec<String> = row
                            .as_object()
                            .ok_or_else(|| {
                                EngineError::BadRequest("archive row is not an object".into())
                            })?
                            .keys()
                            .cloned()
                            .collect();
                        names.sort();
                        if names != columns {
                            return Err(EngineError::BadRequest(format!(
                                "archive schema differs for {table}"
                            )));
                        }
                        let key = Value::Array(keys.iter().map(|k| row[*k].clone()).collect());
                        seen_keys.push(key);
                    }
                    sqlx::query("INSERT INTO ovf_archive_seen(key) SELECT value FROM jsonb_array_elements($1)")
                        .bind(encode(&seen_keys)?).execute(&mut *tx).await?;
                    let join = keys
                        .iter()
                        .map(|k| format!("existing_row.{k}=incoming.{k}"))
                        .collect::<Vec<_>>()
                        .join(" AND ");
                    let conflict:bool=sqlx::query_scalar(&format!("SELECT EXISTS(SELECT 1 FROM jsonb_populate_recordset(NULL::ovf.{table},$1) incoming JOIN ovf.{table} existing_row ON {join} WHERE to_jsonb(existing_row) IS DISTINCT FROM to_jsonb(incoming))"))
                        .bind(encode(&rows)?).fetch_one(&mut *tx).await?;
                    if conflict {
                        return Err(EngineError::Conflict(format!(
                            "restore would overwrite changed records in {table}"
                        )));
                    }
                    sqlx::query(&format!("INSERT INTO ovf.{table} SELECT * FROM jsonb_populate_recordset(NULL::ovf.{table},$1) ON CONFLICT ({}) DO NOTHING",keys.join(",")))
                        .bind(encode(&rows)?).execute(&mut *tx).await?;
                    let record = self.archive_read(tenant, id).await?;
                    if record.status != "running" || record.lease_token != Some(lease) {
                        return Err(EngineError::Conflict(
                            "restore cancelled before commit".into(),
                        ));
                    }
                }
            }
            sqlx::query("CLOSE ovf_restore_cursor")
                .execute(&mut *tx)
                .await?;
            sqlx::query("DROP TABLE ovf_archive_seen")
                .execute(&mut *tx)
                .await?;
        }
        let value: Value = sqlx::query_scalar(
            "SELECT data FROM ovf.backup_archive WHERE tenant_id=$1 AND id=$2 FOR UPDATE",
        )
        .bind(tenant)
        .bind(id)
        .fetch_one(&mut *tx)
        .await?;
        let mut current: BackupArchive = decode(value)?;
        if current.lease_token != Some(lease) || current.status != "running" {
            return Err(EngineError::Conflict(
                "restore cancelled before commit".into(),
            ));
        }
        // Match the membership/directory mutation lock. A mutation committed
        // after this transaction's snapshot is rejected by the locking reads.
        sqlx::query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))")
            .bind(format!("ovf-organization:{tenant}"))
            .execute(&mut *tx)
            .await?;
        verify_restore_requester(&mut tx, &requester, true).await?;
        current.status = "restored".into();
        current.lease_token = None;
        current.lease_until = None;
        current.revision += 1;
        current.updated_at = Utc::now();
        sqlx::query(
            "UPDATE ovf.backup_archive SET data=$3,revision=$4 WHERE tenant_id=$1 AND id=$2",
        )
        .bind(tenant)
        .bind(id)
        .bind(encode(&current)?)
        .bind(current.revision)
        .execute(&mut *tx)
        .await?;
        sqlx::query(
            "DELETE FROM ovf.backup_archive_restore_blob WHERE tenant_id=$1 AND archive_id=$2",
        )
        .bind(tenant)
        .bind(id)
        .execute(&mut *tx)
        .await?;
        tx.commit().await?;
        Ok(())
    }
}
