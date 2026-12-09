//! Dynamic Report & Dashboard Builder service (SPEC 009).
//! Executes permission-aware, exact-decimal aggregations and RFC-4180 CSV exports over any
//! standalone DocType (built-in or tenant custom).
use super::permissions::{hidden_fields_for_actor, mask_record_fields};
use super::schema::apply_schema_defaults;
use super::DocumentService;
use crate::auth::Principal;
use crate::authz::Action;
use crate::error::{EngineError, Result};
use crate::model::{
    DocumentRecord, ListQuery, ReportChartPoint, ReportQuery, ReportResult, SavedReport,
    UpsertSavedReportInput,
};
use chrono::Utc;
use ovf_core::{DocType, DocumentState};
use rust_decimal::Decimal;
use serde_json::{Map, Value};
use std::collections::{BTreeMap, BTreeSet};
use std::str::FromStr;
use uuid::Uuid;

fn state_label(s: DocumentState) -> &'static str {
    match s {
        DocumentState::Draft => "draft",
        DocumentState::Submitted => "submitted",
        DocumentState::Cancelled => "cancelled",
    }
}

fn read_record_field(rec: &DocumentRecord, col: &str) -> Value {
    match col {
        "id" => Value::String(rec.id.to_string()),
        "doc_no" => rec
            .doc_no
            .clone()
            .map(Value::String)
            .unwrap_or(Value::Null),
        "status" => Value::String(state_label(rec.status).into()),
        "workflow_state" => rec
            .workflow_state
            .clone()
            .map(Value::String)
            .unwrap_or(Value::Null),
        "created_by" => Value::String(rec.created_by.clone()),
        "updated_by" => Value::String(rec.updated_by.clone()),
        "created_at" => Value::String(rec.created_at.to_rfc3339()),
        "updated_at" => Value::String(rec.updated_at.to_rfc3339()),
        "version" => Value::Number(rec.version.into()),
        other => rec.data.get(other).cloned().unwrap_or(Value::Null),
    }
}

fn value_as_group_key(v: &Value) -> String {
    match v {
        Value::Null => "(empty)".into(),
        Value::String(s) if s.trim().is_empty() => "(empty)".into(),
        Value::String(s) => s.trim().to_string(),
        Value::Bool(b) => b.to_string(),
        Value::Number(n) => n.to_string(),
        other => other.to_string(),
    }
}

fn value_as_decimal(v: &Value) -> Option<Decimal> {
    match v {
        Value::Number(n) => Decimal::from_str(&n.to_string()).ok(),
        Value::String(s) => Decimal::from_str(s.trim()).ok(),
        _ => None,
    }
}

fn default_columns(doc: &DocType, hidden: &BTreeSet<String>) -> Vec<String> {
    let mut cols = Vec::new();
    if doc.naming_series.is_some() {
        cols.push("doc_no".into());
    }
    let marked: Vec<String> = doc
        .fields
        .iter()
        .filter(|f| f.in_list_view && !hidden.contains(&f.name))
        .map(|f| f.name.clone())
        .collect();
    if marked.is_empty() {
        cols.extend(
            doc.fields
                .iter()
                .filter(|f| !hidden.contains(&f.name))
                .take(4)
                .map(|f| f.name.clone()),
        );
    } else {
        cols.extend(marked);
    }
    cols.push("status".into());
    cols.push("updated_at".into());
    cols
}

fn csv_escape_cell(raw: &str) -> String {
    let neutralized = if raw.starts_with('=')
        || raw.starts_with('+')
        || raw.starts_with('-')
        || raw.starts_with('@')
        || raw.starts_with('\t')
        || raw.starts_with('\r')
    {
        format!("'{raw}")
    } else {
        raw.to_string()
    };
    if neutralized.contains([',', '"', '\n', '\r']) {
        format!("\"{}\"", neutralized.replace('"', "\"\""))
    } else {
        neutralized
    }
}

fn value_to_csv_text(val: Option<&Value>) -> String {
    match val {
        None | Some(Value::Null) => String::new(),
        Some(Value::String(s)) => s.clone(),
        Some(Value::Bool(b)) => b.to_string(),
        Some(Value::Number(n)) => n.to_string(),
        Some(other) => other.to_string(),
    }
}

impl DocumentService {
    pub async fn run_report(
        &self,
        actor: &Principal,
        query: ReportQuery,
    ) -> Result<ReportResult> {
        let (_custom_reg, registered) = self
            .resolve_standalone_doctype(actor.tenant_id(), &query.app, &query.doctype)
            .await?;
        self.authorizer.authorize(
            actor,
            actor.tenant_id(),
            &registered.app,
            &registered.metadata.name,
            None,
            Action::List,
        )?;
        let perm_rules = self
            .store
            .list_permissions_for_doctype(
                actor.tenant_id(),
                &registered.app,
                &registered.metadata.name,
            )
            .await?;
        let hidden = hidden_fields_for_actor(actor, &perm_rules)?;

        if let Some(ref gb) = query.group_by {
            if hidden.contains(gb.trim()) {
                return Err(EngineError::Denied);
            }
        }
        if let Some(ref af) = query.aggregate_field {
            if hidden.contains(af.trim()) {
                return Err(EngineError::Denied);
            }
        }

        let agg_op = query
            .aggregate_op
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(str::to_ascii_lowercase);
        if let Some(ref op) = agg_op {
            if !matches!(op.as_str(), "count" | "sum" | "avg" | "min" | "max") {
                return Err(EngineError::BadRequest(format!(
                    "unsupported aggregate_op '{op}'; expected count, sum, avg, min, or max"
                )));
            }
        }

        let max_rows = query.limit.unwrap_or(500).clamp(1, 1000);
        let mut all_items = Vec::new();
        let mut offset = 0u32;
        let mut total_records = 0u64;
        while all_items.len() < usize::try_from(max_rows).unwrap_or(500) {
            let remaining = max_rows.saturating_sub(u32::try_from(all_items.len()).unwrap_or(0));
            let batch_limit = remaining.min(100);
            let page = self
                .store
                .list(
                    actor.tenant_id(),
                    &registered.app,
                    &registered.metadata.name,
                    ListQuery {
                        status: query.status_filter,
                        limit: batch_limit,
                        offset,
                    },
                )
                .await?;
            total_records = page.total;
            let got = page.items.len();
            for mut rec in page.items {
                apply_schema_defaults(&registered.metadata, &mut rec.data);
                mask_record_fields(&mut rec, &hidden);
                all_items.push(rec);
            }
            if got < usize::try_from(batch_limit).unwrap_or(100) {
                break;
            }
            offset = offset.saturating_add(batch_limit);
        }

        if let Some(group_col) = query
            .group_by
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
        {
            let op = agg_op.as_deref().unwrap_or("count");
            let agg_field = query
                .aggregate_field
                .as_deref()
                .map(str::trim)
                .filter(|s| !s.is_empty());

            let mut groups: BTreeMap<String, (u64, Vec<Decimal>)> = BTreeMap::new();
            for rec in &all_items {
                let key = value_as_group_key(&read_record_field(rec, group_col));
                let entry = groups.entry(key).or_insert_with(|| (0, Vec::new()));
                entry.0 += 1;
                if let Some(af) = agg_field {
                    if let Some(dec) = value_as_decimal(&read_record_field(rec, af)) {
                        entry.1.push(dec);
                    }
                }
            }

            let metric_col = match (op, agg_field) {
                ("count", _) | (_, None) => "count".to_string(),
                (op_name, Some(af)) => format!("{op_name}_{af}"),
            };
            let columns = if metric_col == "count" {
                vec![group_col.to_string(), "count".to_string()]
            } else {
                vec![group_col.to_string(), "count".to_string(), metric_col.clone()]
            };

            let mut rows = Vec::with_capacity(groups.len());
            let mut chart_series = Vec::with_capacity(groups.len());
            for (label, (count, nums)) in groups {
                let metric_val = match (op, agg_field) {
                    ("count", _) | (_, None) => Decimal::from(count),
                    ("sum", Some(_)) => nums.iter().copied().sum(),
                    ("avg", Some(_)) => {
                        if nums.is_empty() {
                            Decimal::ZERO
                        } else {
                            let sum: Decimal = nums.iter().copied().sum();
                            (sum / Decimal::from(nums.len() as u64)).round_dp(2)
                        }
                    }
                    ("min", Some(_)) => nums.iter().copied().min().unwrap_or(Decimal::ZERO),
                    ("max", Some(_)) => nums.iter().copied().max().unwrap_or(Decimal::ZERO),
                    _ => Decimal::from(count),
                };
                let mut row = Map::new();
                row.insert(group_col.to_string(), Value::String(label.clone()));
                row.insert("count".to_string(), Value::Number(count.into()));
                if metric_col != "count" {
                    row.insert(metric_col.clone(), Value::String(metric_val.to_string()));
                }
                rows.push(row);
                chart_series.push(ReportChartPoint {
                    label,
                    value: metric_val.to_string(),
                    count,
                });
            }
            chart_series.sort_by(|a, b| {
                let da = Decimal::from_str(&a.value).unwrap_or(Decimal::ZERO);
                let db = Decimal::from_str(&b.value).unwrap_or(Decimal::ZERO);
                db.cmp(&da).then_with(|| a.label.cmp(&b.label))
            });

            return Ok(ReportResult {
                app: registered.app,
                doctype: registered.metadata.name,
                columns,
                rows,
                total_records,
                chart_series,
                generated_at: Utc::now(),
            });
        }

        // Flat tabular report
        let columns: Vec<String> = if query.columns.is_empty() {
            default_columns(&registered.metadata, &hidden)
        } else {
            query
                .columns
                .iter()
                .map(|c| c.trim().to_string())
                .filter(|c| !c.is_empty() && !hidden.contains(c))
                .collect()
        };

        let mut status_counts: BTreeMap<&'static str, u64> = BTreeMap::new();
        let mut rows = Vec::with_capacity(all_items.len());
        for rec in &all_items {
            *status_counts.entry(state_label(rec.status)).or_insert(0) += 1;
            let mut row = Map::new();
            for col in &columns {
                row.insert(col.clone(), read_record_field(rec, col));
            }
            rows.push(row);
        }
        let chart_series: Vec<ReportChartPoint> = status_counts
            .into_iter()
            .map(|(st, count)| ReportChartPoint {
                label: st.into(),
                value: count.to_string(),
                count,
            })
            .collect();

        Ok(ReportResult {
            app: registered.app,
            doctype: registered.metadata.name,
            columns,
            rows,
            total_records,
            chart_series,
            generated_at: Utc::now(),
        })
    }

    pub async fn export_report_csv(
        &self,
        actor: &Principal,
        query: ReportQuery,
    ) -> Result<String> {
        let report = self.run_report(actor, query).await?;
        let mut out = String::from("\u{FEFF}");
        out.push_str(
            &report
                .columns
                .iter()
                .map(|c| csv_escape_cell(c))
                .collect::<Vec<_>>()
                .join(","),
        );
        out.push_str("\r\n");
        for row in &report.rows {
            let line = report
                .columns
                .iter()
                .map(|col| csv_escape_cell(&value_to_csv_text(row.get(col))))
                .collect::<Vec<_>>()
                .join(",");
            out.push_str(&line);
            out.push_str("\r\n");
        }
        Ok(out)
    }

    pub async fn list_saved_reports(&self, actor: &Principal) -> Result<Vec<SavedReport>> {
        self.authorizer.authorize(
            actor,
            actor.tenant_id(),
            "_system",
            "reports",
            None,
            Action::List,
        )?;
        self.store.list_saved_reports(actor.tenant_id()).await
    }

    pub async fn upsert_saved_report(
        &self,
        actor: &Principal,
        mut input: UpsertSavedReportInput,
    ) -> Result<SavedReport> {
        self.authorizer.authorize(
            actor,
            actor.tenant_id(),
            "_system",
            "reports",
            None,
            Action::Create,
        )?;
        input.name = input.name.trim().to_string();
        input.label = input.label.trim().to_string();
        if input.name.is_empty() || input.name.len() > 100 {
            return Err(EngineError::BadRequest(
                "report name must be 1..=100 characters".into(),
            ));
        }
        if input.label.is_empty() || input.label.len() > 200 {
            return Err(EngineError::BadRequest(
                "report label must be 1..=200 characters".into(),
            ));
        }
        if !matches!(input.chart_type.as_str(), "table" | "bar" | "kpi") {
            return Err(EngineError::BadRequest(
                "chart_type must be 'table', 'bar', or 'kpi'".into(),
            ));
        }
        if let Some(ref op) = input.aggregate_op {
            if !matches!(op.as_str(), "count" | "sum" | "avg" | "min" | "max") {
                return Err(EngineError::BadRequest(
                    "aggregate_op must be count, sum, avg, min, or max".into(),
                ));
            }
        }
        let (_custom_reg, registered) = self
            .resolve_standalone_doctype(actor.tenant_id(), &input.app, &input.doctype)
            .await?;
        let perm_rules = self
            .store
            .list_permissions_for_doctype(
                actor.tenant_id(),
                &registered.app,
                &registered.metadata.name,
            )
            .await?;
        let hidden = hidden_fields_for_actor(actor, &perm_rules)?;
        if input.columns.iter().any(|c| hidden.contains(c.trim()))
            || input
                .group_by
                .as_deref()
                .is_some_and(|f| hidden.contains(f.trim()))
            || input
                .aggregate_field
                .as_deref()
                .is_some_and(|f| hidden.contains(f.trim()))
        {
            return Err(EngineError::Denied);
        }
        input.app = registered.app;
        input.doctype = registered.metadata.name;
        self.store
            .upsert_saved_report(actor.tenant_id(), input, actor.user_id())
            .await
    }

    pub async fn delete_saved_report(&self, actor: &Principal, id: Uuid) -> Result<()> {
        self.authorizer.authorize(
            actor,
            actor.tenant_id(),
            "_system",
            "reports",
            Some(id),
            Action::Update,
        )?;
        self.store.delete_saved_report(actor.tenant_id(), id).await
    }
}
