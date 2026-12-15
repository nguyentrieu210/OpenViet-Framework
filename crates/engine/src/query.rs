//! Typed document predicates shared by PostgreSQL and the test store.
//! User input never supplies SQL fragments; field names are resolved against metadata first.
use crate::error::{EngineError, Result};
use crate::model::{DocumentRecord, ListQuery};
use bigdecimal::BigDecimal;
use chrono::{DateTime, NaiveTime, SecondsFormat, Utc};
use ovf_core::{DocType, DocumentState, FieldType};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::cmp::Ordering;
use std::collections::BTreeSet;
use std::str::FromStr;

pub const MAX_REPORT_RECORDS: u64 = 100_000;
pub const MAX_REPORT_BYTES: usize = 32 * 1024 * 1024;

#[derive(Debug, Clone, Copy, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum SortDirection {
    Asc,
    #[default]
    Desc,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum FilterOp {
    Eq,
    Ne,
    Gt,
    Gte,
    Lt,
    Lte,
    Contains,
    StartsWith,
    In,
    IsNull,
    IsNotNull,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct QueryFilter {
    pub field: String,
    pub op: FilterOp,
    #[serde(default)]
    pub value: Value,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(default, deny_unknown_fields)]
pub struct DocumentQuery {
    pub status: Option<DocumentState>,
    pub limit: Option<u32>,
    pub offset: Option<u32>,
    pub q: Option<String>,
    pub sort_by: Option<String>,
    pub sort_dir: Option<SortDirection>,
    pub filters: Vec<QueryFilter>,
}

impl From<ListQuery> for DocumentQuery {
    fn from(query: ListQuery) -> Self {
        Self {
            status: query.status,
            limit: Some(query.limit),
            offset: Some(query.offset),
            ..Self::default()
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum FieldKind {
    Text,
    Number,
    Boolean,
    Timestamp,
    Time,
    Complex,
}

#[derive(Debug, Clone)]
pub(crate) struct QueryField {
    pub name: String,
    pub data_key: String,
    pub kind: FieldKind,
    pub system: bool,
    pub default: Option<Value>,
}

impl QueryField {
    pub(crate) fn resolve(doc: &DocType, hidden: &BTreeSet<String>, name: &str) -> Result<Self> {
        let name = name.trim();
        let data_name = name.strip_prefix("data.");
        if hidden.contains(data_name.unwrap_or(name)) {
            return Err(EngineError::Denied);
        }
        let kind = match name {
            "id" | "doc_no" | "status" | "workflow_state" | "created_by" | "updated_by" => {
                Some(FieldKind::Text)
            }
            "version" => Some(FieldKind::Number),
            "created_at" | "updated_at" | "submitted_at" | "cancelled_at" => {
                Some(FieldKind::Timestamp)
            }
            _ => None,
        };
        if data_name.is_none() {
            if let Some(kind) = kind {
                return Ok(Self {
                    name: name.into(),
                    data_key: name.into(),
                    kind,
                    system: true,
                    default: None,
                });
            }
        }
        let field = doc
            .fields
            .iter()
            .find(|f| f.name == data_name.unwrap_or(name))
            .ok_or_else(|| EngineError::BadRequest(format!("unknown field '{name}'")))?;
        let type_name = serde_json::to_value(field.field_type)
            .ok()
            .and_then(|v| v.as_str().map(str::to_owned));
        let kind = match field.field_type {
            FieldType::Integer | FieldType::Decimal => FieldKind::Number,
            FieldType::Boolean => FieldKind::Boolean,
            FieldType::Table => FieldKind::Complex,
            _ if type_name.as_deref() == Some("datetime") => FieldKind::Timestamp,
            _ if type_name.as_deref() == Some("time") => FieldKind::Time,
            _ if matches!(type_name.as_deref(), Some("json" | "geolocation")) => FieldKind::Complex,
            _ => FieldKind::Text,
        };
        Ok(Self {
            name: name.into(),
            data_key: field.name.clone(),
            kind,
            system: false,
            default: field.default.clone(),
        })
    }

    pub(crate) fn read(&self, record: &DocumentRecord) -> Value {
        if !self.system {
            let value = record
                .data
                .get(&self.data_key)
                .cloned()
                .or_else(|| self.default.clone())
                .unwrap_or(Value::Null);
            if matches!(self.kind, FieldKind::Timestamp | FieldKind::Time) && !value.is_null() {
                return self.normalize(&value).map(Value::String).unwrap_or(value);
            }
            return value;
        }
        let timestamp =
            |v: DateTime<Utc>| Value::String(v.to_rfc3339_opts(SecondsFormat::Micros, true));
        match self.name.as_str() {
            "id" => Value::String(record.id.to_string()),
            "doc_no" => record
                .doc_no
                .clone()
                .map(Value::String)
                .unwrap_or(Value::Null),
            "status" => Value::String(
                match record.status {
                    DocumentState::Draft => "draft",
                    DocumentState::Submitted => "submitted",
                    DocumentState::Cancelled => "cancelled",
                }
                .into(),
            ),
            "workflow_state" => record
                .workflow_state
                .clone()
                .map(Value::String)
                .unwrap_or(Value::Null),
            "created_by" => Value::String(record.created_by.clone()),
            "updated_by" => Value::String(record.updated_by.clone()),
            "created_at" => timestamp(record.created_at),
            "updated_at" => timestamp(record.updated_at),
            "submitted_at" => record.submitted_at.map(timestamp).unwrap_or(Value::Null),
            "cancelled_at" => record.cancelled_at.map(timestamp).unwrap_or(Value::Null),
            "version" => Value::Number(record.version.into()),
            _ => Value::Null,
        }
    }

    fn normalize(&self, value: &Value) -> Result<String> {
        match self.kind {
            FieldKind::Number => parse_exact_decimal(value)
                .map(|number| number.normalized().to_plain_string())
                .ok_or_else(|| bad_value(&self.name)),
            FieldKind::Boolean => match value {
                Value::Bool(b) => Ok(b.to_string()),
                Value::String(s) if s == "true" || s == "false" => Ok(s.clone()),
                _ => Err(bad_value(&self.name)),
            },
            FieldKind::Timestamp => {
                let parsed = DateTime::parse_from_rfc3339(
                    &scalar_text(value).ok_or_else(|| bad_value(&self.name))?,
                )
                .map_err(|_| bad_value(&self.name))?;
                if parsed.timestamp_subsec_nanos() % 1000 != 0 {
                    return Err(bad_value(&self.name));
                }
                Ok(parsed
                    .with_timezone(&Utc)
                    .to_rfc3339_opts(SecondsFormat::Micros, true))
            }
            FieldKind::Time => {
                let value = scalar_text(value).ok_or_else(|| bad_value(&self.name))?;
                NaiveTime::parse_from_str(&value, "%H:%M:%S")
                    .or_else(|_| NaiveTime::parse_from_str(&value, "%H:%M"))
                    .map(|time| time.format("%H:%M:%S").to_string())
                    .map_err(|_| bad_value(&self.name))
            }
            FieldKind::Text => match value {
                Value::String(s) if s.len() <= 4096 => Ok(s.clone()),
                _ => Err(bad_value(&self.name)),
            },
            FieldKind::Complex => Err(EngineError::BadRequest(format!(
                "field '{}' does not support scalar predicates",
                self.name
            ))),
        }
    }
}

/// A bounded plain-decimal parser avoids lossy floating point and exponent-driven allocation.
/// The bound exceeds the metadata engine's 38-digit values, allowing query thresholds too.
pub(crate) fn parse_exact_decimal(value: &Value) -> Option<BigDecimal> {
    let text = scalar_text(value)?;
    let text = text.trim();
    if text.is_empty() || text.len() > 128 {
        return None;
    }
    let unsigned = text
        .strip_prefix('-')
        .or_else(|| text.strip_prefix('+'))
        .unwrap_or(text);
    let mut parts = unsigned.split('.');
    let integer = parts.next()?;
    if integer.is_empty() || !integer.bytes().all(|c| c.is_ascii_digit()) {
        return None;
    }
    if let Some(fraction) = parts.next() {
        if fraction.is_empty() || !fraction.bytes().all(|c| c.is_ascii_digit()) {
            return None;
        }
    }
    if parts.next().is_some() {
        return None;
    }
    BigDecimal::from_str(text).ok()
}

fn bad_value(field: &str) -> EngineError {
    EngineError::BadRequest(format!("invalid filter value for field '{field}'"))
}

pub(crate) fn scalar_text(value: &Value) -> Option<String> {
    match value {
        Value::String(v) => Some(v.clone()),
        Value::Number(v) => Some(v.to_string()),
        Value::Bool(v) => Some(v.to_string()),
        _ => None,
    }
}

#[derive(Debug, Clone)]
pub(crate) struct PreparedFilter {
    pub field: QueryField,
    pub op: FilterOp,
    pub values: Vec<String>,
}

/// Constructed only after action and field authorization at the service boundary.
#[derive(Debug, Clone)]
pub struct PreparedDocumentQuery {
    pub(crate) status: Option<DocumentState>,
    pub(crate) owner_user_id: Option<String>,
    pub(crate) shared_read_document_ids: BTreeSet<uuid::Uuid>,
    pub(crate) deny_all: bool,
    pub(crate) q: Option<String>,
    pub(crate) search_fields: Vec<QueryField>,
    pub(crate) filters: Vec<PreparedFilter>,
    pub(crate) sort: QueryField,
    pub(crate) direction: SortDirection,
    pub(crate) limit: u32,
    pub(crate) offset: u32,
}

impl PreparedDocumentQuery {
    pub(crate) fn prepare(
        doc: &DocType,
        hidden: &BTreeSet<String>,
        query: DocumentQuery,
        owner_user_id: Option<String>,
    ) -> Result<Self> {
        if query.filters.len() > 20 {
            return Err(EngineError::BadRequest(
                "at most 20 filters are allowed".into(),
            ));
        }
        let q = query
            .q
            .map(|s| s.trim().to_owned())
            .filter(|s| !s.is_empty());
        if q.as_ref().is_some_and(|s| s.chars().count() > 200) {
            return Err(EngineError::BadRequest(
                "search is limited to 200 characters".into(),
            ));
        }
        let sort = QueryField::resolve(
            doc,
            hidden,
            query.sort_by.as_deref().unwrap_or("updated_at"),
        )?;
        if sort.kind == FieldKind::Complex {
            return Err(EngineError::BadRequest(
                "cannot sort a structured field".into(),
            ));
        }
        let mut filters = Vec::new();
        for filter in query.filters {
            let field = QueryField::resolve(doc, hidden, &filter.field)?;
            let op = match (filter.op, filter.value.is_null()) {
                (FilterOp::Eq, true) => FilterOp::IsNull,
                (FilterOp::Ne, true) => FilterOp::IsNotNull,
                (op, _) => op,
            };
            let values = if matches!(op, FilterOp::IsNull | FilterOp::IsNotNull) {
                Vec::new()
            } else if op == FilterOp::In {
                let values = filter
                    .value
                    .as_array()
                    .filter(|v| !v.is_empty() && v.len() <= 100)
                    .ok_or_else(|| {
                        EngineError::BadRequest("in requires 1..100 scalar values".into())
                    })?;
                values
                    .iter()
                    .map(|v| field.normalize(v))
                    .collect::<Result<Vec<_>>>()?
            } else {
                if matches!(op, FilterOp::Contains | FilterOp::StartsWith)
                    && field.kind != FieldKind::Text
                {
                    return Err(EngineError::BadRequest(
                        "text matching requires a text field".into(),
                    ));
                }
                if matches!(
                    op,
                    FilterOp::Gt | FilterOp::Gte | FilterOp::Lt | FilterOp::Lte
                ) && field.kind == FieldKind::Boolean
                {
                    return Err(EngineError::BadRequest(
                        "ordered comparison is unavailable for booleans".into(),
                    ));
                }
                vec![field.normalize(&filter.value)?]
            };
            filters.push(PreparedFilter { field, op, values });
        }
        let mut search_fields = Vec::new();
        let names: Vec<String> = ["id", "doc_no"]
            .iter()
            .map(|s| (*s).to_owned())
            .chain(doc.fields.iter().map(|f| format!("data.{}", f.name)))
            .collect();
        for name in names {
            if hidden.contains(name.strip_prefix("data.").unwrap_or(&name)) {
                continue;
            }
            let field = QueryField::resolve(doc, hidden, &name)?;
            if field.kind == FieldKind::Text {
                search_fields.push(field);
            }
        }
        Ok(Self {
            status: query.status,
            owner_user_id,
            shared_read_document_ids: BTreeSet::new(),
            deny_all: false,
            q,
            search_fields,
            filters,
            sort,
            direction: query.sort_dir.unwrap_or_default(),
            limit: query.limit.unwrap_or(50).clamp(1, 100),
            offset: query.offset.unwrap_or(0),
        })
    }

    /// Trusted per-request authority loaded from the tenant directory. User-provided
    /// filters cannot replace these predicates, and sharing only expands owner scope.
    pub(crate) fn with_actor_access(
        mut self,
        doc: &DocType,
        app: &str,
        actor: &crate::auth::Principal,
    ) -> Result<Self> {
        if self.owner_user_id.is_some() {
            self.shared_read_document_ids = actor.shared_read_document_ids().clone();
        }
        for scope in actor
            .record_scopes()
            .iter()
            .filter(|scope| scope.app == app && scope.doctype == doc.name)
        {
            let metadata = doc
                .fields
                .iter()
                .find(|field| field.name == scope.field)
                .ok_or(EngineError::Denied)?;
            if !matches!(metadata.field_type, FieldType::Link | FieldType::Text)
                || scope.allowed_values.is_empty()
                || scope.allowed_values.len() > 100
            {
                self.deny_all = true;
                continue;
            }
            let mut field =
                QueryField::resolve(doc, &BTreeSet::new(), &format!("data.{}", scope.field))?;
            // Scope checks use persisted values, like Principal::check_record_scopes.
            // A missing historical value must not acquire access through a new default.
            field.default = None;
            let values = scope
                .allowed_values
                .iter()
                .map(|value| field.normalize(&Value::String(value.clone())))
                .collect::<Result<Vec<_>>>()?;
            self.filters.push(PreparedFilter {
                field,
                op: FilterOp::In,
                values,
            });
        }
        Ok(self)
    }

    pub(crate) fn matches(&self, rec: &DocumentRecord) -> bool {
        if self.deny_all
            || self.status.is_some_and(|s| rec.status != s)
            || self.owner_user_id.as_ref().is_some_and(|id| {
                rec.created_by != *id && !self.shared_read_document_ids.contains(&rec.id)
            })
        {
            return false;
        }
        if let Some(q) = &self.q {
            let q = q.to_lowercase();
            if !self
                .search_fields
                .iter()
                .any(|f| scalar_text(&f.read(rec)).is_some_and(|v| v.to_lowercase().contains(&q)))
            {
                return false;
            }
        }
        self.filters.iter().all(|filter| {
            let value = filter.field.read(rec);
            if filter.op == FilterOp::IsNull {
                return value.is_null();
            }
            if filter.op == FilterOp::IsNotNull {
                return !value.is_null();
            }
            let Ok(value) = filter.field.normalize(&value) else {
                return false;
            };
            let first = &filter.values[0];
            let order = compare_text(filter.field.kind, &value, first);
            match filter.op {
                FilterOp::Eq => order == Ordering::Equal,
                FilterOp::Ne => order != Ordering::Equal,
                FilterOp::Gt => order == Ordering::Greater,
                FilterOp::Gte => order != Ordering::Less,
                FilterOp::Lt => order == Ordering::Less,
                FilterOp::Lte => order != Ordering::Greater,
                FilterOp::Contains => value.to_lowercase().contains(&first.to_lowercase()),
                FilterOp::StartsWith => value.to_lowercase().starts_with(&first.to_lowercase()),
                FilterOp::In => filter
                    .values
                    .iter()
                    .any(|v| compare_text(filter.field.kind, &value, v) == Ordering::Equal),
                _ => false,
            }
        })
    }

    pub(crate) fn compare(&self, a: &DocumentRecord, b: &DocumentRecord) -> Ordering {
        let a_value = self.sort.read(a);
        let b_value = self.sort.read(b);
        let order = match (a_value.is_null(), b_value.is_null()) {
            (true, true) => Ordering::Equal,
            (true, false) => return Ordering::Greater,
            (false, true) => return Ordering::Less,
            (false, false) => compare_text(
                self.sort.kind,
                &scalar_text(&a_value).unwrap_or_default(),
                &scalar_text(&b_value).unwrap_or_default(),
            ),
        };
        let order = if self.direction == SortDirection::Desc {
            order.reverse()
        } else {
            order
        };
        order.then_with(|| a.id.cmp(&b.id))
    }
}

fn compare_text(kind: FieldKind, left: &str, right: &str) -> Ordering {
    if kind == FieldKind::Number {
        if let (Some(a), Some(b)) = (
            parse_exact_decimal(&Value::String(left.into())),
            parse_exact_decimal(&Value::String(right.into())),
        ) {
            return a.cmp(&b);
        }
    }
    left.cmp(right)
}
