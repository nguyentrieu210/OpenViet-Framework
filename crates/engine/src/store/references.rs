//! Opt-in protection for static top-level Links to coded master data.
//! Build from the complete native registry, including temporarily hidden modules.
use super::{related::Mutation, AppRegistry, DocumentRecord, DocumentState, EngineError, Value};

#[derive(Default, Clone)]
pub struct ReferenceCatalog(Vec<Edge>);

#[derive(Clone)]
pub(super) struct Edge {
    pub from: (String, String),
    pub field: String,
    pub to: (String, String),
    codes: Vec<String>,
    dates: Option<(String, String)>,
}

pub(super) fn text<'a>(v: &'a Value, k: &str) -> &'a str {
    v[k].as_str().unwrap_or_default().trim()
}

impl ReferenceCatalog {
    pub fn new(registry: &AppRegistry) -> Self {
        let mut edges = vec![];
        for doc in registry
            .doctypes()
            .into_iter()
            .filter(|d| !d.metadata.is_child)
        {
            for f in &doc.metadata.fields {
                let Some(target) = &f.target_doctype else {
                    continue;
                };
                let (a, k) = target.split_once('.').unwrap_or((&doc.app, target));
                let Some(parent) = registry.doctype_ref(a, k) else {
                    continue;
                };
                let codes: Vec<_> = parent
                    .fields
                    .iter()
                    .filter(|c| c.unique)
                    .map(|c| c.name.clone())
                    .collect();
                if codes.is_empty() {
                    continue;
                }
                edges.push(Edge {
                    from: (doc.app.clone(), doc.metadata.name.clone()),
                    field: f.name.clone(),
                    to: (a.into(), k.into()),
                    codes,
                    dates: None,
                });
            }
        }
        Self(edges)
    }

    /// The source's ISO date must not precede this target's ISO date.
    /// A native rule validates the forward direction at source write time.
    pub fn protect_date(
        &mut self,
        source: (&str, &str),
        field: &str,
        source_day: &str,
        target_day: &str,
    ) -> Result<(), String> {
        let edge = self
            .0
            .iter_mut()
            .find(|e| e.from.0 == source.0 && e.from.1 == source.1 && e.field == field)
            .ok_or_else(|| format!("missing reference {}.{}.{}", source.0, source.1, field))?;
        edge.dates = Some((source_day.into(), target_day.into()));
        Ok(())
    }

    pub(super) fn links<'a>(
        &'a self,
        m: &'a Mutation<'_>,
    ) -> impl Iterator<Item = (&'a str, &'a str, &'a str)> {
        self.0.iter().filter_map(move |e| {
            let raw = text(m.data, &e.field);
            (m.next != DocumentState::Cancelled
                && e.from.0 == m.app
                && e.from.1 == m.kind
                && !raw.is_empty())
            .then_some((e.to.0.as_str(), e.to.1.as_str(), raw))
        })
    }

    pub(super) fn codes<'a>(&'a self, m: &'a Mutation<'_>) -> impl Iterator<Item = &'a str> {
        self.0
            .iter()
            .find(|e| e.to.0 == m.app && e.to.1 == m.kind)
            .into_iter()
            .flat_map(|e| &e.codes)
            .map(move |key| text(m.data, key))
            .filter(|v| !v.is_empty())
    }
    pub(super) fn changes<'a>(
        &'a self,
        doc: &'a DocumentRecord,
        next: &'a Value,
    ) -> impl Iterator<Item = (&'a Edge, Check<'a>)> {
        self.0
            .iter()
            .filter(move |e| e.to.0 == doc.app && e.to.1 == doc.doctype)
            .filter_map(move |e| e.check(&doc.data, next).map(|c| (e, c)))
    }
}
#[derive(Clone, Copy, Debug, PartialEq)]
pub(super) enum Check<'a> {
    Code,
    Date(&'a str, &'a str),
}
impl Check<'_> {
    pub fn error(self) -> EngineError {
        EngineError::Conflict(
            match self {
                Self::Code => "Mã đã được sử dụng. Hãy giữ nguyên mã danh mục.",
                Self::Date(..) => "Ngày mới nằm sau ngày của chứng từ liên quan.",
            }
            .into(),
        )
    }
    pub fn conflicts(self, status: DocumentState, data: &Value) -> bool {
        match self {
            Self::Code => true,
            Self::Date(k, day) => {
                status != DocumentState::Cancelled
                    && !text(data, k).is_empty()
                    && text(data, k) < day
            }
        }
    }
}
impl Edge {
    fn check<'a>(&'a self, before: &Value, after: &'a Value) -> Option<Check<'a>> {
        if self.codes.iter().any(|k| text(before, k) != text(after, k)) {
            return Some(Check::Code);
        }
        let (source, target) = self.dates.as_ref()?;
        let day = text(after, target);
        (day > text(before, target)).then_some(Check::Date(source, day))
    }
    pub fn aliases(&self, doc: &DocumentRecord) -> Vec<String> {
        let mut keys = vec![doc.id.to_string()];
        keys.extend(doc.doc_no.clone());
        keys.extend(
            self.codes
                .iter()
                .map(|k| text(&doc.data, k))
                .filter(|v| !v.is_empty())
                .map(str::to_owned),
        );
        keys
    }
}
#[cfg(test)]
#[path = "reference_tests.rs"]
mod tests;
