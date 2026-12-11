use super::permissions::{data_action_rules, hidden_fields_for_actor, owner_only_for_actor};
use super::reports::{default_columns, state_label, value_as_decimal, value_as_group_key};
use super::DocumentService;
use crate::auth::Principal;
use crate::authz::Action;
use crate::error::{EngineError, Result};
use crate::model::{DataAction, ReportAggregate, ReportChartPoint, ReportQuery, ReportResult};
use crate::query::{DocumentQuery, FieldKind, PreparedDocumentQuery, QueryField};
use bigdecimal::BigDecimal;
use chrono::Utc;
use num_bigint::{BigInt, Sign};
use ovf_core::DocType;
use serde_json::{Map, Value};
use std::cmp::Ordering;
use std::collections::{BTreeMap, BTreeSet};

pub(super) struct Metric {
    pub(super) field: Option<QueryField>,
    pub(super) op: String,
    pub(super) alias: String,
}

pub(super) fn group_count_column(group: &QueryField) -> &'static str {
    if group.name == "count" {
        "record_count"
    } else {
        "count"
    }
}

pub(super) fn report_numeric_columns(
    projected: &[QueryField],
    group: Option<&QueryField>,
    metrics: &[Metric],
) -> BTreeSet<String> {
    if group.is_none() && metrics.is_empty() {
        return projected
            .iter()
            .filter(|field| field.kind == FieldKind::Number)
            .map(|field| field.name.clone())
            .collect();
    }
    let mut columns: BTreeSet<_> = metrics.iter().map(|metric| metric.alias.clone()).collect();
    if let Some(group) = group {
        columns.insert(group_count_column(group).into());
        if group.kind == FieldKind::Number {
            columns.insert(group.name.clone());
        }
    }
    columns
}

#[derive(Default, Clone)]
pub(super) struct Accumulator {
    count: u64,
    numbers: u64,
    sum: BigDecimal,
    min: Option<BigDecimal>,
    max: Option<BigDecimal>,
}

impl Accumulator {
    pub(super) fn snapshot(&self) -> Value {
        serde_json::json!({"count":self.count,"numbers":self.numbers,"sum":self.sum.to_plain_string(),
            "min":self.min.as_ref().map(BigDecimal::to_plain_string),"max":self.max.as_ref().map(BigDecimal::to_plain_string)})
    }
    pub(super) fn restore(value: &Value) -> Result<Self> {
        let required = |name: &str| {
            value
                .get(name)
                .and_then(Value::as_u64)
                .ok_or_else(|| EngineError::Internal("invalid aggregate checkpoint".into()))
        };
        let decimal = |name: &str| {
            value
                .get(name)
                .filter(|v| !v.is_null())
                .map(|v| {
                    value_as_decimal(v)
                        .ok_or_else(|| EngineError::Internal("invalid decimal checkpoint".into()))
                })
                .transpose()
        };
        Ok(Self {
            count: required("count")?,
            numbers: required("numbers")?,
            sum: decimal("sum")?
                .ok_or_else(|| EngineError::Internal("missing aggregate sum".into()))?,
            min: decimal("min")?,
            max: decimal("max")?,
        })
    }
    pub(super) fn add(&mut self, metric: &Metric, value: Option<Value>) -> Result<()> {
        if value.as_ref().is_none_or(|v| !v.is_null()) {
            self.count += 1;
        }
        if metric.op == "count" {
            return Ok(());
        }
        let Some(value) = value.filter(|v| !v.is_null()) else {
            return Ok(());
        };
        let number = value_as_decimal(&value).ok_or_else(|| {
            EngineError::BadRequest(format!(
                "non-numeric stored value in aggregate '{}'",
                metric.alias
            ))
        })?;
        self.numbers += 1;
        self.sum += &number;
        self.min = Some(
            self.min
                .as_ref()
                .map_or_else(|| number.clone(), |value| value.min(&number).clone()),
        );
        self.max = Some(
            self.max
                .as_ref()
                .map_or_else(|| number.clone(), |value| value.max(&number).clone()),
        );
        Ok(())
    }

    pub(super) fn result(&self, metric: &Metric) -> Result<Value> {
        if metric.op == "count" {
            return Ok(Value::Number(self.count.into()));
        }
        if self.numbers == 0 {
            return Ok(Value::Null);
        }
        let number = match metric.op.as_str() {
            "sum" => self.sum.clone(),
            "avg" => rounded_average(&self.sum, self.numbers)?,
            "min" => self.min.clone().unwrap_or_default(),
            "max" => self.max.clone().unwrap_or_default(),
            _ => unreachable!("validated aggregate"),
        };
        Ok(Value::String(number.normalized().to_plain_string()))
    }
}

/// Average is the exact rational sum/count, rounded once to 18 decimal places,
/// ties-to-even. Integer quotient/remainder avoids a hidden intermediate precision.
fn rounded_average(sum: &BigDecimal, count: u64) -> Result<BigDecimal> {
    if count == 0 {
        return Err(EngineError::Internal(
            "average requires a nonzero count".into(),
        ));
    }
    let (coefficient, scale) = sum.as_bigint_and_exponent();
    let shift = 18i64
        .checked_sub(scale)
        .ok_or_else(|| EngineError::BadRequest("invalid decimal scale".into()))?;
    let power = u32::try_from(shift.unsigned_abs())
        .ok()
        .filter(|power| *power <= 128)
        .ok_or_else(|| {
            EngineError::BadRequest("decimal scale exceeds the report precision bound".into())
        })?;
    let factor = BigInt::from(10u8).pow(power);
    let direction = if coefficient.sign() == Sign::Minus {
        -1i32
    } else {
        1i32
    };
    let (numerator, denominator) = if shift >= 0 {
        (coefficient * factor, BigInt::from(count))
    } else {
        (coefficient, BigInt::from(count) * factor)
    };
    let mut quotient = &numerator / &denominator;
    let remainder = numerator % &denominator;
    let remainder = if remainder.sign() == Sign::Minus {
        -remainder
    } else {
        remainder
    };
    let half_order = (remainder * BigInt::from(2u8)).cmp(&denominator);
    let odd = (&quotient % BigInt::from(2u8)) != BigInt::from(0u8);
    if half_order == Ordering::Greater || (half_order == Ordering::Equal && odd) {
        quotient += BigInt::from(direction);
    }
    Ok(BigDecimal::new(quotient, 18))
}

pub(super) fn resolve_metrics(
    doc: &DocType,
    hidden: &BTreeSet<String>,
    query: &ReportQuery,
    group: Option<&QueryField>,
) -> Result<Vec<Metric>> {
    if !query.aggregates.is_empty()
        && (query.aggregate_field.is_some() || query.aggregate_op.is_some())
    {
        return Err(EngineError::BadRequest(
            "use aggregates or legacy aggregate_field/aggregate_op, not both".into(),
        ));
    }
    let inputs = if !query.aggregates.is_empty() {
        query.aggregates.clone()
    } else if query.aggregate_op.is_some() || query.aggregate_field.is_some() || group.is_some() {
        vec![ReportAggregate {
            field: query.aggregate_field.clone(),
            op: query.aggregate_op.clone().unwrap_or_else(|| "count".into()),
            alias: None,
        }]
    } else {
        Vec::new()
    };
    if inputs.len() > 16 {
        return Err(EngineError::BadRequest(
            "at most 16 aggregate columns are allowed".into(),
        ));
    }
    let mut aliases = BTreeSet::new();
    if let Some(group) = group {
        aliases.insert(group.name.clone());
    }
    let mut metrics = Vec::new();
    for input in inputs {
        let op = input.op.trim().to_ascii_lowercase();
        if !matches!(op.as_str(), "count" | "sum" | "avg" | "min" | "max") {
            return Err(EngineError::BadRequest(format!(
                "unsupported aggregate '{op}'"
            )));
        }
        let field = input
            .field
            .as_deref()
            .filter(|s| !s.trim().is_empty())
            .map(|name| QueryField::resolve(doc, hidden, name))
            .transpose()?;
        if op != "count" && field.as_ref().is_none_or(|f| f.kind != FieldKind::Number) {
            return Err(EngineError::BadRequest(format!(
                "{op} requires a numeric field"
            )));
        }
        let alias = input.alias.unwrap_or_else(|| match &field {
            None => group.map_or("count", group_count_column).into(),
            Some(field) => format!("{op}_{}", field.name.replace('.', "_")),
        });
        let mut chars = alias.chars();
        if alias.len() > 64
            || !chars
                .next()
                .is_some_and(|c| c.is_ascii_alphabetic() || c == '_')
            || !chars.all(|c| c.is_ascii_alphanumeric() || c == '_')
            || !aliases.insert(alias.clone())
        {
            return Err(EngineError::BadRequest(
                "aggregate aliases must be unique identifiers of at most 64 characters".into(),
            ));
        }
        if let Some(group) = group {
            let count_column = group_count_column(group);
            if alias == count_column && !(op == "count" && field.is_none()) {
                return Err(EngineError::BadRequest(format!(
                    "'{count_column}' is reserved for the group record count"
                )));
            }
        }
        metrics.push(Metric { field, op, alias });
    }
    Ok(metrics)
}

pub(super) fn validate_report_definition(
    doc: &DocType,
    hidden: &BTreeSet<String>,
    query: &ReportQuery,
) -> Result<()> {
    let group = query
        .group_by
        .as_deref()
        .filter(|s| !s.trim().is_empty())
        .map(|name| QueryField::resolve(doc, hidden, name))
        .transpose()?;
    if group.as_ref().is_some_and(|f| f.kind == FieldKind::Complex) {
        return Err(EngineError::BadRequest(
            "cannot group a structured field".into(),
        ));
    }
    resolve_metrics(doc, hidden, query, group.as_ref())?;
    for column in &query.columns {
        QueryField::resolve(doc, hidden, column)?;
    }
    PreparedDocumentQuery::prepare(
        doc,
        hidden,
        DocumentQuery {
            status: query.status_filter,
            q: query.q.clone(),
            filters: query.filters.clone(),
            sort_by: query.sort_by.clone(),
            sort_dir: query.sort_dir,
            ..DocumentQuery::default()
        },
        None,
    )?;
    Ok(())
}

pub(super) fn export_actions(query: &ReportQuery) -> &'static [DataAction] {
    if query.group_by.as_deref().is_some_and(|value| !value.trim().is_empty())
        || query.aggregate_op.is_some()
        || query.aggregate_field.is_some()
        || !query.aggregates.is_empty()
    {
        &[DataAction::Report, DataAction::Export]
    } else {
        &[DataAction::Export]
    }
}

impl DocumentService {
    pub(super) async fn execute_report(
        &self,
        actor: &Principal,
        query: ReportQuery,
        export_all: bool,
    ) -> Result<(ReportResult, BTreeSet<String>)> {
        let (_, registered) = self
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
        let rules = self
            .store
            .list_permissions_for_doctype(
                actor.tenant_id(),
                &registered.app,
                &registered.metadata.name,
            )
            .await?;
        let actions = if export_all { export_actions(&query) } else { &[DataAction::Report] };
        let rules = data_action_rules(actor, rules, actions)?;
        let hidden = hidden_fields_for_actor(actor, &rules)?;
        let owner =
            owner_only_for_actor(actor, &rules, Action::List)?.then(|| actor.user_id().to_owned());
        let group = query
            .group_by
            .as_deref()
            .filter(|s| !s.trim().is_empty())
            .map(|name| QueryField::resolve(&registered.metadata, &hidden, name))
            .transpose()?;
        if group.as_ref().is_some_and(|f| f.kind == FieldKind::Complex) {
            return Err(EngineError::BadRequest(
                "cannot group a structured field".into(),
            ));
        }
        let metrics = resolve_metrics(&registered.metadata, &hidden, &query, group.as_ref())?;
        // Validate projected fields before the query, including exports.
        let mut projected = if query.columns.is_empty() {
            default_columns(&registered.metadata, &hidden)
        } else {
            query.columns.clone()
        };
        projected.retain(|c| !c.trim().is_empty());
        let projected = projected
            .iter()
            .map(|name| QueryField::resolve(&registered.metadata, &hidden, name))
            .collect::<Result<Vec<_>>>()?;
        let numeric_columns = report_numeric_columns(&projected, group.as_ref(), &metrics);
        let prepared = PreparedDocumentQuery::prepare(
            &registered.metadata,
            &hidden,
            DocumentQuery {
                status: query.status_filter,
                q: query.q.clone(),
                filters: query.filters.clone(),
                sort_by: query.sort_by.clone(),
                sort_dir: query.sort_dir,
                ..DocumentQuery::default()
            },
            owner,
        )?
        .with_actor_access(&registered.metadata, &registered.app, actor)?;
        let snapshot = self
            .store
            .query_documents(
                actor.tenant_id(),
                &registered.app,
                &registered.metadata.name,
                prepared,
                true,
            )
            .await?;
        let total_records = snapshot.total;
        let limit = query.limit.unwrap_or(500).clamp(1, 1000);
        let offset = if export_all {
            0
        } else {
            query.offset.unwrap_or(0)
        };
        let mut rows = Vec::new();
        let mut chart_series = Vec::new();
        let columns;
        if group.is_some() || !metrics.is_empty() {
            let mut groups: BTreeMap<String, (Value, u64, Vec<Accumulator>)> = BTreeMap::new();
            if group.is_none() {
                groups.insert(
                    String::new(),
                    (Value::Null, 0, vec![Accumulator::default(); metrics.len()]),
                );
            }
            for record in &snapshot.items {
                let mut key = group
                    .as_ref()
                    .map(|field| field.read(record))
                    .unwrap_or(Value::Null);
                if group
                    .as_ref()
                    .is_some_and(|field| field.kind == FieldKind::Number)
                    && key.is_string()
                {
                    if let Some(number) = crate::query::parse_exact_decimal(&key) {
                        key = Value::String(number.normalized().to_plain_string());
                    }
                }
                let encoded = if group.is_some() {
                    key.to_string()
                } else {
                    String::new()
                };
                let entry = groups
                    .entry(encoded)
                    .or_insert_with(|| (key, 0, vec![Accumulator::default(); metrics.len()]));
                entry.1 += 1;
                for (metric, acc) in metrics.iter().zip(&mut entry.2) {
                    acc.add(metric, metric.field.as_ref().map(|f| f.read(record)))?;
                }
            }
            let mut aggregate_columns = Vec::new();
            if let Some(group) = &group {
                aggregate_columns.push(group.name.clone());
                aggregate_columns.push(group_count_column(group).into());
            }
            for metric in &metrics {
                if !aggregate_columns.contains(&metric.alias) {
                    aggregate_columns.push(metric.alias.clone());
                }
            }
            columns = aggregate_columns;
            for (_, (key, count, accumulators)) in groups {
                let mut row = Map::new();
                if let Some(group) = &group {
                    row.insert(group.name.clone(), key.clone());
                    row.insert(
                        group_count_column(group).into(),
                        Value::Number(count.into()),
                    );
                }
                for (metric, acc) in metrics.iter().zip(accumulators) {
                    row.insert(metric.alias.clone(), acc.result(metric)?);
                }
                let value = metrics
                    .first()
                    .and_then(|m| row.get(&m.alias))
                    .and_then(crate::query::scalar_text)
                    .unwrap_or_else(|| count.to_string());
                chart_series.push(ReportChartPoint {
                    label: if group.is_some() {
                        value_as_group_key(&key)
                    } else {
                        "Total".into()
                    },
                    value,
                    count,
                });
                rows.push(row);
            }
        } else {
            columns = projected.iter().map(|f| f.name.clone()).collect();
            let mut statuses: BTreeMap<&str, u64> = BTreeMap::new();
            for record in &snapshot.items {
                *statuses.entry(state_label(record.status)).or_default() += 1;
                rows.push(
                    projected
                        .iter()
                        .map(|f| (f.name.clone(), f.read(record)))
                        .collect(),
                );
            }
            chart_series.extend(
                statuses
                    .into_iter()
                    .map(|(status, count)| ReportChartPoint {
                        label: status.into(),
                        value: count.to_string(),
                        count,
                    }),
            );
        }
        let total_rows = rows.len() as u64;
        if !export_all {
            rows = rows
                .into_iter()
                .skip(offset as usize)
                .take(limit as usize)
                .collect();
        }
        let has_more = !export_all && u64::from(offset) + (rows.len() as u64) < total_rows;
        Ok((
            ReportResult {
                app: registered.app,
                doctype: registered.metadata.name,
                columns,
                rows,
                total_records,
                total_rows,
                offset,
                limit,
                has_more,
                aggregates_complete: true,
                chart_series,
                generated_at: Utc::now(),
            },
            numeric_columns,
        ))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{CedarAuthorizer, MemoryDocumentStore, Role};
    use serde_json::json;
    use std::sync::Arc;
    use uuid::Uuid;

    #[tokio::test]
    async fn report_keeps_count_as_group_key_and_exports_exact_negative_decimal() {
        let service = DocumentService::new(
            Arc::new(ovf_core::AppRegistry::default()),
            Arc::new(CedarAuthorizer::new().unwrap()),
            Arc::new(MemoryDocumentStore::new()),
        );
        let admin =
            Principal::from_verified(Uuid::new_v4(), "report-admin".into(), [Role::Admin]).unwrap();
        service
            .create_custom_doctype(
                &admin,
                serde_json::from_value(json!({
                    "name":"Adjustment","label":"Adjustment","version":1,"is_submittable":false,
                    "fields":[
                        {"name":"count","label":"Category code","field_type":"text","required":true},
                        {"name":"amount","label":"Amount","field_type":"decimal","required":true}
                    ]
                })).unwrap(),
            )
            .await
            .unwrap();
        service
            .create(
                &admin,
                "custom",
                "Adjustment",
                json!({"count":"-2","amount":"-12.25"}),
                None,
            )
            .await
            .unwrap();
        let base = ReportQuery {
            app: "custom".into(),
            doctype: "Adjustment".into(),
            ..ReportQuery::default()
        };
        let grouped = service
            .run_report(
                &admin,
                ReportQuery {
                    group_by: Some("count".into()),
                    ..base.clone()
                },
            )
            .await
            .unwrap();
        assert_eq!(grouped.columns, ["count", "record_count"]);
        assert_eq!(grouped.rows[0]["count"], "-2");
        assert_eq!(grouped.rows[0]["record_count"], 1);
        let csv = service
            .export_report_csv(
                &admin,
                ReportQuery {
                    columns: vec!["count".into(), "amount".into()],
                    ..base
                },
            )
            .await
            .unwrap();
        assert!(csv.contains("\r\n'-2,-12.25\r\n"));
        assert_eq!(
            super::super::reports::report_csv_cell(Some(&json!("-2+1")), true),
            "'-2+1"
        );
    }
}
