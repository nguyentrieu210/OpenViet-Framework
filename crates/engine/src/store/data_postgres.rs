use super::*;
use crate::blob::sha256_hex;
use crate::data_operations::*;
use crate::query::{FieldKind, PreparedDocumentQuery, SortDirection};
use sqlx::{QueryBuilder, Row};

fn encode<T: serde::Serialize>(value: &T) -> Result<Value> {
    serde_json::to_value(value).map_err(|e| EngineError::Internal(e.to_string()))
}
fn decode<T: serde::de::DeserializeOwned>(value: Value) -> Result<T> {
    serde_json::from_value(value).map_err(|e| EngineError::Internal(e.to_string()))
}
async fn lock_tenant(tx: &mut Transaction<'_, Postgres>, tenant: Uuid) -> Result<()> {
    sqlx::query("SELECT pg_advisory_xact_lock(hashtextextended($1,140014))")
        .bind(tenant.to_string())
        .execute(&mut **tx)
        .await?;
    Ok(())
}
async fn operation(
    tx: &mut Transaction<'_, Postgres>,
    tenant: Uuid,
    id: Uuid,
    lock: bool,
) -> Result<DataOperation> {
    let sql = if lock {
        "SELECT record FROM ovf.data_operation WHERE tenant_id=$1 AND id=$2 FOR UPDATE"
    } else {
        "SELECT record FROM ovf.data_operation WHERE tenant_id=$1 AND id=$2"
    };
    let value: Value = sqlx::query_scalar(sql)
        .bind(tenant)
        .bind(id)
        .fetch_optional(&mut **tx)
        .await?
        .ok_or(EngineError::NotFound)?;
    decode(value)
}
async fn check_quota(
    tx: &mut Transaction<'_, Postgres>,
    op: &DataOperation,
    limits: &DataOperationLimits,
) -> Result<()> {
    let rows: Vec<Value> =
        sqlx::query_scalar("SELECT record FROM ovf.data_operation WHERE tenant_id=$1 LIMIT 201")
            .bind(op.tenant_id)
            .fetch_all(&mut **tx)
            .await?;
    if rows.len() > 200 {
        return Err(EngineError::BadRequest(
            "tenant data-operation count quota exceeded".into(),
        ));
    }
    let records = rows
        .into_iter()
        .map(decode)
        .collect::<Result<Vec<DataOperation>>>()?;
    if records.len() == 200 && !records.iter().any(|r| r.id == op.id) {
        return Err(EngineError::BadRequest("tenant may retain at most 200 data operations; wait for expiry or remove completed operations".into()));
    }
    enforce_quota(records.into_iter(), op, limits)
}
async fn write_operation(
    tx: &mut Transaction<'_, Postgres>,
    mut op: DataOperation,
) -> Result<DataOperation> {
    op.revision += 1;
    op.updated_at = Utc::now();
    sqlx::query("UPDATE ovf.data_operation SET record=$3,status=$4,revision=$5,lease_token=$6,lease_until=$7,expires_at=$8,updated_at=$9 WHERE tenant_id=$1 AND id=$2")
        .bind(op.tenant_id).bind(op.id).bind(encode(&op)?).bind(op.status.as_str()).bind(op.revision)
        .bind(op.lease_token).bind(op.lease_until).bind(op.expires_at).bind(op.updated_at).execute(&mut **tx).await?;
    Ok(op)
}
fn ordering(builder: &mut QueryBuilder<'_, Postgres>, query: &PreparedDocumentQuery) {
    super::queries::field_expr(builder, &query.sort);
    if matches!(
        query.sort.kind,
        FieldKind::Text | FieldKind::Timestamp | FieldKind::Time
    ) {
        builder.push(" COLLATE \"C\"");
    }
    builder.push(if query.direction == SortDirection::Asc {
        " ASC NULLS LAST"
    } else {
        " DESC NULLS LAST"
    });
    builder.push(", id ASC");
}
#[async_trait]
impl DataOperationStore for PgDocumentStore {
    async fn create_data_operation(
        &self,
        op: DataOperation,
        limits: &DataOperationLimits,
    ) -> Result<DataOperation> {
        let mut tx = self.scoped(op.tenant_id).await?;
        lock_tenant(&mut tx, op.tenant_id).await?;
        // Persist worker discovery in the same transaction as the queue item. A crash
        // before the service's best-effort activity tracking must not strand this tenant.
        sqlx::query("INSERT INTO ovf.tenant_index(tenant_id,last_seen_at) VALUES($1,now()) ON CONFLICT(tenant_id) DO UPDATE SET last_seen_at=now()")
            .bind(op.tenant_id).execute(&mut *tx).await?;
        if let Some(key) = &op.request.idempotency_key {
            let old:Option<Value>=sqlx::query_scalar("SELECT record FROM ovf.data_operation WHERE tenant_id=$1 AND created_by=$2 AND record->'request'->>'idempotency_key'=$3 LIMIT 1")
                .bind(op.tenant_id).bind(&op.created_by).bind(key).fetch_optional(&mut *tx).await?;
            if let Some(old) = old {
                let old: DataOperation = decode(old)?;
                if encode(&old.request)? != encode(&op.request)? {
                    return Err(EngineError::Conflict(
                        "idempotency key was already used for different operation input".into(),
                    ));
                }
                tx.commit().await?;
                return Ok(old);
            }
        }
        check_quota(&mut tx, &op, limits).await?;
        sqlx::query("INSERT INTO ovf.data_operation (tenant_id,id,created_by,status,revision,lease_token,lease_until,expires_at,updated_at,record) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)")
            .bind(op.tenant_id).bind(op.id).bind(&op.created_by).bind(op.status.as_str()).bind(op.revision).bind(op.lease_token)
            .bind(op.lease_until).bind(op.expires_at).bind(op.updated_at).bind(encode(&op)?).execute(&mut *tx).await?;
        tx.commit().await?;
        Ok(op)
    }
    async fn read_data_operation(&self, tenant: Uuid, id: Uuid) -> Result<DataOperation> {
        let mut tx = self.scoped(tenant).await?;
        let op = operation(&mut tx, tenant, id, false).await?;
        tx.commit().await?;
        Ok(op)
    }
    async fn list_data_operations(
        &self,
        tenant: Uuid,
        owner: &str,
        limit: u32,
    ) -> Result<Vec<DataOperation>> {
        let mut tx = self.scoped(tenant).await?;
        let rows:Vec<Value>=sqlx::query_scalar("SELECT record FROM ovf.data_operation WHERE tenant_id=$1 AND created_by=$2 AND expires_at>now() ORDER BY updated_at DESC,id DESC LIMIT $3")
            .bind(tenant).bind(owner).bind(i64::from(limit.min(100))).fetch_all(&mut *tx).await?;
        tx.commit().await?;
        rows.into_iter().map(decode).collect()
    }
    async fn claim_data_operation(&self, tenant: Uuid) -> Result<Option<DataOperation>> {
        let mut tx = self.scoped(tenant).await?;
        let value:Option<Value>=sqlx::query_scalar("SELECT record FROM ovf.data_operation WHERE tenant_id=$1 AND expires_at>now() AND (status='queued' OR(status='running' AND lease_until<now())) ORDER BY updated_at,id LIMIT 1 FOR UPDATE SKIP LOCKED")
            .bind(tenant).fetch_optional(&mut *tx).await?;
        let Some(value) = value else {
            tx.commit().await?;
            return Ok(None);
        };
        let mut op: DataOperation = decode(value)?;
        op.status = DataOperationStatus::Running;
        op.lease_token = Some(Uuid::new_v4());
        op.lease_until = Some(Utc::now() + chrono::Duration::seconds(300));
        let op = write_operation(&mut tx, op).await?;
        tx.commit().await?;
        Ok(Some(op))
    }
    async fn commit_data_operation(
        &self,
        op: DataOperation,
        revision: i64,
        lease: Option<Uuid>,
        chunks: Vec<OperationChunk>,
        groups: Vec<OperationGroup>,
        limits: &DataOperationLimits,
    ) -> Result<DataOperation> {
        let mut tx = self.scoped(op.tenant_id).await?;
        lock_tenant(&mut tx, op.tenant_id).await?;
        verify_update(
            &operation(&mut tx, op.tenant_id, op.id, true).await?,
            revision,
            lease,
        )?;
        check_quota(&mut tx, &op, limits).await?;
        for chunk in chunks {
            let affected=sqlx::query("INSERT INTO ovf.data_operation_chunk (tenant_id,operation_id,stream,sequence,content,sha256,first_row,last_row) VALUES($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT(tenant_id,operation_id,stream,sequence) DO UPDATE SET content=ovf.data_operation_chunk.content WHERE ovf.data_operation_chunk.content=EXCLUDED.content")
                .bind(op.tenant_id).bind(op.id).bind(&chunk.stream).bind(chunk.sequence as i64).bind(&chunk.bytes).bind(sha256_hex(&chunk.bytes))
                .bind(chunk.first_row as i64).bind(chunk.last_row as i64).execute(&mut *tx).await?.rows_affected();
            if affected != 1 {
                return Err(EngineError::Conflict(
                    "chunk sequence already has different content".into(),
                ));
            }
        }
        if !groups.is_empty() {
            let encoded = groups
                .iter()
                .map(|g| Ok((sha256_hex(g.key.as_bytes()), g.key.clone(), encode(g)?)))
                .collect::<Result<Vec<_>>>()?;
            let mut insert=QueryBuilder::new("INSERT INTO ovf.data_operation_group (tenant_id,operation_id,key_hash,key_text,record) ");
            insert.push_values(encoded, |mut values, (hash, key, value)| {
                values
                    .push_bind(op.tenant_id)
                    .push_bind(op.id)
                    .push_bind(hash)
                    .push_bind(key)
                    .push_bind(value);
            });
            insert.push(" ON CONFLICT(tenant_id,operation_id,key_hash) DO UPDATE SET record=EXCLUDED.record WHERE ovf.data_operation_group.key_text=EXCLUDED.key_text");
            if insert.build().execute(&mut *tx).await?.rows_affected() != groups.len() as u64 {
                return Err(EngineError::Conflict("group key hash collision".into()));
            }
        }
        let op = write_operation(&mut tx, op).await?;
        tx.commit().await?;
        Ok(op)
    }
    async fn data_operation_chunk(
        &self,
        tenant: Uuid,
        id: Uuid,
        stream: &str,
        sequence: u64,
    ) -> Result<Option<OperationChunk>> {
        let mut tx = self.scoped(tenant).await?;
        let row=sqlx::query("SELECT content,sha256,first_row,last_row FROM ovf.data_operation_chunk WHERE tenant_id=$1 AND operation_id=$2 AND stream=$3 AND sequence=$4")
            .bind(tenant).bind(id).bind(stream).bind(sequence as i64).fetch_optional(&mut *tx).await?;
        tx.commit().await?;
        row.map(|row| {
            let bytes: Vec<u8> = row.try_get("content")?;
            let digest: String = row.try_get("sha256")?;
            if sha256_hex(&bytes) != digest {
                return Err(EngineError::Internal("data chunk checksum mismatch".into()));
            }
            Ok(OperationChunk {
                stream: stream.into(),
                sequence,
                bytes,
                first_row: row.try_get::<i64, _>("first_row")? as u64,
                last_row: row.try_get::<i64, _>("last_row")? as u64,
            })
        })
        .transpose()
    }
    async fn data_operation_row_chunks(
        &self,
        tenant: Uuid,
        id: Uuid,
        offset: u64,
        limit: u32,
    ) -> Result<Vec<OperationChunk>> {
        let mut tx = self.scoped(tenant).await?;
        let sequences:Vec<i64>=sqlx::query_scalar("SELECT sequence FROM ovf.data_operation_chunk WHERE tenant_id=$1 AND operation_id=$2 AND stream='rows' AND last_row>$3 AND first_row<$4 ORDER BY sequence LIMIT 102")
            .bind(tenant).bind(id).bind(offset as i64).bind((offset+u64::from(limit)) as i64).fetch_all(&mut *tx).await?;
        tx.commit().await?;
        let mut chunks = Vec::new();
        for sequence in sequences {
            chunks.push(
                self.data_operation_chunk(tenant, id, "rows", sequence as u64)
                    .await?
                    .ok_or(EngineError::NotFound)?,
            );
        }
        Ok(chunks)
    }
    async fn capture_data_source(
        &self,
        mut op: DataOperation,
        query: PreparedDocumentQuery,
        limits: &DataOperationLimits,
    ) -> Result<DataOperation> {
        let mut tx = self.pool.begin().await?;
        sqlx::query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ")
            .execute(&mut *tx)
            .await?;
        sqlx::query("SELECT set_config('app.tenant_id',$1,true)")
            .bind(op.tenant_id.to_string())
            .execute(&mut *tx)
            .await?;
        sqlx::query("SET LOCAL statement_timeout='120s'")
            .execute(&mut *tx)
            .await?;
        sqlx::query("SET LOCAL work_mem='8MB'")
            .execute(&mut *tx)
            .await?;
        lock_tenant(&mut tx, op.tenant_id).await?;
        verify_update(
            &operation(&mut tx, op.tenant_id, op.id, true).await?,
            op.revision,
            op.lease_token,
        )?;
        let mut count=QueryBuilder::new("SELECT count(*),COALESCE(sum(octet_length(to_jsonb(d)::text)),0)::bigint,COALESCE(max(octet_length(to_jsonb(d)::text)),0)::bigint FROM ovf.live_document d");
        super::queries::predicates(
            &mut count,
            op.tenant_id,
            &op.request.app,
            &op.request.doctype,
            &query,
        );
        let (rows, bytes, largest): (i64, i64, i64) =
            count.build_query_as().fetch_one(&mut *tx).await?;
        if rows as u64 > limits.max_rows
            || bytes as u64 > limits.max_snapshot_bytes
            || largest as usize > BATCH_BYTES
        {
            return Err(EngineError::BadRequest("authorized source exceeds operation row/byte quota or the 8 MiB single-document processing bound; no partial result was published".into()));
        }
        op.progress.total_rows = Some(rows as u64);
        op.progress.source_bytes = bytes as u64;
        check_quota(&mut tx, &op, limits).await?;
        let mut insert=QueryBuilder::new("INSERT INTO ovf.data_operation_source(tenant_id,operation_id,sequence,document_id,bytes,record) SELECT ");
        insert
            .push_bind(op.tenant_id)
            .push(",")
            .push_bind(op.id)
            .push(",row_number() OVER(ORDER BY ");
        ordering(&mut insert, &query);
        insert.push("),id,octet_length(to_jsonb(d)::text),to_jsonb(d) FROM ovf.live_document d");
        super::queries::predicates(
            &mut insert,
            op.tenant_id,
            &op.request.app,
            &op.request.doctype,
            &query,
        );
        insert.build().execute(&mut *tx).await?;
        op.progress.phase = "process".into();
        op.status = DataOperationStatus::Queued;
        op.lease_token = None;
        op.lease_until = None;
        let op = write_operation(&mut tx, op).await?;
        tx.commit().await?;
        Ok(op)
    }
    async fn read_data_source(
        &self,
        tenant: Uuid,
        id: Uuid,
        after: u64,
        limit: u32,
    ) -> Result<Vec<(u64, DocumentRecord)>> {
        let mut tx = self.scoped(tenant).await?;
        let rows=sqlx::query("WITH candidates AS(SELECT sequence,bytes FROM ovf.data_operation_source WHERE tenant_id=$1 AND operation_id=$2 AND sequence>$3 ORDER BY sequence LIMIT $4), budget AS(SELECT sequence,sum(bytes) OVER(ORDER BY sequence) AS bytes FROM candidates) SELECT s.sequence,s.record FROM ovf.data_operation_source s JOIN budget b ON b.sequence=s.sequence WHERE s.tenant_id=$1 AND s.operation_id=$2 AND b.bytes<=$5 ORDER BY s.sequence")
            .bind(tenant).bind(id).bind(after as i64).bind(i64::from(limit)).bind(BATCH_BYTES as i64).fetch_all(&mut *tx).await?;
        tx.commit().await?;
        rows.into_iter()
            .map(|r| {
                Ok((
                    r.try_get::<i64, _>("sequence")? as u64,
                    decode(r.try_get("record")?)?,
                ))
            })
            .collect()
    }
    async fn data_source_accessible(
        &self,
        tenant: Uuid,
        id: Uuid,
        query: PreparedDocumentQuery,
        from: u64,
        to: u64,
    ) -> Result<bool> {
        let mut tx = self.scoped(tenant).await?;
        let op = operation(&mut tx, tenant, id, false).await?;
        let mut check = QueryBuilder::new("WITH permitted AS(SELECT id FROM ovf.live_document");
        super::queries::predicates(
            &mut check,
            tenant,
            &op.request.app,
            &op.request.doctype,
            &query,
        );
        check
            .push(
                ") SELECT NOT EXISTS(SELECT 1 FROM ovf.data_operation_source s WHERE s.tenant_id=",
            )
            .push_bind(tenant)
            .push(" AND s.operation_id=")
            .push_bind(id)
            .push(" AND s.sequence BETWEEN ")
            .push_bind(from.min(i64::MAX as u64) as i64)
            .push(" AND ")
            .push_bind(to.min(i64::MAX as u64) as i64)
            .push(" AND NOT EXISTS(SELECT 1 FROM permitted p WHERE p.id=s.document_id))");
        let allowed: bool = check.build_query_scalar().fetch_one(&mut *tx).await?;
        tx.commit().await?;
        Ok(allowed)
    }
    async fn data_operation_groups(
        &self,
        tenant: Uuid,
        id: Uuid,
        keys: &[String],
    ) -> Result<Vec<OperationGroup>> {
        let hashes = keys
            .iter()
            .map(|k| sha256_hex(k.as_bytes()))
            .collect::<Vec<_>>();
        let mut tx = self.scoped(tenant).await?;
        let rows:Vec<Value>=sqlx::query_scalar("SELECT record FROM ovf.data_operation_group WHERE tenant_id=$1 AND operation_id=$2 AND key_hash=ANY($3)")
            .bind(tenant).bind(id).bind(hashes).fetch_all(&mut *tx).await?;
        tx.commit().await?;
        rows.into_iter().map(decode).collect()
    }
    async fn order_data_operation_groups(&self, mut op: DataOperation) -> Result<DataOperation> {
        let mut tx = self.scoped(op.tenant_id).await?;
        verify_update(
            &operation(&mut tx, op.tenant_id, op.id, true).await?,
            op.revision,
            op.lease_token,
        )?;
        sqlx::query("WITH numbered AS(SELECT key_hash,row_number() OVER(ORDER BY key_text COLLATE \"C\") AS n FROM ovf.data_operation_group WHERE tenant_id=$1 AND operation_id=$2) UPDATE ovf.data_operation_group g SET ordinal=n.n,record=jsonb_set(g.record,'{ordinal}',to_jsonb(n.n)) FROM numbered n WHERE g.tenant_id=$1 AND g.operation_id=$2 AND g.key_hash=n.key_hash")
            .bind(op.tenant_id).bind(op.id).execute(&mut *tx).await?;
        op.progress.phase = "emit".into();
        op.status = DataOperationStatus::Queued;
        op.lease_token = None;
        op.lease_until = None;
        let op = write_operation(&mut tx, op).await?;
        tx.commit().await?;
        Ok(op)
    }
    async fn read_data_operation_groups(
        &self,
        tenant: Uuid,
        id: Uuid,
        after: u64,
        limit: u32,
    ) -> Result<Vec<OperationGroup>> {
        let mut tx = self.scoped(tenant).await?;
        let rows:Vec<Value>=sqlx::query_scalar("WITH candidates AS(SELECT ordinal,octet_length(record::text) AS bytes FROM ovf.data_operation_group WHERE tenant_id=$1 AND operation_id=$2 AND ordinal>$3 ORDER BY ordinal LIMIT $4), budget AS(SELECT ordinal,sum(bytes) OVER(ORDER BY ordinal) AS bytes FROM candidates) SELECT g.record FROM ovf.data_operation_group g JOIN budget b ON b.ordinal=g.ordinal WHERE g.tenant_id=$1 AND g.operation_id=$2 AND b.bytes<=$5 ORDER BY g.ordinal")
            .bind(tenant).bind(id).bind(after as i64).bind(i64::from(limit)).bind(BATCH_BYTES as i64).fetch_all(&mut *tx).await?;
        tx.commit().await?;
        rows.into_iter().map(decode).collect()
    }
    async fn purge_expired_data_operations(&self, tenant: Uuid) -> Result<u64> {
        let mut tx = self.scoped(tenant).await?;
        let deleted=sqlx::query("DELETE FROM ovf.data_operation WHERE tenant_id=$1 AND id IN(SELECT id FROM ovf.data_operation WHERE tenant_id=$1 AND expires_at<=now() ORDER BY expires_at LIMIT 20 FOR UPDATE SKIP LOCKED)")
            .bind(tenant).execute(&mut *tx).await?.rows_affected();
        tx.commit().await?;
        Ok(deleted)
    }
}
