use super::*;
use crate::query::{FieldKind, FilterOp, PreparedDocumentQuery, QueryField, SortDirection};
use sqlx::QueryBuilder;

pub(super) fn field_expr(builder: &mut QueryBuilder<'_, Postgres>, field: &QueryField) {
    if field.kind == FieldKind::Timestamp && !field.system {
        builder.push("to_char((");
    } else if field.kind == FieldKind::Time {
        builder.push("((");
    } else {
        builder.push("(");
    }
    if field.system {
        builder.push(match field.name.as_str() {
            "id" => "id::text",
            "doc_no" => "doc_no",
            "status" => "status",
            "workflow_state" => "workflow_state",
            "created_by" => "created_by",
            "updated_by" => "updated_by",
            "version" => "version",
            "created_at" => {
                "to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS.US\"Z\"')"
            }
            "updated_at" => {
                "to_char(updated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS.US\"Z\"')"
            }
            "submitted_at" => {
                "to_char(submitted_at AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS.US\"Z\"')"
            }
            "cancelled_at" => {
                "to_char(cancelled_at AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS.US\"Z\"')"
            }
            _ => unreachable!("prepared system field"),
        });
    } else {
        // Missing keys use metadata defaults. Explicit JSON null remains null.
        builder
            .push("CASE WHEN data ? ")
            .push_bind(field.data_key.clone())
            .push(" THEN data ->> ")
            .push_bind(field.data_key.clone())
            .push(" ELSE ")
            .push_bind(field.default.as_ref().and_then(crate::query::scalar_text))
            .push("::text END");
    }
    if field.kind == FieldKind::Timestamp && !field.system {
        builder.push(")::timestamptz AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS.US\"Z\"')");
    } else if field.kind == FieldKind::Time {
        builder.push(")::time)::text");
    } else {
        builder.push(")");
    }
    match field.kind {
        FieldKind::Number => {
            builder.push("::numeric");
        }
        FieldKind::Boolean => {
            builder.push("::boolean");
        }
        _ => {}
    }
}

fn bound_value(builder: &mut QueryBuilder<'_, Postgres>, field: &QueryField, value: &str) {
    builder.push_bind(value.to_owned());
    match field.kind {
        FieldKind::Number => {
            builder.push("::numeric");
        }
        FieldKind::Boolean => {
            builder.push("::boolean");
        }
        _ => {
            builder.push("::text");
        }
    }
}

pub(super) fn predicates(
    builder: &mut QueryBuilder<'_, Postgres>,
    tenant_id: Uuid,
    app: &str,
    doctype: &str,
    query: &PreparedDocumentQuery,
) {
    builder
        .push(" WHERE tenant_id = ")
        .push_bind(tenant_id)
        .push(" AND app = ")
        .push_bind(app.to_owned())
        .push(" AND doctype = ")
        .push_bind(doctype.to_owned());
    if let Some(status) = query.status {
        builder
            .push(" AND status = ")
            .push_bind(state_to_str(status));
    }
    if query.deny_all {
        builder.push(" AND FALSE");
    }
    if let Some(owner) = &query.owner_user_id {
        builder.push(" AND (created_by = ").push_bind(owner.clone());
        if !query.shared_read_document_ids.is_empty() {
            builder
                .push(" OR id = ANY(")
                .push_bind(
                    query
                        .shared_read_document_ids
                        .iter()
                        .copied()
                        .collect::<Vec<_>>(),
                )
                .push("::uuid[])");
        }
        builder.push(")");
    }
    // PostgreSQL 17+ UTF8: a database initialized with LC_CTYPE=C only
    // lowercases ASCII. Apply Unicode casing to both operands explicitly.
    if let Some(q) = &query.q {
        builder.push(" AND (");
        if query.search_fields.is_empty() {
            builder.push("FALSE");
        }
        for (index, field) in query.search_fields.iter().enumerate() {
            if index > 0 {
                builder.push(" OR ");
            }
            builder.push("strpos(lower(COALESCE(");
            field_expr(builder, field);
            builder
                .push(", '') COLLATE pg_catalog.pg_c_utf8), lower(")
                .push_bind(q.clone())
                .push("::text COLLATE pg_catalog.pg_c_utf8)) > 0");
        }
        builder.push(")");
    }
    for filter in &query.filters {
        builder.push(" AND ");
        match filter.op {
            FilterOp::Contains => {
                builder.push("strpos(lower(");
                field_expr(builder, &filter.field);
                builder
                    .push(" COLLATE pg_catalog.pg_c_utf8), lower(")
                    .push_bind(filter.values[0].clone())
                    .push("::text COLLATE pg_catalog.pg_c_utf8)) > 0");
            }
            FilterOp::StartsWith => {
                builder.push("starts_with(lower(");
                field_expr(builder, &filter.field);
                builder
                    .push(" COLLATE pg_catalog.pg_c_utf8), lower(")
                    .push_bind(filter.values[0].clone())
                    .push("::text COLLATE pg_catalog.pg_c_utf8))");
            }
            FilterOp::IsNull | FilterOp::IsNotNull => {
                field_expr(builder, &filter.field);
                builder.push(if filter.op == FilterOp::IsNull {
                    " IS NULL"
                } else {
                    " IS NOT NULL"
                });
            }
            FilterOp::In => {
                field_expr(builder, &filter.field);
                builder.push(" IN (");
                for (i, value) in filter.values.iter().enumerate() {
                    if i > 0 {
                        builder.push(", ");
                    }
                    bound_value(builder, &filter.field, value);
                }
                builder.push(")");
            }
            op => {
                field_expr(builder, &filter.field);
                if matches!(
                    filter.field.kind,
                    FieldKind::Text | FieldKind::Timestamp | FieldKind::Time
                ) {
                    builder.push(" COLLATE \"C\"");
                }
                builder.push(match op {
                    FilterOp::Eq => " = ",
                    FilterOp::Ne => " <> ",
                    FilterOp::Gt => " > ",
                    FilterOp::Gte => " >= ",
                    FilterOp::Lt => " < ",
                    FilterOp::Lte => " <= ",
                    _ => unreachable!("handled filter operator"),
                });
                bound_value(builder, &filter.field, &filter.values[0]);
            }
        }
    }
}

impl PgDocumentStore {
    pub(super) async fn query_records(
        &self,
        tenant_id: Uuid,
        app: &str,
        doctype: &str,
        query: PreparedDocumentQuery,
        all: bool,
    ) -> Result<ListResult> {
        // Count and page see one snapshot, including owner predicates; reports request all rows
        // in a single SELECT so a concurrent insert cannot create offset skips or duplicates.
        let mut tx = self.pool.begin().await?;
        sqlx::query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY")
            .execute(&mut *tx)
            .await?;
        sqlx::query("SELECT set_config('app.tenant_id', $1, true)")
            .bind(tenant_id.to_string())
            .execute(&mut *tx)
            .await?;
        let mut count = QueryBuilder::new(if all {
            "SELECT count(*), COALESCE(sum(octet_length(data::text) + 1024), 0)::bigint FROM ovf.live_document"
        } else {
            "SELECT count(*), 0::bigint FROM ovf.live_document"
        });
        predicates(&mut count, tenant_id, app, doctype, &query);
        let (total, bytes): (i64, i64) = count.build_query_as().fetch_one(&mut *tx).await?;
        if all
            && (total as u64 > crate::query::MAX_REPORT_RECORDS
                || bytes as usize > crate::query::MAX_REPORT_BYTES)
        {
            return Err(EngineError::BadRequest("report exceeds 100000 records or 32 MiB; narrow the filters (no partial aggregate was returned)".into()));
        }
        let mut select = QueryBuilder::new(format!("SELECT {DOC_COLS} FROM ovf.live_document"));
        predicates(&mut select, tenant_id, app, doctype, &query);
        select.push(" ORDER BY ");
        // Compare native instants. Formatting every candidate as UTC text before
        // sorting prevents PostgreSQL from using timestamp indexes.
        let instant = if query.sort.system {
            match query.sort.name.as_str() {
                "updated_at" => Some("updated_at"),
                "created_at" => Some("created_at"),
                "submitted_at" => Some("submitted_at"),
                "cancelled_at" => Some("cancelled_at"),
                _ => None,
            }
        } else {
            None
        };
        if let Some(column) = instant {
            select.push(column);
        } else {
            field_expr(&mut select, &query.sort);
            if matches!(query.sort.kind, FieldKind::Text | FieldKind::Timestamp | FieldKind::Time) {
                select.push(" COLLATE \"C\"");
            }
        }
        select.push(if query.direction == SortDirection::Asc {
            " ASC NULLS LAST"
        } else {
            " DESC NULLS LAST"
        });
        select.push(", id ASC");
        if !all {
            select
                .push(" LIMIT ")
                .push_bind(i64::from(query.limit))
                .push(" OFFSET ")
                .push_bind(i64::from(query.offset));
        }
        let rows = select
            .build_query_as::<PgDocumentRow>()
            .fetch_all(&mut *tx)
            .await?;
        let items = rows
            .into_iter()
            .map(DocumentRecord::try_from)
            .collect::<Result<Vec<_>>>()?;
        tx.commit().await?;
        Ok(ListResult {
            items,
            total: total as u64,
            limit: query.limit,
            offset: if all { 0 } else { query.offset },
        })
    }
}
