use super::data_transfer::{import_utc_offset, map_row, row_errors};
use super::report_execution::{group_count_column, report_numeric_columns, Accumulator};
use super::reports::{csv_escape_cell, report_csv_cell};
use super::{data_operations::OperationContext, DocumentService};
use crate::data_operations::*;
use crate::error::{EngineError, Result};
use crate::query::FieldKind;
use serde_json::{json, Map, Value};
use std::collections::{BTreeMap, BTreeSet};
use uuid::Uuid;

fn csv_rows(
    columns: &[String],
    rows: &[Value],
    header: bool,
    numeric: &BTreeSet<String>,
) -> Vec<u8> {
    let mut output = String::new();
    if header {
        output.push('\u{feff}');
        output.push_str(
            &columns
                .iter()
                .map(|c| csv_escape_cell(c))
                .collect::<Vec<_>>()
                .join(","),
        );
        output.push_str("\r\n");
    }
    for row in rows {
        output.push_str(
            &columns
                .iter()
                .map(|column| report_csv_cell(row.get(column), numeric.contains(column)))
                .collect::<Vec<_>>()
                .join(","),
        );
        output.push_str("\r\n");
    }
    output.into_bytes()
}
fn output_chunks(
    op: &mut DataOperation,
    rows: Vec<Value>,
    errors: Vec<Value>,
    numeric: &BTreeSet<String>,
) -> Result<Vec<OperationChunk>> {
    let mut chunks = Vec::new();
    let first = op.progress.result_rows;
    let last = first + rows.len() as u64;
    if !rows.is_empty() || op.progress.result_chunks == 0 {
        let bytes = csv_rows(
            &op.progress.columns,
            &rows,
            op.progress.result_chunks == 0,
            numeric,
        );
        op.progress.result_bytes += bytes.len() as u64;
        chunks.push(OperationChunk {
            stream: "result".into(),
            sequence: op.progress.result_chunks,
            bytes,
            first_row: first,
            last_row: last,
        });
        op.progress.result_chunks += 1;
    }
    if !rows.is_empty() {
        let bytes = serde_json::to_vec(&rows).map_err(|e| EngineError::Internal(e.to_string()))?;
        op.progress.row_bytes += bytes.len() as u64;
        chunks.push(OperationChunk {
            stream: "rows".into(),
            sequence: op.progress.row_chunks,
            bytes,
            first_row: first,
            last_row: last,
        });
        op.progress.row_chunks += 1;
    }
    if !errors.is_empty() {
        let columns = vec![
            "row".into(),
            "code".into(),
            "field".into(),
            "message".into(),
        ];
        let bytes = csv_rows(
            &columns,
            &errors,
            op.progress.error_chunks == 0,
            &BTreeSet::new(),
        );
        op.progress.error_bytes += bytes.len() as u64;
        chunks.push(OperationChunk {
            stream: "errors".into(),
            sequence: op.progress.error_chunks,
            bytes,
            first_row: 0,
            last_row: 0,
        });
        op.progress.error_chunks += 1;
    }
    op.progress.result_rows = last;
    Ok(chunks)
}
fn queued(op: &mut DataOperation) {
    op.status = DataOperationStatus::Queued;
    op.lease_token = None;
    op.lease_until = None;
}
fn completed(op: &mut DataOperation) {
    op.status = if op.progress.failed_rows > 0 {
        DataOperationStatus::CompletedWithErrors
    } else {
        DataOperationStatus::Completed
    };
    op.progress.phase = "complete".into();
    op.lease_token = None;
    op.lease_until = None;
    op.error = None;
}
fn encoded_group(
    context: &OperationContext,
    record: &crate::model::DocumentRecord,
) -> (String, Value) {
    let mut key = context
        .group
        .as_ref()
        .map(|field| field.read(record))
        .unwrap_or(Value::Null);
    if context
        .group
        .as_ref()
        .is_some_and(|field| field.kind == FieldKind::Number)
        && key.is_string()
    {
        if let Some(value) = crate::query::parse_exact_decimal(&key) {
            key = Value::String(value.normalized().to_plain_string());
        }
    }
    let encoded = if context.group.is_some() {
        key.to_string()
    } else {
        String::new()
    };
    (encoded, key)
}
impl DocumentService {
    /// Each call advances a small number of durable checkpoints; it never impersonates the worker admin.
    pub async fn run_data_operations(&self, tenant: Uuid, limit: Option<u32>) -> Result<usize> {
        let Ok(_lock) = self.data_worker_lock.try_lock() else {
            return Ok(0);
        };
        self.store.purge_expired_data_operations(tenant).await?;
        let mut steps = 0;
        for _ in 0..limit.unwrap_or(4).clamp(1, 20) {
            let Some(op) = self.store.claim_data_operation(tenant).await? else {
                break;
            };
            let id = op.id;
            let lease = op.lease_token;
            steps += 1;
            let result = tokio::time::timeout(
                std::time::Duration::from_secs(180),
                self.advance_data_operation(op),
            )
            .await
            .unwrap_or_else(|_| {
                Err(EngineError::Internal(
                    "operation step timed out; its last committed checkpoint is resumable".into(),
                ))
            });
            if let Err(error) = result {
                let mut current = self.store.read_data_operation(tenant, id).await?;
                // Cancellation, another claim or a completed checkpoint fences this worker out.
                if current.status != DataOperationStatus::Running || current.lease_token != lease {
                    continue;
                }
                let revision = current.revision;
                current.status = if matches!(
                    error,
                    EngineError::BadRequest(_) | EngineError::Validation(_)
                ) {
                    DataOperationStatus::Failed
                } else {
                    DataOperationStatus::Paused
                };
                current.error=Some(match error {
                    EngineError::Denied|EngineError::Unauthorized(_)|EngineError::IdentityAccessPending=>"Current permission or metadata changed. Restore the original authorization or create a new operation.".into(),
                    EngineError::Db(_)|EngineError::Internal(_)=>"A processing/storage failure paused this operation. Retry from its durable checkpoint; see server logs for diagnostics.".into(),
                    _=>error.to_string().chars().take(1000).collect(),
                });
                eprintln!("data-operation {tenant}/{id} paused/failed: {error}");
                current.lease_token = None;
                current.lease_until = None;
                // Do not replace a concurrent cancel/expiry if its revision has changed.
                if let Err(error) = self
                    .store
                    .commit_data_operation(
                        current,
                        revision,
                        lease,
                        vec![],
                        vec![],
                        &self.data_limits,
                    )
                    .await
                {
                    if !matches!(error, EngineError::Conflict(_)) {
                        return Err(error);
                    }
                }
            }
        }
        Ok(steps)
    }
    async fn advance_data_operation(&self, op: DataOperation) -> Result<()> {
        let context = self.current_operation_context(&op).await?;
        if op.kind != DataOperationKind::Import && op.progress.columns != context.columns {
            return Err(EngineError::BadRequest(
                "report output columns changed; start a new report".into(),
            ));
        }
        match op.progress.phase.as_str() {
            "normalize" => {
                self.normalize_operation_xlsx(op).await?;
            }
            "snapshot" => {
                self.store
                    .capture_data_source(op, context.query, &self.data_limits)
                    .await?;
            }
            "import" => {
                self.advance_data_import(op, context).await?;
            }
            "process" => {
                self.advance_data_report(op, context).await?;
            }
            "order" => {
                self.store.order_data_operation_groups(op).await?;
            }
            "emit" => {
                self.emit_data_report(op, context).await?;
            }
            _ => {
                return Err(EngineError::Internal(
                    "unknown data-operation processing phase".into(),
                ))
            }
        }
        Ok(())
    }
    async fn advance_data_import(
        &self,
        mut op: DataOperation,
        context: OperationContext,
    ) -> Result<()> {
        let revision = op.revision;
        let offset = import_utc_offset(op.source_utc_offset.as_deref())?;
        let lease = op.lease_token;
        let (bytes, eof) = self
            .operation_input_window(&op, op.progress.input_offset, op.progress.normalized_upload)
            .await?;
        let parsed = csv_stream::parse_batch(
            &bytes,
            eof,
            self.data_limits.batch_rows + usize::from(op.progress.headers.is_empty()),
            op.progress.input_offset == 0,
        )?;
        if parsed.consumed == 0 && !parsed.ended {
            return Err(EngineError::BadRequest(
                "CSV record exceeds the bounded parser window".into(),
            ));
        }
        let mut records = parsed.records.into_iter();
        if op.progress.headers.is_empty() {
            let headers = records
                .next()
                .ok_or_else(|| EngineError::BadRequest("input header is missing".into()))?
                .into_iter()
                .map(|s| s.trim().to_owned())
                .collect::<Vec<_>>();
            csv_stream::validate_headers(&headers)?;
            op.progress.headers = headers;
        }
        let records = records.collect::<Vec<_>>();
        if op.progress.input_rows + records.len() as u64 > self.data_limits.max_rows {
            return Err(EngineError::BadRequest("import exceeds the configured record quota; already committed rows remain visible in prior checkpoints".into()));
        }
        let mut outcomes = Vec::new();
        let mut errors = Vec::new();
        let mut changed_document = None;
        for (index, record) in records.into_iter().enumerate() {
            if index % 25 == 0 {
                let latest = self.store.read_data_operation(op.tenant_id, op.id).await?;
                verify_update(&latest, revision, lease)?;
                self.current_operation_context(&op).await?;
            }
            op.progress.input_rows += 1;
            if record.iter().all(|value| value.trim().is_empty()) {
                continue;
            }
            let row_number = op.progress.input_rows;
            let apply = async {
                if record.len() != op.progress.headers.len() {
                    return Err(EngineError::BadRequest(
                        "row width differs from its header".into(),
                    ));
                }
                let source = Value::Object(
                    op.progress
                        .headers
                        .iter()
                        .cloned()
                        .zip(record.into_iter().map(Value::String))
                        .collect(),
                );
                let data = map_row(&context.metadata, &source, op.mapping.as_ref(), offset)?;
                let key = format!("data-import:{}:{row_number}", op.id);
                let (params, _) = self
                    .prepare_create_with_operations(
                        &context.actor,
                        &op.request.app,
                        &op.request.doctype,
                        data,
                        Some(key),
                        &[crate::model::DataAction::Import],
                    )
                    .await?;
                let outcome = self.store.create_with_outcome(params).await?;
                if let crate::store::CreateOutcome::Replay(record) = &outcome {
                    context.actor.check_record_scopes(&record.app, &record.doctype, &record.data)?;
                }
                Ok(outcome)
            }
            .await;
            let outcome = match apply {
                Ok(result) => {
                    let created = matches!(&result, crate::store::CreateOutcome::Created(_));
                    let document = result.into_record();
                    op.progress.succeeded_rows += 1;
                    let outcome = json!({"row":row_number,"status":"applied","document_id":document.id,"doc_no":document.doc_no,"errors":[]});
                    if created {
                        changed_document = Some(document);
                    }
                    outcome
                }
                Err(error) if matches!(error, EngineError::Db(_) | EngineError::Internal(_)) => {
                    return Err(error)
                }
                Err(error) => {
                    op.progress.failed_rows += 1;
                    let mut row_errors = row_errors(error);
                    for error in &mut row_errors {
                        error.message = error.message.chars().take(1000).collect();
                        errors.push(json!({"row":row_number,"field":error.field,"code":error.code,"message":error.message}));
                    }
                    json!({"row":row_number,"status":"invalid","document_id":Value::Null,"doc_no":Value::Null,"errors":row_errors})
                }
            };
            op.progress.processed_rows += 1;
            outcomes.push(outcome);
        }
        op.progress.input_offset += parsed.consumed as u64;
        let chunks = output_chunks(&mut op, outcomes, errors, &BTreeSet::new())?;
        if parsed.ended {
            op.progress.total_rows = Some(op.progress.processed_rows);
            completed(&mut op);
        } else {
            queued(&mut op);
        }
        self.store
            .commit_data_operation(op, revision, lease, chunks, vec![], &self.data_limits)
            .await?;
        // Refresh subscribed screens once per checkpoint. Each document still retains its
        // own transaction, audit and durable integration outbox event.
        if let Some(record) = changed_document {
            self.emit_event(&record, "document.created", context.actor.user_id())
                .await;
        }
        Ok(())
    }
    async fn advance_data_report(
        &self,
        mut op: DataOperation,
        context: OperationContext,
    ) -> Result<()> {
        let revision = op.revision;
        let lease = op.lease_token;
        let records = self
            .store
            .read_data_source(
                op.tenant_id,
                op.id,
                op.progress.processed_rows,
                self.data_limits.batch_rows as u32,
            )
            .await?;
        if let Some((last, _)) = records.last() {
            if !self
                .store
                .data_source_accessible(
                    op.tenant_id,
                    op.id,
                    context.security.clone(),
                    op.progress.processed_rows + 1,
                    *last,
                )
                .await?
            {
                return Err(EngineError::Denied);
            }
        }
        let mut chunks = Vec::new();
        let mut saved_groups = Vec::new();
        if context.aggregated() {
            let mut groups: BTreeMap<String, OperationGroup> = BTreeMap::new();
            for (_, record) in &records {
                let (key, value) = encoded_group(&context, record);
                groups.entry(key.clone()).or_insert_with(|| OperationGroup {
                    key,
                    value,
                    count: 0,
                    metrics: context
                        .metrics
                        .iter()
                        .map(|_| Accumulator::default().snapshot())
                        .collect(),
                    ordinal: 0,
                });
            }
            if records.is_empty() && context.group.is_none() && op.progress.processed_rows == 0 {
                groups.insert(
                    String::new(),
                    OperationGroup {
                        key: String::new(),
                        value: Value::Null,
                        count: 0,
                        metrics: context
                            .metrics
                            .iter()
                            .map(|_| Accumulator::default().snapshot())
                            .collect(),
                        ordinal: 0,
                    },
                );
            }
            let keys = groups.keys().cloned().collect::<Vec<_>>();
            let previous = self
                .store
                .data_operation_groups(op.tenant_id, op.id, &keys)
                .await?;
            let old_bytes = previous
                .iter()
                .map(|g| serde_json::to_vec(g).map(|v| v.len() as u64))
                .collect::<std::result::Result<Vec<_>, _>>()
                .map_err(|e| EngineError::Internal(e.to_string()))?
                .into_iter()
                .sum::<u64>();
            let new_count = groups.len().saturating_sub(previous.len()) as u64;
            for group in previous {
                groups.insert(group.key.clone(), group);
            }
            for (_, record) in &records {
                let (key, _) = encoded_group(&context, record);
                let group = groups.get_mut(&key).expect("prepared group");
                group.count += 1;
                for (index, metric) in context.metrics.iter().enumerate() {
                    let mut accumulator = Accumulator::restore(&group.metrics[index])?;
                    accumulator.add(
                        metric,
                        metric.field.as_ref().map(|field| field.read(record)),
                    )?;
                    group.metrics[index] = accumulator.snapshot();
                }
            }
            saved_groups = groups.into_values().collect();
            let mut new_bytes = 0;
            for group in &saved_groups {
                let size = serde_json::to_vec(group)
                    .map_err(|e| EngineError::Internal(e.to_string()))?
                    .len();
                if size > BATCH_BYTES {
                    return Err(EngineError::BadRequest(
                        "a report group exceeds the bounded processing size".into(),
                    ));
                }
                new_bytes += size as u64;
            }
            op.progress.group_count += new_count;
            op.progress.group_bytes = op.progress.group_bytes.saturating_sub(old_bytes) + new_bytes;
        } else {
            let rows = records
                .iter()
                .map(|(_, record)| {
                    Value::Object(
                        context
                            .projected
                            .iter()
                            .map(|field| (field.name.clone(), field.read(record)))
                            .collect(),
                    )
                })
                .collect();
            let numeric = if op.progress.csv_numeric_fields {
                report_numeric_columns(&context.projected, None, &[])
            } else {
                BTreeSet::new()
            };
            chunks = output_chunks(&mut op, rows, vec![], &numeric)?;
        }
        if let Some((sequence, _)) = records.last() {
            op.progress.processed_rows = *sequence;
            op.progress.succeeded_rows = *sequence;
        }
        let done = op.progress.processed_rows == op.progress.total_rows.unwrap_or(0);
        if records.is_empty() && !done {
            return Err(EngineError::Internal("snapshot batch is missing".into()));
        }
        if done {
            if context.aggregated() {
                op.progress.phase = "order".into();
                queued(&mut op);
            } else {
                if !self
                    .store
                    .data_source_accessible(op.tenant_id, op.id, context.security, 1, u64::MAX)
                    .await?
                {
                    return Err(EngineError::Denied);
                }
                completed(&mut op);
            }
        } else {
            queued(&mut op);
        }
        self.store
            .commit_data_operation(op, revision, lease, chunks, saved_groups, &self.data_limits)
            .await?;
        Ok(())
    }
    async fn emit_data_report(
        &self,
        mut op: DataOperation,
        context: OperationContext,
    ) -> Result<()> {
        let revision = op.revision;
        let lease = op.lease_token;
        let groups = self
            .store
            .read_data_operation_groups(
                op.tenant_id,
                op.id,
                op.progress.emit_cursor,
                self.data_limits.batch_rows as u32,
            )
            .await?;
        let mut rows = Vec::new();
        for group in &groups {
            let mut row = Map::new();
            if let Some(field) = &context.group {
                row.insert(field.name.clone(), group.value.clone());
                row.insert(group_count_column(field).into(), Value::from(group.count));
            }
            for (metric, checkpoint) in context.metrics.iter().zip(&group.metrics) {
                row.insert(
                    metric.alias.clone(),
                    Accumulator::restore(checkpoint)?.result(metric)?,
                );
            }
            rows.push(Value::Object(row));
        }
        let numeric = if op.progress.csv_numeric_fields {
            report_numeric_columns(&context.projected, context.group.as_ref(), &context.metrics)
        } else {
            BTreeSet::new()
        };
        let chunks = output_chunks(&mut op, rows, vec![], &numeric)?;
        if let Some(group) = groups.last() {
            op.progress.emit_cursor = group.ordinal;
        }
        if op.progress.emit_cursor == op.progress.group_count {
            if !self
                .store
                .data_source_accessible(op.tenant_id, op.id, context.security, 1, u64::MAX)
                .await?
            {
                return Err(EngineError::Denied);
            }
            completed(&mut op);
        } else {
            if groups.is_empty() {
                return Err(EngineError::Internal(
                    "aggregate group batch is missing".into(),
                ));
            }
            queued(&mut op);
        }
        self.store
            .commit_data_operation(op, revision, lease, chunks, vec![], &self.data_limits)
            .await?;
        Ok(())
    }
}
