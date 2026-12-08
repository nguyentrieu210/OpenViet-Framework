use crate::error::{EngineError, Result};
use crate::model::{
    AttachmentRecord, AuditEntry, DocTypePermissionRule, DocumentRecord, ListQuery, ListResult,
    OutboxDeliveryRecord, OutboxEvent, SchemaVersionEntry, UpsertPermissionInput,
    WebhookSubscription,
};
use async_trait::async_trait;
use chrono::{DateTime, Datelike, Utc};
use ovf_core::{render_naming_series, DocType, DocumentState};
use serde_json::{json, Value};
use sqlx::{postgres::PgPoolOptions, PgPool, Postgres, Transaction};
use std::collections::{BTreeMap, BTreeSet};
use tokio::sync::RwLock;
use uuid::Uuid;

pub struct CreateDocumentParams {
    pub tenant_id: Uuid,
    pub app: String,
    pub doctype: String,
    pub doctype_version: u32,
    pub naming_series: Option<String>,
    pub initial_workflow_state: Option<String>,
    pub unique_values: Vec<(String, String)>,
    pub data: Value,
    pub actor_id: String,
    pub idempotency_key: Option<String>,
}

pub struct UpdateDocumentParams {
    pub tenant_id: Uuid,
    pub app: String,
    pub doctype: String,
    pub id: Uuid,
    pub doctype_version: u32,
    pub expected_version: i64,
    pub required_workflow_state: Option<String>,
    pub unique_values: Vec<(String, String)>,
    pub data: Value,
    pub actor_id: String,
}

pub struct TransitionDocumentParams {
    pub tenant_id: Uuid,
    pub app: String,
    pub doctype: String,
    pub id: Uuid,
    pub expected_version: i64,
    pub target_state: DocumentState,
    pub actor_id: String,
}

pub struct WorkflowTransitionParams {
    pub tenant_id: Uuid,
    pub app: String,
    pub doctype: String,
    pub id: Uuid,
    pub expected_version: i64,
    pub expected_workflow_state: String,
    pub next_workflow_state: String,
    pub next_doc_status: DocumentState,
    pub next_required_role: Option<String>,
    pub next_rule_version: Option<i32>,
    pub action: String,
    pub comment: Option<String>,
    pub actor_id: String,
}

pub struct CreateAttachmentParams {
    pub tenant_id: Uuid,
    pub id: Uuid,
    pub app: String,
    pub doctype: String,
    pub document_id: Uuid,
    pub filename: String,
    pub content_type: String,
    pub size_bytes: i64,
    pub sha256_hex: String,
    pub storage_key: String,
    pub actor_id: String,
}

pub struct CreateWebhookParams {
    pub tenant_id: Uuid,
    pub name: String,
    pub target_url: String,
    pub event_types: Vec<String>,
    pub signing_secret: String,
    pub actor_id: String,
}

pub struct RecordDeliveryParams {
    pub tenant_id: Uuid,
    pub outbox_id: Uuid,
    pub subscription_id: Uuid,
    pub status: String,
    pub http_status: Option<i32>,
    pub last_error: Option<String>,
}

#[async_trait]
pub trait DocumentStore: Send + Sync {
    async fn list(
        &self,
        tenant_id: Uuid,
        app: &str,
        doctype: &str,
        query: ListQuery,
    ) -> Result<ListResult>;
    async fn search(
        &self,
        tenant_id: Uuid,
        app: &str,
        doctype: &str,
        query_text: Option<&str>,
        limit: u32,
    ) -> Result<Vec<DocumentRecord>>;
    async fn read(
        &self,
        tenant_id: Uuid,
        app: &str,
        doctype: &str,
        id: Uuid,
    ) -> Result<DocumentRecord>;
    async fn create(&self, params: CreateDocumentParams) -> Result<DocumentRecord>;
    async fn update(&self, params: UpdateDocumentParams) -> Result<DocumentRecord>;
    async fn transition(&self, params: TransitionDocumentParams) -> Result<DocumentRecord>;
    async fn workflow_transition(&self, params: WorkflowTransitionParams)
        -> Result<DocumentRecord>;
    async fn audit(
        &self,
        tenant_id: Uuid,
        app: &str,
        doctype: &str,
        id: Uuid,
    ) -> Result<Vec<AuditEntry>>;
    async fn list_outbox(&self, tenant_id: Uuid, limit: u32) -> Result<Vec<OutboxEvent>>;
    async fn list_custom_doctypes(&self, tenant_id: Uuid) -> Result<Vec<DocType>>;
    async fn create_custom_doctype(
        &self,
        tenant_id: Uuid,
        doc: DocType,
        actor_id: &str,
    ) -> Result<DocType>;
    async fn update_custom_doctype(
        &self,
        tenant_id: Uuid,
        doc: DocType,
        actor_id: &str,
        change_note: Option<&str>,
    ) -> Result<DocType>;
    async fn delete_custom_doctype(&self, tenant_id: Uuid, name: &str) -> Result<()>;
    async fn list_custom_doctype_history(
        &self,
        tenant_id: Uuid,
        name: &str,
    ) -> Result<Vec<SchemaVersionEntry>>;
    async fn list_permissions(&self, tenant_id: Uuid) -> Result<Vec<DocTypePermissionRule>>;
    async fn list_permissions_for_doctype(
        &self,
        tenant_id: Uuid,
        app: &str,
        doctype: &str,
    ) -> Result<Vec<DocTypePermissionRule>>;
    async fn upsert_permission(
        &self,
        tenant_id: Uuid,
        input: UpsertPermissionInput,
        actor_id: &str,
    ) -> Result<DocTypePermissionRule>;
    async fn delete_permission(&self, tenant_id: Uuid, id: Uuid) -> Result<()>;
    async fn list_attachments(
        &self,
        tenant_id: Uuid,
        app: &str,
        doctype: &str,
        document_id: Uuid,
    ) -> Result<Vec<AttachmentRecord>>;
    async fn create_attachment(&self, params: CreateAttachmentParams) -> Result<AttachmentRecord>;
    async fn read_attachment(&self, tenant_id: Uuid, id: Uuid) -> Result<AttachmentRecord>;
    async fn delete_attachment(&self, tenant_id: Uuid, id: Uuid) -> Result<AttachmentRecord>;
    async fn list_webhooks(&self, tenant_id: Uuid) -> Result<Vec<WebhookSubscription>>;
    async fn create_webhook(&self, params: CreateWebhookParams) -> Result<WebhookSubscription>;
    async fn delete_webhook(&self, tenant_id: Uuid, id: Uuid) -> Result<()>;
    async fn has_documents(&self, tenant_id: Uuid, app: &str, doctype: &str) -> Result<bool>;
    async fn link_target_exists(
        &self,
        tenant_id: Uuid,
        app: &str,
        doctype: &str,
        value: &str,
    ) -> Result<bool>;
    async fn list_all_attachment_keys(&self, tenant_id: Uuid) -> Result<BTreeSet<String>>;
    async fn record_tenant(&self, tenant_id: Uuid) -> Result<()>;
    async fn list_indexed_tenants(&self) -> Result<Vec<Uuid>>;
    async fn lease_pending_outbox(
        &self,
        tenant_id: Uuid,
        limit: u32,
        lease_secs: i32,
    ) -> Result<Vec<OutboxEvent>>;
    async fn mark_outbox_dispatched(&self, tenant_id: Uuid, outbox_id: Uuid) -> Result<()>;
    async fn mark_outbox_failed(
        &self,
        tenant_id: Uuid,
        outbox_id: Uuid,
        error: &str,
        max_attempts: i32,
        retry_delay_secs: i32,
    ) -> Result<()>;
    async fn record_outbox_delivery(
        &self,
        params: RecordDeliveryParams,
    ) -> Result<OutboxDeliveryRecord>;
    async fn list_outbox_deliveries(
        &self,
        tenant_id: Uuid,
        limit: u32,
    ) -> Result<Vec<OutboxDeliveryRecord>>;
}

fn state_to_str(state: DocumentState) -> &'static str {
    match state {
        DocumentState::Draft => "draft",
        DocumentState::Submitted => "submitted",
        DocumentState::Cancelled => "cancelled",
    }
}

fn parse_state(raw: &str) -> Result<DocumentState> {
    match raw {
        "draft" => Ok(DocumentState::Draft),
        "submitted" => Ok(DocumentState::Submitted),
        "cancelled" => Ok(DocumentState::Cancelled),
        other => Err(EngineError::Internal(format!(
            "invalid stored status: {other}"
        ))),
    }
}

const DOC_COLS: &str = "tenant_id, id, doc_no, app, doctype, doctype_version, data, status, workflow_state, required_role, workflow_rule_version, version, idempotency_key, created_by, updated_by, created_at, updated_at, submitted_at, cancelled_at";

#[derive(sqlx::FromRow)]
struct PgDocumentRow {
    tenant_id: Uuid,
    id: Uuid,
    doc_no: Option<String>,
    app: String,
    doctype: String,
    doctype_version: i32,
    data: Value,
    status: String,
    workflow_state: Option<String>,
    required_role: Option<String>,
    workflow_rule_version: Option<i32>,
    version: i64,
    idempotency_key: Option<String>,
    created_by: String,
    updated_by: String,
    created_at: DateTime<Utc>,
    updated_at: DateTime<Utc>,
    submitted_at: Option<DateTime<Utc>>,
    cancelled_at: Option<DateTime<Utc>>,
}

impl TryFrom<PgDocumentRow> for DocumentRecord {
    type Error = EngineError;

    fn try_from(row: PgDocumentRow) -> Result<Self> {
        let doctype_version = u32::try_from(row.doctype_version)
            .map_err(|_| EngineError::Internal("negative doctype_version".into()))?;
        Ok(Self {
            tenant_id: row.tenant_id,
            id: row.id,
            doc_no: row.doc_no,
            app: row.app,
            doctype: row.doctype,
            doctype_version,
            data: row.data,
            status: parse_state(&row.status)?,
            workflow_state: row.workflow_state,
            required_role: row.required_role,
            workflow_rule_version: row.workflow_rule_version,
            version: row.version,
            idempotency_key: row.idempotency_key,
            created_by: row.created_by,
            updated_by: row.updated_by,
            created_at: row.created_at,
            updated_at: row.updated_at,
            submitted_at: row.submitted_at,
            cancelled_at: row.cancelled_at,
        })
    }
}

#[derive(sqlx::FromRow)]
struct PgAuditRow {
    tenant_id: Uuid,
    document_id: Uuid,
    version: i64,
    actor_id: String,
    action: String,
    comment: Option<String>,
    data_snapshot: Value,
    created_at: DateTime<Utc>,
}

impl From<PgAuditRow> for AuditEntry {
    fn from(row: PgAuditRow) -> Self {
        Self {
            tenant_id: row.tenant_id,
            document_id: row.document_id,
            version: row.version,
            actor_id: row.actor_id,
            action: row.action,
            comment: row.comment,
            data_snapshot: row.data_snapshot,
            created_at: row.created_at,
        }
    }
}

#[derive(sqlx::FromRow)]
struct PgOutboxRow {
    tenant_id: Uuid,
    id: Uuid,
    document_id: Uuid,
    app: String,
    doctype: String,
    version: i64,
    event_type: String,
    payload: Value,
    created_at: DateTime<Utc>,
    dispatched_at: Option<DateTime<Utc>>,
    status: String,
    attempt_count: i32,
    next_retry_at: Option<DateTime<Utc>>,
    last_error: Option<String>,
}

impl From<PgOutboxRow> for OutboxEvent {
    fn from(row: PgOutboxRow) -> Self {
        Self {
            tenant_id: row.tenant_id,
            id: row.id,
            document_id: row.document_id,
            app: row.app,
            doctype: row.doctype,
            version: row.version,
            event_type: row.event_type,
            payload: row.payload,
            created_at: row.created_at,
            dispatched_at: row.dispatched_at,
            status: row.status,
            attempt_count: row.attempt_count,
            next_retry_at: row.next_retry_at,
            last_error: row.last_error,
        }
    }
}

#[derive(sqlx::FromRow)]
struct PgAttachmentRow {
    tenant_id: Uuid,
    id: Uuid,
    app: String,
    doctype: String,
    document_id: Uuid,
    filename: String,
    content_type: String,
    size_bytes: i64,
    sha256_hex: String,
    storage_key: String,
    created_by: String,
    created_at: DateTime<Utc>,
}

impl From<PgAttachmentRow> for AttachmentRecord {
    fn from(row: PgAttachmentRow) -> Self {
        Self {
            tenant_id: row.tenant_id,
            id: row.id,
            app: row.app,
            doctype: row.doctype,
            document_id: row.document_id,
            filename: row.filename,
            content_type: row.content_type,
            size_bytes: row.size_bytes,
            sha256_hex: row.sha256_hex,
            storage_key: row.storage_key,
            created_by: row.created_by,
            created_at: row.created_at,
        }
    }
}

#[derive(sqlx::FromRow)]
struct PgWebhookRow {
    tenant_id: Uuid,
    id: Uuid,
    name: String,
    target_url: String,
    event_types: Vec<String>,
    signing_secret: String,
    is_active: bool,
    created_by: String,
    created_at: DateTime<Utc>,
}

impl From<PgWebhookRow> for WebhookSubscription {
    fn from(row: PgWebhookRow) -> Self {
        Self {
            tenant_id: row.tenant_id,
            id: row.id,
            name: row.name,
            target_url: row.target_url,
            event_types: row.event_types,
            signing_secret: row.signing_secret,
            is_active: row.is_active,
            created_by: row.created_by,
            created_at: row.created_at,
        }
    }
}

#[derive(sqlx::FromRow)]
struct PgDeliveryRow {
    tenant_id: Uuid,
    id: Uuid,
    outbox_id: Uuid,
    subscription_id: Uuid,
    status: String,
    http_status: Option<i32>,
    last_error: Option<String>,
    delivered_at: DateTime<Utc>,
}

impl From<PgDeliveryRow> for OutboxDeliveryRecord {
    fn from(row: PgDeliveryRow) -> Self {
        Self {
            tenant_id: row.tenant_id,
            id: row.id,
            outbox_id: row.outbox_id,
            subscription_id: row.subscription_id,
            status: row.status,
            http_status: row.http_status,
            last_error: row.last_error,
            delivered_at: row.delivered_at,
        }
    }
}

#[derive(sqlx::FromRow)]
struct PgSchemaHistoryRow {
    tenant_id: Uuid,
    name: String,
    version: i32,
    definition: Value,
    actor_id: String,
    change_note: Option<String>,
    created_at: DateTime<Utc>,
}

impl TryFrom<PgSchemaHistoryRow> for SchemaVersionEntry {
    type Error = EngineError;

    fn try_from(row: PgSchemaHistoryRow) -> Result<Self> {
        let version = u32::try_from(row.version)
            .map_err(|_| EngineError::Internal("negative schema version".into()))?;
        let definition: DocType = serde_json::from_value(row.definition)
            .map_err(|e| EngineError::Internal(e.to_string()))?;
        Ok(Self {
            tenant_id: row.tenant_id,
            name: row.name,
            version,
            definition,
            actor_id: row.actor_id,
            change_note: row.change_note,
            created_at: row.created_at,
        })
    }
}

#[derive(sqlx::FromRow)]
struct PgPermissionRow {
    tenant_id: Uuid,
    id: Uuid,
    app: String,
    doctype: String,
    role: String,
    allow_read: bool,
    allow_create: bool,
    allow_update: bool,
    allow_submit: bool,
    allow_cancel: bool,
    hidden_fields: Vec<String>,
    readonly_fields: Vec<String>,
    created_by: String,
    updated_at: DateTime<Utc>,
}

impl From<PgPermissionRow> for DocTypePermissionRule {
    fn from(row: PgPermissionRow) -> Self {
        Self {
            tenant_id: row.tenant_id,
            id: row.id,
            app: row.app,
            doctype: row.doctype,
            role: row.role,
            allow_read: row.allow_read,
            allow_create: row.allow_create,
            allow_update: row.allow_update,
            allow_submit: row.allow_submit,
            allow_cancel: row.allow_cancel,
            hidden_fields: row.hidden_fields,
            readonly_fields: row.readonly_fields,
            created_by: row.created_by,
            updated_at: row.updated_at,
        }
    }
}

/// Authoritative PostgreSQL store backed by SQLx and mandatory Row-Level Security (SPEC 004).
#[derive(Clone)]
pub struct PgDocumentStore {
    pool: PgPool,
}

impl PgDocumentStore {
    pub async fn connect(url: &str) -> Result<Self> {
        let pool = PgPoolOptions::new().max_connections(10).connect(url).await?;
        let bypass: bool = sqlx::query_scalar(
            "SELECT rolsuper OR rolbypassrls FROM pg_roles WHERE rolname = current_user",
        )
        .fetch_one(&pool)
        .await?;
        if bypass {
            return Err(EngineError::Internal(
                "database role must not be superuser or BYPASSRLS".into(),
            ));
        }
        Ok(Self { pool })
    }

    pub async fn migrate(&self) -> Result<()> {
        let mut migrator = sqlx::migrate!("./migrations");
        migrator.set_ignore_missing(true);
        migrator.run(&self.pool).await?;
        Ok(())
    }

    pub fn pool(&self) -> &PgPool {
        &self.pool
    }

    async fn scoped(&self, tenant_id: Uuid) -> Result<Transaction<'_, Postgres>> {
        let mut tx = self.pool.begin().await?;
        sqlx::query("SELECT set_config('app.tenant_id', $1, true)")
            .bind(tenant_id.to_string())
            .execute(&mut *tx)
            .await?;
        Ok(tx)
    }

    async fn allocate_doc_no(
        tx: &mut Transaction<'_, Postgres>,
        tenant_id: Uuid,
        pattern: &str,
    ) -> Result<String> {
        let now = Utc::now();
        let (series_key, _) = render_naming_series(pattern, now.year(), now.month(), 1)
            .map_err(EngineError::Internal)?;
        let seq: i64 = sqlx::query_scalar(
            "INSERT INTO ovf.naming_counter (tenant_id, series_key, current_value)
             VALUES ($1, $2, 1)
             ON CONFLICT (tenant_id, series_key)
             DO UPDATE SET current_value = ovf.naming_counter.current_value + 1
             RETURNING current_value",
        )
        .bind(tenant_id)
        .bind(&series_key)
        .fetch_one(&mut **tx)
        .await?;
        let (_, formatted) = render_naming_series(pattern, now.year(), now.month(), seq)
            .map_err(EngineError::Internal)?;
        Ok(formatted)
    }

    async fn reserve_uniques(
        tx: &mut Transaction<'_, Postgres>,
        tenant_id: Uuid,
        app: &str,
        doctype: &str,
        document_id: Uuid,
        unique_values: &[(String, String)],
    ) -> Result<()> {
        for (field_name, field_value) in unique_values {
            let affected = sqlx::query(
                "INSERT INTO ovf.document_unique (tenant_id, app, doctype, field_name, field_value, document_id)
                 VALUES ($1, $2, $3, $4, $5, $6)
                 ON CONFLICT DO NOTHING",
            )
            .bind(tenant_id)
            .bind(app)
            .bind(doctype)
            .bind(field_name)
            .bind(field_value)
            .bind(document_id)
            .execute(&mut **tx)
            .await?
            .rows_affected();
            if affected == 0 {
                return Err(EngineError::Conflict(format!(
                    "duplicate value '{field_value}' for unique field '{field_name}'"
                )));
            }
        }
        Ok(())
    }

    async fn fetch_doc(
        tx: &mut Transaction<'_, Postgres>,
        tenant_id: Uuid,
        app: &str,
        doctype: &str,
        id: Uuid,
        for_update: bool,
    ) -> Result<DocumentRecord> {
        let sql = if for_update {
            format!(
                "SELECT {DOC_COLS} FROM ovf.document WHERE tenant_id=$1 AND app=$2 AND doctype=$3 AND id=$4 FOR UPDATE"
            )
        } else {
            format!(
                "SELECT {DOC_COLS} FROM ovf.document WHERE tenant_id=$1 AND app=$2 AND doctype=$3 AND id=$4"
            )
        };
        let row: Option<PgDocumentRow> = sqlx::query_as(&sql)
            .bind(tenant_id)
            .bind(app)
            .bind(doctype)
            .bind(id)
            .fetch_optional(&mut **tx)
            .await?;
        match row {
            Some(r) => DocumentRecord::try_from(r),
            None => Err(EngineError::NotFound),
        }
    }

    async fn append_audit_and_outbox(
        tx: &mut Transaction<'_, Postgres>,
        doc: &DocumentRecord,
        actor_id: &str,
        action: &str,
        comment: Option<&str>,
        event_type: &str,
    ) -> Result<()> {
        sqlx::query(
            "INSERT INTO ovf.document_audit (tenant_id, document_id, version, actor_id, action, comment, data_snapshot)
             VALUES ($1, $2, $3, $4, $5, $6, $7)",
        )
        .bind(doc.tenant_id)
        .bind(doc.id)
        .bind(doc.version)
        .bind(actor_id)
        .bind(action)
        .bind(comment)
        .bind(&doc.data)
        .execute(&mut **tx)
        .await?;

        let payload = json!({
            "tenant_id": doc.tenant_id,
            "document_id": doc.id,
            "doc_no": doc.doc_no,
            "app": doc.app,
            "doctype": doc.doctype,
            "doctype_version": doc.doctype_version,
            "version": doc.version,
            "status": doc.status,
            "workflow_state": doc.workflow_state,
            "required_role": doc.required_role,
            "action": action,
            "comment": comment,
            "actor_id": actor_id,
        });
        sqlx::query(
            "INSERT INTO ovf.document_outbox (tenant_id, id, document_id, app, doctype, version, event_type, payload)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8)",
        )
        .bind(doc.tenant_id)
        .bind(Uuid::new_v4())
        .bind(doc.id)
        .bind(&doc.app)
        .bind(&doc.doctype)
        .bind(doc.version)
        .bind(event_type)
        .bind(payload)
        .execute(&mut **tx)
        .await?;
        Ok(())
    }
}

#[async_trait]
impl DocumentStore for PgDocumentStore {
    async fn list(
        &self,
        tenant_id: Uuid,
        app: &str,
        doctype: &str,
        query: ListQuery,
    ) -> Result<ListResult> {
        let mut tx = self.scoped(tenant_id).await?;
        let status_filter = query.status.map(state_to_str);

        let total: i64 = sqlx::query_scalar(
            "SELECT COUNT(*) FROM ovf.document
             WHERE tenant_id=$1 AND app=$2 AND doctype=$3 AND ($4::text IS NULL OR status=$4)",
        )
        .bind(tenant_id)
        .bind(app)
        .bind(doctype)
        .bind(status_filter)
        .fetch_one(&mut *tx)
        .await?;

        let sql = format!(
            "SELECT {DOC_COLS} FROM ovf.document
             WHERE tenant_id=$1 AND app=$2 AND doctype=$3 AND ($4::text IS NULL OR status=$4)
             ORDER BY updated_at DESC, id DESC
             LIMIT $5 OFFSET $6"
        );
        let rows: Vec<PgDocumentRow> = sqlx::query_as(&sql)
            .bind(tenant_id)
            .bind(app)
            .bind(doctype)
            .bind(status_filter)
            .bind(i64::from(query.limit))
            .bind(i64::from(query.offset))
            .fetch_all(&mut *tx)
            .await?;

        tx.commit().await?;

        let items = rows
            .into_iter()
            .map(DocumentRecord::try_from)
            .collect::<Result<Vec<_>>>()?;
        Ok(ListResult {
            items,
            total: u64::try_from(total).unwrap_or(0),
            limit: query.limit,
            offset: query.offset,
        })
    }

    async fn search(
        &self,
        tenant_id: Uuid,
        app: &str,
        doctype: &str,
        query_text: Option<&str>,
        limit: u32,
    ) -> Result<Vec<DocumentRecord>> {
        let mut tx = self.scoped(tenant_id).await?;
        let pattern = query_text
            .map(str::trim)
            .filter(|q| !q.is_empty())
            .map(|q| format!("%{}%", q.replace('%', "\\%").replace('_', "\\_")));
        let sql = format!(
            "SELECT {DOC_COLS} FROM ovf.document
             WHERE tenant_id=$1 AND app=$2 AND doctype=$3 AND status <> 'cancelled'
               AND ($4::text IS NULL OR coalesce(doc_no, '') ILIKE $4 ESCAPE '\\' OR data::text ILIKE $4 ESCAPE '\\')
             ORDER BY updated_at DESC, id DESC
             LIMIT $5"
        );
        let rows: Vec<PgDocumentRow> = sqlx::query_as(&sql)
            .bind(tenant_id)
            .bind(app)
            .bind(doctype)
            .bind(pattern)
            .bind(i64::from(limit))
            .fetch_all(&mut *tx)
            .await?;
        tx.commit().await?;
        rows.into_iter().map(DocumentRecord::try_from).collect()
    }

    async fn read(
        &self,
        tenant_id: Uuid,
        app: &str,
        doctype: &str,
        id: Uuid,
    ) -> Result<DocumentRecord> {
        let mut tx = self.scoped(tenant_id).await?;
        let doc = Self::fetch_doc(&mut tx, tenant_id, app, doctype, id, false).await?;
        tx.commit().await?;
        Ok(doc)
    }

    async fn create(&self, params: CreateDocumentParams) -> Result<DocumentRecord> {
        let mut tx = self.scoped(params.tenant_id).await?;

        if let Some(ref key) = params.idempotency_key {
            let sql = format!(
                "SELECT {DOC_COLS} FROM ovf.document
                 WHERE tenant_id=$1 AND app=$2 AND doctype=$3 AND idempotency_key=$4
                 FOR UPDATE"
            );
            let existing: Option<PgDocumentRow> = sqlx::query_as(&sql)
                .bind(params.tenant_id)
                .bind(&params.app)
                .bind(&params.doctype)
                .bind(key)
                .fetch_optional(&mut *tx)
                .await?;
            if let Some(row) = existing {
                let doc = DocumentRecord::try_from(row)?;
                if doc.created_by == params.actor_id && doc.data == params.data {
                    tx.commit().await?;
                    return Ok(doc);
                }
                return Err(EngineError::Conflict(
                    "idempotency key already used with different payload or actor".into(),
                ));
            }
        }

        let doc_no = match &params.naming_series {
            Some(pattern) => Some(Self::allocate_doc_no(&mut tx, params.tenant_id, pattern).await?),
            None => None,
        };

        let new_id = Uuid::new_v4();
        let doctype_version = i32::try_from(params.doctype_version)
            .map_err(|_| EngineError::BadRequest("invalid doctype_version".into()))?;

        let insert_sql = format!(
            "INSERT INTO ovf.document (tenant_id, id, doc_no, app, doctype, doctype_version, data, status, workflow_state, version, idempotency_key, created_by, updated_by)
             VALUES ($1, $2, $3, $4, $5, $6, $7, 'draft', $8, 1, $9, $10, $10)
             ON CONFLICT DO NOTHING
             RETURNING {DOC_COLS}"
        );
        let inserted: Option<PgDocumentRow> = sqlx::query_as(&insert_sql)
            .bind(params.tenant_id)
            .bind(new_id)
            .bind(&doc_no)
            .bind(&params.app)
            .bind(&params.doctype)
            .bind(doctype_version)
            .bind(&params.data)
            .bind(&params.initial_workflow_state)
            .bind(&params.idempotency_key)
            .bind(&params.actor_id)
            .fetch_optional(&mut *tx)
            .await?;

        let doc = match inserted {
            Some(row) => {
                let doc = DocumentRecord::try_from(row)?;
                Self::reserve_uniques(
                    &mut tx,
                    params.tenant_id,
                    &params.app,
                    &params.doctype,
                    doc.id,
                    &params.unique_values,
                )
                .await?;
                Self::append_audit_and_outbox(
                    &mut tx,
                    &doc,
                    &params.actor_id,
                    "create",
                    None,
                    "document.created",
                )
                .await?;
                doc
            }
            None => {
                let Some(ref key) = params.idempotency_key else {
                    return Err(EngineError::Conflict("document insert conflict".into()));
                };
                let existing_sql = format!(
                    "SELECT {DOC_COLS} FROM ovf.document
                     WHERE tenant_id=$1 AND app=$2 AND doctype=$3 AND idempotency_key=$4"
                );
                let existing: PgDocumentRow = sqlx::query_as(&existing_sql)
                    .bind(params.tenant_id)
                    .bind(&params.app)
                    .bind(&params.doctype)
                    .bind(key)
                    .fetch_one(&mut *tx)
                    .await?;
                let doc = DocumentRecord::try_from(existing)?;
                if doc.created_by != params.actor_id || doc.data != params.data {
                    return Err(EngineError::Conflict(
                        "idempotency key already used with different payload or actor".into(),
                    ));
                }
                doc
            }
        };

        tx.commit().await?;
        Ok(doc)
    }

    async fn update(&self, params: UpdateDocumentParams) -> Result<DocumentRecord> {
        let mut tx = self.scoped(params.tenant_id).await?;
        let current = Self::fetch_doc(
            &mut tx,
            params.tenant_id,
            &params.app,
            &params.doctype,
            params.id,
            true,
        )
        .await?;

        if current.status != DocumentState::Draft {
            return Err(EngineError::Conflict(
                "submitted or cancelled documents cannot be edited".into(),
            ));
        }
        if let Some(ref req_wf) = params.required_workflow_state {
            if current.workflow_state.as_deref() != Some(req_wf.as_str()) {
                return Err(EngineError::Conflict(format!(
                    "document in workflow state '{}' cannot be edited directly; must be in '{req_wf}'",
                    current.workflow_state.as_deref().unwrap_or("none")
                )));
            }
        }
        if current.version != params.expected_version {
            return Err(EngineError::Conflict(format!(
                "version conflict: expected {}, current {}",
                params.expected_version, current.version
            )));
        }

        let doctype_version = i32::try_from(params.doctype_version)
            .map_err(|_| EngineError::BadRequest("invalid doctype_version".into()))?;

        sqlx::query("DELETE FROM ovf.document_unique WHERE tenant_id=$1 AND document_id=$2")
            .bind(params.tenant_id)
            .bind(params.id)
            .execute(&mut *tx)
            .await?;

        Self::reserve_uniques(
            &mut tx,
            params.tenant_id,
            &params.app,
            &params.doctype,
            params.id,
            &params.unique_values,
        )
        .await?;

        let sql = format!(
            "UPDATE ovf.document
             SET data=$5, doctype_version=$6, version=version+1, updated_by=$7, updated_at=now()
             WHERE tenant_id=$1 AND app=$2 AND doctype=$3 AND id=$4
             RETURNING {DOC_COLS}"
        );
        let updated: PgDocumentRow = sqlx::query_as(&sql)
            .bind(params.tenant_id)
            .bind(&params.app)
            .bind(&params.doctype)
            .bind(params.id)
            .bind(&params.data)
            .bind(doctype_version)
            .bind(&params.actor_id)
            .fetch_one(&mut *tx)
            .await?;

        let doc = DocumentRecord::try_from(updated)?;
        Self::append_audit_and_outbox(
            &mut tx,
            &doc,
            &params.actor_id,
            "update",
            None,
            "document.updated",
        )
        .await?;

        tx.commit().await?;
        Ok(doc)
    }

    async fn transition(&self, params: TransitionDocumentParams) -> Result<DocumentRecord> {
        let mut tx = self.scoped(params.tenant_id).await?;
        let current = Self::fetch_doc(
            &mut tx,
            params.tenant_id,
            &params.app,
            &params.doctype,
            params.id,
            true,
        )
        .await?;

        if !current.status.can_transition_to(params.target_state) {
            return Err(EngineError::Conflict(format!(
                "cannot transition document from {:?} to {:?}",
                current.status, params.target_state
            )));
        }
        if current.version != params.expected_version {
            return Err(EngineError::Conflict(format!(
                "version conflict: expected {}, current {}",
                params.expected_version, current.version
            )));
        }

        let (sql, action, event_type) = match params.target_state {
            DocumentState::Submitted => (
                format!(
                    "UPDATE ovf.document
                     SET status='submitted', version=version+1, updated_by=$5, updated_at=now(), submitted_at=now()
                     WHERE tenant_id=$1 AND app=$2 AND doctype=$3 AND id=$4
                     RETURNING {DOC_COLS}"
                ),
                "submit",
                "document.submitted",
            ),
            DocumentState::Cancelled => (
                format!(
                    "UPDATE ovf.document
                     SET status='cancelled', version=version+1, updated_by=$5, updated_at=now(), cancelled_at=now()
                     WHERE tenant_id=$1 AND app=$2 AND doctype=$3 AND id=$4
                     RETURNING {DOC_COLS}"
                ),
                "cancel",
                "document.cancelled",
            ),
            DocumentState::Draft => {
                return Err(EngineError::Conflict(
                    "cannot transition document back to draft".into(),
                ));
            }
        };

        let updated: PgDocumentRow = sqlx::query_as(&sql)
            .bind(params.tenant_id)
            .bind(&params.app)
            .bind(&params.doctype)
            .bind(params.id)
            .bind(&params.actor_id)
            .fetch_one(&mut *tx)
            .await?;

        if params.target_state == DocumentState::Cancelled {
            sqlx::query("DELETE FROM ovf.document_unique WHERE tenant_id=$1 AND document_id=$2")
                .bind(params.tenant_id)
                .bind(params.id)
                .execute(&mut *tx)
                .await?;
        }

        let doc = DocumentRecord::try_from(updated)?;
        Self::append_audit_and_outbox(&mut tx, &doc, &params.actor_id, action, None, event_type)
            .await?;
        tx.commit().await?;
        Ok(doc)
    }

    async fn workflow_transition(
        &self,
        params: WorkflowTransitionParams,
    ) -> Result<DocumentRecord> {
        let mut tx = self.scoped(params.tenant_id).await?;
        let current = Self::fetch_doc(
            &mut tx,
            params.tenant_id,
            &params.app,
            &params.doctype,
            params.id,
            true,
        )
        .await?;

        if current.version != params.expected_version {
            return Err(EngineError::Conflict(format!(
                "version conflict: expected {}, current {}",
                params.expected_version, current.version
            )));
        }
        if current.workflow_state.as_deref() != Some(params.expected_workflow_state.as_str()) {
            return Err(EngineError::Conflict(format!(
                "workflow state changed concurrently: expected '{}', current '{}'",
                params.expected_workflow_state,
                current.workflow_state.as_deref().unwrap_or("none")
            )));
        }
        if current.status != params.next_doc_status
            && !current.status.can_transition_to(params.next_doc_status)
        {
            return Err(EngineError::Conflict(format!(
                "illegal document status transition {:?} -> {:?}",
                current.status, params.next_doc_status
            )));
        }

        let set_submitted = current.status != DocumentState::Submitted
            && params.next_doc_status == DocumentState::Submitted;
        let set_cancelled = current.status != DocumentState::Cancelled
            && params.next_doc_status == DocumentState::Cancelled;

        let sql = format!(
            "UPDATE ovf.document
             SET status=$5,
                 workflow_state=$6,
                 required_role=$7,
                 workflow_rule_version=$8,
                 version=version+1,
                 updated_by=$9,
                 updated_at=now(),
                 submitted_at = CASE WHEN $10 THEN now() ELSE submitted_at END,
                 cancelled_at = CASE WHEN $11 THEN now() ELSE cancelled_at END
             WHERE tenant_id=$1 AND app=$2 AND doctype=$3 AND id=$4
             RETURNING {DOC_COLS}"
        );
        let updated: PgDocumentRow = sqlx::query_as(&sql)
            .bind(params.tenant_id)
            .bind(&params.app)
            .bind(&params.doctype)
            .bind(params.id)
            .bind(state_to_str(params.next_doc_status))
            .bind(&params.next_workflow_state)
            .bind(&params.next_required_role)
            .bind(params.next_rule_version)
            .bind(&params.actor_id)
            .bind(set_submitted)
            .bind(set_cancelled)
            .fetch_one(&mut *tx)
            .await?;

        if set_cancelled {
            sqlx::query("DELETE FROM ovf.document_unique WHERE tenant_id=$1 AND document_id=$2")
                .bind(params.tenant_id)
                .bind(params.id)
                .execute(&mut *tx)
                .await?;
        }

        let doc = DocumentRecord::try_from(updated)?;
        let audit_action = format!("workflow:{}", params.action);
        Self::append_audit_and_outbox(
            &mut tx,
            &doc,
            &params.actor_id,
            &audit_action,
            params.comment.as_deref(),
            "document.workflow_transitioned",
        )
        .await?;
        tx.commit().await?;
        Ok(doc)
    }

    async fn audit(
        &self,
        tenant_id: Uuid,
        app: &str,
        doctype: &str,
        id: Uuid,
    ) -> Result<Vec<AuditEntry>> {
        let mut tx = self.scoped(tenant_id).await?;
        let _ = Self::fetch_doc(&mut tx, tenant_id, app, doctype, id, false).await?;

        let rows: Vec<PgAuditRow> = sqlx::query_as(
            "SELECT tenant_id, document_id, version, actor_id, action, comment, data_snapshot, created_at
             FROM ovf.document_audit
             WHERE tenant_id=$1 AND document_id=$2
             ORDER BY version ASC",
        )
        .bind(tenant_id)
        .bind(id)
        .fetch_all(&mut *tx)
        .await?;

        tx.commit().await?;
        Ok(rows.into_iter().map(AuditEntry::from).collect())
    }

    async fn list_outbox(&self, tenant_id: Uuid, limit: u32) -> Result<Vec<OutboxEvent>> {
        let mut tx = self.scoped(tenant_id).await?;
        let rows: Vec<PgOutboxRow> = sqlx::query_as(
            "SELECT tenant_id, id, document_id, app, doctype, version, event_type, payload, created_at, dispatched_at, status, attempt_count, next_retry_at, last_error
             FROM ovf.document_outbox
             WHERE tenant_id=$1
             ORDER BY created_at DESC, id DESC
             LIMIT $2",
        )
        .bind(tenant_id)
        .bind(i64::from(limit))
        .fetch_all(&mut *tx)
        .await?;
        tx.commit().await?;
        Ok(rows.into_iter().map(OutboxEvent::from).collect())
    }

    async fn list_custom_doctypes(&self, tenant_id: Uuid) -> Result<Vec<DocType>> {
        let mut tx = self.scoped(tenant_id).await?;
        let raw_defs: Vec<Value> = sqlx::query_scalar(
            "SELECT definition
             FROM ovf.custom_doctype
             WHERE tenant_id=$1
             ORDER BY name ASC",
        )
        .bind(tenant_id)
        .fetch_all(&mut *tx)
        .await?;
        tx.commit().await?;
        let mut docs = Vec::with_capacity(raw_defs.len());
        for def in raw_defs {
            let parsed: DocType =
                serde_json::from_value(def).map_err(|e| EngineError::Internal(e.to_string()))?;
            docs.push(parsed);
        }
        Ok(docs)
    }

    async fn create_custom_doctype(
        &self,
        tenant_id: Uuid,
        mut doc: DocType,
        actor_id: &str,
    ) -> Result<DocType> {
        let mut tx = self.scoped(tenant_id).await?;
        let max_hist_ver: i32 = sqlx::query_scalar(
            "SELECT COALESCE(MAX(version), 0)
             FROM ovf.custom_doctype_history
             WHERE tenant_id=$1 AND name=$2",
        )
        .bind(tenant_id)
        .bind(&doc.name)
        .fetch_one(&mut *tx)
        .await?;
        let version = max_hist_ver
            .checked_add(1)
            .ok_or_else(|| EngineError::Internal("schema version overflow".into()))?;
        doc.version = u32::try_from(version)
            .map_err(|_| EngineError::BadRequest("DocType version out of range".into()))?;
        let definition =
            serde_json::to_value(&doc).map_err(|e| EngineError::Internal(e.to_string()))?;
        let res = sqlx::query(
            "INSERT INTO ovf.custom_doctype (tenant_id, name, version, definition, created_by)
             VALUES ($1, $2, $3, $4, $5)
             ON CONFLICT (tenant_id, name) DO NOTHING",
        )
        .bind(tenant_id)
        .bind(&doc.name)
        .bind(version)
        .bind(&definition)
        .bind(actor_id)
        .execute(&mut *tx)
        .await?;
        if res.rows_affected() == 0 {
            return Err(EngineError::Conflict(format!(
                "custom DocType '{}' already exists",
                doc.name
            )));
        }
        sqlx::query(
            "INSERT INTO ovf.custom_doctype_history (tenant_id, name, version, definition, actor_id, change_note)
             VALUES ($1, $2, $3, $4, $5, $6)",
        )
        .bind(tenant_id)
        .bind(&doc.name)
        .bind(version)
        .bind(&definition)
        .bind(actor_id)
        .bind(if max_hist_ver == 0 {
            Some("Initial version")
        } else {
            Some("Recreated schema")
        })
        .execute(&mut *tx)
        .await?;
        tx.commit().await?;
        Ok(doc)
    }

    async fn update_custom_doctype(
        &self,
        tenant_id: Uuid,
        mut doc: DocType,
        actor_id: &str,
        change_note: Option<&str>,
    ) -> Result<DocType> {
        let mut tx = self.scoped(tenant_id).await?;
        let current_ver: Option<i32> = sqlx::query_scalar(
            "SELECT version FROM ovf.custom_doctype WHERE tenant_id=$1 AND name=$2 FOR UPDATE",
        )
        .bind(tenant_id)
        .bind(&doc.name)
        .fetch_optional(&mut *tx)
        .await?;
        let Some(cur) = current_ver else {
            return Err(EngineError::NotFound);
        };
        let next_ver_i32 = cur
            .checked_add(1)
            .ok_or_else(|| EngineError::Internal("schema version overflow".into()))?;
        doc.version = u32::try_from(next_ver_i32)
            .map_err(|_| EngineError::Internal("invalid schema version".into()))?;
        let definition =
            serde_json::to_value(&doc).map_err(|e| EngineError::Internal(e.to_string()))?;

        sqlx::query(
            "UPDATE ovf.custom_doctype
             SET version=$3, definition=$4, updated_at=now()
             WHERE tenant_id=$1 AND name=$2",
        )
        .bind(tenant_id)
        .bind(&doc.name)
        .bind(next_ver_i32)
        .bind(&definition)
        .execute(&mut *tx)
        .await?;

        sqlx::query(
            "INSERT INTO ovf.custom_doctype_history (tenant_id, name, version, definition, actor_id, change_note)
             VALUES ($1, $2, $3, $4, $5, $6)",
        )
        .bind(tenant_id)
        .bind(&doc.name)
        .bind(next_ver_i32)
        .bind(&definition)
        .bind(actor_id)
        .bind(change_note)
        .execute(&mut *tx)
        .await?;

        tx.commit().await?;
        Ok(doc)
    }

    async fn delete_custom_doctype(&self, tenant_id: Uuid, name: &str) -> Result<()> {
        let mut tx = self.scoped(tenant_id).await?;
        let has_docs: bool = sqlx::query_scalar(
            "SELECT EXISTS(SELECT 1 FROM ovf.document WHERE tenant_id=$1 AND app='custom' AND doctype=$2)",
        )
        .bind(tenant_id)
        .bind(name)
        .fetch_one(&mut *tx)
        .await?;
        if has_docs {
            return Err(EngineError::Conflict(format!(
                "cannot delete custom DocType '{name}' while documents exist"
            )));
        }
        let res = sqlx::query("DELETE FROM ovf.custom_doctype WHERE tenant_id=$1 AND name=$2")
            .bind(tenant_id)
            .bind(name)
            .execute(&mut *tx)
            .await?;
        tx.commit().await?;
        if res.rows_affected() == 0 {
            return Err(EngineError::NotFound);
        }
        Ok(())
    }

    async fn list_custom_doctype_history(
        &self,
        tenant_id: Uuid,
        name: &str,
    ) -> Result<Vec<SchemaVersionEntry>> {
        let mut tx = self.scoped(tenant_id).await?;
        let rows: Vec<PgSchemaHistoryRow> = sqlx::query_as(
            "SELECT tenant_id, name, version, definition, actor_id, change_note, created_at
             FROM ovf.custom_doctype_history
             WHERE tenant_id=$1 AND name=$2
             ORDER BY version DESC",
        )
        .bind(tenant_id)
        .bind(name)
        .fetch_all(&mut *tx)
        .await?;
        tx.commit().await?;
        rows.into_iter().map(SchemaVersionEntry::try_from).collect()
    }

    async fn list_permissions(&self, tenant_id: Uuid) -> Result<Vec<DocTypePermissionRule>> {
        let mut tx = self.scoped(tenant_id).await?;
        let rows: Vec<PgPermissionRow> = sqlx::query_as(
            "SELECT tenant_id, id, app, doctype, role, allow_read, allow_create, allow_update, allow_submit, allow_cancel, hidden_fields, readonly_fields, created_by, updated_at
             FROM ovf.doctype_permission
             WHERE tenant_id=$1
             ORDER BY app ASC, doctype ASC, role ASC",
        )
        .bind(tenant_id)
        .fetch_all(&mut *tx)
        .await?;
        tx.commit().await?;
        Ok(rows.into_iter().map(DocTypePermissionRule::from).collect())
    }

    async fn list_permissions_for_doctype(
        &self,
        tenant_id: Uuid,
        app: &str,
        doctype: &str,
    ) -> Result<Vec<DocTypePermissionRule>> {
        let mut tx = self.scoped(tenant_id).await?;
        let rows: Vec<PgPermissionRow> = sqlx::query_as(
            "SELECT tenant_id, id, app, doctype, role, allow_read, allow_create, allow_update, allow_submit, allow_cancel, hidden_fields, readonly_fields, created_by, updated_at
             FROM ovf.doctype_permission
             WHERE tenant_id=$1 AND app=$2 AND doctype=$3
             ORDER BY role ASC",
        )
        .bind(tenant_id)
        .bind(app)
        .bind(doctype)
        .fetch_all(&mut *tx)
        .await?;
        tx.commit().await?;
        Ok(rows.into_iter().map(DocTypePermissionRule::from).collect())
    }

    async fn upsert_permission(
        &self,
        tenant_id: Uuid,
        input: UpsertPermissionInput,
        actor_id: &str,
    ) -> Result<DocTypePermissionRule> {
        let mut tx = self.scoped(tenant_id).await?;
        let id = Uuid::new_v4();
        let row: PgPermissionRow = sqlx::query_as(
            "INSERT INTO ovf.doctype_permission
                (tenant_id, id, app, doctype, role, allow_read, allow_create, allow_update, allow_submit, allow_cancel, hidden_fields, readonly_fields, created_by, updated_at)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, now())
             ON CONFLICT (tenant_id, app, doctype, role)
             DO UPDATE SET
                allow_read = EXCLUDED.allow_read,
                allow_create = EXCLUDED.allow_create,
                allow_update = EXCLUDED.allow_update,
                allow_submit = EXCLUDED.allow_submit,
                allow_cancel = EXCLUDED.allow_cancel,
                hidden_fields = EXCLUDED.hidden_fields,
                readonly_fields = EXCLUDED.readonly_fields,
                created_by = EXCLUDED.created_by,
                updated_at = now()
             RETURNING tenant_id, id, app, doctype, role, allow_read, allow_create, allow_update, allow_submit, allow_cancel, hidden_fields, readonly_fields, created_by, updated_at",
        )
        .bind(tenant_id)
        .bind(id)
        .bind(&input.app)
        .bind(&input.doctype)
        .bind(&input.role)
        .bind(input.allow_read)
        .bind(input.allow_create)
        .bind(input.allow_update)
        .bind(input.allow_submit)
        .bind(input.allow_cancel)
        .bind(&input.hidden_fields)
        .bind(&input.readonly_fields)
        .bind(actor_id)
        .fetch_one(&mut *tx)
        .await?;
        tx.commit().await?;
        Ok(DocTypePermissionRule::from(row))
    }

    async fn delete_permission(&self, tenant_id: Uuid, id: Uuid) -> Result<()> {
        let mut tx = self.scoped(tenant_id).await?;
        let res = sqlx::query("DELETE FROM ovf.doctype_permission WHERE tenant_id=$1 AND id=$2")
            .bind(tenant_id)
            .bind(id)
            .execute(&mut *tx)
            .await?;
        tx.commit().await?;
        if res.rows_affected() == 0 {
            return Err(EngineError::NotFound);
        }
        Ok(())
    }

    async fn list_attachments(
        &self,
        tenant_id: Uuid,
        app: &str,
        doctype: &str,
        document_id: Uuid,
    ) -> Result<Vec<AttachmentRecord>> {
        let mut tx = self.scoped(tenant_id).await?;
        let _ = Self::fetch_doc(&mut tx, tenant_id, app, doctype, document_id, false).await?;
        let rows: Vec<PgAttachmentRow> = sqlx::query_as(
            "SELECT tenant_id, id, app, doctype, document_id, filename, content_type, size_bytes, sha256_hex, storage_key, created_by, created_at
             FROM ovf.attachment
             WHERE tenant_id=$1 AND app=$2 AND doctype=$3 AND document_id=$4
             ORDER BY created_at DESC, id DESC",
        )
        .bind(tenant_id)
        .bind(app)
        .bind(doctype)
        .bind(document_id)
        .fetch_all(&mut *tx)
        .await?;
        tx.commit().await?;
        Ok(rows.into_iter().map(AttachmentRecord::from).collect())
    }

    async fn create_attachment(&self, params: CreateAttachmentParams) -> Result<AttachmentRecord> {
        let mut tx = self.scoped(params.tenant_id).await?;
        let _ = Self::fetch_doc(
            &mut tx,
            params.tenant_id,
            &params.app,
            &params.doctype,
            params.document_id,
            false,
        )
        .await?;
        let row: PgAttachmentRow = sqlx::query_as(
            "INSERT INTO ovf.attachment
                (tenant_id, id, app, doctype, document_id, filename, content_type, size_bytes, sha256_hex, storage_key, created_by)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
             RETURNING tenant_id, id, app, doctype, document_id, filename, content_type, size_bytes, sha256_hex, storage_key, created_by, created_at",
        )
        .bind(params.tenant_id)
        .bind(params.id)
        .bind(&params.app)
        .bind(&params.doctype)
        .bind(params.document_id)
        .bind(&params.filename)
        .bind(&params.content_type)
        .bind(params.size_bytes)
        .bind(&params.sha256_hex)
        .bind(&params.storage_key)
        .bind(&params.actor_id)
        .fetch_one(&mut *tx)
        .await?;
        tx.commit().await?;
        Ok(AttachmentRecord::from(row))
    }

    async fn read_attachment(&self, tenant_id: Uuid, id: Uuid) -> Result<AttachmentRecord> {
        let mut tx = self.scoped(tenant_id).await?;
        let row: Option<PgAttachmentRow> = sqlx::query_as(
            "SELECT tenant_id, id, app, doctype, document_id, filename, content_type, size_bytes, sha256_hex, storage_key, created_by, created_at
             FROM ovf.attachment
             WHERE tenant_id=$1 AND id=$2",
        )
        .bind(tenant_id)
        .bind(id)
        .fetch_optional(&mut *tx)
        .await?;
        tx.commit().await?;
        row.map(AttachmentRecord::from).ok_or(EngineError::NotFound)
    }

    async fn delete_attachment(&self, tenant_id: Uuid, id: Uuid) -> Result<AttachmentRecord> {
        let mut tx = self.scoped(tenant_id).await?;
        let row: Option<PgAttachmentRow> = sqlx::query_as(
            "DELETE FROM ovf.attachment
             WHERE tenant_id=$1 AND id=$2
             RETURNING tenant_id, id, app, doctype, document_id, filename, content_type, size_bytes, sha256_hex, storage_key, created_by, created_at",
        )
        .bind(tenant_id)
        .bind(id)
        .fetch_optional(&mut *tx)
        .await?;
        tx.commit().await?;
        row.map(AttachmentRecord::from).ok_or(EngineError::NotFound)
    }

    async fn list_webhooks(&self, tenant_id: Uuid) -> Result<Vec<WebhookSubscription>> {
        let mut tx = self.scoped(tenant_id).await?;
        let rows: Vec<PgWebhookRow> = sqlx::query_as(
            "SELECT tenant_id, id, name, target_url, event_types, signing_secret, is_active, created_by, created_at
             FROM ovf.webhook_subscription
             WHERE tenant_id=$1
             ORDER BY created_at DESC, id DESC",
        )
        .bind(tenant_id)
        .fetch_all(&mut *tx)
        .await?;
        tx.commit().await?;
        Ok(rows.into_iter().map(WebhookSubscription::from).collect())
    }

    async fn create_webhook(&self, params: CreateWebhookParams) -> Result<WebhookSubscription> {
        let mut tx = self.scoped(params.tenant_id).await?;
        let id = Uuid::new_v4();
        let row: PgWebhookRow = sqlx::query_as(
            "INSERT INTO ovf.webhook_subscription
                (tenant_id, id, name, target_url, event_types, signing_secret, is_active, created_by)
             VALUES ($1, $2, $3, $4, $5, $6, true, $7)
             RETURNING tenant_id, id, name, target_url, event_types, signing_secret, is_active, created_by, created_at",
        )
        .bind(params.tenant_id)
        .bind(id)
        .bind(&params.name)
        .bind(&params.target_url)
        .bind(&params.event_types)
        .bind(&params.signing_secret)
        .bind(&params.actor_id)
        .fetch_one(&mut *tx)
        .await?;
        tx.commit().await?;
        Ok(WebhookSubscription::from(row))
    }

    async fn delete_webhook(&self, tenant_id: Uuid, id: Uuid) -> Result<()> {
        let mut tx = self.scoped(tenant_id).await?;
        let res = sqlx::query("DELETE FROM ovf.webhook_subscription WHERE tenant_id=$1 AND id=$2")
            .bind(tenant_id)
            .bind(id)
            .execute(&mut *tx)
            .await?;
        tx.commit().await?;
        if res.rows_affected() == 0 {
            return Err(EngineError::NotFound);
        }
        Ok(())
    }

    async fn has_documents(&self, tenant_id: Uuid, app: &str, doctype: &str) -> Result<bool> {
        let mut tx = self.scoped(tenant_id).await?;
        let exists: bool = sqlx::query_scalar(
            "SELECT EXISTS(SELECT 1 FROM ovf.document WHERE tenant_id=$1 AND app=$2 AND doctype=$3)",
        )
        .bind(tenant_id)
        .bind(app)
        .bind(doctype)
        .fetch_one(&mut *tx)
        .await?;
        tx.commit().await?;
        Ok(exists)
    }

    async fn link_target_exists(
        &self,
        tenant_id: Uuid,
        app: &str,
        doctype: &str,
        value: &str,
    ) -> Result<bool> {
        let mut tx = self.scoped(tenant_id).await?;
        let exists: bool = sqlx::query_scalar(
            "SELECT EXISTS(
                SELECT 1
                FROM ovf.document d
                WHERE d.tenant_id = $1
                  AND d.app = $2
                  AND d.doctype = $3
                  AND d.status <> 'cancelled'
                  AND (d.doc_no = $4 OR d.id::text = $4)
             ) OR EXISTS(
                SELECT 1
                FROM ovf.document_unique u
                JOIN ovf.document d
                  ON d.tenant_id = u.tenant_id AND d.id = u.document_id
                WHERE u.tenant_id = $1
                  AND u.app = $2
                  AND u.doctype = $3
                  AND u.field_value = $4
                  AND d.status <> 'cancelled'
             )",
        )
        .bind(tenant_id)
        .bind(app)
        .bind(doctype)
        .bind(value)
        .fetch_one(&mut *tx)
        .await?;
        tx.commit().await?;
        Ok(exists)
    }

    async fn list_all_attachment_keys(&self, tenant_id: Uuid) -> Result<BTreeSet<String>> {
        let mut tx = self.scoped(tenant_id).await?;
        let keys: Vec<String> = sqlx::query_scalar(
            "SELECT storage_key FROM ovf.attachment WHERE tenant_id=$1",
        )
        .bind(tenant_id)
        .fetch_all(&mut *tx)
        .await?;
        tx.commit().await?;
        Ok(keys.into_iter().collect())
    }

    async fn record_tenant(&self, tenant_id: Uuid) -> Result<()> {
        sqlx::query(
            "INSERT INTO ovf.tenant_index (tenant_id, last_seen_at)
             VALUES ($1, now())
             ON CONFLICT (tenant_id) DO UPDATE SET last_seen_at = now()",
        )
        .bind(tenant_id)
        .execute(&self.pool)
        .await?;
        Ok(())
    }

    async fn list_indexed_tenants(&self) -> Result<Vec<Uuid>> {
        let rows: Vec<Uuid> =
            sqlx::query_scalar("SELECT tenant_id FROM ovf.tenant_index ORDER BY last_seen_at DESC")
                .fetch_all(&self.pool)
                .await?;
        Ok(rows)
    }

    async fn lease_pending_outbox(
        &self,
        tenant_id: Uuid,
        limit: u32,
        lease_secs: i32,
    ) -> Result<Vec<OutboxEvent>> {
        let mut tx = self.scoped(tenant_id).await?;
        let rows: Vec<PgOutboxRow> = sqlx::query_as(
            "WITH leased AS (
                SELECT tenant_id, id
                FROM ovf.document_outbox
                WHERE tenant_id = $1
                  AND status = 'pending'
                  AND dispatched_at IS NULL
                  AND (locked_until IS NULL OR locked_until < now())
                  AND (next_retry_at IS NULL OR next_retry_at <= now())
                ORDER BY created_at ASC, id ASC
                LIMIT $2
                FOR UPDATE SKIP LOCKED
             )
             UPDATE ovf.document_outbox o
             SET locked_until = now() + (interval '1 second' * GREATEST(1, $3))
             FROM leased l
             WHERE o.tenant_id = l.tenant_id AND o.id = l.id
             RETURNING o.tenant_id, o.id, o.document_id, o.app, o.doctype, o.version, o.event_type, o.payload, o.created_at, o.dispatched_at, o.status, o.attempt_count, o.next_retry_at, o.last_error",
        )
        .bind(tenant_id)
        .bind(i64::from(limit))
        .bind(lease_secs)
        .fetch_all(&mut *tx)
        .await?;
        tx.commit().await?;
        Ok(rows.into_iter().map(OutboxEvent::from).collect())
    }

    async fn mark_outbox_dispatched(&self, tenant_id: Uuid, outbox_id: Uuid) -> Result<()> {
        let mut tx = self.scoped(tenant_id).await?;
        sqlx::query(
            "UPDATE ovf.document_outbox
             SET status = 'dispatched',
                 dispatched_at = now(),
                 locked_until = NULL,
                 next_retry_at = NULL,
                 last_error = NULL
             WHERE tenant_id = $1 AND id = $2",
        )
        .bind(tenant_id)
        .bind(outbox_id)
        .execute(&mut *tx)
        .await?;
        tx.commit().await?;
        Ok(())
    }

    async fn mark_outbox_failed(
        &self,
        tenant_id: Uuid,
        outbox_id: Uuid,
        error: &str,
        max_attempts: i32,
        retry_delay_secs: i32,
    ) -> Result<()> {
        let mut tx = self.scoped(tenant_id).await?;
        sqlx::query(
            "UPDATE ovf.document_outbox
             SET attempt_count = attempt_count + 1,
                 locked_until = NULL,
                 last_error = $3,
                 status = CASE WHEN attempt_count + 1 >= $4 THEN 'dead_letter' ELSE 'pending' END,
                 next_retry_at = CASE
                     WHEN attempt_count + 1 >= $4 THEN NULL
                     ELSE now() + (interval '1 second' * LEAST(300, GREATEST(0, $5 * (attempt_count + 1))))
                 END
             WHERE tenant_id = $1 AND id = $2",
        )
        .bind(tenant_id)
        .bind(outbox_id)
        .bind(error)
        .bind(max_attempts)
        .bind(retry_delay_secs)
        .execute(&mut *tx)
        .await?;
        tx.commit().await?;
        Ok(())
    }

    async fn record_outbox_delivery(
        &self,
        params: RecordDeliveryParams,
    ) -> Result<OutboxDeliveryRecord> {
        let mut tx = self.scoped(params.tenant_id).await?;
        let id = Uuid::new_v4();
        let row: PgDeliveryRow = sqlx::query_as(
            "INSERT INTO ovf.outbox_delivery
                (tenant_id, id, outbox_id, subscription_id, status, http_status, last_error)
             VALUES ($1, $2, $3, $4, $5, $6, $7)
             RETURNING tenant_id, id, outbox_id, subscription_id, status, http_status, last_error, delivered_at",
        )
        .bind(params.tenant_id)
        .bind(id)
        .bind(params.outbox_id)
        .bind(params.subscription_id)
        .bind(&params.status)
        .bind(params.http_status)
        .bind(&params.last_error)
        .fetch_one(&mut *tx)
        .await?;
        tx.commit().await?;
        Ok(OutboxDeliveryRecord::from(row))
    }

    async fn list_outbox_deliveries(
        &self,
        tenant_id: Uuid,
        limit: u32,
    ) -> Result<Vec<OutboxDeliveryRecord>> {
        let mut tx = self.scoped(tenant_id).await?;
        let rows: Vec<PgDeliveryRow> = sqlx::query_as(
            "SELECT tenant_id, id, outbox_id, subscription_id, status, http_status, last_error, delivered_at
             FROM ovf.outbox_delivery
             WHERE tenant_id=$1
             ORDER BY delivered_at DESC, id DESC
             LIMIT $2",
        )
        .bind(tenant_id)
        .bind(i64::from(limit))
        .fetch_all(&mut *tx)
        .await?;
        tx.commit().await?;
        Ok(rows.into_iter().map(OutboxDeliveryRecord::from).collect())
    }
}

/// Tenant-isolated in-memory store for automated unit/integration tests and ephemeral local testing.
#[derive(Default)]
struct MemoryState {
    docs: BTreeMap<(Uuid, Uuid), DocumentRecord>,
    idempotency: BTreeMap<(Uuid, String, String, String), Uuid>,
    counters: BTreeMap<(Uuid, String), i64>,
    uniques: BTreeMap<(Uuid, String, String, String, String), Uuid>,
    audits: BTreeMap<(Uuid, Uuid), Vec<AuditEntry>>,
    outbox: Vec<OutboxEvent>,
    outbox_locks: BTreeMap<(Uuid, Uuid), DateTime<Utc>>,
    tenant_index: BTreeMap<Uuid, DateTime<Utc>>,
    custom_doctypes: BTreeMap<(Uuid, String), DocType>,
    custom_doctype_history: BTreeMap<(Uuid, String), Vec<SchemaVersionEntry>>,
    permissions: BTreeMap<(Uuid, Uuid), DocTypePermissionRule>,
    attachments: BTreeMap<(Uuid, Uuid), AttachmentRecord>,
    webhooks: BTreeMap<(Uuid, Uuid), WebhookSubscription>,
    deliveries: Vec<OutboxDeliveryRecord>,
}

#[derive(Default)]
pub struct MemoryDocumentStore {
    state: RwLock<MemoryState>,
}

impl MemoryDocumentStore {
    pub fn new() -> Self {
        Self::default()
    }

    pub async fn outbox_events(&self, tenant_id: Uuid) -> Vec<OutboxEvent> {
        let guard = self.state.read().await;
        guard
            .outbox
            .iter()
            .filter(|e| e.tenant_id == tenant_id)
            .cloned()
            .collect()
    }
}

#[async_trait]
impl DocumentStore for MemoryDocumentStore {
    async fn list(
        &self,
        tenant_id: Uuid,
        app: &str,
        doctype: &str,
        query: ListQuery,
    ) -> Result<ListResult> {
        let guard = self.state.read().await;
        let mut matches: Vec<DocumentRecord> = guard
            .docs
            .values()
            .filter(|d| {
                d.tenant_id == tenant_id
                    && d.app == app
                    && d.doctype == doctype
                    && query.status.is_none_or(|s| d.status == s)
            })
            .cloned()
            .collect();
        matches.sort_by(|a, b| b.updated_at.cmp(&a.updated_at).then_with(|| b.id.cmp(&a.id)));
        let total = matches.len() as u64;
        let start = usize::try_from(query.offset).unwrap_or(usize::MAX);
        let limit = usize::try_from(query.limit).unwrap_or(50);
        let items = matches.into_iter().skip(start).take(limit).collect();
        Ok(ListResult {
            items,
            total,
            limit: query.limit,
            offset: query.offset,
        })
    }

    async fn search(
        &self,
        tenant_id: Uuid,
        app: &str,
        doctype: &str,
        query_text: Option<&str>,
        limit: u32,
    ) -> Result<Vec<DocumentRecord>> {
        let guard = self.state.read().await;
        let needle = query_text
            .map(str::trim)
            .filter(|q| !q.is_empty())
            .map(str::to_lowercase);
        let mut matches: Vec<DocumentRecord> = guard
            .docs
            .values()
            .filter(|d| {
                if d.tenant_id != tenant_id
                    || d.app != app
                    || d.doctype != doctype
                    || d.status == DocumentState::Cancelled
                {
                    return false;
                }
                let Some(ref q) = needle else {
                    return true;
                };
                if d.doc_no
                    .as_deref()
                    .is_some_and(|no| no.to_lowercase().contains(q))
                {
                    return true;
                }
                if d.id.to_string().to_lowercase().contains(q) {
                    return true;
                }
                d.data.to_string().to_lowercase().contains(q)
            })
            .cloned()
            .collect();
        matches.sort_by(|a, b| b.updated_at.cmp(&a.updated_at).then_with(|| b.id.cmp(&a.id)));
        matches.truncate(usize::try_from(limit).unwrap_or(20));
        Ok(matches)
    }

    async fn read(
        &self,
        tenant_id: Uuid,
        app: &str,
        doctype: &str,
        id: Uuid,
    ) -> Result<DocumentRecord> {
        let guard = self.state.read().await;
        let Some(doc) = guard.docs.get(&(tenant_id, id)) else {
            return Err(EngineError::NotFound);
        };
        if doc.app != app || doc.doctype != doctype {
            return Err(EngineError::NotFound);
        }
        Ok(doc.clone())
    }

    async fn create(&self, params: CreateDocumentParams) -> Result<DocumentRecord> {
        let mut guard = self.state.write().await;

        if let Some(ref key) = params.idempotency_key {
            let idem_key = (
                params.tenant_id,
                params.app.clone(),
                params.doctype.clone(),
                key.clone(),
            );
            if let Some(&existing_id) = guard.idempotency.get(&idem_key) {
                if let Some(existing) = guard.docs.get(&(params.tenant_id, existing_id)) {
                    if existing.created_by == params.actor_id && existing.data == params.data {
                        return Ok(existing.clone());
                    }
                    return Err(EngineError::Conflict(
                        "idempotency key already used with different payload or actor".into(),
                    ));
                }
            }
        }

        for (field_name, field_value) in &params.unique_values {
            let ukey = (
                params.tenant_id,
                params.app.clone(),
                params.doctype.clone(),
                field_name.clone(),
                field_value.clone(),
            );
            if guard.uniques.contains_key(&ukey) {
                return Err(EngineError::Conflict(format!(
                    "duplicate value '{field_value}' for unique field '{field_name}'"
                )));
            }
        }

        let now = Utc::now();
        let doc_no = match &params.naming_series {
            Some(pattern) => {
                let (series_key, _) =
                    render_naming_series(pattern, now.year(), now.month(), 1)
                        .map_err(EngineError::Internal)?;
                let entry = guard
                    .counters
                    .entry((params.tenant_id, series_key))
                    .or_insert(0);
                *entry += 1;
                let (_, formatted) =
                    render_naming_series(pattern, now.year(), now.month(), *entry)
                        .map_err(EngineError::Internal)?;
                Some(formatted)
            }
            None => None,
        };

        let id = Uuid::new_v4();
        let record = DocumentRecord {
            tenant_id: params.tenant_id,
            id,
            doc_no,
            app: params.app.clone(),
            doctype: params.doctype.clone(),
            doctype_version: params.doctype_version,
            data: params.data.clone(),
            status: DocumentState::Draft,
            workflow_state: params.initial_workflow_state,
            required_role: None,
            workflow_rule_version: None,
            version: 1,
            idempotency_key: params.idempotency_key.clone(),
            created_by: params.actor_id.clone(),
            updated_by: params.actor_id.clone(),
            created_at: now,
            updated_at: now,
            submitted_at: None,
            cancelled_at: None,
        };

        for (field_name, field_value) in params.unique_values {
            guard.uniques.insert(
                (
                    params.tenant_id,
                    params.app.clone(),
                    params.doctype.clone(),
                    field_name,
                    field_value,
                ),
                id,
            );
        }

        if let Some(ref key) = params.idempotency_key {
            guard.idempotency.insert(
                (
                    params.tenant_id,
                    params.app.clone(),
                    params.doctype.clone(),
                    key.clone(),
                ),
                id,
            );
        }
        guard.docs.insert((params.tenant_id, id), record.clone());
        guard
            .audits
            .entry((params.tenant_id, id))
            .or_default()
            .push(AuditEntry {
                tenant_id: params.tenant_id,
                document_id: id,
                version: 1,
                actor_id: params.actor_id.clone(),
                action: "create".into(),
                comment: None,
                data_snapshot: params.data,
                created_at: now,
            });
        guard.outbox.push(OutboxEvent {
            tenant_id: params.tenant_id,
            id: Uuid::new_v4(),
            document_id: id,
            app: record.app.clone(),
            doctype: record.doctype.clone(),
            version: 1,
            event_type: "document.created".into(),
            payload: json!({
                "tenant_id": record.tenant_id,
                "document_id": record.id,
                "doc_no": record.doc_no,
                "app": record.app,
                "doctype": record.doctype,
                "version": 1,
                "status": "draft",
                "workflow_state": record.workflow_state,
                "actor_id": params.actor_id,
            }),
            created_at: now,
            dispatched_at: None,
            status: "pending".into(),
            attempt_count: 0,
            next_retry_at: None,
            last_error: None,
        });

        Ok(record)
    }

    async fn update(&self, params: UpdateDocumentParams) -> Result<DocumentRecord> {
        let mut guard = self.state.write().await;
        let Some(existing) = guard.docs.get(&(params.tenant_id, params.id)).cloned() else {
            return Err(EngineError::NotFound);
        };
        if existing.app != params.app || existing.doctype != params.doctype {
            return Err(EngineError::NotFound);
        }
        if existing.status != DocumentState::Draft {
            return Err(EngineError::Conflict(
                "submitted or cancelled documents cannot be edited".into(),
            ));
        }
        if let Some(ref req_wf) = params.required_workflow_state {
            if existing.workflow_state.as_deref() != Some(req_wf.as_str()) {
                return Err(EngineError::Conflict(format!(
                    "document in workflow state '{}' cannot be edited directly; must be in '{req_wf}'",
                    existing.workflow_state.as_deref().unwrap_or("none")
                )));
            }
        }
        if existing.version != params.expected_version {
            return Err(EngineError::Conflict(format!(
                "version conflict: expected {}, current {}",
                params.expected_version, existing.version
            )));
        }

        for (field_name, field_value) in &params.unique_values {
            let ukey = (
                params.tenant_id,
                params.app.clone(),
                params.doctype.clone(),
                field_name.clone(),
                field_value.clone(),
            );
            if let Some(&owner) = guard.uniques.get(&ukey) {
                if owner != params.id {
                    return Err(EngineError::Conflict(format!(
                        "duplicate value '{field_value}' for unique field '{field_name}'"
                    )));
                }
            }
        }

        guard
            .uniques
            .retain(|(tid, _, _, _, _), doc_id| !(*tid == params.tenant_id && *doc_id == params.id));
        for (field_name, field_value) in params.unique_values {
            guard.uniques.insert(
                (
                    params.tenant_id,
                    params.app.clone(),
                    params.doctype.clone(),
                    field_name,
                    field_value,
                ),
                params.id,
            );
        }

        let now = Utc::now();
        let mut updated = existing;
        updated.data = params.data.clone();
        updated.doctype_version = params.doctype_version;
        updated.version += 1;
        updated.updated_by = params.actor_id.clone();
        updated.updated_at = now;

        guard
            .docs
            .insert((params.tenant_id, params.id), updated.clone());
        guard
            .audits
            .entry((params.tenant_id, params.id))
            .or_default()
            .push(AuditEntry {
                tenant_id: params.tenant_id,
                document_id: params.id,
                version: updated.version,
                actor_id: params.actor_id.clone(),
                action: "update".into(),
                comment: None,
                data_snapshot: params.data,
                created_at: now,
            });
        guard.outbox.push(OutboxEvent {
            tenant_id: params.tenant_id,
            id: Uuid::new_v4(),
            document_id: params.id,
            app: updated.app.clone(),
            doctype: updated.doctype.clone(),
            version: updated.version,
            event_type: "document.updated".into(),
            payload: json!({
                "tenant_id": updated.tenant_id,
                "document_id": updated.id,
                "doc_no": updated.doc_no,
                "version": updated.version,
                "status": "draft",
                "actor_id": params.actor_id,
            }),
            created_at: now,
            dispatched_at: None,
            status: "pending".into(),
            attempt_count: 0,
            next_retry_at: None,
            last_error: None,
        });

        Ok(updated)
    }

    async fn transition(&self, params: TransitionDocumentParams) -> Result<DocumentRecord> {
        let mut guard = self.state.write().await;
        let Some(existing) = guard.docs.get(&(params.tenant_id, params.id)).cloned() else {
            return Err(EngineError::NotFound);
        };
        if existing.app != params.app || existing.doctype != params.doctype {
            return Err(EngineError::NotFound);
        }
        if !existing.status.can_transition_to(params.target_state) {
            return Err(EngineError::Conflict(format!(
                "cannot transition document from {:?} to {:?}",
                existing.status, params.target_state
            )));
        }
        if existing.version != params.expected_version {
            return Err(EngineError::Conflict(format!(
                "version conflict: expected {}, current {}",
                params.expected_version, existing.version
            )));
        }

        let now = Utc::now();
        let mut updated = existing;
        updated.status = params.target_state;
        updated.version += 1;
        updated.updated_by = params.actor_id.clone();
        updated.updated_at = now;
        let (action, event_type) = match params.target_state {
            DocumentState::Submitted => {
                updated.submitted_at = Some(now);
                ("submit", "document.submitted")
            }
            DocumentState::Cancelled => {
                updated.cancelled_at = Some(now);
                guard.uniques.retain(|(tid, _, _, _, _), doc_id| {
                    !(*tid == params.tenant_id && *doc_id == params.id)
                });
                ("cancel", "document.cancelled")
            }
            DocumentState::Draft => {
                return Err(EngineError::Conflict(
                    "cannot transition document back to draft".into(),
                ));
            }
        };

        guard
            .docs
            .insert((params.tenant_id, params.id), updated.clone());
        guard
            .audits
            .entry((params.tenant_id, params.id))
            .or_default()
            .push(AuditEntry {
                tenant_id: params.tenant_id,
                document_id: params.id,
                version: updated.version,
                actor_id: params.actor_id.clone(),
                action: action.into(),
                comment: None,
                data_snapshot: updated.data.clone(),
                created_at: now,
            });
        guard.outbox.push(OutboxEvent {
            tenant_id: params.tenant_id,
            id: Uuid::new_v4(),
            document_id: params.id,
            app: updated.app.clone(),
            doctype: updated.doctype.clone(),
            version: updated.version,
            event_type: event_type.into(),
            payload: json!({
                "tenant_id": updated.tenant_id,
                "document_id": updated.id,
                "doc_no": updated.doc_no,
                "version": updated.version,
                "status": state_to_str(updated.status),
                "actor_id": params.actor_id,
            }),
            created_at: now,
            dispatched_at: None,
            status: "pending".into(),
            attempt_count: 0,
            next_retry_at: None,
            last_error: None,
        });

        Ok(updated)
    }

    async fn workflow_transition(
        &self,
        params: WorkflowTransitionParams,
    ) -> Result<DocumentRecord> {
        let mut guard = self.state.write().await;
        let Some(existing) = guard.docs.get(&(params.tenant_id, params.id)).cloned() else {
            return Err(EngineError::NotFound);
        };
        if existing.app != params.app || existing.doctype != params.doctype {
            return Err(EngineError::NotFound);
        }
        if existing.version != params.expected_version {
            return Err(EngineError::Conflict(format!(
                "version conflict: expected {}, current {}",
                params.expected_version, existing.version
            )));
        }
        if existing.workflow_state.as_deref() != Some(params.expected_workflow_state.as_str()) {
            return Err(EngineError::Conflict(format!(
                "workflow state changed concurrently: expected '{}', current '{}'",
                params.expected_workflow_state,
                existing.workflow_state.as_deref().unwrap_or("none")
            )));
        }
        if existing.status != params.next_doc_status
            && !existing.status.can_transition_to(params.next_doc_status)
        {
            return Err(EngineError::Conflict(format!(
                "illegal document status transition {:?} -> {:?}",
                existing.status, params.next_doc_status
            )));
        }

        let now = Utc::now();
        let mut updated = existing.clone();
        if existing.status != DocumentState::Submitted
            && params.next_doc_status == DocumentState::Submitted
        {
            updated.submitted_at = Some(now);
        }
        if existing.status != DocumentState::Cancelled
            && params.next_doc_status == DocumentState::Cancelled
        {
            updated.cancelled_at = Some(now);
            guard.uniques.retain(|(tid, _, _, _, _), doc_id| {
                !(*tid == params.tenant_id && *doc_id == params.id)
            });
        }
        updated.status = params.next_doc_status;
        updated.workflow_state = Some(params.next_workflow_state);
        updated.required_role = params.next_required_role;
        updated.workflow_rule_version = params.next_rule_version;
        updated.version += 1;
        updated.updated_by = params.actor_id.clone();
        updated.updated_at = now;

        let audit_action = format!("workflow:{}", params.action);
        guard
            .docs
            .insert((params.tenant_id, params.id), updated.clone());
        guard
            .audits
            .entry((params.tenant_id, params.id))
            .or_default()
            .push(AuditEntry {
                tenant_id: params.tenant_id,
                document_id: params.id,
                version: updated.version,
                actor_id: params.actor_id.clone(),
                action: audit_action.clone(),
                comment: params.comment.clone(),
                data_snapshot: updated.data.clone(),
                created_at: now,
            });
        guard.outbox.push(OutboxEvent {
            tenant_id: params.tenant_id,
            id: Uuid::new_v4(),
            document_id: params.id,
            app: updated.app.clone(),
            doctype: updated.doctype.clone(),
            version: updated.version,
            event_type: "document.workflow_transitioned".into(),
            payload: json!({
                "tenant_id": updated.tenant_id,
                "document_id": updated.id,
                "doc_no": updated.doc_no,
                "version": updated.version,
                "status": state_to_str(updated.status),
                "workflow_state": updated.workflow_state,
                "required_role": updated.required_role,
                "action": audit_action,
                "comment": params.comment,
                "actor_id": params.actor_id,
            }),
            created_at: now,
            dispatched_at: None,
            status: "pending".into(),
            attempt_count: 0,
            next_retry_at: None,
            last_error: None,
        });

        Ok(updated)
    }

    async fn audit(
        &self,
        tenant_id: Uuid,
        app: &str,
        doctype: &str,
        id: Uuid,
    ) -> Result<Vec<AuditEntry>> {
        let guard = self.state.read().await;
        let Some(existing) = guard.docs.get(&(tenant_id, id)) else {
            return Err(EngineError::NotFound);
        };
        if existing.app != app || existing.doctype != doctype {
            return Err(EngineError::NotFound);
        }
        Ok(guard
            .audits
            .get(&(tenant_id, id))
            .cloned()
            .unwrap_or_default())
    }

    async fn list_outbox(&self, tenant_id: Uuid, limit: u32) -> Result<Vec<OutboxEvent>> {
        let guard = self.state.read().await;
        let mut events: Vec<OutboxEvent> = guard
            .outbox
            .iter()
            .filter(|e| e.tenant_id == tenant_id)
            .cloned()
            .collect();
        events.sort_by(|a, b| b.created_at.cmp(&a.created_at).then_with(|| b.id.cmp(&a.id)));
        events.truncate(usize::try_from(limit).unwrap_or(50));
        Ok(events)
    }

    async fn list_custom_doctypes(&self, tenant_id: Uuid) -> Result<Vec<DocType>> {
        let guard = self.state.read().await;
        Ok(guard
            .custom_doctypes
            .iter()
            .filter(|((tid, _), _)| *tid == tenant_id)
            .map(|(_, doc)| doc.clone())
            .collect())
    }

    async fn create_custom_doctype(
        &self,
        tenant_id: Uuid,
        mut doc: DocType,
        actor_id: &str,
    ) -> Result<DocType> {
        let mut guard = self.state.write().await;
        let key = (tenant_id, doc.name.clone());
        if guard.custom_doctypes.contains_key(&key) {
            return Err(EngineError::Conflict(format!(
                "custom DocType '{}' already exists",
                doc.name
            )));
        }
        let max_hist_ver = guard
            .custom_doctype_history
            .get(&key)
            .and_then(|entries| entries.iter().map(|e| e.version).max())
            .unwrap_or(0);
        doc.version = max_hist_ver + 1;
        guard.custom_doctypes.insert(key.clone(), doc.clone());
        guard
            .custom_doctype_history
            .entry(key)
            .or_default()
            .push(SchemaVersionEntry {
                tenant_id,
                name: doc.name.clone(),
                version: doc.version,
                definition: doc.clone(),
                actor_id: actor_id.to_string(),
                change_note: Some(if max_hist_ver == 0 {
                    "Initial version".into()
                } else {
                    "Recreated schema".into()
                }),
                created_at: Utc::now(),
            });
        Ok(doc)
    }

    async fn update_custom_doctype(
        &self,
        tenant_id: Uuid,
        mut doc: DocType,
        actor_id: &str,
        change_note: Option<&str>,
    ) -> Result<DocType> {
        let mut guard = self.state.write().await;
        let key = (tenant_id, doc.name.clone());
        let Some(existing) = guard.custom_doctypes.get(&key) else {
            return Err(EngineError::NotFound);
        };
        doc.version = existing.version + 1;
        guard.custom_doctypes.insert(key.clone(), doc.clone());
        guard
            .custom_doctype_history
            .entry(key)
            .or_default()
            .push(SchemaVersionEntry {
                tenant_id,
                name: doc.name.clone(),
                version: doc.version,
                definition: doc.clone(),
                actor_id: actor_id.to_string(),
                change_note: change_note.map(str::to_string),
                created_at: Utc::now(),
            });
        Ok(doc)
    }

    async fn delete_custom_doctype(&self, tenant_id: Uuid, name: &str) -> Result<()> {
        let mut guard = self.state.write().await;
        let has_docs = guard
            .docs
            .values()
            .any(|d| d.tenant_id == tenant_id && d.app == "custom" && d.doctype == name);
        if has_docs {
            return Err(EngineError::Conflict(format!(
                "cannot delete custom DocType '{name}' while documents exist"
            )));
        }
        guard
            .custom_doctypes
            .remove(&(tenant_id, name.to_string()))
            .ok_or(EngineError::NotFound)?;
        Ok(())
    }

    async fn list_custom_doctype_history(
        &self,
        tenant_id: Uuid,
        name: &str,
    ) -> Result<Vec<SchemaVersionEntry>> {
        let guard = self.state.read().await;
        let mut list = guard
            .custom_doctype_history
            .get(&(tenant_id, name.to_string()))
            .cloned()
            .unwrap_or_default();
        list.sort_by_key(|a| std::cmp::Reverse(a.version));
        Ok(list)
    }

    async fn list_permissions(&self, tenant_id: Uuid) -> Result<Vec<DocTypePermissionRule>> {
        let guard = self.state.read().await;
        let mut list: Vec<DocTypePermissionRule> = guard
            .permissions
            .values()
            .filter(|p| p.tenant_id == tenant_id)
            .cloned()
            .collect();
        list.sort_by(|a, b| {
            a.app
                .cmp(&b.app)
                .then_with(|| a.doctype.cmp(&b.doctype))
                .then_with(|| a.role.cmp(&b.role))
        });
        Ok(list)
    }

    async fn list_permissions_for_doctype(
        &self,
        tenant_id: Uuid,
        app: &str,
        doctype: &str,
    ) -> Result<Vec<DocTypePermissionRule>> {
        let guard = self.state.read().await;
        let mut list: Vec<DocTypePermissionRule> = guard
            .permissions
            .values()
            .filter(|p| p.tenant_id == tenant_id && p.app == app && p.doctype == doctype)
            .cloned()
            .collect();
        list.sort_by(|a, b| a.role.cmp(&b.role));
        Ok(list)
    }

    async fn upsert_permission(
        &self,
        tenant_id: Uuid,
        input: UpsertPermissionInput,
        actor_id: &str,
    ) -> Result<DocTypePermissionRule> {
        let mut guard = self.state.write().await;
        let existing_id = guard
            .permissions
            .values()
            .find(|p| {
                p.tenant_id == tenant_id
                    && p.app == input.app
                    && p.doctype == input.doctype
                    && p.role == input.role
            })
            .map(|p| p.id);
        let id = existing_id.unwrap_or_else(Uuid::new_v4);
        let rule = DocTypePermissionRule {
            tenant_id,
            id,
            app: input.app,
            doctype: input.doctype,
            role: input.role,
            allow_read: input.allow_read,
            allow_create: input.allow_create,
            allow_update: input.allow_update,
            allow_submit: input.allow_submit,
            allow_cancel: input.allow_cancel,
            hidden_fields: input.hidden_fields,
            readonly_fields: input.readonly_fields,
            created_by: actor_id.to_string(),
            updated_at: Utc::now(),
        };
        guard.permissions.insert((tenant_id, id), rule.clone());
        Ok(rule)
    }

    async fn delete_permission(&self, tenant_id: Uuid, id: Uuid) -> Result<()> {
        let mut guard = self.state.write().await;
        guard
            .permissions
            .remove(&(tenant_id, id))
            .ok_or(EngineError::NotFound)?;
        Ok(())
    }

    async fn list_attachments(
        &self,
        tenant_id: Uuid,
        app: &str,
        doctype: &str,
        document_id: Uuid,
    ) -> Result<Vec<AttachmentRecord>> {
        let guard = self.state.read().await;
        let Some(doc) = guard.docs.get(&(tenant_id, document_id)) else {
            return Err(EngineError::NotFound);
        };
        if doc.app != app || doc.doctype != doctype {
            return Err(EngineError::NotFound);
        }
        let mut list: Vec<AttachmentRecord> = guard
            .attachments
            .values()
            .filter(|a| {
                a.tenant_id == tenant_id
                    && a.app == app
                    && a.doctype == doctype
                    && a.document_id == document_id
            })
            .cloned()
            .collect();
        list.sort_by(|a, b| b.created_at.cmp(&a.created_at).then_with(|| b.id.cmp(&a.id)));
        Ok(list)
    }

    async fn create_attachment(&self, params: CreateAttachmentParams) -> Result<AttachmentRecord> {
        let mut guard = self.state.write().await;
        let Some(doc) = guard.docs.get(&(params.tenant_id, params.document_id)) else {
            return Err(EngineError::NotFound);
        };
        if doc.app != params.app || doc.doctype != params.doctype {
            return Err(EngineError::NotFound);
        }
        let record = AttachmentRecord {
            tenant_id: params.tenant_id,
            id: params.id,
            app: params.app,
            doctype: params.doctype,
            document_id: params.document_id,
            filename: params.filename,
            content_type: params.content_type,
            size_bytes: params.size_bytes,
            sha256_hex: params.sha256_hex,
            storage_key: params.storage_key,
            created_by: params.actor_id,
            created_at: Utc::now(),
        };
        guard
            .attachments
            .insert((params.tenant_id, record.id), record.clone());
        Ok(record)
    }

    async fn read_attachment(&self, tenant_id: Uuid, id: Uuid) -> Result<AttachmentRecord> {
        let guard = self.state.read().await;
        guard
            .attachments
            .get(&(tenant_id, id))
            .cloned()
            .ok_or(EngineError::NotFound)
    }

    async fn delete_attachment(&self, tenant_id: Uuid, id: Uuid) -> Result<AttachmentRecord> {
        let mut guard = self.state.write().await;
        guard
            .attachments
            .remove(&(tenant_id, id))
            .ok_or(EngineError::NotFound)
    }

    async fn list_webhooks(&self, tenant_id: Uuid) -> Result<Vec<WebhookSubscription>> {
        let guard = self.state.read().await;
        let mut list: Vec<WebhookSubscription> = guard
            .webhooks
            .values()
            .filter(|w| w.tenant_id == tenant_id)
            .cloned()
            .collect();
        list.sort_by(|a, b| b.created_at.cmp(&a.created_at).then_with(|| b.id.cmp(&a.id)));
        Ok(list)
    }

    async fn create_webhook(&self, params: CreateWebhookParams) -> Result<WebhookSubscription> {
        let mut guard = self.state.write().await;
        let sub = WebhookSubscription {
            tenant_id: params.tenant_id,
            id: Uuid::new_v4(),
            name: params.name,
            target_url: params.target_url,
            event_types: params.event_types,
            signing_secret: params.signing_secret,
            is_active: true,
            created_by: params.actor_id,
            created_at: Utc::now(),
        };
        guard
            .webhooks
            .insert((params.tenant_id, sub.id), sub.clone());
        Ok(sub)
    }

    async fn delete_webhook(&self, tenant_id: Uuid, id: Uuid) -> Result<()> {
        let mut guard = self.state.write().await;
        guard
            .webhooks
            .remove(&(tenant_id, id))
            .ok_or(EngineError::NotFound)?;
        guard
            .deliveries
            .retain(|d| !(d.tenant_id == tenant_id && d.subscription_id == id));
        Ok(())
    }

    async fn has_documents(&self, tenant_id: Uuid, app: &str, doctype: &str) -> Result<bool> {
        let guard = self.state.read().await;
        Ok(guard
            .docs
            .values()
            .any(|d| d.tenant_id == tenant_id && d.app == app && d.doctype == doctype))
    }

    async fn link_target_exists(
        &self,
        tenant_id: Uuid,
        app: &str,
        doctype: &str,
        value: &str,
    ) -> Result<bool> {
        let guard = self.state.read().await;
        let direct_match = guard.docs.values().any(|d| {
            d.tenant_id == tenant_id
                && d.app == app
                && d.doctype == doctype
                && d.status != DocumentState::Cancelled
                && (d.doc_no.as_deref() == Some(value) || d.id.to_string() == value)
        });
        if direct_match {
            return Ok(true);
        }
        let unique_match = guard
            .uniques
            .iter()
            .any(|((tid, a, dt, _, fv), doc_id)| {
                *tid == tenant_id
                    && a == app
                    && dt == doctype
                    && fv == value
                    && guard
                        .docs
                        .get(&(tenant_id, *doc_id))
                        .is_some_and(|d| d.status != DocumentState::Cancelled)
            });
        Ok(unique_match)
    }

    async fn list_all_attachment_keys(&self, tenant_id: Uuid) -> Result<BTreeSet<String>> {
        let guard = self.state.read().await;
        Ok(guard
            .attachments
            .values()
            .filter(|a| a.tenant_id == tenant_id)
            .map(|a| a.storage_key.clone())
            .collect())
    }

    async fn record_tenant(&self, tenant_id: Uuid) -> Result<()> {
        let mut guard = self.state.write().await;
        guard.tenant_index.insert(tenant_id, Utc::now());
        Ok(())
    }

    async fn list_indexed_tenants(&self) -> Result<Vec<Uuid>> {
        let guard = self.state.read().await;
        let mut pairs: Vec<(Uuid, DateTime<Utc>)> =
            guard.tenant_index.iter().map(|(&id, &ts)| (id, ts)).collect();
        pairs.sort_by_key(|a| std::cmp::Reverse(a.1));
        Ok(pairs.into_iter().map(|(id, _)| id).collect())
    }

    async fn lease_pending_outbox(
        &self,
        tenant_id: Uuid,
        limit: u32,
        lease_secs: i32,
    ) -> Result<Vec<OutboxEvent>> {
        let mut guard = self.state.write().await;
        let max = usize::try_from(limit).unwrap_or(50);
        let now = Utc::now();
        let lease_until = now + chrono::Duration::seconds(i64::from(lease_secs.max(1)));
        let mut leased = Vec::new();
        let mut leased_ids = Vec::new();
        for ev in &guard.outbox {
            if leased.len() >= max {
                break;
            }
            if ev.tenant_id != tenant_id || ev.status != "pending" || ev.dispatched_at.is_some() {
                continue;
            }
            if ev.next_retry_at.is_some_and(|t| t > now) {
                continue;
            }
            if guard
                .outbox_locks
                .get(&(tenant_id, ev.id))
                .is_some_and(|&until| until >= now)
            {
                continue;
            }
            leased_ids.push(ev.id);
            leased.push(ev.clone());
        }
        for id in leased_ids {
            guard.outbox_locks.insert((tenant_id, id), lease_until);
        }
        Ok(leased)
    }

    async fn mark_outbox_dispatched(&self, tenant_id: Uuid, outbox_id: Uuid) -> Result<()> {
        let mut guard = self.state.write().await;
        guard.outbox_locks.remove(&(tenant_id, outbox_id));
        if let Some(ev) = guard
            .outbox
            .iter_mut()
            .find(|e| e.tenant_id == tenant_id && e.id == outbox_id)
        {
            ev.status = "dispatched".into();
            ev.dispatched_at = Some(Utc::now());
            ev.next_retry_at = None;
            ev.last_error = None;
        }
        Ok(())
    }

    async fn mark_outbox_failed(
        &self,
        tenant_id: Uuid,
        outbox_id: Uuid,
        error: &str,
        max_attempts: i32,
        retry_delay_secs: i32,
    ) -> Result<()> {
        let mut guard = self.state.write().await;
        guard.outbox_locks.remove(&(tenant_id, outbox_id));
        if let Some(ev) = guard
            .outbox
            .iter_mut()
            .find(|e| e.tenant_id == tenant_id && e.id == outbox_id)
        {
            ev.attempt_count += 1;
            ev.last_error = Some(error.to_string());
            if ev.attempt_count >= max_attempts {
                ev.status = "dead_letter".into();
                ev.next_retry_at = None;
            } else {
                ev.status = "pending".into();
                let delay = (retry_delay_secs.max(0) * ev.attempt_count).min(300);
                ev.next_retry_at = Some(Utc::now() + chrono::Duration::seconds(i64::from(delay)));
            }
        }
        Ok(())
    }

    async fn record_outbox_delivery(
        &self,
        params: RecordDeliveryParams,
    ) -> Result<OutboxDeliveryRecord> {
        let mut guard = self.state.write().await;
        let rec = OutboxDeliveryRecord {
            tenant_id: params.tenant_id,
            id: Uuid::new_v4(),
            outbox_id: params.outbox_id,
            subscription_id: params.subscription_id,
            status: params.status,
            http_status: params.http_status,
            last_error: params.last_error,
            delivered_at: Utc::now(),
        };
        guard.deliveries.push(rec.clone());
        Ok(rec)
    }

    async fn list_outbox_deliveries(
        &self,
        tenant_id: Uuid,
        limit: u32,
    ) -> Result<Vec<OutboxDeliveryRecord>> {
        let guard = self.state.read().await;
        let mut list: Vec<OutboxDeliveryRecord> = guard
            .deliveries
            .iter()
            .filter(|d| d.tenant_id == tenant_id)
            .cloned()
            .collect();
        list.sort_by(|a, b| b.delivered_at.cmp(&a.delivered_at).then_with(|| b.id.cmp(&a.id)));
        list.truncate(usize::try_from(limit).unwrap_or(50));
        Ok(list)
    }
}
