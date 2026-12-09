use super::*;
use crate::blob::sha256_hex;
use crate::data_operations::*;
use crate::query::PreparedDocumentQuery;
use std::collections::BTreeMap;

#[derive(Default)]
pub(super) struct DataMemoryState {
    operations: BTreeMap<(Uuid, Uuid), DataOperation>,
    chunks: BTreeMap<(Uuid, Uuid, String, u64), OperationChunk>,
    sources: BTreeMap<(Uuid, Uuid, u64), DocumentRecord>,
    groups: BTreeMap<(Uuid, Uuid, String), OperationGroup>,
}
fn next(mut operation: DataOperation) -> DataOperation {
    operation.revision += 1;
    operation.updated_at = Utc::now();
    operation
}
#[async_trait]
impl DataOperationStore for MemoryDocumentStore {
    async fn create_data_operation(
        &self,
        operation: DataOperation,
        limits: &DataOperationLimits,
    ) -> Result<DataOperation> {
        let mut state = self.data_state.write().await;
        if let Some(existing) = state.operations.values().find(|op| {
            op.tenant_id == operation.tenant_id
                && op.created_by == operation.created_by
                && operation.request.idempotency_key.is_some()
                && op.request.idempotency_key == operation.request.idempotency_key
        }) {
            if serde_json::to_value(&existing.request).ok()
                != serde_json::to_value(&operation.request).ok()
            {
                return Err(EngineError::Conflict(
                    "idempotency key was already used for different data-operation input".into(),
                ));
            }
            return Ok(existing.clone());
        }
        enforce_quota(
            state
                .operations
                .values()
                .filter(|op| op.tenant_id == operation.tenant_id)
                .cloned(),
            &operation,
            limits,
        )?;
        state
            .operations
            .insert((operation.tenant_id, operation.id), operation.clone());
        Ok(operation)
    }
    async fn read_data_operation(&self, tenant: Uuid, id: Uuid) -> Result<DataOperation> {
        self.data_state
            .read()
            .await
            .operations
            .get(&(tenant, id))
            .cloned()
            .ok_or(EngineError::NotFound)
    }
    async fn list_data_operations(
        &self,
        tenant: Uuid,
        owner: &str,
        limit: u32,
    ) -> Result<Vec<DataOperation>> {
        let state = self.data_state.read().await;
        let mut operations = state
            .operations
            .values()
            .filter(|op| {
                op.tenant_id == tenant && op.created_by == owner && op.expires_at > Utc::now()
            })
            .cloned()
            .collect::<Vec<_>>();
        operations.sort_by(|a, b| b.created_at.cmp(&a.created_at).then(b.id.cmp(&a.id)));
        operations.truncate(limit.min(100) as usize);
        Ok(operations)
    }
    async fn claim_data_operation(&self, tenant: Uuid) -> Result<Option<DataOperation>> {
        let mut state = self.data_state.write().await;
        let now = Utc::now();
        let id = state
            .operations
            .values()
            .filter(|op| {
                op.tenant_id == tenant
                    && op.expires_at > now
                    && (op.status == DataOperationStatus::Queued
                        || (op.status == DataOperationStatus::Running
                            && op.lease_until.is_none_or(|t| t <= now)))
            })
            .min_by_key(|op| (op.updated_at, op.id))
            .map(|op| op.id);
        let Some(id) = id else {
            return Ok(None);
        };
        let mut op = state.operations[&(tenant, id)].clone();
        op.status = DataOperationStatus::Running;
        op.lease_token = Some(Uuid::new_v4());
        op.lease_until = Some(now + chrono::Duration::seconds(300));
        op = next(op);
        state.operations.insert((tenant, id), op.clone());
        Ok(Some(op))
    }
    async fn commit_data_operation(
        &self,
        operation: DataOperation,
        expected_revision: i64,
        expected_lease: Option<Uuid>,
        chunks: Vec<OperationChunk>,
        groups: Vec<OperationGroup>,
        limits: &DataOperationLimits,
    ) -> Result<DataOperation> {
        let mut state = self.data_state.write().await;
        let key = (operation.tenant_id, operation.id);
        verify_update(
            state.operations.get(&key).ok_or(EngineError::NotFound)?,
            expected_revision,
            expected_lease,
        )?;
        enforce_quota(
            state
                .operations
                .values()
                .filter(|op| op.tenant_id == operation.tenant_id)
                .cloned(),
            &operation,
            limits,
        )?;
        for chunk in &chunks {
            if chunk.bytes.len() > 32 * 1024 * 1024 {
                return Err(EngineError::BadRequest(
                    "operation chunk is too large".into(),
                ));
            }
            if let Some(old) =
                state
                    .chunks
                    .get(&(key.0, key.1, chunk.stream.clone(), chunk.sequence))
            {
                if old.bytes != chunk.bytes {
                    return Err(EngineError::Conflict(
                        "chunk sequence already has different content".into(),
                    ));
                }
            }
        }
        for group in &groups {
            if let Some(old) = state
                .groups
                .get(&(key.0, key.1, sha256_hex(group.key.as_bytes())))
            {
                if old.key != group.key {
                    return Err(EngineError::Conflict("group key hash collision".into()));
                }
            }
        }
        for chunk in chunks {
            state
                .chunks
                .insert((key.0, key.1, chunk.stream.clone(), chunk.sequence), chunk);
        }
        for group in groups {
            state
                .groups
                .insert((key.0, key.1, sha256_hex(group.key.as_bytes())), group);
        }
        let operation = next(operation);
        state.operations.insert(key, operation.clone());
        Ok(operation)
    }
    async fn data_operation_chunk(
        &self,
        tenant: Uuid,
        id: Uuid,
        stream: &str,
        sequence: u64,
    ) -> Result<Option<OperationChunk>> {
        Ok(self
            .data_state
            .read()
            .await
            .chunks
            .get(&(tenant, id, stream.into(), sequence))
            .cloned())
    }
    async fn data_operation_row_chunks(
        &self,
        tenant: Uuid,
        id: Uuid,
        offset: u64,
        limit: u32,
    ) -> Result<Vec<OperationChunk>> {
        Ok(self
            .data_state
            .read()
            .await
            .chunks
            .iter()
            .filter(|((t, i, s, _), c)| {
                *t == tenant
                    && *i == id
                    && s == "rows"
                    && c.last_row > offset
                    && c.first_row < offset + u64::from(limit)
            })
            .map(|(_, c)| c.clone())
            .collect())
    }
    async fn capture_data_source(
        &self,
        mut op: DataOperation,
        query: PreparedDocumentQuery,
        limits: &DataOperationLimits,
    ) -> Result<DataOperation> {
        let documents = self.state.read().await;
        let mut state = self.data_state.write().await;
        verify_update(
            state
                .operations
                .get(&(op.tenant_id, op.id))
                .ok_or(EngineError::NotFound)?,
            op.revision,
            op.lease_token,
        )?;
        let mut rows = documents
            .docs
            .values()
            .filter(|r| {
                r.tenant_id == op.tenant_id
                    && r.app == op.request.app
                    && r.doctype == op.request.doctype
                    && query.matches(r)
            })
            .collect::<Vec<_>>();
        rows.sort_by(|a, b| query.compare(a, b));
        let mut bytes = 0u64;
        for row in &rows {
            let size = serde_json::to_vec(row)
                .map_err(|e| EngineError::Internal(e.to_string()))?
                .len();
            if size > BATCH_BYTES {
                return Err(EngineError::BadRequest(
                    "source document exceeds the 8 MiB processing bound".into(),
                ));
            }
            bytes = bytes.saturating_add(size as u64);
        }
        if rows.len() as u64 > limits.max_rows || bytes > limits.max_snapshot_bytes {
            return Err(EngineError::BadRequest("authorized source exceeds configured operation snapshot quota; no partial result was published".into()));
        }
        op.progress.total_rows = Some(rows.len() as u64);
        op.progress.source_bytes = bytes;
        op.progress.phase = "process".into();
        op.status = DataOperationStatus::Queued;
        op.lease_token = None;
        op.lease_until = None;
        enforce_quota(
            state
                .operations
                .values()
                .filter(|r| r.tenant_id == op.tenant_id)
                .cloned(),
            &op,
            limits,
        )?;
        for (index, row) in rows.into_iter().enumerate() {
            state
                .sources
                .insert((op.tenant_id, op.id, index as u64 + 1), row.clone());
        }
        op = next(op);
        state.operations.insert((op.tenant_id, op.id), op.clone());
        Ok(op)
    }
    async fn read_data_source(
        &self,
        tenant: Uuid,
        id: Uuid,
        after: u64,
        limit: u32,
    ) -> Result<Vec<(u64, DocumentRecord)>> {
        let state = self.data_state.read().await;
        let mut result = Vec::new();
        let mut bytes = 0;
        for ((_, _, sequence), record) in state
            .sources
            .range((tenant, id, after.saturating_add(1))..=(tenant, id, u64::MAX))
        {
            let size = serde_json::to_vec(record)
                .map_err(|e| EngineError::Internal(e.to_string()))?
                .len();
            if bytes + size > BATCH_BYTES || result.len() >= limit as usize {
                break;
            }
            bytes += size;
            result.push((*sequence, record.clone()));
        }
        Ok(result)
    }
    async fn data_source_accessible(
        &self,
        tenant: Uuid,
        id: Uuid,
        query: PreparedDocumentQuery,
        from: u64,
        to: u64,
    ) -> Result<bool> {
        // Match snapshot capture's lock order; pending document writers must not
        // deadlock a transfer reader against a concurrent snapshot.
        let documents = self.state.read().await;
        let state = self.data_state.read().await;
        Ok(state
            .sources
            .range((tenant, id, from)..=(tenant, id, to))
            .all(|(_, old)| {
                documents
                    .docs
                    .get(&(tenant, old.id))
                    .is_some_and(|current| query.matches(current))
            }))
    }
    async fn data_operation_groups(
        &self,
        tenant: Uuid,
        id: Uuid,
        keys: &[String],
    ) -> Result<Vec<OperationGroup>> {
        let state = self.data_state.read().await;
        Ok(keys
            .iter()
            .filter_map(|key| {
                state
                    .groups
                    .get(&(tenant, id, sha256_hex(key.as_bytes())))
                    .filter(|g| &g.key == key)
                    .cloned()
            })
            .collect())
    }
    async fn order_data_operation_groups(&self, mut op: DataOperation) -> Result<DataOperation> {
        let mut state = self.data_state.write().await;
        verify_update(
            state
                .operations
                .get(&(op.tenant_id, op.id))
                .ok_or(EngineError::NotFound)?,
            op.revision,
            op.lease_token,
        )?;
        let mut keys = state
            .groups
            .iter()
            .filter(|((t, id, _), _)| *t == op.tenant_id && *id == op.id)
            .map(|(key, g)| (g.key.clone(), key.clone()))
            .collect::<Vec<_>>();
        keys.sort();
        for (ordinal, (_, key)) in keys.into_iter().enumerate() {
            state.groups.get_mut(&key).expect("existing group").ordinal = ordinal as u64 + 1;
        }
        op.progress.phase = "emit".into();
        op.status = DataOperationStatus::Queued;
        op.lease_token = None;
        op.lease_until = None;
        op = next(op);
        state.operations.insert((op.tenant_id, op.id), op.clone());
        Ok(op)
    }
    async fn read_data_operation_groups(
        &self,
        tenant: Uuid,
        id: Uuid,
        after: u64,
        limit: u32,
    ) -> Result<Vec<OperationGroup>> {
        let state = self.data_state.read().await;
        let mut selected = state
            .groups
            .iter()
            .filter(|((t, i, _), g)| *t == tenant && *i == id && g.ordinal > after)
            .map(|(_, g)| g)
            .collect::<Vec<_>>();
        selected.sort_by_key(|g| g.ordinal);
        let mut result = Vec::new();
        let mut bytes = 0;
        for group in selected {
            let size = serde_json::to_vec(group)
                .map_err(|e| EngineError::Internal(e.to_string()))?
                .len();
            if result.len() >= limit as usize || bytes + size > BATCH_BYTES {
                break;
            }
            bytes += size;
            result.push(group.clone());
        }
        Ok(result)
    }
    async fn purge_expired_data_operations(&self, tenant: Uuid) -> Result<u64> {
        let mut state = self.data_state.write().await;
        let ids = state
            .operations
            .values()
            .filter(|op| op.tenant_id == tenant && op.expires_at <= Utc::now())
            .take(20)
            .map(|op| op.id)
            .collect::<BTreeSet<_>>();
        state
            .operations
            .retain(|(t, id), _| *t != tenant || !ids.contains(id));
        state
            .chunks
            .retain(|(t, id, _, _), _| *t != tenant || !ids.contains(id));
        state
            .sources
            .retain(|(t, id, _), _| *t != tenant || !ids.contains(id));
        state
            .groups
            .retain(|(t, id, _), _| *t != tenant || !ids.contains(id));
        Ok(ids.len() as u64)
    }
}
