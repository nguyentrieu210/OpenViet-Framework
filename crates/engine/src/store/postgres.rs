#[path = "postgres_related.rs"]
mod related;
use super::related::Mutation;
use crate::ecosystem::{DeliveryClaim, DeliveryDestination, DeliveryResult, DeliveryStatus, WorkspaceEventRow, WorkspaceLink, WorkspaceLinkInput};
#[path = "postgres_archives.rs"]
mod archives;
#[path = "postgres_drive.rs"]
mod drive;
#[path = "drive_objects.rs"]
pub mod objects;
#[path = "team_chat.rs"]
pub mod team_chat;
#[path = "data_postgres.rs"]
mod data_operations;
#[path = "postgres_organizations.rs"]
mod organizations;
#[path = "postgres_queries.rs"]
mod queries;
use super::schema;
use super::{
    check_marketplace_install_update, parse_state, state_to_str, CreateAttachmentParams, CreateBackupSnapshotParams,
    CreateDocumentParams, CreateWebhookParams, DocumentStore, RecordDeliveryParams,
    TransitionDocumentParams, UpdateDocumentParams, UpdateUniqueReservations,
    WorkflowTransitionParams,
};
use crate::error::{EngineError, Result};
use crate::model::{
    AttachmentRecord, AuditEntry, BackgroundJobRecord, BackupSnapshotRecord, BackupSnapshotSummary,
    CreateNotificationInput, DocTypePermissionRule, DocumentRecord, EnqueueJobInput,
    InstalledAppRecord, ListQuery, ListResult, NotificationRecord, OperationPermissions, OutboxDeliveryRecord,
    OutboxEvent, SavedReport, SchemaVersionEntry, TenantUserRecord, UpsertPermissionInput,
    UpsertSavedReportInput, UpsertTenantUserInput, WebhookSubscription,
};
use async_trait::async_trait;
use chrono::{DateTime, Utc};
use ovf_core::{render_naming_series, AppRegistry, DocType, DocumentState, CUSTOM_APP_ID};
use serde_json::{json, Value};
use sqlx::{postgres::PgPoolOptions, PgPool, Postgres, Transaction};
use std::collections::BTreeSet;
use uuid::Uuid;

const DOC_COLS: &str = "tenant_id, id, doc_no, app, doctype, doctype_version, data, status, workflow_state, required_role, workflow_rule_version, approval_chain, version, idempotency_key, created_by, updated_by, created_at, updated_at, submitted_at, cancelled_at";

async fn resolve_unique_link(
    tx: &mut Transaction<'_, Postgres>, tenant: Uuid, app: &str, doctype: &str, raw: &str,
) -> Result<Option<Uuid>> {
    let ids = sqlx::query_scalar::<_, Uuid>(
        "SELECT d.id FROM ovf.live_document d
         WHERE d.tenant_id=$1 AND d.app=$2 AND d.doctype=$3 AND d.status <> 'cancelled'
           AND (d.doc_no=$4 OR d.id::text=$4 OR d.id IN (
             SELECT u.document_id FROM ovf.document_unique u WHERE u.tenant_id=$1
             AND u.app=$2 AND u.doctype=$3 AND u.field_name NOT LIKE '@%' AND u.field_value=$4))
         LIMIT 2",
    )
    .bind(tenant).bind(app).bind(doctype).bind(raw)
    .fetch_all(&mut **tx).await?;
    super::unique_links::single_target(ids.into_iter())
}

async fn check_link_reservations(
    tx: &mut Transaction<'_, Postgres>, tenant: Uuid, app: &str, doctype: &str,
    owner: Option<Uuid>, values: &[(String, String)],
) -> Result<()> {
    let aliases = link_reservations(tx, tenant, app, doctype, values, true).await?;
    super::unique_links::check_owners(aliases, owner)
}

async fn link_reservations(
    tx: &mut Transaction<'_, Postgres>, tenant: Uuid, app: &str, doctype: &str,
    values: &[(String, String)], lock_target: bool,
) -> Result<UpdateUniqueReservations> {
    use super::unique_links::{bindings, changed};
    let mut reservations = UpdateUniqueReservations::new();
    for binding in bindings(values) {
        let (field, raw, id) = binding?;
        // Only writes hold the target stable. Preview uses its read-only snapshot.
        let target_sql = if lock_target {
            "SELECT app, doctype, doc_no FROM ovf.document WHERE tenant_id=$1 AND id=$2
             AND deleted_at IS NULL AND status <> 'cancelled' FOR SHARE"
        } else {
            "SELECT app, doctype, doc_no FROM ovf.live_document WHERE tenant_id=$1 AND id=$2
             AND status <> 'cancelled'"
        };
        let (target_app, target_dt, number): (String, String, Option<String>) =
            sqlx::query_as(target_sql).bind(tenant).bind(id)
                .fetch_optional(&mut **tx).await?.ok_or_else(changed)?;
        if resolve_unique_link(tx, tenant, &target_app, &target_dt, raw).await? != Some(id) {
            return Err(changed());
        }
        // Include text-only reservations made by older releases, without rewriting documents.
        let held: Vec<(String, Uuid)> = sqlx::query_as(
            "SELECT u.field_value, u.document_id FROM ovf.document_unique u
             WHERE u.tenant_id=$1 AND u.app=$2 AND u.doctype=$3 AND u.field_name=$4
             AND (u.field_value=$5::uuid::text OR u.field_value=$6 OR u.field_value IN (
                 SELECT field_value FROM ovf.document_unique
                 WHERE tenant_id=$1 AND document_id=$5 AND field_name NOT LIKE '@%'))",
        ).bind(tenant).bind(app).bind(doctype).bind(field).bind(id).bind(number)
            .fetch_all(&mut **tx).await?;
        for (alias, existing) in held {
            reservations.insert((field.to_owned(), alias), existing);
        }
    }
    Ok(reservations)
}

async fn pg_insert_notification(
    tx: &mut Transaction<'_, Postgres>,
    tenant_id: Uuid,
    input: CreateNotificationInput,
    send_email: bool,
) -> Result<NotificationRecord> {
    let id = Uuid::new_v4();
    let row=sqlx::query_as::<_,PgNotificationRow>("INSERT INTO ovf.notification (tenant_id,id,recipient_user_id,title,body,severity,app,doctype,document_id)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING tenant_id,id,recipient_user_id,title,body,severity,app,doctype,document_id,is_read,created_at")
        .bind(tenant_id).bind(id).bind(input.recipient_user_id).bind(input.title).bind(input.body).bind(input.severity)
        .bind(input.app).bind(input.doctype).bind(input.document_id).fetch_one(&mut **tx).await?;
    if send_email {
        sqlx::query("INSERT INTO ovf.background_job (tenant_id,id,job_type,payload,status,max_attempts,created_by) VALUES ($1,$2,'notification.email',$3,'queued',5,'system-notifications')")
            .bind(tenant_id).bind(Uuid::new_v4()).bind(json!({"notification_id":id})).execute(&mut **tx).await?;
    }
    Ok(NotificationRecord::from(row))
}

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
    approval_chain: Option<sqlx::types::Json<crate::approval::ApprovalChain>>,
    version: i64,
    idempotency_key: Option<String>,
    created_by: String,
    updated_by: String,
    created_at: DateTime<Utc>,
    updated_at: DateTime<Utc>,
    submitted_at: Option<DateTime<Utc>>,
    cancelled_at: Option<DateTime<Utc>>,
}

#[derive(sqlx::FromRow)]
struct PgCreateReplay {
    #[sqlx(flatten)]
    document: PgDocumentRow,
    deleted_at: Option<DateTime<Utc>>,
    actor_id: Option<String>,
    data_snapshot: Option<Value>,
    comment: Option<String>,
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
            approval_chain: row.approval_chain.map(|v|v.0),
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
    owner_only: bool,
    operation_permissions: Option<sqlx::types::Json<OperationPermissions>>,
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
            owner_only: row.owner_only,
            operation_permissions: row.operation_permissions.map(|permissions| permissions.0).unwrap_or_default(),
            created_by: row.created_by,
            updated_at: row.updated_at,
        }
    }
}

async fn insert_operation_audit(
    tx: &mut Transaction<'_, Postgres>,
    rule: &DocTypePermissionRule,
    actor_id: &str,
    action: &str,
) -> Result<()> {
    sqlx::query("INSERT INTO ovf.platform_record (tenant_id,kind,key,scope,revision,payload,updated_by)
                VALUES ($1,'security_audit',$2,'doctype_operations',1,$3,$4)")
        .bind(rule.tenant_id)
        .bind(Uuid::new_v4().to_string())
        .bind(rule.operation_audit_payload(action))
        .bind(actor_id)
        .execute(&mut **tx)
        .await?;
    Ok(())
}

/// Authoritative PostgreSQL store backed by SQLx and mandatory Row-Level Security (SPEC 004).
type ReviewCheck = for<'a> fn(
    &'a mut sqlx::PgConnection, &'a DocumentRecord,
) -> std::pin::Pin<Box<dyn std::future::Future<Output = Result<bool>> + Send + 'a>>;

#[derive(Clone)]
pub struct PgDocumentStore {
    review_check: Option<ReviewCheck>,
    references: super::ReferenceCatalog,
    related: &'static [super::RelatedRule],
    submitted_rule: Option<super::SubmittedSetRule>,
    pool: PgPool,
    blob_guard_pool: PgPool,
    directory: Option<Box<Self>>,
}

impl PgDocumentStore {
    pub fn with_review_check(mut self, check: ReviewCheck) -> Self {
        self.review_check = Some(check);
        self
    }

    pub fn with_submitted_rule(mut self, rule: super::SubmittedSetRule) -> Self {
        self.submitted_rule = Some(rule);
        self
    }

    async fn check_submission(
        &self, tx: &mut Transaction<'_, Postgres>, doc: &DocumentRecord, next: DocumentState,
    ) -> Result<()> {
        let Some(rule) = self.submitted_rule.filter(|r| r.applies(doc, next)) else {
            return Ok(());
        };
        let group = rule.group(doc)?;
        // The second statement needs a fresh snapshot after any lock wait.
        let isolation: String = sqlx::query_scalar("SHOW transaction_isolation")
            .fetch_one(&mut **tx).await?;
        if isolation != "read committed" {
            return Err(EngineError::Conflict("submission requires read committed".into()));
        }
        let key = serde_json::json!(["submission", doc.tenant_id, doc.app, doc.doctype, group]);
        sqlx::query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))")
            .bind(key.to_string()).execute(&mut **tx).await?;
        let sql = format!(
            "SELECT {DOC_COLS} FROM ovf.document WHERE tenant_id=$1 AND app=$2 AND doctype=$3
             AND status='submitted' AND id<>$4 AND data @> $5 LIMIT 10001"
        );
        let other = sqlx::query_as::<_, PgDocumentRow>(&sql)
            .bind(doc.tenant_id).bind(&doc.app).bind(&doc.doctype).bind(doc.id).bind(group)
            .fetch_all(&mut **tx).await?.into_iter()
            .map(DocumentRecord::try_from).collect::<Result<Vec<_>>>()?;
        rule.check(doc, next, other)
    }

    async fn write_draft(&self, params: UpdateDocumentParams, restore: bool) -> Result<DocumentRecord> {
        let mut tx = self.scoped(params.tenant_id).await?;
        let doc = self.write_draft_in(&mut tx, params, restore, None).await?;
        tx.commit().await?;
        Ok(doc)
    }

    async fn write_draft_in(
        &self,
        tx: &mut Transaction<'_, Postgres>,
        params: UpdateDocumentParams,
        restore: bool,
        source_version: Option<u32>,
    ) -> Result<DocumentRecord> {
        Self::check_marketplace_pin(tx, params.tenant_id, &params.app, params.marketplace_pin.as_ref(), true).await?;
        Self::current_document_schema(
            tx, params.tenant_id, &params.app, &params.doctype, params.doctype_version,
        ).await?;
        let current = if restore {
            let sql = format!("SELECT {DOC_COLS} FROM ovf.document WHERE tenant_id=$1 AND app=$2
                AND doctype=$3 AND id=$4 AND deleted_at IS NOT NULL FOR UPDATE");
            let row: PgDocumentRow = sqlx::query_as(&sql)
                .bind(params.tenant_id).bind(&params.app).bind(&params.doctype).bind(params.id)
                .fetch_optional(&mut **tx).await?.ok_or(EngineError::NotFound)?;
            DocumentRecord::try_from(row)?
        } else {
            Self::fetch_doc(tx, params.tenant_id, &params.app, &params.doctype, params.id, true).await?
        };

        params.check_current(&current)?;
        self.check_incoming(tx, &current, &params.data).await?;
        self.related_check(tx, Mutation::draft(params.tenant_id, Some(params.id), &params.app, &params.doctype, &params.data)).await?;
        check_link_reservations(tx, params.tenant_id, &params.app, &params.doctype, Some(params.id), &params.unique_values).await?;
        if source_version.is_some_and(|v| current.doctype_version != v) {
            return Err(EngineError::Conflict("source schema changed during migration".into()));
        }

        let doctype_version = i32::try_from(params.doctype_version)
            .map_err(|_| EngineError::BadRequest("invalid doctype_version".into()))?;

        sqlx::query("DELETE FROM ovf.document_unique WHERE tenant_id=$1 AND document_id=$2")
            .bind(params.tenant_id)
            .bind(params.id)
            .execute(&mut **tx)
            .await?;

        Self::reserve_uniques(
            tx,
            params.tenant_id,
            &params.app,
            &params.doctype,
            params.id,
            &params.unique_values,
        )
        .await?;

        let sql = format!(
            "UPDATE ovf.document
             SET deleted_at=NULL, data=$5, doctype_version=$6, version=version+1, updated_by=$7, updated_at=now()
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
            .fetch_one(&mut **tx)
            .await?;

        let doc = DocumentRecord::try_from(updated)?;
        Self::append_audit_and_outbox(
            tx,
            &doc,
            &params.actor_id,
            if restore { "restore" } else if source_version.is_some() { "migrate" } else { "update" },
            None,
            if restore { "document.restored" } else { "document.updated" },
        )
        .await?;

        Ok(doc)
    }

    async fn replay_draft(
        tx: &mut Transaction<'_, Postgres>,
        params: &CreateDocumentParams,
        lock: bool,
    ) -> Result<Option<DocumentRecord>> {
        let Some(key) = &params.idempotency_key else {
            return Ok(None);
        };
        let locking = if lock { "FOR UPDATE OF d" } else { "" };
        let sql = format!(
            "SELECT d.*, a.actor_id, a.data_snapshot, a.comment
             FROM ovf.document d
             LEFT JOIN ovf.document_audit a ON a.tenant_id=d.tenant_id
                  AND a.document_id=d.id AND a.version=1 AND a.action='create'
             WHERE d.tenant_id=$1 AND d.app=$2 AND d.doctype=$3 AND d.idempotency_key=$4
             {locking}"
        );
        let row: Option<PgCreateReplay> = sqlx::query_as(&sql)
            .bind(params.tenant_id)
            .bind(&params.app)
            .bind(&params.doctype)
            .bind(key)
            .fetch_optional(&mut **tx)
            .await?;
        let Some(row) = row else {
            return Ok(None);
        };
        if row.deleted_at.is_some() {
            return Err(EngineError::Conflict(
                "idempotency key belongs to a deleted draft".into(),
            ));
        }
        let record = DocumentRecord::try_from(row.document)?;
        params.verify_replay(
            &record,
            row.actor_id.as_deref(),
            row.data_snapshot.as_ref(),
            row.comment.as_deref(),
        )?;
        Ok(Some(record))
    }

    async fn insert_draft(&self, tx: &mut Transaction<'_, Postgres>, params: CreateDocumentParams) -> Result<super::CreateOutcome> {
        Self::check_marketplace_pin(tx, params.tenant_id, &params.app, params.marketplace_pin.as_ref(), true).await?;
        Self::current_document_schema(
            tx, params.tenant_id, &params.app, &params.doctype, params.doctype_version,
        ).await?;

        if let Some(record) = Self::replay_draft(tx, &params, true).await? {
            return Ok(super::CreateOutcome::Replay(record));
        }

        let source_comment = if let Some(source) = &params.source {
            let record = Self::fetch_doc(
                tx,
                params.tenant_id,
                &params.app,
                &params.doctype,
                source.document_id,
                true,
            )
            .await?;
            if record.version != source.expected_version
                || (source.amend && record.status != DocumentState::Cancelled)
            {
                return Err(EngineError::Conflict(
                    "source document state or version changed".into(),
                ));
            }
            Some(source.comment())
        } else {
            None
        };

        let doc_no = match &params.naming_series {
            Some(pattern) => Some(Self::allocate_doc_no(tx, params.tenant_id, pattern).await?),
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
            .fetch_optional(&mut **tx)
            .await?;

        let doc = match inserted {
            Some(row) => {
                let doc = DocumentRecord::try_from(row)?;
                self.related_check(tx, Mutation::draft(params.tenant_id, Some(doc.id), &params.app, &params.doctype, &params.data)).await?;
                check_link_reservations(tx, params.tenant_id, &params.app, &params.doctype, None, &params.unique_values).await?;
                Self::reserve_uniques(
                    tx,
                    params.tenant_id,
                    &params.app,
                    &params.doctype,
                    doc.id,
                    &params.unique_values,
                )
                .await?;
                Self::append_audit_and_outbox(
                    tx,
                    &doc,
                    &params.actor_id,
                    "create",
                    source_comment.as_deref(),
                    "document.created",
                )
                .await?;
                doc
            }
            None => {
                return Self::replay_draft(tx, &params, true)
                    .await?
                    .map(super::CreateOutcome::Replay)
                    .ok_or_else(|| EngineError::Conflict("document insert conflict".into()));
            }
        };

        Ok(super::CreateOutcome::Created(doc))
    }

    pub async fn connect(url: &str) -> Result<Self> {
        let pool = PgPoolOptions::new()
            .max_connections(10)
            .connect(url)
            .await?;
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
        // Keep long-lived blob guards out of the business-query pool: a guard
        // still needs ordinary transactions to commit attachment metadata.
        let blob_guard_pool = PgPoolOptions::new()
            .max_connections(2)
            .acquire_timeout(std::time::Duration::from_secs(3))
            .connect_lazy(url)?;
        Ok(Self {
            pool,
            blob_guard_pool,
            directory: None,
            references: Default::default(),
            related: &[],
            submitted_rule: None,
            review_check: None,
        })
    }

    /// Optional read-only authority for products with their own business database.
    pub async fn with_directory(mut self, url: &str) -> Result<Self> {
        let directory = Self::connect(url).await?;
        let readonly: bool = sqlx::query_scalar(
            "SELECT current_setting('default_transaction_read_only') = 'on'
             AND NOT has_table_privilege(current_user, 'ovf.document', 'SELECT')
             AND has_table_privilege(current_user, 'ovf.organization_session', 'SELECT')
             AND NOT has_table_privilege(current_user, 'ovf.organization_session', 'INSERT,UPDATE,DELETE')"
        ).fetch_one(&directory.pool).await?;
        if !readonly {
            return Err(EngineError::Internal("directory role is not read only".into()));
        }
        self.directory = Some(Box::new(directory));
        Ok(self)
    }

    fn directory(&self) -> &Self {
        self.directory.as_deref().unwrap_or(self)
    }

    fn authority(&self, kind: &str) -> &Self {
        match kind {
            "role" | "data_scope" | "org_structure" => self.directory(),
            _ => self,
        }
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

    async fn lock_schema_catalog(
        tx: &mut Transaction<'_, Postgres>,
        tenant_id: Uuid,
        publishing: bool,
    ) -> Result<()> {
        let query = if publishing {
            "SELECT pg_advisory_xact_lock(hashtextextended($1, 0))"
        } else {
            "SELECT pg_advisory_xact_lock_shared(hashtextextended($1, 0))"
        };
        sqlx::query(query)
            .bind(format!("ovf-schema:{tenant_id}"))
            .execute(&mut **tx)
            .await?;
        Ok(())
    }

    async fn current_document_schema(
        tx: &mut Transaction<'_, Postgres>,
        tenant_id: Uuid,
        app: &str,
        doctype: &str,
        expected: u32,
    ) -> Result<()> {
        Self::check_document_schema(tx, tenant_id, app, doctype, expected, true).await
    }

    async fn check_document_schema(
        tx: &mut Transaction<'_, Postgres>,
        tenant_id: Uuid,
        app: &str,
        doctype: &str,
        expected: u32,
        writing: bool,
    ) -> Result<()> {
        if app != CUSTOM_APP_ID {
            // Serialize with an upgrade of an already installed native application.
            // Read-only import previews use their repeatable-read snapshot.
            // The write path always rechecks the floor with a row lock.
            let sql = if writing {
                "SELECT settings FROM ovf.installed_app WHERE tenant_id=$1 AND app_id=$2 FOR SHARE"
            } else {
                "SELECT settings FROM ovf.installed_app WHERE tenant_id=$1 AND app_id=$2"
            };
            let installed: Option<Value> = sqlx::query_scalar(sql)
                .bind(tenant_id).bind(app).fetch_optional(&mut **tx).await?;
            if let Some(settings) = installed {
                schema::require_native_writer(&settings,doctype,expected)?;
            }
            return Ok(());
        }
        Self::lock_schema_catalog(tx, tenant_id, false).await?;
        let version: Option<i32> = sqlx::query_scalar(
            "SELECT version FROM ovf.custom_doctype WHERE tenant_id=$1 AND name=$2",
        )
        .bind(tenant_id)
        .bind(doctype)
        .fetch_optional(&mut **tx)
        .await?;
        schema::require_current_schema(expected, version.and_then(|version| u32::try_from(version).ok()))
    }

    async fn check_marketplace_pin(
        tx: &mut Transaction<'_, Postgres>,
        tenant: Uuid,
        app: &str,
        pin: Option<&crate::marketplace::MarketplaceWritePin>,
        lock: bool,
    ) -> Result<()> {
        let Some(pin) = pin else { return Ok(()); };
        let lock = if lock { " FOR SHARE" } else { "" };
        let current: Option<(String, bool, Value)> = sqlx::query_as(&format!(
            "SELECT installed_version, enabled, settings FROM ovf.installed_app WHERE tenant_id=$1 AND app_id=$2{lock}",
        )).bind(tenant).bind(app).fetch_optional(&mut **tx).await?;
        if current.is_none_or(|(version, enabled, settings)| !pin.matches(&version, enabled, &settings)) {
            return Err(EngineError::Conflict("signed application installation changed during the operation".into()));
        }
        if pin.requires_subscription {
            let entitled: Option<Value> = sqlx::query_scalar(&format!(
                "SELECT payload FROM ovf.marketplace_entitlement WHERE tenant_id=$1 AND app_id=$2{lock}",
            )).bind(tenant).bind(app).fetch_optional(&mut **tx).await?;
            let active = entitled.and_then(|payload| serde_json::from_value::<crate::marketplace::Entitlement>(payload).ok())
                .is_some_and(|entry| entry.active());
            if !active { return Err(EngineError::Denied); }
        }
        Ok(())
    }

    async fn read_custom_catalog(
        tx: &mut Transaction<'_, Postgres>,
        tenant_id: Uuid,
    ) -> Result<Vec<DocType>> {
        let definitions: Vec<Value> = sqlx::query_scalar(
            "SELECT definition FROM ovf.custom_doctype WHERE tenant_id=$1 ORDER BY name",
        )
        .bind(tenant_id)
        .fetch_all(&mut **tx)
        .await?;
        definitions.into_iter().map(|definition| {
            serde_json::from_value(definition).map_err(|error| EngineError::Internal(error.to_string()))
        }).collect()
    }

    async fn allocate_doc_no(
        tx: &mut Transaction<'_, Postgres>,
        tenant_id: Uuid,
        pattern: &str,
    ) -> Result<String> {
        let (year, month) = super::numbering_period(Utc::now());
        let (series_key, _) = render_naming_series(pattern, year, month, 1)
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
        let (_, formatted) = render_naming_series(pattern, year, month, seq)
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
                if field_name.starts_with("@link:") {
                    return Err(EngineError::Conflict("duplicate unique Link target".into()));
                }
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
                "SELECT {DOC_COLS} FROM ovf.live_document WHERE tenant_id=$1 AND app=$2 AND doctype=$3 AND id=$4 FOR UPDATE"
            )
        } else {
            format!(
                "SELECT {DOC_COLS} FROM ovf.live_document WHERE tenant_id=$1 AND app=$2 AND doctype=$3 AND id=$4"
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
            "approval_step": doc.approval_chain.as_ref().map(|c| c.completed),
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

async fn write_permission(
    tx: &mut Transaction<'_, Postgres>,
    tenant_id: Uuid,
    input: UpsertPermissionInput,
    actor_id: &str,
) -> Result<DocTypePermissionRule> {
    let id = Uuid::new_v4();
    let explicit_operations = input.operation_permissions.is_some();
    let row: PgPermissionRow = sqlx::query_as(
        "INSERT INTO ovf.doctype_permission AS current_rule
            (tenant_id, id, app, doctype, role, allow_read, allow_create, allow_update, allow_submit, allow_cancel, hidden_fields, readonly_fields, owner_only, created_by, operation_permissions, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, NULLIF($15::jsonb, '{}'::jsonb), now())
         ON CONFLICT (tenant_id, app, doctype, role)
         DO UPDATE SET
            allow_read = EXCLUDED.allow_read,
            allow_create = EXCLUDED.allow_create,
            allow_update = EXCLUDED.allow_update,
            allow_submit = EXCLUDED.allow_submit,
            allow_cancel = EXCLUDED.allow_cancel,
            hidden_fields = EXCLUDED.hidden_fields,
            readonly_fields = EXCLUDED.readonly_fields,
            owner_only = EXCLUDED.owner_only,
            operation_permissions = CASE WHEN $15::jsonb IS NULL THEN current_rule.operation_permissions ELSE EXCLUDED.operation_permissions END,
            created_by = EXCLUDED.created_by,
            updated_at = now()
         RETURNING tenant_id, id, app, doctype, role, allow_read, allow_create, allow_update, allow_submit, allow_cancel, hidden_fields, readonly_fields, owner_only, operation_permissions, created_by, updated_at",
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
    .bind(input.owner_only)
    .bind(actor_id)
    .bind(input.operation_permissions.map(sqlx::types::Json))
    .fetch_one(&mut **tx)
    .await?;
    let rule = DocTypePermissionRule::from(row);
    if explicit_operations {
        insert_operation_audit(tx, &rule, actor_id, "upsert").await?;
    }
    Ok(rule)
}

#[async_trait]
impl DocumentStore for PgDocumentStore {
    async fn requires_review(&self, record: &DocumentRecord) -> Result<bool> {
        let Some(check) = self.review_check else { return Ok(false) };
        let mut tx = self.scoped(record.tenant_id).await?;
        let result = check(&mut tx, record).await?;
        tx.commit().await?;
        Ok(result)
    }

    async fn ready_for_writes(&self) -> bool {
        sqlx::query_scalar::<_, bool>(
            "SELECT NOT pg_is_in_recovery()
              AND current_setting('transaction_read_only') = 'off'
              AND row_security_active('ovf.document'::regclass)
              AND has_table_privilege('ovf.document', 'SELECT')
              AND has_table_privilege('ovf.document', 'INSERT')
              AND has_table_privilege('ovf.document', 'UPDATE')
              AND EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid = 'ovf.document'::regclass
                           AND attname = 'deleted_at' AND NOT attisdropped)"
        ).fetch_one(&self.pool).await.unwrap_or(false)
    }


    async fn marketplace_entitlements(
        &self,
        tenant_id: Uuid,
    ) -> Result<Vec<crate::marketplace::Entitlement>> {
        let mut tx = self.scoped(tenant_id).await?;
        let rows: Vec<Value> = sqlx::query_scalar(
            "SELECT payload FROM ovf.marketplace_entitlement WHERE tenant_id=$1 ORDER BY app_id",
        )
        .bind(tenant_id)
        .fetch_all(&mut *tx)
        .await?;
        tx.commit().await?;
        rows.into_iter()
            .map(|value| {
                serde_json::from_value(value).map_err(|e| EngineError::Internal(e.to_string()))
            })
            .collect()
    }
    async fn apply_marketplace_billing_event(
        &self,
        event: crate::marketplace::BillingEvent,
    ) -> Result<bool> {
        let tenant = event.entitlement.tenant_id;
        let mut tx = self.scoped(tenant).await?;
        sqlx::query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))")
            .bind(format!("marketplace:{tenant}:{}", event.entitlement.app_id))
            .execute(&mut *tx)
            .await?;
        let inserted=sqlx::query("INSERT INTO ovf.marketplace_billing_event(tenant_id,event_id,payload_sha256) VALUES($1,$2,$3) ON CONFLICT DO NOTHING")
            .bind(tenant).bind(&event.event_id).bind(&event.payload_sha256).execute(&mut *tx).await?.rows_affected();
        if inserted == 0 {
            let prior: String = sqlx::query_scalar("SELECT payload_sha256 FROM ovf.marketplace_billing_event WHERE tenant_id=$1 AND event_id=$2")
                .bind(tenant).bind(&event.event_id).fetch_one(&mut *tx).await?;
            if prior != event.payload_sha256 {
                return Err(EngineError::Conflict(
                    "billing event identity reused with changed payload".into(),
                ));
            }
            tx.commit().await?;
            return Ok(false);
        }
        let prior: Option<Value> = sqlx::query_scalar("SELECT payload FROM ovf.marketplace_entitlement WHERE tenant_id=$1 AND app_id=$2 FOR UPDATE")
            .bind(tenant).bind(&event.entitlement.app_id).fetch_optional(&mut *tx).await?;
        let prior: Option<crate::marketplace::Entitlement> = prior
            .map(serde_json::from_value)
            .transpose()
            .map_err(|e| EngineError::Internal(e.to_string()))?;
        let apply = prior
            .as_ref()
            .is_none_or(|old| old.accepts(&event.entitlement));
        if apply {
            sqlx::query("INSERT INTO ovf.marketplace_entitlement(tenant_id,app_id,payload) VALUES($1,$2,$3) ON CONFLICT(tenant_id,app_id) DO UPDATE SET payload=EXCLUDED.payload")
                .bind(tenant).bind(event.entitlement.app_id.clone()).bind(serde_json::to_value(event.entitlement).map_err(|e|EngineError::Internal(e.to_string()))?).execute(&mut *tx).await?;
        }
        tx.commit().await?;
        Ok(apply)
    }

    async fn list_site_content(
        &self,
        tenant_id: Uuid,
        kind: &str,
    ) -> Result<Vec<crate::website::SiteContent>> {
        let mut tx = self.scoped(tenant_id).await?;
        let rows:Vec<Value>=sqlx::query_scalar("SELECT to_jsonb(c) FROM ovf.site_content c WHERE tenant_id=$1 AND kind=$2 ORDER BY key").bind(tenant_id).bind(kind).fetch_all(&mut *tx).await?;
        tx.commit().await?;
        rows.into_iter()
            .map(|v| serde_json::from_value(v).map_err(|e| EngineError::Internal(e.to_string())))
            .collect()
    }
    async fn read_site_content(
        &self,
        tenant_id: Uuid,
        kind: &str,
        key: &str,
    ) -> Result<crate::website::SiteContent> {
        let mut tx = self.scoped(tenant_id).await?;
        let row: Option<Value> = sqlx::query_scalar(
            "SELECT to_jsonb(c) FROM ovf.site_content c WHERE tenant_id=$1 AND kind=$2 AND key=$3",
        )
        .bind(tenant_id)
        .bind(kind)
        .bind(key)
        .fetch_optional(&mut *tx)
        .await?;
        tx.commit().await?;
        serde_json::from_value(row.ok_or(EngineError::NotFound)?)
            .map_err(|e| EngineError::Internal(e.to_string()))
    }
    async fn save_site_content(
        &self,
        tenant_id: Uuid,
        kind: &str,
        key: &str,
        input: crate::website::SiteContentInput,
        actor: &str,
    ) -> Result<crate::website::SiteContent> {
        let mut tx = self.scoped(tenant_id).await?;
        // A tenant/key advisory lock also serializes concurrent first inserts.
        sqlx::query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))")
            .bind(format!("{tenant_id}:{kind}:{key}"))
            .execute(&mut *tx)
            .await?;
        let old:Option<Value>=sqlx::query_scalar("SELECT to_jsonb(c) FROM ovf.site_content c WHERE tenant_id=$1 AND kind=$2 AND key=$3 FOR UPDATE").bind(tenant_id).bind(kind).bind(key).fetch_optional(&mut *tx).await?;
        let old = old
            .map(serde_json::from_value::<crate::website::SiteContent>)
            .transpose()
            .map_err(|e| EngineError::Internal(e.to_string()))?;
        if old.as_ref().map(|r| r.version) != input.expected_version {
            return Err(EngineError::Conflict(
                "website content changed; reload before saving".into(),
            ));
        }
        let version = old.as_ref().map_or(1, |r| r.version + 1);
        let (published_payload, published_version) = match input.publish {
            Some(true) => (Some(input.payload.clone()), Some(version)),
            Some(false) => (None, None),
            None => (
                old.as_ref().and_then(|r| r.published_payload.clone()),
                old.as_ref().and_then(|r| r.published_version),
            ),
        };
        let value:Value=sqlx::query_scalar("INSERT INTO ovf.site_content(tenant_id,kind,key,version,payload,published_payload,published_version,updated_by) VALUES($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT(tenant_id,kind,key) DO UPDATE SET version=$4,payload=$5,published_payload=$6,published_version=$7,updated_by=$8,updated_at=now() RETURNING to_jsonb(site_content)")
            .bind(tenant_id).bind(kind).bind(key).bind(version).bind(&input.payload).bind(published_payload).bind(published_version).bind(actor).fetch_one(&mut *tx).await?;
        sqlx::query("INSERT INTO ovf.site_content_history(tenant_id,kind,key,version,payload,publish,actor_id) VALUES($1,$2,$3,$4,$5,$6,$7)").bind(tenant_id).bind(kind).bind(key).bind(version).bind(input.payload).bind(input.publish).bind(actor).execute(&mut *tx).await?;
        tx.commit().await?;
        serde_json::from_value(value).map_err(|e| EngineError::Internal(e.to_string()))
    }
    async fn query_documents(
        &self,
        tenant_id: Uuid,
        app: &str,
        doctype: &str,
        query: crate::query::PreparedDocumentQuery,
        all: bool,
    ) -> Result<ListResult> {
        self.query_records(tenant_id, app, doctype, query, all)
            .await
    }
    async fn lock_blob_operations(&self, tenant_id: Uuid) -> Result<Box<dyn Send>> {
        let mut tx = self.blob_guard_pool.begin().await?;
        let acquired: bool =
            sqlx::query_scalar("SELECT pg_try_advisory_xact_lock(hashtextextended($1,0))")
                .bind(format!("ovf.blobs:{tenant_id}"))
                .fetch_one(&mut *tx)
                .await?;
        if !acquired {
            return Err(EngineError::Conflict(
                "tenant blob operation is active; retry later".into(),
            ));
        }
        // Transaction drop rolls back and releases the advisory lock on success,
        // errors and cancellation, including a worker deadline.
        Ok(Box::new(tx))
    }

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
            "SELECT COUNT(*) FROM ovf.live_document
             WHERE tenant_id=$1 AND app=$2 AND doctype=$3 AND ($4::text IS NULL OR status=$4)",
        )
        .bind(tenant_id)
        .bind(app)
        .bind(doctype)
        .bind(status_filter)
        .fetch_one(&mut *tx)
        .await?;

        let sql = format!(
            "SELECT {DOC_COLS} FROM ovf.live_document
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
            "SELECT {DOC_COLS} FROM ovf.live_document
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

    async fn preflight_create(
        &self,
        params: &CreateDocumentParams,
    ) -> Result<Option<DocumentRecord>> {
        let mut tx = self.scoped(params.tenant_id).await?;
        Self::check_marketplace_pin(&mut tx, params.tenant_id, &params.app, params.marketplace_pin.as_ref(), false).await?;
        if let Some(record) = Self::replay_draft(&mut tx, params, false).await? {
            tx.commit().await?;
            return Ok(Some(record));
        }
        check_link_reservations(&mut tx, params.tenant_id, &params.app, &params.doctype, None, &params.unique_values).await?;
        for (field, value) in &params.unique_values {
            let exists: bool = sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM ovf.document_unique WHERE tenant_id=$1 AND app=$2 AND doctype=$3 AND field_name=$4 AND field_value=$5)")
                .bind(params.tenant_id).bind(&params.app).bind(&params.doctype).bind(field).bind(value).fetch_one(&mut *tx).await?;
            if exists {
                return Err(EngineError::Conflict(format!(
                    "duplicate value for unique field '{field}'"
                )));
            }
        }
        tx.commit().await?;
        Ok(None)
    }

    async fn create(&self, params: CreateDocumentParams) -> Result<DocumentRecord> {
        self.create_with_outcome(params).await.map(super::CreateOutcome::into_record)
    }

    async fn create_with_outcome(&self, params: CreateDocumentParams) -> Result<super::CreateOutcome> {
        let mut tx = self.scoped(params.tenant_id).await?;
        let outcome = self.insert_draft(&mut tx, params).await?;
        if matches!(&outcome, super::CreateOutcome::Replay(_)) {
            // A concurrent winner may have committed after we allocated a number.
            // Release our speculative counter increment along with the row lock.
            tx.rollback().await?;
        } else {
            tx.commit().await?;
        }
        Ok(outcome)
    }

    async fn create_batch(&self, mut batch: super::PreparedBatch) -> Result<super::BatchOutcome> {
        let mut tx = self.scoped(batch.tenant).await?;
        // The unique receipt serializes concurrent retries. Failed batches roll back the claim too.
        let inserted = sqlx::query("INSERT INTO ovf.platform_record (tenant_id,kind,key,revision,payload,updated_by)
            VALUES ($1,'document_batch',$2,1,'{}'::jsonb,$3) ON CONFLICT DO NOTHING")
            .bind(batch.tenant).bind(&batch.key).bind(&batch.actor)
            .execute(&mut *tx).await?.rows_affected();
        if inserted == 0 {
            let receipt: Value = sqlx::query_scalar("SELECT payload FROM ovf.platform_record
                WHERE tenant_id=$1 AND kind='document_batch' AND key=$2")
                .bind(batch.tenant).bind(&batch.key).fetch_one(&mut *tx).await?;
            let result = batch.replay(&receipt)?;
            tx.commit().await?;
            return Ok(result);
        }
        let mut docs = Vec::with_capacity(batch.entries.len());
        for entry in std::mem::take(&mut batch.entries) {
            docs.push(self.insert_draft(&mut tx, entry).await?.into_record());
        }
        sqlx::query("UPDATE ovf.platform_record SET payload=$3
            WHERE tenant_id=$1 AND kind='document_batch' AND key=$2")
            .bind(batch.tenant).bind(&batch.key).bind(batch.receipt(&docs))
            .execute(&mut *tx).await?;
        tx.commit().await?;
        Ok(super::BatchOutcome::Created(docs))
    }

    async fn preflight_update_uniques(
        &self,
        params: &UpdateDocumentParams,
    ) -> Result<UpdateUniqueReservations> {
        let mut tx = self.pool.begin().await?;
        sqlx::query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY")
            .execute(&mut *tx)
            .await?;
        sqlx::query("SELECT set_config('app.tenant_id', $1, true)")
            .bind(params.tenant_id.to_string())
            .execute(&mut *tx)
            .await?;
        Self::check_marketplace_pin(&mut tx, params.tenant_id, &params.app, params.marketplace_pin.as_ref(), false).await?;
        Self::check_document_schema(
            &mut tx,
            params.tenant_id,
            &params.app,
            &params.doctype,
            params.doctype_version,
            false,
        )
        .await?;
        let current = Self::fetch_doc(
            &mut tx,
            params.tenant_id,
            &params.app,
            &params.doctype,
            params.id,
            false,
        )
        .await?;
        params.check_current(&current)?;

        let (fields, values): (Vec<String>, Vec<String>) = params.unique_values.iter().cloned().unzip();
        let rows: Vec<(String, String, Uuid)> = sqlx::query_as(
            "SELECT field_name, field_value, document_id FROM ovf.document_unique
             WHERE tenant_id=$1 AND app=$2 AND doctype=$3 AND document_id=$4
             UNION
             SELECT u.field_name, u.field_value, u.document_id
             FROM unnest($5::text[], $6::text[]) AS candidate(field_name, field_value)
             JOIN ovf.document_unique u USING (field_name, field_value)
             WHERE u.tenant_id=$1 AND u.app=$2 AND u.doctype=$3",
        )
        .bind(params.tenant_id)
        .bind(&params.app)
        .bind(&params.doctype)
        .bind(params.id)
        .bind(fields)
        .bind(values)
        .fetch_all(&mut *tx)
        .await?;
        let mut reservations = link_reservations(
            &mut tx, params.tenant_id, &params.app, &params.doctype, &params.unique_values, false,
        ).await?;
        tx.commit().await?;
        reservations.extend(rows
            .into_iter()
            .map(|(field, value, owner)| ((field, value), owner)));
        Ok(reservations)
    }

    async fn delete_draft(&self, request: super::DeleteDraft<'_>) -> Result<()> {
        let row = request.source;
        let tenant = row.tenant_id;
        let mut tx = self.scoped(tenant).await?;
        Self::lock_schema_catalog(&mut tx, tenant, false).await?;
        Self::current_document_schema(&mut tx, tenant, &row.app, &row.doctype, request.schema_version).await?;
        request.check_catalog(Self::read_custom_catalog(&mut tx, tenant).await?)?;
        let current = Self::fetch_doc(&mut tx, tenant, &row.app, &row.doctype, row.id, true).await?;
        let attached = sqlx::query_scalar(
            "SELECT EXISTS(SELECT 1 FROM ovf.attachment WHERE tenant_id=$1 AND document_id=$2)",
        ).bind(tenant).bind(row.id).fetch_one(&mut *tx).await?;
        request.check_locked(&current, attached)?;
        sqlx::query("DELETE FROM ovf.document_unique WHERE tenant_id=$1 AND document_id=$2")
            .bind(tenant).bind(row.id).execute(&mut *tx).await?;
        let sql = format!("UPDATE ovf.document SET deleted_at=now(), updated_at=now(),
            updated_by=$3, version=version+1 WHERE tenant_id=$1 AND id=$2 RETURNING {DOC_COLS}");
        let deleted: PgDocumentRow = sqlx::query_as(&sql).bind(tenant).bind(row.id)
            .bind(request.actor).fetch_one(&mut *tx).await?;
        Self::append_audit_and_outbox(&mut tx, &deleted.try_into()?, request.actor,
            "delete", None, "document.deleted").await?;
        tx.commit().await?;
        Ok(())
    }

    async fn deleted_drafts(
        &self, tenant: Uuid, app: &str, doctype: &str, id: Option<Uuid>, after: Option<Uuid>,
    ) -> Result<Vec<DocumentRecord>> {
        let mut tx = self.scoped(tenant).await?;
        let sql = format!("SELECT {DOC_COLS} FROM ovf.document
            WHERE tenant_id=$1 AND app=$2 AND doctype=$3 AND deleted_at IS NOT NULL
              AND ($4::uuid IS NULL OR id=$4) AND ($5::uuid IS NULL OR id>$5)
            ORDER BY id LIMIT 32");
        let rows: Vec<PgDocumentRow> = sqlx::query_as(&sql)
            .bind(tenant).bind(app).bind(doctype).bind(id).bind(after)
            .fetch_all(&mut *tx).await?;
        tx.commit().await?;
        rows.into_iter().map(DocumentRecord::try_from).collect()
    }

    async fn migrate_drafts(
        &self, source_version: u32, rows: Vec<UpdateDocumentParams>,
    ) -> Result<Vec<DocumentRecord>> {
        let tenant = rows.first().ok_or_else(|| EngineError::BadRequest("empty migration".into()))?.tenant_id;
        let mut tx = self.scoped(tenant).await?;
        let mut saved = Vec::with_capacity(rows.len());
        for row in rows {
            if row.tenant_id != tenant {
                return Err(EngineError::Denied);
            }
            saved.push(self.write_draft_in(&mut tx, row, false, Some(source_version)).await?);
        }
        tx.commit().await?;
        Ok(saved)
    }

    async fn restore_draft(&self, params: UpdateDocumentParams) -> Result<DocumentRecord> {
        self.write_draft(params, true).await
    }

    async fn update(&self, params: UpdateDocumentParams) -> Result<DocumentRecord> {
        self.write_draft(params, false).await
    }

    async fn transition(&self, params: TransitionDocumentParams) -> Result<DocumentRecord> {
        let mut tx = self.scoped(params.tenant_id).await?;
        Self::check_marketplace_pin(&mut tx, params.tenant_id, &params.app, params.marketplace_pin.as_ref(), true).await?;
        Self::current_document_schema(
            &mut tx, params.tenant_id, &params.app, &params.doctype, params.doctype_version,
        ).await?;
        let mut current = Self::fetch_doc(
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

        if let Some(data) = &params.data {
            current.data = data.clone();
        }
        self.related_check(&mut tx, Mutation::transition(&current, params.target_state)).await?;
        self.check_submission(&mut tx, &current, params.target_state).await?;

        let (sql, action, event_type) = match params.target_state {
            DocumentState::Submitted => (
                format!(
                    "UPDATE ovf.document
                     SET status='submitted', data=COALESCE($6,data), version=version+1, updated_by=$5, updated_at=now(), submitted_at=now()
                     WHERE tenant_id=$1 AND app=$2 AND doctype=$3 AND id=$4
                     RETURNING {DOC_COLS}"
                ),
                "submit",
                "document.submitted",
            ),
            DocumentState::Cancelled => (
                format!(
                    "UPDATE ovf.document
                     SET status='cancelled', data=COALESCE($6,data), version=version+1, updated_by=$5, updated_at=now(), cancelled_at=now()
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
            .bind(params.data.as_ref())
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
        Self::check_marketplace_pin(&mut tx, params.tenant_id, &params.app, params.marketplace_pin.as_ref(), true).await?;
        Self::current_document_schema(
            &mut tx, params.tenant_id, &params.app, &params.doctype, params.doctype_version,
        ).await?;
        let mut current = Self::fetch_doc(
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
        if params.action == "confirm_direct" {
            if let Some(check) = self.review_check {
                if check(&mut tx, &current).await? {
                    return Err(EngineError::Conflict("Chứng từ đã liên kết, cần gửi duyệt.".into()));
                }
            }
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

        if let Some(data) = &params.data {
            current.data = data.clone();
        }
        self.related_check(&mut tx, Mutation::transition(&current, params.next_doc_status)).await?;
        self.check_submission(&mut tx, &current, params.next_doc_status).await?;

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
                 approval_chain=$12,
                 data=COALESCE($13,data),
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
            .bind(params.approval_chain.as_ref().map(sqlx::types::Json))
            .bind(params.data.as_ref())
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
        if let Some(delivery) = params.notification {
            pg_insert_notification(
                &mut tx,
                params.tenant_id,
                delivery.input,
                delivery.send_email,
            )
            .await?;
        }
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
        let docs = Self::read_custom_catalog(&mut tx, tenant_id).await?;
        tx.commit().await?;
        Ok(docs)
    }

    async fn create_custom_doctype(
        &self,
        tenant_id: Uuid,
        doc: DocType,
        actor_id: &str,
        registry: &AppRegistry,
    ) -> Result<DocType> {
        self.create_custom_doctype_with_rules(tenant_id, doc, actor_id, registry, Vec::new(), Vec::new()).await
    }

    async fn create_custom_doctype_with_rules(
        &self,
        tenant_id: Uuid,
        mut doc: DocType,
        actor_id: &str,
        registry: &AppRegistry,
        rules: Vec<UpsertPermissionInput>,
        profile_revisions: Vec<(String, i64)>,
    ) -> Result<DocType> {
        let mut tx = self.scoped(tenant_id).await?;
        Self::lock_schema_catalog(&mut tx, tenant_id, true).await?;
        let mut definitions = Self::read_custom_catalog(&mut tx, tenant_id).await?;
        if definitions.iter().any(|definition| definition.name == doc.name) {
            return Err(EngineError::Conflict(format!("custom DocType '{}' already exists", doc.name)));
        }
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
        definitions.push(doc.clone());
        schema::validate_catalog(registry, definitions)?;
        if !rules.is_empty() && sqlx::query_scalar::<_, bool>(
            "SELECT EXISTS(SELECT 1 FROM ovf.doctype_permission WHERE tenant_id=$1 AND app=$2 AND doctype=$3)"
        ).bind(tenant_id).bind(ovf_core::CUSTOM_APP_ID).bind(&doc.name).fetch_one(&mut *tx).await? {
            return Err(EngineError::Conflict("review existing rules before recreating this DocType".into()));
        }
        for (name, expected) in profile_revisions {
            let current = sqlx::query_scalar::<_,i64>(
                "SELECT revision FROM ovf.platform_record WHERE tenant_id=$1 AND kind='role' AND key=$2 FOR SHARE"
            ).bind(tenant_id).bind(name).fetch_optional(&mut *tx).await?;
            if current != Some(expected) {
                return Err(EngineError::Conflict("role profile changed during import".into()));
            }
        }
        for input in rules {
            write_permission(&mut tx, tenant_id, input, actor_id).await?;
        }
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
        expected_version: u32,
        actor_id: &str,
        change_note: Option<&str>,
        registry: &AppRegistry,
    ) -> Result<DocType> {
        let mut tx = self.scoped(tenant_id).await?;
        Self::lock_schema_catalog(&mut tx, tenant_id, true).await?;
        let mut definitions = Self::read_custom_catalog(&mut tx, tenant_id).await?;
        let position = definitions.iter().position(|old| old.name == doc.name)
            .ok_or(EngineError::NotFound)?;
        let previous = &definitions[position];
        schema::require_revision(expected_version, previous.version)?;
        let cur = i32::try_from(previous.version)
            .map_err(|_| EngineError::Internal("invalid schema version".into()))?;
        let states: Vec<(Option<String>, String)> = sqlx::query_as(
            "SELECT DISTINCT workflow_state, status FROM ovf.live_document
              WHERE tenant_id=$1 AND app='custom' AND doctype=$2",
        )
        .bind(tenant_id)
        .bind(&doc.name)
        .fetch_all(&mut *tx)
        .await?;
        let has_documents = !states.is_empty();
        let active_states = states.into_iter().filter(|(_, status)| status != "cancelled").collect();
        schema::check_schema_update(&definitions, previous, &mut doc, has_documents, &active_states)?;
        let next_ver_i32 = cur
            .checked_add(1)
            .ok_or_else(|| EngineError::Internal("schema version overflow".into()))?;
        doc.version = u32::try_from(next_ver_i32)
            .map_err(|_| EngineError::Internal("invalid schema version".into()))?;
        definitions[position] = doc.clone();
        schema::validate_catalog(registry, definitions)?;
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

    async fn delete_custom_doctype(
        &self,
        tenant_id: Uuid,
        name: &str,
        expected_version: u32,
    ) -> Result<()> {
        let mut tx = self.scoped(tenant_id).await?;
        Self::lock_schema_catalog(&mut tx, tenant_id, true).await?;
        let definitions = Self::read_custom_catalog(&mut tx, tenant_id).await?;
        let current = definitions.iter().find(|doc| doc.name == name).ok_or(EngineError::NotFound)?;
        schema::require_revision(expected_version, current.version)?;
        schema::check_schema_delete(&definitions, name)?;
        let has_docs: bool = sqlx::query_scalar(
            "SELECT EXISTS(SELECT 1 FROM ovf.live_document WHERE tenant_id=$1 AND app='custom' AND doctype=$2)",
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
            "SELECT tenant_id, id, app, doctype, role, allow_read, allow_create, allow_update, allow_submit, allow_cancel, hidden_fields, readonly_fields, owner_only, operation_permissions, created_by, updated_at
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
            "SELECT tenant_id, id, app, doctype, role, allow_read, allow_create, allow_update, allow_submit, allow_cancel, hidden_fields, readonly_fields, owner_only, operation_permissions, created_by, updated_at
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
        let rule = write_permission(&mut tx, tenant_id, input, actor_id).await?;
        tx.commit().await?;
        Ok(rule)
    }

    async fn delete_permission(&self, tenant_id: Uuid, id: Uuid, actor_id: &str) -> Result<()> {
        let mut tx = self.scoped(tenant_id).await?;
        let removed: PgPermissionRow = sqlx::query_as(
            "DELETE FROM ovf.doctype_permission WHERE tenant_id=$1 AND id=$2
             RETURNING tenant_id, id, app, doctype, role, allow_read, allow_create, allow_update, allow_submit, allow_cancel, hidden_fields, readonly_fields, owner_only, operation_permissions, created_by, updated_at",
        )
            .bind(tenant_id)
            .bind(id)
            .fetch_optional(&mut *tx)
            .await?
            .ok_or(EngineError::NotFound)?;
        let rule = DocTypePermissionRule::from(removed);
        if !rule.operation_permissions.is_empty() {
            insert_operation_audit(&mut tx, &rule, actor_id, "delete").await?;
        }
        tx.commit().await?;
        Ok(())
    }

    async fn cloud_candidates(
        &self,
        tenant_id: Uuid,
        needle: &str,
        before: Option<(chrono::DateTime<chrono::Utc>, Uuid)>,
        limit: usize,
    ) -> Result<Vec<AttachmentRecord>> {
        let mut tx = self.scoped(tenant_id).await?;
        let rows: Vec<PgAttachmentRow> = sqlx::query_as(
            "SELECT tenant_id, id, app, doctype, document_id, filename, content_type, size_bytes, sha256_hex, storage_key, created_by, created_at
             FROM ovf.attachment
             WHERE tenant_id=$1 AND strpos(lower(filename), $2)>0
               AND ($3::timestamptz IS NULL OR (created_at,id)<($3,$4))
             ORDER BY created_at DESC, id DESC LIMIT $5",
        )
        .bind(tenant_id)
        .bind(needle)
        .bind(before.map(|v| v.0))
        .bind(before.map(|v| v.1))
        .bind(limit as i64)
        .fetch_all(&mut *tx)
        .await?;
        tx.commit().await?;
        Ok(rows.into_iter().map(AttachmentRecord::from).collect())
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
            true,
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
            "SELECT EXISTS(SELECT 1 FROM ovf.live_document WHERE tenant_id=$1 AND app=$2 AND doctype=$3)",
        )
        .bind(tenant_id)
        .bind(app)
        .bind(doctype)
        .fetch_one(&mut *tx)
        .await?;
        tx.commit().await?;
        Ok(exists)
    }

    async fn unique_link_target(
        &self, tenant_id: Uuid, app: &str, doctype: &str, value: &str,
    ) -> Result<Option<Uuid>> {
        let mut tx = self.scoped(tenant_id).await?;
        let id = resolve_unique_link(&mut tx, tenant_id, app, doctype, value).await?;
        tx.commit().await?;
        Ok(id)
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
                FROM ovf.live_document d
                WHERE d.tenant_id = $1
                  AND d.app = $2
                  AND d.doctype = $3
                  AND d.status <> 'cancelled'
                  AND (d.doc_no = $4 OR d.id::text = $4)
             ) OR EXISTS(
                SELECT 1
                FROM ovf.document_unique u
                JOIN ovf.live_document d
                  ON d.tenant_id = u.tenant_id AND d.id = u.document_id
                WHERE u.tenant_id = $1
                  AND u.app = $2
                  AND u.doctype = $3
                  AND u.field_name NOT LIKE '@%'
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
        let keys: Vec<String> =
            sqlx::query_scalar("SELECT storage_key FROM ovf.attachment WHERE tenant_id=$1")
                .bind(tenant_id)
                .fetch_all(&mut *tx)
                .await?;
        tx.commit().await?;
        Ok(keys.into_iter().collect())
    }

    async fn record_tenant(&self, tenant_id: Uuid) -> Result<()> {
        let mut tx = self.scoped(tenant_id).await?;
        sqlx::query(
            "INSERT INTO ovf.tenant_index (tenant_id, last_seen_at)
             VALUES ($1, now())
             ON CONFLICT (tenant_id) DO UPDATE SET last_seen_at = now()",
        )
        .bind(tenant_id)
        .execute(&mut *tx)
        .await?;
        tx.commit().await?;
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

    async fn successful_outbox_subscriptions(
        &self,
        tenant_id: Uuid,
        outbox_id: Uuid,
    ) -> Result<Vec<Uuid>> {
        let mut tx = self.scoped(tenant_id).await?;
        let subscriptions = sqlx::query_scalar(
            "SELECT DISTINCT subscription_id FROM ovf.outbox_delivery
             WHERE tenant_id = $1 AND outbox_id = $2 AND status = 'delivered'",
        )
        .bind(tenant_id)
        .bind(outbox_id)
        .fetch_all(&mut *tx)
        .await?;
        tx.commit().await?;
        Ok(subscriptions)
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

    async fn list_saved_reports(&self, tenant_id: Uuid) -> Result<Vec<SavedReport>> {
        let mut tx = self.scoped(tenant_id).await?;
        let rows: Vec<PgSavedReportRow> = sqlx::query_as(
            "SELECT tenant_id, id, name, label, app, doctype, columns, group_by, aggregate_field, aggregate_op, status_filter, chart_type, created_by, updated_at, query_options
             FROM ovf.saved_report
             WHERE tenant_id=$1
             ORDER BY updated_at DESC, name ASC",
        )
        .bind(tenant_id)
        .fetch_all(&mut *tx)
        .await?;
        tx.commit().await?;
        Ok(rows.into_iter().map(SavedReport::from).collect())
    }

    async fn upsert_saved_report(
        &self,
        tenant_id: Uuid,
        input: UpsertSavedReportInput,
        actor_id: &str,
    ) -> Result<SavedReport> {
        let mut tx = self.scoped(tenant_id).await?;
        let id = Uuid::new_v4();
        let row: PgSavedReportRow = sqlx::query_as(
            "INSERT INTO ovf.saved_report
                (tenant_id, id, name, label, app, doctype, columns, group_by, aggregate_field, aggregate_op, status_filter, chart_type, created_by, updated_at, query_options)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, now(), $14)
             ON CONFLICT (tenant_id, name)
             DO UPDATE SET
                label = EXCLUDED.label,
                app = EXCLUDED.app,
                doctype = EXCLUDED.doctype,
                columns = EXCLUDED.columns,
                group_by = EXCLUDED.group_by,
                aggregate_field = EXCLUDED.aggregate_field,
                aggregate_op = EXCLUDED.aggregate_op,
                status_filter = EXCLUDED.status_filter,
                chart_type = EXCLUDED.chart_type,
                query_options = EXCLUDED.query_options,
                created_by = EXCLUDED.created_by,
                updated_at = now()
             RETURNING tenant_id, id, name, label, app, doctype, columns, group_by, aggregate_field, aggregate_op, status_filter, chart_type, created_by, updated_at, query_options",
        )
        .bind(tenant_id)
        .bind(id)
        .bind(&input.name)
        .bind(&input.label)
        .bind(&input.app)
        .bind(&input.doctype)
        .bind(&input.columns)
        .bind(&input.group_by)
        .bind(&input.aggregate_field)
        .bind(&input.aggregate_op)
        .bind(&input.status_filter)
        .bind(&input.chart_type)
        .bind(actor_id)
        .bind(&input.query_options)
        .fetch_one(&mut *tx)
        .await?;
        tx.commit().await?;
        Ok(SavedReport::from(row))
    }

    async fn delete_saved_report(&self, tenant_id: Uuid, id: Uuid) -> Result<()> {
        let mut tx = self.scoped(tenant_id).await?;
        let res = sqlx::query("DELETE FROM ovf.saved_report WHERE tenant_id=$1 AND id=$2")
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

    async fn list_notifications(
        &self,
        tenant_id: Uuid,
        recipient_user_id: &str,
        unread_only: bool,
        limit: u32,
    ) -> Result<Vec<NotificationRecord>> {
        let mut tx = self.scoped(tenant_id).await?;
        let rows: Vec<PgNotificationRow> = sqlx::query_as(
            "SELECT tenant_id, id, recipient_user_id, title, body, severity, app, doctype, document_id, is_read, created_at
             FROM ovf.notification
             WHERE tenant_id=$1 AND recipient_user_id=$2 AND ($3 = false OR is_read = false)
             ORDER BY created_at DESC, id DESC
             LIMIT $4",
        )
        .bind(tenant_id)
        .bind(recipient_user_id)
        .bind(unread_only)
        .bind(i64::from(limit))
        .fetch_all(&mut *tx)
        .await?;
        tx.commit().await?;
        Ok(rows.into_iter().map(NotificationRecord::from).collect())
    }

    async fn read_notification(
        &self,
        tenant_id: Uuid,
        id: Uuid,
    ) -> Result<Option<NotificationRecord>> {
        let mut tx = self.scoped(tenant_id).await?;
        let row=sqlx::query_as::<_,PgNotificationRow>("SELECT tenant_id,id,recipient_user_id,title,body,severity,app,doctype,document_id,is_read,created_at FROM ovf.notification WHERE tenant_id=$1 AND id=$2")
            .bind(tenant_id).bind(id).fetch_optional(&mut *tx).await?;
        tx.commit().await?;
        Ok(row.map(NotificationRecord::from))
    }
    async fn create_notification_with_email(
        &self,
        tenant_id: Uuid,
        input: CreateNotificationInput,
        send_email: bool,
    ) -> Result<NotificationRecord> {
        let mut tx = self.scoped(tenant_id).await?;
        let record = pg_insert_notification(&mut tx, tenant_id, input, send_email).await?;
        tx.commit().await?;
        Ok(record)
    }
    async fn create_notification(
        &self,
        tenant_id: Uuid,
        input: CreateNotificationInput,
    ) -> Result<NotificationRecord> {
        self.create_notification_with_email(tenant_id, input, false)
            .await
    }

    async fn mark_notification_read(
        &self,
        tenant_id: Uuid,
        recipient_user_id: &str,
        id: Uuid,
    ) -> Result<()> {
        let mut tx = self.scoped(tenant_id).await?;
        let res = sqlx::query(
            "UPDATE ovf.notification
             SET is_read = true
             WHERE tenant_id=$1 AND recipient_user_id=$2 AND id=$3",
        )
        .bind(tenant_id)
        .bind(recipient_user_id)
        .bind(id)
        .execute(&mut *tx)
        .await?;
        tx.commit().await?;
        if res.rows_affected() == 0 {
            return Err(EngineError::NotFound);
        }
        Ok(())
    }

    async fn mark_all_notifications_read(
        &self,
        tenant_id: Uuid,
        recipient_user_id: &str,
    ) -> Result<u64> {
        let mut tx = self.scoped(tenant_id).await?;
        let res = sqlx::query(
            "UPDATE ovf.notification
             SET is_read = true
             WHERE tenant_id=$1 AND recipient_user_id=$2 AND is_read = false",
        )
        .bind(tenant_id)
        .bind(recipient_user_id)
        .execute(&mut *tx)
        .await?;
        tx.commit().await?;
        Ok(res.rows_affected())
    }

    async fn export_tenant_backup(&self, tenant_id: Uuid) -> Result<Value> {
        let mut tx = self.pool.begin().await?;
        sqlx::query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY")
            .execute(&mut *tx)
            .await?;
        sqlx::query("SELECT set_config('app.tenant_id',$1,true)")
            .bind(tenant_id.to_string())
            .execute(&mut *tx)
            .await?;
        let mut tables = serde_json::Map::new();
        let mut total = 0_i64;
        let mut bytes = 0_i64;
        for (table, _) in crate::backup::TABLES {
            let stats: (i64,i64)=sqlx::query_as(&format!("SELECT count(*),coalesce(sum(pg_column_size(t)),0)::bigint FROM ovf.{table} t WHERE tenant_id=$1"))
                .bind(tenant_id).fetch_one(&mut *tx).await?;
            total += stats.0;
            bytes += stats.1;
            if total > crate::backup::MAX_BACKUP_ROWS as i64
                || bytes > crate::backup::MAX_BACKUP_BYTES as i64
            {
                return Err(EngineError::BadRequest(
                    "tenant exceeds application backup limits; use infrastructure backup".into(),
                ));
            }
            let values: Value=sqlx::query_scalar(&format!("SELECT coalesce(jsonb_agg(to_jsonb(t)), '[]'::jsonb) FROM ovf.{table} t WHERE tenant_id=$1"))
                .bind(tenant_id).fetch_one(&mut *tx).await?;
            tables.insert((*table).into(), values);
        }
        tx.commit().await?;
        let rows = Value::Object(tables);
        crate::backup::validate_rows(tenant_id, &rows)?;
        Ok(rows)
    }

    async fn restore_tenant_backup(
        &self,
        tenant_id: Uuid,
        rows: &Value,
        validate_only: bool,
    ) -> Result<()> {
        crate::backup::validate_rows(tenant_id, rows)?;
        let mut tx = self.pool.begin().await?;
        sqlx::query("SET TRANSACTION ISOLATION LEVEL SERIALIZABLE")
            .execute(&mut *tx)
            .await?;
        sqlx::query("SELECT set_config('app.tenant_id',$1,true)")
            .bind(tenant_id.to_string())
            .execute(&mut *tx)
            .await?;
        sqlx::query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))")
            .bind(format!("ovf.restore:{tenant_id}"))
            .execute(&mut *tx)
            .await?;
        for (table, keys) in crate::backup::TABLES {
            let join = keys
                .iter()
                .map(|k| format!("existing_row.{k}=incoming.{k}"))
                .collect::<Vec<_>>()
                .join(" AND ");
            let conflict: bool=sqlx::query_scalar(&format!("SELECT EXISTS (SELECT 1 FROM jsonb_populate_recordset(NULL::ovf.{table},$1) incoming JOIN ovf.{table} existing_row ON {join} WHERE to_jsonb(existing_row) IS DISTINCT FROM to_jsonb(incoming))"))
                .bind(&rows[*table]).fetch_one(&mut *tx).await?;
            if conflict {
                return Err(EngineError::Conflict(format!("restore would overwrite changed records in {table}; restore into an empty tenant datastore")));
            }
        }
        if !validate_only {
            for (table, keys) in crate::backup::TABLES {
                let primary = keys.join(",");
                sqlx::query(&format!("INSERT INTO ovf.{table} SELECT * FROM jsonb_populate_recordset(NULL::ovf.{table},$1) ON CONFLICT ({primary}) DO NOTHING"))
                    .bind(&rows[*table]).execute(&mut *tx).await?;
            }
        }
        tx.commit().await?;
        Ok(())
    }

    async fn platform_records_by_subject(
        &self,
        tenant_id: Uuid,
        kind: &str,
        user_id: &str,
        limit: u32,
    ) -> Result<Vec<crate::platform::PlatformRecord>> {
        let mut tx = self.authority(kind).scoped(tenant_id).await?;
        let rows=sqlx::query_as::<_,crate::platform::PlatformRecord>("SELECT tenant_id,kind,key,scope,revision,payload,updated_by,updated_at FROM ovf.platform_record WHERE tenant_id=$1 AND kind=$2 AND payload->>'user_id'=$3 ORDER BY key LIMIT $4")
            .bind(tenant_id).bind(kind).bind(user_id).bind(i64::from(limit)).fetch_all(&mut *tx).await?;
        tx.commit().await?;
        Ok(rows)
    }
    async fn platform_records(
        &self,
        tenant_id: Uuid,
        kind: &str,
        scope: &str,
        limit: u32,
    ) -> Result<Vec<crate::platform::PlatformRecord>> {
        let mut tx = self.authority(kind).scoped(tenant_id).await?;
        let records = sqlx::query_as::<_,crate::platform::PlatformRecord>("SELECT tenant_id,kind,key,scope,revision,payload,updated_by,updated_at FROM ovf.platform_record WHERE tenant_id=$1 AND kind=$2 AND scope=$3 ORDER BY updated_at DESC,key LIMIT $4")
            .bind(tenant_id).bind(kind).bind(scope).bind(i64::from(limit)).fetch_all(&mut *tx).await?;
        tx.commit().await?;
        Ok(records)
    }
    async fn platform_record(
        &self,
        tenant_id: Uuid,
        kind: &str,
        key: &str,
    ) -> Result<Option<crate::platform::PlatformRecord>> {
        let mut tx = self.authority(kind).scoped(tenant_id).await?;
        let record = sqlx::query_as::<_,crate::platform::PlatformRecord>("SELECT tenant_id,kind,key,scope,revision,payload,updated_by,updated_at FROM ovf.platform_record WHERE tenant_id=$1 AND kind=$2 AND key=$3")
            .bind(tenant_id).bind(kind).bind(key).fetch_optional(&mut *tx).await?;
        tx.commit().await?;
        Ok(record)
    }
    async fn recent_assignments(
        &self,
        tenant_id: Uuid,
        user_id: &str,
        sent: bool,
        limit: u32,
    ) -> Result<Vec<crate::platform::PlatformRecord>> {
        let mut tx = self.scoped(tenant_id).await?;
        let records = sqlx::query_as::<_, crate::platform::PlatformRecord>(
            "SELECT tenant_id, kind, key, scope, revision, payload, updated_by, updated_at
             FROM ovf.platform_record
             WHERE tenant_id = $1 AND kind = 'activity'
               AND payload->>'kind' = 'assignment' AND payload->>($4::text) = $2
             ORDER BY updated_at DESC, key LIMIT $3",
        )
        .bind(tenant_id)
        .bind(user_id)
        .bind(i64::from(limit))
        .bind(if sent {
            "created_by"
        } else {
            "assignee_user_id"
        })
        .fetch_all(&mut *tx)
        .await?;
        tx.commit().await?;
        Ok(records)
    }
    async fn save_platform_record(
        &self,
        record: crate::platform::PlatformRecord,
        expected_revision: Option<i64>,
        notification: Option<crate::platform::NotificationDelivery>,
    ) -> Result<crate::platform::PlatformRecord> {
        let mut tx = self.scoped(record.tenant_id).await?;
        if matches!(record.kind.as_str(), "role" | "org_structure") {
            organizations::lock_tenant(&mut tx, record.tenant_id).await?;
            let known: bool = sqlx::query_scalar(
                "SELECT EXISTS(SELECT 1 FROM ovf.tenant_user WHERE tenant_id=$1 AND user_id=$2)",
            )
            .bind(record.tenant_id)
            .bind(&record.updated_by)
            .fetch_one(&mut *tx)
            .await?;
            if known
                && !organizations::directory_admin(&mut tx, record.tenant_id, &record.updated_by)
                    .await?
            {
                return Err(EngineError::Denied);
            }
        }
        let previous = sqlx::query_as::<_,crate::platform::PlatformRecord>("SELECT tenant_id,kind,key,scope,revision,payload,updated_by,updated_at FROM ovf.platform_record WHERE tenant_id=$1 AND kind=$2 AND key=$3 FOR UPDATE")
            .bind(record.tenant_id).bind(&record.kind).bind(&record.key).fetch_optional(&mut *tx).await?;
        if previous.as_ref().map(|r| r.revision) != expected_revision
            || (previous.is_some()
                && matches!(record.kind.as_str(), "activity" | "security_audit" | "ecosystem_event"))
        {
            return Err(EngineError::Conflict(
                "platform record revision changed".into(),
            ));
        }
        let saved = sqlx::query_as::<_,crate::platform::PlatformRecord>("INSERT INTO ovf.platform_record (tenant_id,kind,key,scope,revision,payload,updated_by) VALUES ($1,$2,$3,$4,1,$5,$6)
            ON CONFLICT (tenant_id,kind,key) DO UPDATE SET scope=EXCLUDED.scope,revision=ovf.platform_record.revision+1,payload=EXCLUDED.payload,updated_by=EXCLUDED.updated_by,updated_at=now()
            WHERE ovf.platform_record.revision=$7 RETURNING tenant_id,kind,key,scope,revision,payload,updated_by,updated_at")
            .bind(record.tenant_id).bind(&record.kind).bind(&record.key).bind(&record.scope).bind(&record.payload).bind(&record.updated_by).bind(expected_revision)
            .fetch_optional(&mut *tx).await.map_err(|error| {
                if error.as_database_error().and_then(|error| error.constraint())
                    == Some("ovf_ecosystem_event_resource_revision")
                {
                    EngineError::Conflict("ecosystem resource revision already recorded".into())
                } else {
                    EngineError::Db(error)
                }
            })?.ok_or_else(||EngineError::Conflict("platform record revision changed".into()))?;
        if matches!(
            record.kind.as_str(),
            "role" | "schedule" | "share" | "data_scope" | "form_layout" | "org_structure"
        ) {
            sqlx::query("INSERT INTO ovf.platform_record (tenant_id,kind,key,scope,revision,payload,updated_by) VALUES ($1,'security_audit',$2,$3,1,$4,$5)")
                .bind(record.tenant_id).bind(Uuid::new_v4().to_string()).bind(&record.kind)
                .bind(json!({"key":record.key,"before":previous.map(|r|r.payload),"after":record.payload})).bind(&record.updated_by).execute(&mut *tx).await?;
        }
        if let Some(delivery) = notification {
            pg_insert_notification(
                &mut tx,
                record.tenant_id,
                delivery.input,
                delivery.send_email,
            )
            .await?;
        }
        tx.commit().await?;
        Ok(saved)
    }

    async fn create_forwarded_ecosystem_receipt(
        &self,
        record: crate::platform::PlatformRecord,
        destination: &DeliveryDestination,
        event_id: Uuid,
    ) -> Result<()> {
        let mut tx = self.scoped(record.tenant_id).await?;
        let inserted = sqlx::query(
            "INSERT INTO ovf.platform_record (tenant_id,kind,key,scope,revision,payload,updated_by)
             VALUES ($1,'ecosystem_event',$2,$3,1,$4,$5) ON CONFLICT DO NOTHING",
        )
        .bind(record.tenant_id).bind(record.key).bind(record.scope)
        .bind(record.payload).bind(record.updated_by)
        .execute(&mut *tx).await?;
        if inserted.rows_affected() == 0 {
            return Err(EngineError::Conflict("ecosystem event already recorded".into()));
        }
        sqlx::query(
            "INSERT INTO ovf.ecosystem_delivery (tenant_id,binding,source_tenant_id,event_id,destination_digest)
             VALUES ($1,$2,$3,$4,$5)",
        )
        .bind(destination.tenant_id).bind(&destination.binding).bind(destination.source_tenant_id)
        .bind(event_id).bind(&destination.digest).execute(&mut *tx).await?;
        tx.commit().await?;
        Ok(())
    }

    async fn claim_ecosystem_delivery(
        &self,
        destination: &DeliveryDestination,
    ) -> Result<Option<DeliveryClaim>> {
        let mut tx = self.scoped(destination.tenant_id).await?;
        let claim = sqlx::query_as::<_, DeliveryClaim>(
            "WITH due AS (
               SELECT d.event_id, p.payload
               FROM ovf.ecosystem_delivery d JOIN ovf.platform_record p
                 ON p.tenant_id=d.tenant_id AND p.kind='ecosystem_event'
                 AND p.key=d.binding || ':' || d.event_id::text
               WHERE d.tenant_id=$1 AND d.binding=$2 AND d.source_tenant_id=$3 AND d.destination_digest=$4
                 AND ((d.status='pending' AND d.next_attempt_at<=now())
                   OR (d.status='sending' AND d.lease_until<=now()))
               ORDER BY d.next_attempt_at,d.event_id LIMIT 1 FOR UPDATE OF d SKIP LOCKED
             ) UPDATE ovf.ecosystem_delivery d
               SET status='sending', attempts=d.attempts+1, lease_token=$5,
                   lease_until=now()+interval '30 seconds',updated_at=now()
               FROM due WHERE d.tenant_id=$1 AND d.binding=$2 AND d.event_id=due.event_id
               RETURNING d.event_id,d.attempts,d.lease_token,due.payload",
        )
        .bind(destination.tenant_id).bind(&destination.binding).bind(destination.source_tenant_id)
        .bind(&destination.digest).bind(Uuid::new_v4()).fetch_optional(&mut *tx).await?;
        tx.commit().await?;
        Ok(claim)
    }

    async fn finish_ecosystem_delivery(
        &self,
        tenant: Uuid,
        binding: &str,
        claim: &DeliveryClaim,
        result: DeliveryResult,
    ) -> Result<()> {
        let mut tx = self.scoped(tenant).await?;
        sqlx::query(
            "UPDATE ovf.ecosystem_delivery SET status=$5,http_status=$6,error_code=$7,
               next_attempt_at=now()+($8::bigint * interval '1 second'),updated_at=now(),
               lease_token=NULL,lease_until=NULL
             WHERE tenant_id=$1 AND binding=$2 AND event_id=$3 AND lease_token=$4 AND status='sending'",
        )
        .bind(tenant).bind(binding).bind(claim.event_id).bind(claim.lease_token)
        .bind(result.status).bind(result.http_status).bind(result.error_code)
        .bind(result.retry_seconds).execute(&mut *tx).await?;
        tx.commit().await?;
        Ok(())
    }

    async fn ecosystem_deliveries(
        &self,
        tenant: Uuid,
        binding: &str,
        source_tenant: Uuid,
        limit: u32,
    ) -> Result<Vec<DeliveryStatus>> {
        let mut tx = self.scoped(tenant).await?;
        let rows = sqlx::query_as::<_, DeliveryStatus>(
            "SELECT event_id,status,attempts,http_status,error_code,next_attempt_at,updated_at
             FROM ovf.ecosystem_delivery WHERE tenant_id=$1 AND binding=$2 AND source_tenant_id=$3
             ORDER BY updated_at DESC,event_id LIMIT $4",
        ).bind(tenant).bind(binding).bind(source_tenant).bind(i64::from(limit))
         .fetch_all(&mut *tx).await?;
        tx.commit().await?;
        Ok(rows)
    }

    async fn retry_ecosystem_delivery(
        &self,
        destination: &DeliveryDestination,
        event_id: Uuid,
        actor: &str,
    ) -> Result<bool> {
        let mut tx = self.scoped(destination.tenant_id).await?;
        let result = sqlx::query(
            "UPDATE ovf.ecosystem_delivery SET status='pending',attempts=0,next_attempt_at=now(),
               updated_at=now() WHERE tenant_id=$1 AND binding=$2 AND source_tenant_id=$3
               AND destination_digest=$4 AND event_id=$5 AND status='failed'",
        ).bind(destination.tenant_id).bind(&destination.binding).bind(destination.source_tenant_id)
         .bind(&destination.digest).bind(event_id).execute(&mut *tx).await?;
        if result.rows_affected() == 1 {
            sqlx::query(
                "INSERT INTO ovf.platform_record (tenant_id,kind,key,scope,revision,payload,updated_by)
                 VALUES ($1,'security_audit',$2,'ecosystem_delivery_retry',1,$3,$4)",
            ).bind(destination.tenant_id).bind(Uuid::new_v4().to_string())
             .bind(json!({"binding":destination.binding,"event_id":event_id}))
             .bind(actor).execute(&mut *tx).await?;
        }
        tx.commit().await?;
        Ok(result.rows_affected() == 1)
    }

    async fn save_ecosystem_workspace_link(
        &self,
        tenant: Uuid,
        binding: &str,
        source_tenant: Uuid,
        resource_id: Uuid,
        actor: &str,
        input: WorkspaceLinkInput,
    ) -> Result<WorkspaceLink> {
        let mut tx = self.scoped(tenant).await?;
        organizations::lock_tenant(&mut tx, tenant).await?;
        let known: bool = sqlx::query_scalar(
            "SELECT EXISTS(SELECT 1 FROM ovf.tenant_user WHERE tenant_id=$1 AND user_id=$2)",
        ).bind(tenant).bind(actor).fetch_one(&mut *tx).await?;
        if known && !organizations::directory_admin(&mut tx, tenant, actor).await? {
            return Err(EngineError::Denied);
        }
        if let Some(assignee) = input.assignee_user_id.as_deref() {
            let eligible: bool = sqlx::query_scalar(
                "SELECT EXISTS(SELECT 1 FROM ovf.tenant_user u WHERE u.tenant_id=$1 AND u.user_id=$2
                  AND u.status='active' AND u.user_type='system'
                  AND NOT EXISTS(SELECT 1 FROM ovf.identity_membership m
                    WHERE m.tenant_id=u.tenant_id AND m.user_id=u.user_id AND m.status<>'active'))",
            ).bind(tenant).bind(assignee).fetch_one(&mut *tx).await?;
            if !eligible {
                return Err(EngineError::NotFound);
            }
        }

        let link = sqlx::query_as::<_, WorkspaceLink>(
            "INSERT INTO ovf.ecosystem_workspace (tenant_id,binding,source_tenant_id,resource_id,assignee_user_id,updated_by)
             SELECT $1,$2,$3,$4,$5,$6 WHERE $7::bigint IS NULL OR EXISTS(
                 SELECT 1 FROM ovf.ecosystem_workspace WHERE tenant_id=$1 AND binding=$2 AND source_tenant_id=$3 AND resource_id=$4
             ) ON CONFLICT (tenant_id,binding,source_tenant_id,resource_id) DO UPDATE
               SET assignee_user_id=EXCLUDED.assignee_user_id,updated_by=EXCLUDED.updated_by,
                 updated_at=now(),revision=ovf.ecosystem_workspace.revision+1
               WHERE ovf.ecosystem_workspace.revision=$7
             RETURNING binding,resource_id,assignee_user_id,revision",
        ).bind(tenant).bind(binding).bind(source_tenant).bind(resource_id)
         .bind(&input.assignee_user_id).bind(actor).bind(input.expected_revision)
         .fetch_optional(&mut *tx).await?
         .ok_or_else(|| EngineError::Conflict("ecosystem assignment revision changed".into()))?;
        sqlx::query(
            "INSERT INTO ovf.platform_record (tenant_id,kind,key,scope,revision,payload,updated_by)
             VALUES ($1,'security_audit',$2,'ecosystem_workspace',1,$3,$4)",
        ).bind(tenant).bind(Uuid::new_v4().to_string())
         .bind(json!({"binding":binding,"resource_id":resource_id,"assignee_user_id":link.assignee_user_id,"revision":link.revision}))
         .bind(actor).execute(&mut *tx).await?;
        tx.commit().await?;
        Ok(link)
    }

    async fn ecosystem_workspace_inbox(
        &self,
        tenant: Uuid,
        assignee: &str,
        bindings: &[String],
        limit: u32,
    ) -> Result<Vec<WorkspaceEventRow>> {
        let mut tx = self.scoped(tenant).await?;
        let rows = sqlx::query_as::<_, WorkspaceEventRow>(
            "SELECT w.binding, p.payload, p.updated_at AS received_at
             FROM ovf.ecosystem_workspace w
             CROSS JOIN LATERAL (
               SELECT p.payload,p.updated_at FROM ovf.platform_record p
               WHERE p.tenant_id=w.tenant_id AND p.kind='ecosystem_event' AND p.scope=w.binding
                 AND p.payload->>'source_tenant_id'=w.source_tenant_id::text AND p.payload->>'resource_id'=w.resource_id::text
               ORDER BY ((p.payload->>'resource_version')::bigint) DESC LIMIT 1
             ) p
             WHERE w.tenant_id=$1 AND w.assignee_user_id=$2 AND w.binding=ANY($3)
               AND EXISTS(SELECT 1 FROM ovf.tenant_user u WHERE u.tenant_id=w.tenant_id AND u.user_id=w.assignee_user_id AND u.status='active' AND u.user_type='system')
               AND NOT EXISTS(SELECT 1 FROM ovf.identity_membership m WHERE m.tenant_id=w.tenant_id AND m.user_id=w.assignee_user_id AND m.status<>'active')
             ORDER BY p.updated_at DESC,w.binding,w.resource_id LIMIT $4",
        ).bind(tenant).bind(assignee).bind(bindings).bind(i64::from(limit))
         .fetch_all(&mut *tx).await?;
        tx.commit().await?;
        Ok(rows)
    }

    async fn ecosystem_workspace_timeline(
        &self,
        tenant: Uuid,
        binding: &str,
        source_tenant: Uuid,
        assignee: &str,
        resource_id: Uuid,
        limit: u32,
    ) -> Result<Vec<WorkspaceEventRow>> {
        let mut tx = self.scoped(tenant).await?;
        let rows = sqlx::query_as::<_, WorkspaceEventRow>(
            "SELECT w.binding, p.payload, p.updated_at AS received_at
             FROM ovf.ecosystem_workspace w JOIN ovf.platform_record p
               ON p.tenant_id=w.tenant_id AND p.kind='ecosystem_event' AND p.scope=w.binding
               AND p.payload->>'source_tenant_id'=w.source_tenant_id::text AND p.payload->>'resource_id'=w.resource_id::text
             WHERE w.tenant_id=$1 AND w.binding=$2 AND w.source_tenant_id=$3 AND w.assignee_user_id=$4 AND w.resource_id=$5
               AND EXISTS(SELECT 1 FROM ovf.tenant_user u WHERE u.tenant_id=w.tenant_id AND u.user_id=w.assignee_user_id AND u.status='active' AND u.user_type='system')
               AND NOT EXISTS(SELECT 1 FROM ovf.identity_membership m WHERE m.tenant_id=w.tenant_id AND m.user_id=w.assignee_user_id AND m.status<>'active')
             ORDER BY ((p.payload->>'resource_version')::bigint) DESC LIMIT $6",
        ).bind(tenant).bind(binding).bind(source_tenant).bind(assignee).bind(resource_id)
         .bind(i64::from(limit)).fetch_all(&mut *tx).await?;
        tx.commit().await?;
        if rows.is_empty() {
            return Err(EngineError::NotFound);
        }
        Ok(rows)
    }

    async fn enqueue_due_schedules(&self, tenant_id: Uuid, limit: u32) -> Result<usize> {
        let mut tx = self.scoped(tenant_id).await?;
        organizations::lock_tenant(&mut tx, tenant_id).await?;
        let records = sqlx::query_as::<_,crate::platform::PlatformRecord>("SELECT tenant_id,kind,key,scope,revision,payload,updated_by,updated_at FROM ovf.platform_record
            WHERE tenant_id=$1 AND kind='schedule' AND (payload->>'enabled')::boolean=true AND (payload->>'next_run_at')::timestamptz <= now()
            ORDER BY (payload->>'next_run_at')::timestamptz,key LIMIT $2 FOR UPDATE SKIP LOCKED")
            .bind(tenant_id).bind(i64::from(limit)).fetch_all(&mut *tx).await?;
        let now = Utc::now();
        let mut enqueued = 0;
        for rec in &records {
            let mut schedule: crate::platform::JobSchedule =
                serde_json::from_value(rec.payload.clone())
                    .map_err(|e| EngineError::Internal(e.to_string()))?;
            if !crate::platform::allowed_job(&schedule.job_type) || schedule.interval_seconds < 60 {
                return Err(EngineError::BadRequest("invalid persisted schedule".into()));
            }
            if !organizations::directory_admin(&mut tx, tenant_id, &schedule.created_by).await? {
                schedule.enabled = false;
                schedule.revision = rec.revision + 1;
                sqlx::query("UPDATE ovf.platform_record SET payload=$4,revision=revision+1,updated_at=now() WHERE tenant_id=$1 AND kind='schedule' AND key=$2 AND revision=$3")
                    .bind(tenant_id).bind(&rec.key).bind(rec.revision).bind(serde_json::to_value(&schedule).map_err(|e|EngineError::Internal(e.to_string()))?).execute(&mut *tx).await?;
                sqlx::query("INSERT INTO ovf.platform_record(tenant_id,kind,key,scope,revision,payload,updated_by) VALUES($1,'security_audit',$2,'schedule',1,$3,'system:scheduler')")
                    .bind(tenant_id).bind(Uuid::new_v4().to_string()).bind(json!({"action":"schedule.disabled","reason":"creator_authority_unavailable","schedule_id":schedule.id,"created_by":schedule.created_by})).execute(&mut *tx).await?;
                continue;
            }
            let id = Uuid::new_v4();
            enqueued += 1;
            sqlx::query("INSERT INTO ovf.background_job (tenant_id,id,job_type,payload,status,max_attempts,created_by) VALUES ($1,$2,$3,$4,'queued',3,$5)")
                .bind(tenant_id).bind(id).bind(&schedule.job_type).bind(&schedule.payload).bind(&schedule.created_by).execute(&mut *tx).await?;
            schedule.last_job_id = Some(id);
            schedule.next_run_at =
                now + chrono::Duration::seconds(i64::from(schedule.interval_seconds));
            schedule.revision = rec.revision + 1;
            sqlx::query("UPDATE ovf.platform_record SET payload=$4,revision=revision+1,updated_at=now() WHERE tenant_id=$1 AND kind='schedule' AND key=$2 AND revision=$3")
                .bind(tenant_id).bind(&rec.key).bind(rec.revision).bind(serde_json::to_value(schedule).map_err(|e|EngineError::Internal(e.to_string()))?).execute(&mut *tx).await?;
        }
        tx.commit().await?;
        Ok(enqueued)
    }

    async fn list_jobs(&self, tenant_id: Uuid, limit: u32) -> Result<Vec<BackgroundJobRecord>> {
        let mut tx = self.scoped(tenant_id).await?;
        let rows: Vec<PgJobRow> = sqlx::query_as(
            "SELECT tenant_id, id, job_type, payload, status, attempt_count, max_attempts, lease_token, lease_until, next_attempt_at, last_error, result, created_by, created_at, started_at, completed_at
             FROM ovf.background_job
             WHERE tenant_id=$1
             ORDER BY created_at DESC, id DESC
             LIMIT $2",
        )
        .bind(tenant_id)
        .bind(i64::from(limit))
        .fetch_all(&mut *tx)
        .await?;
        tx.commit().await?;
        Ok(rows.into_iter().map(BackgroundJobRecord::from).collect())
    }

    async fn enqueue_job(
        &self,
        tenant_id: Uuid,
        input: EnqueueJobInput,
        actor_id: &str,
    ) -> Result<BackgroundJobRecord> {
        let mut tx = self.scoped(tenant_id).await?;
        let id = Uuid::new_v4();
        let row: PgJobRow = sqlx::query_as(
            "INSERT INTO ovf.background_job
                (tenant_id, id, job_type, payload, status, attempt_count, max_attempts, created_by)
             VALUES ($1, $2, $3, $4, 'queued', 0, $5, $6)
             RETURNING tenant_id, id, job_type, payload, status, attempt_count, max_attempts, lease_token, lease_until, next_attempt_at, last_error, result, created_by, created_at, started_at, completed_at",
        )
        .bind(tenant_id)
        .bind(id)
        .bind(&input.job_type)
        .bind(&input.payload)
        .bind(input.max_attempts.clamp(1, 20))
        .bind(actor_id)
        .fetch_one(&mut *tx)
        .await?;
        tx.commit().await?;
        Ok(BackgroundJobRecord::from(row))
    }

    async fn claim_queued_jobs(
        &self,
        tenant_id: Uuid,
        limit: u32,
    ) -> Result<Vec<BackgroundJobRecord>> {
        let mut tx = self.scoped(tenant_id).await?;
        sqlx::query("UPDATE ovf.background_job SET status=CASE WHEN attempt_count>=max_attempts THEN 'failed' ELSE 'queued' END,
            completed_at=CASE WHEN attempt_count>=max_attempts THEN now() ELSE NULL END,
            last_error='worker lease expired',lease_token=NULL,lease_until=NULL,next_attempt_at=now()
            WHERE tenant_id=$1 AND status='running' AND (lease_until IS NULL OR lease_until<=now())")
            .bind(tenant_id).execute(&mut *tx).await?;
        let rows=sqlx::query_as::<_,PgJobRow>("WITH claimed AS (
            SELECT tenant_id,id FROM ovf.background_job WHERE tenant_id=$1 AND status='queued' AND next_attempt_at<=now() AND attempt_count<max_attempts
            ORDER BY next_attempt_at,created_at,id LIMIT $2 FOR UPDATE SKIP LOCKED)
            UPDATE ovf.background_job j SET status='running',attempt_count=j.attempt_count+1,started_at=now(),lease_token=$3,lease_until=now()+interval '300 seconds'
            FROM claimed c WHERE j.tenant_id=c.tenant_id AND j.id=c.id RETURNING j.*")
            .bind(tenant_id).bind(i64::from(limit)).bind(Uuid::new_v4()).fetch_all(&mut *tx).await?;
        tx.commit().await?;
        Ok(rows.into_iter().map(BackgroundJobRecord::from).collect())
    }

    async fn finish_job(
        &self,
        tenant_id: Uuid,
        job_id: Uuid,
        lease_token: Uuid,
        result: Option<Value>,
        error: Option<&str>,
    ) -> Result<()> {
        let mut tx = self.scoped(tenant_id).await?;
        let changed=sqlx::query("UPDATE ovf.background_job SET
            status=CASE WHEN $5::text IS NULL THEN 'completed' WHEN attempt_count>=max_attempts THEN 'failed' ELSE 'queued' END,
            result=$4,last_error=$5,completed_at=CASE WHEN $5::text IS NULL OR attempt_count>=max_attempts THEN now() ELSE NULL END,
            next_attempt_at=now()+make_interval(secs=>LEAST(300,5*power(2,LEAST(attempt_count,6)))::double precision),
            lease_token=NULL,lease_until=NULL
            WHERE tenant_id=$1 AND id=$2 AND status='running' AND lease_token=$3 AND lease_until>now()")
            .bind(tenant_id).bind(job_id).bind(lease_token).bind(result).bind(error).execute(&mut *tx).await?;
        if changed.rows_affected() != 1 {
            return Err(EngineError::Conflict("job lease is stale".into()));
        }
        tx.commit().await?;
        Ok(())
    }

    async fn directory_entry(
        &self,
        tenant: Uuid,
        user: &str,
    ) -> Result<(Option<crate::organizations::OrganizationMembership>, Option<TenantUserRecord>)> {
        // Independent subqueries preserve a managed binding even if its directory row
        // disappeared. Both decisions see exactly the same tenant-scoped snapshot.
        use sqlx::types::Json;
        let mut tx = self.directory().scoped(tenant).await?;
        let (membership, entry) = sqlx::query_as::<_, (
            Option<Json<crate::organizations::OrganizationMembership>>,
            Option<Json<TenantUserRecord>>,
        )>(
            "SELECT (SELECT to_jsonb(m) FROM ovf.identity_membership m
                     WHERE m.tenant_id=$1 AND m.user_id=$2),
                    (SELECT to_jsonb(u) FROM ovf.tenant_user u
                     WHERE u.tenant_id=$1 AND u.user_id=$2)",
        )
        .bind(tenant)
        .bind(user)
        .fetch_one(&mut *tx)
        .await?;
        tx.commit().await?;
        Ok((membership.map(|m| m.0), entry.map(|u| u.0)))
    }

    async fn read_tenant_user(
        &self,
        tenant_id: Uuid,
        user_id: &str,
    ) -> Result<Option<TenantUserRecord>> {
        let mut tx = self.directory().scoped(tenant_id).await?;
        let row=sqlx::query_as::<_,PgTenantUserRow>(&format!("{DIRECTORY_USER_SQL} AND u.user_id=$2"))
            .bind(tenant_id).bind(user_id).fetch_optional(&mut *tx).await?;
        tx.commit().await?;
        Ok(row.map(TenantUserRecord::from))
    }

    async fn active_display_names(
        &self, tenant_id: Uuid, ids: &[String],
    ) -> Result<std::collections::BTreeMap<String, String>> {
        let mut tx = self.directory().scoped(tenant_id).await?;
        let rows = sqlx::query_as::<_, (String, String)>(
            "SELECT u.user_id,COALESCE(n.display_name,u.display_name)
               FROM ovf.tenant_user u
               LEFT JOIN ovf.identity_membership m ON m.tenant_id=u.tenant_id AND m.user_id=u.user_id
               LEFT JOIN ovf.account_name n ON n.identity_key=m.identity_key
              WHERE u.tenant_id=$1 AND u.user_id=ANY($2) AND u.status='active'
                AND (m.identity_key IS NULL OR m.status='active')"
        ).bind(tenant_id).bind(ids).fetch_all(&mut *tx).await?;
        tx.commit().await?;
        Ok(rows.into_iter().collect())
    }

    async fn list_tenant_users(&self, tenant_id: Uuid) -> Result<Vec<TenantUserRecord>> {
        let mut tx = self.directory().scoped(tenant_id).await?;
        let rows: Vec<PgTenantUserRow> = sqlx::query_as(
            &format!("{DIRECTORY_USER_SQL} ORDER BY u.user_id ASC"),
        )
        .bind(tenant_id)
        .fetch_all(&mut *tx)
        .await?;
        tx.commit().await?;
        Ok(rows.into_iter().map(TenantUserRecord::from).collect())
    }

    async fn upsert_tenant_user(
        &self,
        tenant_id: Uuid,
        input: UpsertTenantUserInput,
        actor_id: &str,
    ) -> Result<TenantUserRecord> {
        let mut tx = self.scoped(tenant_id).await?;
        organizations::lock_tenant(&mut tx, tenant_id).await?;
        let managed:bool=sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM ovf.identity_membership WHERE tenant_id=$1 AND user_id=$2) OR EXISTS(SELECT 1 FROM ovf.tenant_user WHERE tenant_id=$1 AND user_id=$2)")
            .bind(tenant_id).bind(actor_id).fetch_one(&mut *tx).await?;
        if managed && !organizations::directory_admin(&mut tx, tenant_id, actor_id).await? {
            return Err(EngineError::Denied);
        }
        if input.status == "active" {
            sqlx::query("UPDATE ovf.identity_membership SET status='active',updated_at=now() WHERE tenant_id=$1 AND user_id=$2")
                .bind(tenant_id).bind(&input.user_id).execute(&mut *tx).await?;
        }
        sqlx::query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))")
            .bind(format!("ovf.directory:{tenant_id}:{}", input.user_id))
            .execute(&mut *tx)
            .await?;
        let before: Option<Value> = sqlx::query_scalar(
            "SELECT to_jsonb(u) FROM ovf.tenant_user u WHERE tenant_id=$1 AND user_id=$2",
        )
        .bind(tenant_id)
        .bind(&input.user_id)
        .fetch_optional(&mut *tx)
        .await?;
        let row: PgTenantUserRow = sqlx::query_as(
            "INSERT INTO ovf.tenant_user
                (tenant_id, user_id, display_name, email, roles, status, user_type, updated_by, updated_at)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, now())
             ON CONFLICT (tenant_id, user_id)
             DO UPDATE SET
                display_name = EXCLUDED.display_name,
                email = EXCLUDED.email,
                roles = EXCLUDED.roles,
                status = EXCLUDED.status,
                user_type = EXCLUDED.user_type,
                updated_by = EXCLUDED.updated_by,
                updated_at = now()
             RETURNING tenant_id, user_id, display_name, email, roles, status, user_type, updated_by, updated_at",
        )
        .bind(tenant_id)
        .bind(&input.user_id)
        .bind(&input.display_name)
        .bind(&input.email)
        .bind(&input.roles)
        .bind(&input.status)
        .bind(&input.user_type)
        .bind(actor_id)
        .fetch_one(&mut *tx)
        .await?;
        let record = TenantUserRecord::from(row);
        sqlx::query("INSERT INTO ovf.platform_record (tenant_id,kind,key,scope,revision,payload,updated_by) VALUES ($1,'security_audit',$2,'tenant_user',1,$3,$4)")
            .bind(tenant_id).bind(Uuid::new_v4().to_string()).bind(json!({"key":record.user_id,"before":before,"after":record})).bind(actor_id).execute(&mut *tx).await?;
        tx.commit().await?;
        Ok(record)
    }

    async fn delete_tenant_user(&self, tenant_id: Uuid, user_id: &str) -> Result<()> {
        let mut tx = self.scoped(tenant_id).await?;
        organizations::lock_tenant(&mut tx, tenant_id).await?;
        let res = sqlx::query("DELETE FROM ovf.tenant_user WHERE tenant_id=$1 AND user_id=$2")
            .bind(tenant_id)
            .bind(user_id)
            .execute(&mut *tx)
            .await?;
        tx.commit().await?;
        if res.rows_affected() == 0 {
            return Err(EngineError::NotFound);
        }
        Ok(())
    }

    async fn list_installed_apps(&self, tenant_id: Uuid) -> Result<Vec<InstalledAppRecord>> {
        let mut tx = self.scoped(tenant_id).await?;
        let rows: Vec<PgInstalledAppRow> = sqlx::query_as(
            "SELECT tenant_id, app_id, installed_version, enabled, settings, installed_by, installed_at, upgraded_at
             FROM ovf.installed_app
             WHERE tenant_id=$1
             ORDER BY app_id ASC",
        )
        .bind(tenant_id)
        .fetch_all(&mut *tx)
        .await?;
        tx.commit().await?;
        Ok(rows.into_iter().map(InstalledAppRecord::from).collect())
    }

    async fn commit_rollout(&self, change: super::VerifiedRollout) -> Result<InstalledAppRecord> {
        let tenant = change.tenant;
        let mut tx = self.scoped(tenant).await?;
        // Stable order across overlapping graphs. The same advisory lock as the
        // normal installer also covers a dependency without a tenant override.
        for app in change.expected.keys() {
            sqlx::query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))")
                .bind(format!("marketplace-install:{tenant}:{app}")).execute(&mut *tx).await?;
            let row: Option<PgInstalledAppRow> = sqlx::query_as(
                "SELECT tenant_id, app_id, installed_version, enabled, settings, installed_by,
                        installed_at, upgraded_at FROM ovf.installed_app
                 WHERE tenant_id=$1 AND app_id=$2 FOR UPDATE",
            ).bind(tenant).bind(app).fetch_optional(&mut *tx).await?;
            change.validate(app, row.map(InstalledAppRecord::from).as_ref())?;
            Self::check_marketplace_pin(&mut tx, tenant, app, change.pins.get(app), true).await?;
        }
        let row: PgInstalledAppRow = sqlx::query_as(
            "UPDATE ovf.installed_app SET installed_version=$3, settings=$4, installed_by=$5,
                    upgraded_at=clock_timestamp()
             WHERE tenant_id=$1 AND app_id=$2
             RETURNING tenant_id, app_id, installed_version, enabled, settings, installed_by,
                       installed_at, upgraded_at",
        ).bind(tenant).bind(change.app_id).bind(change.version).bind(change.settings)
            .bind(&change.actor).fetch_one(&mut *tx).await?;
        sqlx::query(
            "INSERT INTO ovf.platform_record (tenant_id,kind,key,scope,revision,payload,updated_by)
             VALUES ($1,'security_audit',$2,'marketplace_rollout',1,$3,$4)",
        ).bind(tenant).bind(Uuid::new_v4().to_string()).bind(change.audit)
            .bind(change.actor).execute(&mut *tx).await?;
        tx.commit().await?;
        Ok(row.into())
    }

    async fn upsert_installed_app(
        &self,
        tenant_id: Uuid,
        app_id: &str,
        version: &str,
        enabled: bool,
        settings: Value,
        actor_id: &str,
    ) -> Result<InstalledAppRecord> {
        let mut tx = self.scoped(tenant_id).await?;
        sqlx::query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))")
            .bind(format!("marketplace-install:{tenant_id}:{app_id}")).execute(&mut *tx).await?;
        let current: Option<(String, Value)> = sqlx::query_as(
            "SELECT installed_version, settings FROM ovf.installed_app WHERE tenant_id=$1 AND app_id=$2 FOR UPDATE",
        ).bind(tenant_id).bind(app_id).fetch_optional(&mut *tx).await?;
        if let Some((current_version, current_settings)) = current {
            check_marketplace_install_update(&current_version, &current_settings, version, &settings)?;
        }
        let row: PgInstalledAppRow = sqlx::query_as(
            "INSERT INTO ovf.installed_app
                (tenant_id, app_id, installed_version, enabled, settings, installed_by, installed_at, upgraded_at)
             VALUES ($1, $2, $3, $4, $5, $6, now(), now())
             ON CONFLICT (tenant_id, app_id)
             DO UPDATE SET
                installed_version = EXCLUDED.installed_version,
                enabled = EXCLUDED.enabled,
                settings = EXCLUDED.settings,
                installed_by = EXCLUDED.installed_by,
                upgraded_at = now()
             RETURNING tenant_id, app_id, installed_version, enabled, settings, installed_by, installed_at, upgraded_at",
        )
        .bind(tenant_id)
        .bind(app_id)
        .bind(version)
        .bind(enabled)
        .bind(&settings)
        .bind(actor_id)
        .fetch_one(&mut *tx)
        .await?;
        tx.commit().await?;
        Ok(InstalledAppRecord::from(row))
    }

    async fn delete_installed_app(&self, tenant_id: Uuid, app_id: &str) -> Result<()> {
        let mut tx = self.scoped(tenant_id).await?;
        let res = sqlx::query("DELETE FROM ovf.installed_app WHERE tenant_id=$1 AND app_id=$2")
            .bind(tenant_id)
            .bind(app_id)
            .execute(&mut *tx)
            .await?;
        tx.commit().await?;
        if res.rows_affected() == 0 {
            return Err(EngineError::NotFound);
        }
        Ok(())
    }

    async fn list_backup_snapshots(
        &self,
        tenant_id: Uuid,
        limit: u32,
    ) -> Result<Vec<BackupSnapshotSummary>> {
        let mut tx = self.scoped(tenant_id).await?;
        let rows: Vec<PgBackupSummaryRow> = sqlx::query_as(
            "SELECT tenant_id, id, label, status, checksum_sha256, document_count, custom_doctype_count, created_by, created_at
             FROM ovf.backup_snapshot
             WHERE tenant_id=$1
             ORDER BY created_at DESC, id DESC
             LIMIT $2",
        )
        .bind(tenant_id)
        .bind(i64::from(limit))
        .fetch_all(&mut *tx)
        .await?;
        tx.commit().await?;
        Ok(rows.into_iter().map(BackupSnapshotSummary::from).collect())
    }

    async fn create_backup_snapshot(
        &self,
        params: CreateBackupSnapshotParams,
    ) -> Result<BackupSnapshotSummary> {
        let mut tx = self.scoped(params.tenant_id).await?;
        let id = Uuid::new_v4();
        let row: PgBackupSummaryRow = sqlx::query_as(
            "INSERT INTO ovf.backup_snapshot
                (tenant_id, id, label, status, checksum_sha256, document_count, custom_doctype_count, payload, created_by)
             VALUES ($1, $2, $3, 'completed', $4, $5, $6, $7, $8)
             RETURNING tenant_id, id, label, status, checksum_sha256, document_count, custom_doctype_count, created_by, created_at",
        )
        .bind(params.tenant_id)
        .bind(id)
        .bind(&params.label)
        .bind(&params.checksum_sha256)
        .bind(params.document_count)
        .bind(params.custom_doctype_count)
        .bind(&params.payload)
        .bind(&params.actor_id)
        .fetch_one(&mut *tx)
        .await?;
        tx.commit().await?;
        Ok(BackupSnapshotSummary::from(row))
    }

    async fn read_backup_snapshot(
        &self,
        tenant_id: Uuid,
        id: Uuid,
    ) -> Result<BackupSnapshotRecord> {
        let mut tx = self.scoped(tenant_id).await?;
        let row: Option<PgBackupFullRow> = sqlx::query_as(
            "SELECT tenant_id, id, label, status, checksum_sha256, document_count, custom_doctype_count, payload, created_by, created_at
             FROM ovf.backup_snapshot
             WHERE tenant_id=$1 AND id=$2",
        )
        .bind(tenant_id)
        .bind(id)
        .fetch_optional(&mut *tx)
        .await?;
        tx.commit().await?;
        row.map(BackupSnapshotRecord::from)
            .ok_or(EngineError::NotFound)
    }

    async fn mark_backup_snapshot_status(
        &self,
        tenant_id: Uuid,
        id: Uuid,
        status: &str,
    ) -> Result<()> {
        let mut tx = self.scoped(tenant_id).await?;
        let res =
            sqlx::query("UPDATE ovf.backup_snapshot SET status=$3 WHERE tenant_id=$1 AND id=$2")
                .bind(tenant_id)
                .bind(id)
                .bind(status)
                .execute(&mut *tx)
                .await?;
        tx.commit().await?;
        if res.rows_affected() == 0 {
            return Err(EngineError::NotFound);
        }
        Ok(())
    }

    async fn delete_backup_snapshot(&self, tenant_id: Uuid, id: Uuid) -> Result<()> {
        let mut tx = self.scoped(tenant_id).await?;
        let res = sqlx::query("DELETE FROM ovf.backup_snapshot WHERE tenant_id=$1 AND id=$2")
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

    async fn count_tenant_documents(&self, tenant_id: Uuid) -> Result<i32> {
        let mut tx = self.scoped(tenant_id).await?;
        let count: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM ovf.document WHERE tenant_id=$1")
            .bind(tenant_id)
            .fetch_one(&mut *tx)
            .await?;
        tx.commit().await?;
        Ok(i32::try_from(count).unwrap_or(i32::MAX))
    }
}

#[derive(sqlx::FromRow)]
struct PgSavedReportRow {
    tenant_id: Uuid,
    id: Uuid,
    name: String,
    label: String,
    app: String,
    doctype: String,
    columns: Vec<String>,
    group_by: Option<String>,
    aggregate_field: Option<String>,
    aggregate_op: Option<String>,
    status_filter: Option<String>,
    chart_type: String,
    created_by: String,
    updated_at: DateTime<Utc>,
    query_options: Value,
}

impl From<PgSavedReportRow> for SavedReport {
    fn from(r: PgSavedReportRow) -> Self {
        Self {
            tenant_id: r.tenant_id,
            id: r.id,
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
            query_options: r.query_options,
            created_by: r.created_by,
            updated_at: r.updated_at,
        }
    }
}

#[derive(sqlx::FromRow)]
struct PgNotificationRow {
    tenant_id: Uuid,
    id: Uuid,
    recipient_user_id: String,
    title: String,
    body: String,
    severity: String,
    app: Option<String>,
    doctype: Option<String>,
    document_id: Option<Uuid>,
    is_read: bool,
    created_at: DateTime<Utc>,
}

impl From<PgNotificationRow> for NotificationRecord {
    fn from(r: PgNotificationRow) -> Self {
        Self {
            tenant_id: r.tenant_id,
            id: r.id,
            recipient_user_id: r.recipient_user_id,
            title: r.title,
            body: r.body,
            severity: r.severity,
            app: r.app,
            doctype: r.doctype,
            document_id: r.document_id,
            is_read: r.is_read,
            created_at: r.created_at,
        }
    }
}

#[derive(sqlx::FromRow)]
struct PgJobRow {
    tenant_id: Uuid,
    id: Uuid,
    job_type: String,
    payload: Value,
    status: String,
    attempt_count: i32,
    max_attempts: i32,
    lease_token: Option<Uuid>,
    lease_until: Option<DateTime<Utc>>,
    next_attempt_at: DateTime<Utc>,
    last_error: Option<String>,
    result: Option<Value>,
    created_by: String,
    created_at: DateTime<Utc>,
    started_at: Option<DateTime<Utc>>,
    completed_at: Option<DateTime<Utc>>,
}

impl From<PgJobRow> for BackgroundJobRecord {
    fn from(r: PgJobRow) -> Self {
        Self {
            tenant_id: r.tenant_id,
            id: r.id,
            job_type: r.job_type,
            payload: r.payload,
            status: r.status,
            attempt_count: r.attempt_count,
            max_attempts: r.max_attempts,
            lease_token: r.lease_token,
            lease_until: r.lease_until,
            next_attempt_at: r.next_attempt_at,
            last_error: r.last_error,
            result: r.result,
            created_by: r.created_by,
            created_at: r.created_at,
            started_at: r.started_at,
            completed_at: r.completed_at,
        }
    }
}

const DIRECTORY_USER_SQL: &str =
    "SELECT u.tenant_id,u.user_id,COALESCE(n.display_name,u.display_name) AS display_name,
            u.email,u.roles,u.status,u.user_type,u.updated_by,u.updated_at
       FROM ovf.tenant_user u
       LEFT JOIN ovf.identity_membership m ON m.tenant_id=u.tenant_id AND m.user_id=u.user_id
            AND m.status='active' AND u.status='active'
       LEFT JOIN ovf.account_name n ON n.identity_key=m.identity_key
      WHERE u.tenant_id=$1";

#[derive(sqlx::FromRow)]
struct PgTenantUserRow {
    tenant_id: Uuid,
    user_id: String,
    display_name: String,
    email: Option<String>,
    roles: Vec<String>,
    status: String,
    user_type: String,
    updated_by: String,
    updated_at: DateTime<Utc>,
}

impl From<PgTenantUserRow> for TenantUserRecord {
    fn from(r: PgTenantUserRow) -> Self {
        Self {
            tenant_id: r.tenant_id,
            user_id: r.user_id,
            display_name: r.display_name,
            email: r.email,
            roles: r.roles,
            status: r.status,
            user_type: r.user_type,
            updated_by: r.updated_by,
            updated_at: r.updated_at,
        }
    }
}

#[derive(sqlx::FromRow)]
struct PgInstalledAppRow {
    tenant_id: Uuid,
    app_id: String,
    installed_version: String,
    enabled: bool,
    settings: Value,
    installed_by: String,
    installed_at: DateTime<Utc>,
    upgraded_at: DateTime<Utc>,
}

impl From<PgInstalledAppRow> for InstalledAppRecord {
    fn from(r: PgInstalledAppRow) -> Self {
        Self {
            tenant_id: r.tenant_id,
            app_id: r.app_id,
            installed_version: r.installed_version,
            enabled: r.enabled,
            settings: r.settings,
            installed_by: r.installed_by,
            installed_at: r.installed_at,
            upgraded_at: r.upgraded_at,
        }
    }
}

#[derive(sqlx::FromRow)]
struct PgBackupSummaryRow {
    tenant_id: Uuid,
    id: Uuid,
    label: String,
    status: String,
    checksum_sha256: String,
    document_count: i32,
    custom_doctype_count: i32,
    created_by: String,
    created_at: DateTime<Utc>,
}

impl From<PgBackupSummaryRow> for BackupSnapshotSummary {
    fn from(r: PgBackupSummaryRow) -> Self {
        Self {
            tenant_id: r.tenant_id,
            id: r.id,
            label: r.label,
            status: r.status,
            checksum_sha256: r.checksum_sha256,
            document_count: r.document_count,
            custom_doctype_count: r.custom_doctype_count,
            created_by: r.created_by,
            created_at: r.created_at,
        }
    }
}

#[derive(sqlx::FromRow)]
struct PgBackupFullRow {
    tenant_id: Uuid,
    id: Uuid,
    label: String,
    status: String,
    checksum_sha256: String,
    document_count: i32,
    custom_doctype_count: i32,
    payload: Value,
    created_by: String,
    created_at: DateTime<Utc>,
}

impl From<PgBackupFullRow> for BackupSnapshotRecord {
    fn from(r: PgBackupFullRow) -> Self {
        Self {
            summary: BackupSnapshotSummary {
                tenant_id: r.tenant_id,
                id: r.id,
                label: r.label,
                status: r.status,
                checksum_sha256: r.checksum_sha256,
                document_count: r.document_count,
                custom_doctype_count: r.custom_doctype_count,
                created_by: r.created_by,
                created_at: r.created_at,
            },
            payload: r.payload,
        }
    }
}
