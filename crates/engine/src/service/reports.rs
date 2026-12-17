//! Dynamic Report & Dashboard Builder service (SPEC 009).
//! Executes permission-aware, exact-decimal aggregations and RFC-4180 CSV exports over any
//! standalone DocType (built-in or tenant custom).
use super::permissions::{data_action_rules, hidden_fields_for_actor};
use super::DocumentService;
use crate::auth::Principal;
use crate::authz::Action;
use crate::error::{EngineError, Result};
use crate::model::{DataAction, ReportQuery, ReportResult, SavedReport, UpsertSavedReportInput};
use crate::query::DocumentQuery;
use bigdecimal::BigDecimal;
use ovf_core::{DocType, DocumentState};
use serde_json::Value;
use std::collections::{btree_map::Entry, BTreeMap, BTreeSet};
use uuid::Uuid;

pub(super) fn state_label(s: DocumentState) -> &'static str {
    match s {
        DocumentState::Draft => "draft",
        DocumentState::Submitted => "submitted",
        DocumentState::Cancelled => "cancelled",
    }
}

pub(super) fn value_as_group_key(v: &Value) -> String {
    match v {
        Value::Null => "(empty)".into(),
        Value::String(s) if s.trim().is_empty() => "(empty)".into(),
        Value::String(s) => s.trim().to_string(),
        Value::Bool(b) => b.to_string(),
        Value::Number(n) => n.to_string(),
        other => other.to_string(),
    }
}

pub(super) fn value_as_decimal(value: &Value) -> Option<BigDecimal> {
    crate::query::parse_exact_decimal(value)
}

fn metadata_column_name(name: &str) -> String {
    if matches!(
        name,
        "id" | "doc_no"
            | "status"
            | "workflow_state"
            | "version"
            | "created_by"
            | "updated_by"
            | "created_at"
            | "updated_at"
            | "submitted_at"
            | "cancelled_at"
    ) {
        format!("data.{name}")
    } else {
        name.to_owned()
    }
}

pub(super) fn default_columns(doc: &DocType, hidden: &BTreeSet<String>) -> Vec<String> {
    let mut cols = Vec::new();
    if doc.naming_series.is_some() {
        cols.push("doc_no".into());
    }
    let marked: Vec<String> = doc
        .fields
        .iter()
        .filter(|f| f.in_list_view && !hidden.contains(&f.name))
        .map(|f| metadata_column_name(&f.name))
        .collect();
    if marked.is_empty() {
        cols.extend(
            doc.fields
                .iter()
                .filter(|f| !hidden.contains(&f.name))
                .take(4)
                .map(|f| metadata_column_name(&f.name)),
        );
    } else {
        cols.extend(marked);
    }
    cols.push("status".into());
    cols.push("updated_at".into());
    cols
}

pub(super) fn csv_escape_cell(raw: &str) -> String {
    let formula = raw.trim_start_matches([' ', '\t', '\r', '\n']);
    let neutralized = if formula.starts_with('=')
        || formula.starts_with('+')
        || formula.starts_with('-')
        || formula.starts_with('@')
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

pub(super) fn report_csv_cell(val: Option<&Value>, numeric_column: bool) -> String {
    match val {
        None | Some(Value::Null) => String::new(),
        Some(Value::String(s)) if numeric_column && val.and_then(value_as_decimal).is_some() => {
            s.trim().to_owned()
        }
        Some(Value::String(s)) => csv_escape_cell(s),
        Some(Value::Bool(b)) => b.to_string(),
        Some(Value::Number(n)) if numeric_column => n.to_string(),
        Some(other) => csv_escape_cell(&other.to_string()),
    }
}

impl DocumentService {
    pub async fn run_report(&self, actor: &Principal, query: ReportQuery) -> Result<ReportResult> {
        Ok(self.execute_report(actor, query, false).await?.0)
    }

    pub async fn export_report_csv(&self, actor: &Principal, query: ReportQuery) -> Result<String> {
        let (report, numeric_columns) = self.execute_report(actor, query, true).await?;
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
                .map(|col| report_csv_cell(row.get(col), numeric_columns.contains(col)))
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
        let mut result = Vec::new();
        let mut grants = BTreeMap::new();
        for report in self.store.list_saved_reports(actor.tenant_id()).await? {
            let target = (report.app.clone(), report.doctype.clone());
            if let Entry::Vacant(slot) = grants.entry(target.clone()) {
                let allowed = match self.prepare_document_list_with_operations(
                    actor, &target.0, &target.1, DocumentQuery::default(), &[DataAction::Report],
                ).await {
                    Ok(_) => true,
                    Err(EngineError::Denied | EngineError::DocTypeNotFound { .. } | EngineError::BadRequest(_)) => false,
                    Err(error) => return Err(error),
                };
                slot.insert(allowed);
            }
            if grants[&target] {
                result.push(report);
            }
        }
        Ok(result)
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
        let perm_rules = data_action_rules(actor, perm_rules, &[DataAction::Report])?;
        let hidden = hidden_fields_for_actor(actor, &perm_rules)?;
        let options = input
            .query_options
            .as_object()
            .ok_or_else(|| EngineError::BadRequest("query_options must be an object".into()))?;
        if options.keys().any(|key| {
            !matches!(
                key.as_str(),
                "q" | "filters" | "sort_by" | "sort_dir" | "aggregates"
            )
        }) {
            return Err(EngineError::BadRequest(
                "query_options supports q, filters, sort_by, sort_dir and aggregates".into(),
            ));
        }
        let mut definition = options.clone();
        definition.insert("app".into(), Value::String(input.app.clone()));
        definition.insert("doctype".into(), Value::String(input.doctype.clone()));
        definition.insert(
            "columns".into(),
            serde_json::to_value(&input.columns)
                .map_err(|e| EngineError::Internal(e.to_string()))?,
        );
        definition.insert(
            "group_by".into(),
            serde_json::to_value(&input.group_by)
                .map_err(|e| EngineError::Internal(e.to_string()))?,
        );
        definition.insert(
            "aggregate_field".into(),
            serde_json::to_value(&input.aggregate_field)
                .map_err(|e| EngineError::Internal(e.to_string()))?,
        );
        definition.insert(
            "aggregate_op".into(),
            serde_json::to_value(&input.aggregate_op)
                .map_err(|e| EngineError::Internal(e.to_string()))?,
        );
        definition.insert(
            "status_filter".into(),
            serde_json::to_value(&input.status_filter)
                .map_err(|e| EngineError::Internal(e.to_string()))?,
        );
        let query: ReportQuery = serde_json::from_value(Value::Object(definition))
            .map_err(|e| EngineError::BadRequest(format!("invalid report definition: {e}")))?;
        super::report_execution::validate_report_definition(&registered.metadata, &hidden, &query)?;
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

#[cfg(test)]
mod tests {
    use super::{csv_escape_cell, report_csv_cell};
    use serde_json::json;

    #[test]
    fn csv_cells_neutralize_every_formula_prefix() {
        for raw in ["=1+1", "+1", "-1", "@SUM(A1)", "\tcmd", "\rcmd", "  =1+1", "\n=cmd", " \t@x"] {
            let cell = csv_escape_cell(raw);
            assert!(cell.trim_start_matches('"').starts_with('\''), "{raw:?} -> {cell:?}");
        }
        assert_eq!(csv_escape_cell("plain text"), "plain text");
        assert_eq!(csv_escape_cell("=a,\"b\""), "\"'=a,\"\"b\"\"\"");
        assert_eq!(report_csv_cell(Some(&json!("-5")), false), "'-5");
        assert_eq!(report_csv_cell(Some(&json!(-5)), false), "'-5");
        assert_eq!(report_csv_cell(Some(&json!("-5")), true), "-5");
        assert_eq!(report_csv_cell(Some(&json!(-5)), true), "-5");
    }
}
