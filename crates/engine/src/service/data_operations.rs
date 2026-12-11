use super::data_transfer::import_utc_offset;
use super::permissions::{data_action_rules, hidden_fields_for_actor, owner_only_for_actor};
use super::report_execution::{
    export_actions, group_count_column, resolve_metrics, validate_report_definition, Metric,
};
use super::reports::default_columns;
use super::DocumentService;
use crate::auth::{Principal, Role};
use crate::authz::Action;
use crate::blob::{sanitize_filename, sha256_hex};
use crate::data_operations::*;
use crate::error::{EngineError, Result};
use crate::model::{DataAction, ReportQuery};
use crate::query::{DocumentQuery, PreparedDocumentQuery, QueryField};
use chrono::Utc;
use serde_json::{json, Value};
use std::collections::BTreeSet;
use uuid::Uuid;

pub(super) struct OperationContext {
    pub actor: Principal,
    pub metadata: ovf_core::DocType,
    pub fingerprint: String,
    pub query: PreparedDocumentQuery,
    pub security: PreparedDocumentQuery,
    pub projected: Vec<QueryField>,
    pub group: Option<QueryField>,
    pub metrics: Vec<Metric>,
    pub columns: Vec<String>,
    report_csv_allowed: bool,
}
impl OperationContext {
    pub fn aggregated(&self) -> bool {
        self.group.is_some() || !self.metrics.is_empty()
    }
}

impl DocumentService {
    pub fn data_operation_limits(&self) -> &DataOperationLimits {
        &self.data_limits
    }
    pub(super) async fn data_context(
        &self,
        actor: &Principal,
        request: &CreateDataOperation,
    ) -> Result<OperationContext> {
        let actor = self.resolve_principal(actor.clone()).await?;
        let (_, registered) = self
            .resolve_standalone_doctype(actor.tenant_id(), &request.app, &request.doctype)
            .await?;
        let mut rules = self
            .store
            .list_permissions_for_doctype(actor.tenant_id(), &request.app, &request.doctype)
            .await?;
        rules.sort_by_key(|rule| rule.id);
        let fingerprint=sha256_hex(&serde_json::to_vec(&json!({"actor":actor,"scopes":actor.record_scopes(),
            "shares":actor.shared_read_document_ids(),"rules":rules,"metadata":registered.metadata}))
            .map_err(|e|EngineError::Internal(e.to_string()))?);
        if request.kind == DataOperationKind::Import {
            self.check_import_access(&actor, &request.app, &request.doctype)
                .await?;
            let query = PreparedDocumentQuery::prepare(
                &registered.metadata,
                &BTreeSet::new(),
                DocumentQuery::default(),
                None,
            )?
            .with_actor_access(&registered.metadata, &request.app, &actor)?;
            return Ok(OperationContext {
                actor,
                metadata: registered.metadata,
                fingerprint,
                security: query.clone(),
                query,
                projected: vec![],
                group: None,
                metrics: vec![],
                columns: vec![
                    "row".into(),
                    "status".into(),
                    "document_id".into(),
                    "doc_no".into(),
                    "errors".into(),
                ],
                report_csv_allowed: true,
            });
        }
        self.authorizer.authorize(
            &actor,
            actor.tenant_id(),
            &request.app,
            &request.doctype,
            None,
            Action::List,
        )?;
        let query = request.query.clone().unwrap_or_else(|| ReportQuery {
            app: request.app.clone(),
            doctype: request.doctype.clone(),
            ..ReportQuery::default()
        });
        if query.app != request.app || query.doctype != request.doctype {
            return Err(EngineError::BadRequest(
                "query target differs from operation target".into(),
            ));
        }
        let actions = if request.kind == DataOperationKind::Report { &[DataAction::Report][..] } else { export_actions(&query) };
        let report_csv_rules = (request.kind == DataOperationKind::Report).then(|| {
            data_action_rules(&actor, rules.clone(), &[DataAction::Report, DataAction::Export])
        });
        let rules = data_action_rules(&actor, rules, actions)?;
        let hidden = hidden_fields_for_actor(&actor, &rules)?;
        let owner_only = owner_only_for_actor(&actor, &rules, Action::List)?;
        let owner = owner_only.then(|| actor.user_id().to_owned());
        // A stored report artifact already contains the report's full authorized
        // projection. Download cannot use a narrower Export grant for those rows.
        let report_csv_allowed = report_csv_rules.is_none_or(|rules| rules.is_ok_and(|rules| {
            hidden_fields_for_actor(&actor, &rules).is_ok_and(|fields| fields == hidden)
                && owner_only_for_actor(&actor, &rules, Action::List).is_ok_and(|limited| limited == owner_only)
        }));
        if query.columns.len() > 256 {
            return Err(EngineError::BadRequest(
                "an export may select at most 256 columns".into(),
            ));
        }
        validate_report_definition(&registered.metadata, &hidden, &query)?;
        let group = query
            .group_by
            .as_deref()
            .filter(|s| !s.trim().is_empty())
            .map(|name| QueryField::resolve(&registered.metadata, &hidden, name))
            .transpose()?;
        let metrics = resolve_metrics(&registered.metadata, &hidden, &query, group.as_ref())?;
        let selected = if query.columns.is_empty() {
            default_columns(&registered.metadata, &hidden)
        } else {
            query.columns.clone()
        };
        let projected = selected
            .iter()
            .filter(|s| !s.trim().is_empty())
            .map(|name| QueryField::resolve(&registered.metadata, &hidden, name))
            .collect::<Result<Vec<_>>>()?;
        let mut columns = Vec::new();
        if let Some(group) = &group {
            columns.push(group.name.clone());
            columns.push(group_count_column(group).into());
        }
        if group.is_some() || !metrics.is_empty() {
            for metric in &metrics {
                if !columns.contains(&metric.alias) {
                    columns.push(metric.alias.clone());
                }
            }
        } else {
            columns = projected.iter().map(|field| field.name.clone()).collect();
        }
        let prepared = PreparedDocumentQuery::prepare(
            &registered.metadata,
            &hidden,
            DocumentQuery {
                status: query.status_filter,
                q: query.q,
                filters: query.filters,
                sort_by: query.sort_by,
                sort_dir: query.sort_dir,
                ..DocumentQuery::default()
            },
            owner.clone(),
        )?
        .with_actor_access(&registered.metadata, &request.app, &actor)?;
        let security = PreparedDocumentQuery::prepare(
            &registered.metadata,
            &hidden,
            DocumentQuery::default(),
            owner,
        )?
        .with_actor_access(&registered.metadata, &request.app, &actor)?;
        Ok(OperationContext {
            actor,
            metadata: registered.metadata,
            fingerprint,
            query: prepared,
            security,
            projected,
            group,
            metrics,
            columns,
            report_csv_allowed,
        })
    }
    pub(super) async fn owned_data_operation(
        &self,
        actor: &Principal,
        id: Uuid,
    ) -> Result<DataOperation> {
        let actor = self.resolve_principal(actor.clone()).await?;
        let op = self
            .store
            .read_data_operation(actor.tenant_id(), id)
            .await?;
        if op.created_by != actor.user_id() || op.expires_at <= Utc::now() {
            return Err(EngineError::NotFound);
        }
        Ok(op)
    }
    pub(super) async fn current_operation_context(
        &self,
        op: &DataOperation,
    ) -> Result<OperationContext> {
        let actor = Principal::from_verified(
            op.tenant_id,
            op.created_by.clone(),
            op.initiating_roles.clone(),
        )?;
        let context = self.data_context(&actor, &op.request).await?;
        if context.fingerprint != op.authority_fingerprint {
            return Err(EngineError::Denied);
        }
        Ok(context)
    }
    pub async fn create_data_operation(
        &self,
        actor: &Principal,
        mut request: CreateDataOperation,
    ) -> Result<DataOperationView> {
        request.app = request.app.trim().into();
        request.doctype = request.doctype.trim().into();
        if serde_json::to_vec(&request)
            .map_err(|e| EngineError::BadRequest(e.to_string()))?
            .len()
            > 64 * 1024
        {
            return Err(EngineError::BadRequest(
                "data operation definition exceeds 64 KiB".into(),
            ));
        }
        if request
            .idempotency_key
            .as_ref()
            .is_some_and(|key| key.is_empty() || key.len() > 150)
        {
            return Err(EngineError::BadRequest(
                "idempotency_key must contain 1..150 bytes".into(),
            ));
        }
        if request.kind == DataOperationKind::Import {
            let size = request
                .file_size
                .filter(|v| *v > 0 && *v <= self.data_limits.max_upload_bytes)
                .ok_or_else(|| {
                    EngineError::BadRequest(
                        "import file size exceeds the configured upload quota".into(),
                    )
                })?;
            let format = request
                .format
                .as_deref()
                .unwrap_or("csv")
                .to_ascii_lowercase();
            if !matches!(format.as_str(), "csv" | "xlsx") {
                return Err(EngineError::BadRequest(
                    "import format must be csv or xlsx".into(),
                ));
            }
            if format == "xlsx" && size > self.data_limits.xlsx_compressed_bytes {
                return Err(EngineError::BadRequest("XLSX exceeds the compressed workbook memory quota; use streaming CSV for larger files".into()));
            }
            request.filename = Some(sanitize_filename(
                request.filename.as_deref().unwrap_or("import.csv"),
            )?);
            request.format = Some(format);
            if request.query.is_some() {
                return Err(EngineError::BadRequest(
                    "imports do not accept report queries".into(),
                ));
            }
        } else if request.file_size.is_some() {
            return Err(EngineError::BadRequest(
                "only imports accept uploaded files".into(),
            ));
        }
        let context = self.data_context(actor, &request).await?;
        self.store
            .purge_expired_data_operations(actor.tenant_id())
            .await?;
        let now = Utc::now();
        let op = DataOperation {
            id: Uuid::new_v4(),
            tenant_id: actor.tenant_id(),
            created_by: actor.user_id().into(),
            kind: request.kind,
            status: if request.kind == DataOperationKind::Import {
                DataOperationStatus::Uploading
            } else {
                DataOperationStatus::Ready
            },
            initiating_roles: context
                .actor
                .capability_role_names()
                .iter()
                .filter_map(|name| Role::parse(name))
                .collect(),
            authority_fingerprint: context.fingerprint,
            progress: OperationProgress {
                phase: if request.kind == DataOperationKind::Import {
                    "upload"
                } else {
                    "snapshot"
                }
                .into(),
                columns: context.columns,
                ..OperationProgress::default()
            },
            request,
            mapping: None,
            source_utc_offset: None,
            selected_sheet: None,
            revision: 1,
            lease_token: None,
            lease_until: None,
            error: None,
            created_at: now,
            updated_at: now,
            expires_at: now + chrono::Duration::hours(i64::from(self.data_limits.retention_hours)),
        };
        let op = self
            .store
            .create_data_operation(op, &self.data_limits)
            .await?;
        self.track_tenant(actor.tenant_id()).await;
        Ok(DataOperationView::from(&op))
    }
    pub async fn list_data_operations(&self, actor: &Principal) -> Result<Vec<DataOperationView>> {
        let actor = self.resolve_principal(actor.clone()).await?;
        Ok(self
            .store
            .list_data_operations(actor.tenant_id(), actor.user_id(), 100)
            .await?
            .iter()
            .map(DataOperationView::from)
            .collect())
    }
    pub async fn read_data_operation(
        &self,
        actor: &Principal,
        id: Uuid,
    ) -> Result<DataOperationView> {
        Ok(DataOperationView::from(
            &self.owned_data_operation(actor, id).await?,
        ))
    }
    pub async fn upload_data_chunk(
        &self,
        actor: &Principal,
        id: Uuid,
        sequence: u64,
        bytes: Vec<u8>,
    ) -> Result<DataOperationView> {
        let mut op = self.owned_data_operation(actor, id).await?;
        self.data_context(actor, &op.request).await?;
        if op.kind != DataOperationKind::Import
            || !matches!(
                op.status,
                DataOperationStatus::Uploading | DataOperationStatus::Ready
            )
        {
            return Err(EngineError::Conflict("import upload is closed".into()));
        }
        if bytes.is_empty() || bytes.len() > UPLOAD_CHUNK_BYTES {
            return Err(EngineError::BadRequest(
                "upload chunks must contain 1..1048576 bytes".into(),
            ));
        }
        if sequence < op.progress.uploaded_chunks {
            let old = self
                .store
                .data_operation_chunk(op.tenant_id, id, "input", sequence)
                .await?
                .ok_or(EngineError::NotFound)?;
            if old.bytes != bytes {
                return Err(EngineError::Conflict("upload retry has changed bytes; select the original file or start a new operation".into()));
            }
            return Ok(DataOperationView::from(&op));
        }
        let expected = op.request.file_size.unwrap_or(0);
        if sequence != op.progress.uploaded_chunks
            || op.progress.uploaded_bytes + bytes.len() as u64 > expected
            || (bytes.len() != UPLOAD_CHUNK_BYTES
                && op.progress.uploaded_bytes + bytes.len() as u64 != expected)
        {
            return Err(EngineError::BadRequest(
                "chunks must be uploaded in order, with full-size chunks except the final one"
                    .into(),
            ));
        }
        let revision = op.revision;
        op.progress.uploaded_chunks += 1;
        op.progress.uploaded_bytes += bytes.len() as u64;
        if op.progress.uploaded_bytes == expected {
            op.status = DataOperationStatus::Ready;
        }
        let chunk = OperationChunk {
            stream: "input".into(),
            sequence,
            bytes,
            first_row: 0,
            last_row: 0,
        };
        let op = self
            .store
            .commit_data_operation(op, revision, None, vec![chunk], vec![], &self.data_limits)
            .await?;
        Ok(DataOperationView::from(&op))
    }
    pub async fn preview_data_operation(
        &self,
        actor: &Principal,
        id: Uuid,
    ) -> Result<DataOperationPreview> {
        let op = self.owned_data_operation(actor, id).await?;
        self.data_context(actor, &op.request).await?;
        if op.kind != DataOperationKind::Import
            || op.progress.uploaded_bytes != op.request.file_size.unwrap_or(0)
        {
            return Err(EngineError::Conflict(
                "finish the file upload before preview".into(),
            ));
        }
        if op.request.format.as_deref() == Some("xlsx") {
            return self.preview_operation_xlsx(&op).await;
        }
        let (bytes, eof) = self.operation_input_window(&op, 0, false).await?;
        let parsed = csv_stream::parse_batch(&bytes, eof, 21, true)?;
        let mut records = parsed.records.into_iter();
        let columns = records
            .next()
            .ok_or_else(|| EngineError::BadRequest("CSV header is missing".into()))?
            .into_iter()
            .map(|s| s.trim().to_owned())
            .collect::<Vec<_>>();
        csv_stream::validate_headers(&columns)?;
        let rows = records
            .filter(|r| r.iter().any(|v| !v.trim().is_empty()))
            .map(|r| {
                if r.len() != columns.len() {
                    return Err(EngineError::BadRequest(
                        "CSV row width differs from its header".into(),
                    ));
                }
                Ok(Value::Object(
                    columns
                        .iter()
                        .cloned()
                        .zip(r.into_iter().map(Value::String))
                        .collect(),
                ))
            })
            .collect::<Result<Vec<_>>>()?;
        Ok(DataOperationPreview{columns,rows,sheets:vec![],warnings:vec!["Preview shows at most 20 source records; every row is authoritatively validated during processing.".into()]})
    }
    /// A worksheet may change only before processing begins. The immutable create
    /// request remains intact, so retrying its idempotency key still finds this operation.
    pub async fn select_data_operation_sheet(
        &self,
        actor: &Principal,
        id: Uuid,
        sheet: String,
    ) -> Result<DataOperationView> {
        let mut op = self.owned_data_operation(actor, id).await?;
        if op.status != DataOperationStatus::Ready || op.request.format.as_deref() != Some("xlsx") {
            return Err(EngineError::Conflict(
                "worksheet selection is only available for a staged XLSX before starting".into(),
            ));
        }
        if sheet.trim().is_empty() || sheet.len() > 200 {
            return Err(EngineError::BadRequest(
                "worksheet name must contain 1..200 bytes".into(),
            ));
        }
        self.data_context(actor, &op.request).await?;
        let revision = op.revision;
        op.selected_sheet = Some(sheet);
        self.preview_operation_xlsx(&op).await?; // Validate its actual existence/header before committing.
        let op = self
            .store
            .commit_data_operation(op, revision, None, vec![], vec![], &self.data_limits)
            .await?;
        Ok(DataOperationView::from(&op))
    }
    pub async fn start_data_operation(
        &self,
        actor: &Principal,
        id: Uuid,
        input: StartDataOperation,
    ) -> Result<DataOperationView> {
        let mut op = self.owned_data_operation(actor, id).await?;
        if op.status != DataOperationStatus::Ready {
            return Err(EngineError::Conflict(
                "operation is not ready to start".into(),
            ));
        }
        let context = self.data_context(actor, &op.request).await?;
        if input.source_utc_offset.is_some() && op.request.format.as_deref() != Some("xlsx") {
            return Err(EngineError::BadRequest(
                "source_utc_offset is available for XLSX imports".into(),
            ));
        }
        import_utc_offset(input.source_utc_offset.as_deref())?;
        if let Some(mapping) = &input.mapping {
            if op.kind != DataOperationKind::Import || mapping.len() > 100 {
                return Err(EngineError::BadRequest(
                    "mapping is limited to 100 import columns".into(),
                ));
            }
            let mut seen = BTreeSet::new();
            for field in mapping.values().map(|s| s.trim()).filter(|s| !s.is_empty()) {
                if !context.metadata.fields.iter().any(|f| f.name == field) || !seen.insert(field) {
                    return Err(EngineError::BadRequest(
                        "mapping targets must be distinct existing fields".into(),
                    ));
                }
            }
        }
        let revision = op.revision;
        op.mapping = input.mapping;
        op.source_utc_offset = input.source_utc_offset;
        op.authority_fingerprint = context.fingerprint;
        op.progress.columns = context.columns;
        op.progress.csv_numeric_fields = true;
        op.status = DataOperationStatus::Queued;
        if op.kind == DataOperationKind::Import {
            op.progress.phase = if op.request.format.as_deref() == Some("xlsx") {
                "normalize"
            } else {
                "import"
            }
            .into();
        }
        let op = self
            .store
            .commit_data_operation(op, revision, None, vec![], vec![], &self.data_limits)
            .await?;
        self.track_tenant(actor.tenant_id()).await;
        Ok(DataOperationView::from(&op))
    }
    pub async fn cancel_data_operation(
        &self,
        actor: &Principal,
        id: Uuid,
    ) -> Result<DataOperationView> {
        let mut op = self.owned_data_operation(actor, id).await?;
        if op.status.complete() {
            return Err(EngineError::Conflict(
                "completed operations cannot be cancelled".into(),
            ));
        }
        if op.status == DataOperationStatus::Cancelled {
            return Ok(DataOperationView::from(&op));
        }
        let revision = op.revision;
        op.status = DataOperationStatus::Cancelled;
        op.lease_token = None;
        op.lease_until = None;
        let op = self
            .store
            .commit_data_operation(op, revision, None, vec![], vec![], &self.data_limits)
            .await?;
        Ok(DataOperationView::from(&op))
    }
    pub async fn resume_data_operation(
        &self,
        actor: &Principal,
        id: Uuid,
    ) -> Result<DataOperationView> {
        let mut op = self.owned_data_operation(actor, id).await?;
        if !matches!(
            op.status,
            DataOperationStatus::Paused | DataOperationStatus::Cancelled
        ) {
            return Err(EngineError::Conflict(
                "only paused or cancelled operations can resume".into(),
            ));
        }
        self.current_operation_context(&op).await?;
        let revision = op.revision;
        op.error = None;
        op.status = if op.progress.phase == "upload" {
            if op.progress.uploaded_bytes == op.request.file_size.unwrap_or(0) {
                DataOperationStatus::Ready
            } else {
                DataOperationStatus::Uploading
            }
        } else {
            DataOperationStatus::Queued
        };
        let op = self
            .store
            .commit_data_operation(op, revision, None, vec![], vec![], &self.data_limits)
            .await?;
        self.track_tenant(actor.tenant_id()).await;
        Ok(DataOperationView::from(&op))
    }
    pub async fn remove_data_operation(&self, actor: &Principal, id: Uuid) -> Result<()> {
        let mut op = self.owned_data_operation(actor, id).await?;
        if matches!(
            op.status,
            DataOperationStatus::Running | DataOperationStatus::Queued
        ) {
            return Err(EngineError::Conflict(
                "cancel the operation before removing its staging files".into(),
            ));
        }
        let revision = op.revision;
        op.expires_at = Utc::now();
        self.store
            .commit_data_operation(op, revision, None, vec![], vec![], &self.data_limits)
            .await?;
        self.store
            .purge_expired_data_operations(actor.tenant_id())
            .await?;
        Ok(())
    }
    pub async fn data_operation_rows(
        &self,
        actor: &Principal,
        id: Uuid,
        offset: u64,
        limit: u32,
    ) -> Result<DataOperationRows> {
        let op = self.owned_data_operation(actor, id).await?;
        let context = self.current_operation_context(&op).await?;
        if op.kind != DataOperationKind::Import {
            if !op.status.complete() {
                return Err(EngineError::Conflict(
                    "report is not complete; partial aggregates are never published".into(),
                ));
            }
            if !self
                .store
                .data_source_accessible(op.tenant_id, id, context.security, 1, u64::MAX)
                .await?
            {
                return Err(EngineError::Denied);
            }
        }
        let limit = limit.clamp(1, 100);
        if offset >= op.progress.result_rows {
            return Ok(DataOperationRows {
                columns: op.progress.columns,
                rows: vec![],
                total: op.progress.result_rows,
                offset,
                limit,
            });
        }
        let chunks = self
            .store
            .data_operation_row_chunks(op.tenant_id, id, offset, limit)
            .await?;
        let mut rows = Vec::new();
        for chunk in chunks {
            let values: Vec<Value> = serde_json::from_slice(&chunk.bytes)
                .map_err(|e| EngineError::Internal(e.to_string()))?;
            for (index, value) in values.into_iter().enumerate() {
                let index = chunk.first_row + index as u64;
                if index >= offset && index < offset + u64::from(limit) {
                    rows.push(value);
                }
            }
        }
        Ok(DataOperationRows {
            columns: op.progress.columns,
            rows,
            total: op.progress.result_rows,
            offset,
            limit,
        })
    }
    pub async fn data_operation_artifact(
        &self,
        actor: &Principal,
        id: Uuid,
        artifact: &str,
    ) -> Result<DataArtifact> {
        let op = self.owned_data_operation(actor, id).await?;
        let context = self.current_operation_context(&op).await?;
        if !context.report_csv_allowed {
            return Err(EngineError::Denied);
        }
        if !op.status.complete() {
            return Err(EngineError::Conflict("artifact is not complete".into()));
        }
        if op.kind != DataOperationKind::Import
            && !self
                .store
                .data_source_accessible(op.tenant_id, id, context.security, 1, u64::MAX)
                .await?
        {
            return Err(EngineError::Denied);
        }
        let (bytes, chunks) = match artifact {
            "result" => (op.progress.result_bytes, op.progress.result_chunks),
            "errors" => (op.progress.error_bytes, op.progress.error_chunks),
            _ => return Err(EngineError::NotFound),
        };
        if chunks == 0 {
            return Err(EngineError::NotFound);
        }
        Ok(DataArtifact {
            filename: format!("data-{id}-{artifact}.csv"),
            content_type: "text/csv; charset=utf-8".into(),
            bytes,
            chunks,
        })
    }
    pub async fn data_operation_artifact_chunk(
        &self,
        actor: &Principal,
        id: Uuid,
        artifact: &str,
        sequence: u64,
    ) -> Result<Vec<u8>> {
        if !matches!(artifact, "result" | "errors") {
            return Err(EngineError::NotFound);
        }
        let op = self.owned_data_operation(actor, id).await?;
        let context = self.current_operation_context(&op).await?;
        if !context.report_csv_allowed {
            return Err(EngineError::Denied);
        }
        if !op.status.complete() {
            return Err(EngineError::Conflict("artifact is not complete".into()));
        }
        let chunk = self
            .store
            .data_operation_chunk(op.tenant_id, id, artifact, sequence)
            .await?
            .ok_or(EngineError::NotFound)?;
        if op.kind != DataOperationKind::Import {
            let (from, to) = if context.aggregated() {
                (1, u64::MAX)
            } else {
                (chunk.first_row + 1, chunk.last_row)
            };
            if from <= to
                && !self
                    .store
                    .data_source_accessible(op.tenant_id, id, context.security, from, to)
                    .await?
            {
                return Err(EngineError::Denied);
            }
        }
        Ok(chunk.bytes)
    }
    pub(super) async fn operation_input_window(
        &self,
        op: &DataOperation,
        offset: u64,
        normalized: bool,
    ) -> Result<(Vec<u8>, bool)> {
        let total = if normalized {
            op.progress.normalized_bytes
        } else {
            op.progress.uploaded_bytes
        };
        let stream = if normalized { "normalized" } else { "input" };
        let mut position = offset;
        let mut bytes = Vec::new();
        while position < total && bytes.len() < BATCH_BYTES + UPLOAD_CHUNK_BYTES {
            let sequence = position / UPLOAD_CHUNK_BYTES as u64;
            let chunk = self
                .store
                .data_operation_chunk(op.tenant_id, op.id, stream, sequence)
                .await?
                .ok_or(EngineError::NotFound)?;
            let start = (position % UPLOAD_CHUNK_BYTES as u64) as usize;
            let count = (BATCH_BYTES + UPLOAD_CHUNK_BYTES - bytes.len())
                .min(chunk.bytes.len().saturating_sub(start));
            if count == 0 {
                return Err(EngineError::Internal("empty staged input segment".into()));
            }
            bytes.extend_from_slice(&chunk.bytes[start..start + count]);
            position += count as u64;
        }
        Ok((bytes, position == total))
    }
}
