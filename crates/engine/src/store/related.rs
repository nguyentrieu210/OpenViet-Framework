//! Opt-in application invariants. Only trusted native callbacks see these records.
//! Peer sets are scoped to a single tenant and one resolved target (all its aliases).
use super::{DocumentRecord, DocumentState, EngineError, Result, Uuid, Value};

#[derive(Clone, Copy)]
pub struct RelatedRule {
    pub source: (&'static str, &'static str),
    /// The first link defines the peer group. The native predicate decides whether a reference applies.
    pub links: &'static [(&'static str, &'static str, &'static str)],
    pub accepts: fn(&Value) -> bool,
    pub peers: bool,
    pub protect_parent: bool,
    pub validate: fn(&Value, DocumentState, &[RelatedTarget], &[DocumentRecord]) -> Result<()>,
}

pub struct RelatedTarget {
    pub record: DocumentRecord,
    pub aliases: Vec<String>,
}
impl RelatedTarget {
    pub fn matches(&self, value: &Value) -> bool {
        value
            .as_str()
            .is_some_and(|v| self.aliases.iter().any(|a| a == v.trim()))
    }
    pub(super) fn new(record: DocumentRecord, mut aliases: Vec<String>) -> Self {
        aliases.push(record.id.to_string());
        aliases.extend(record.doc_no.iter().cloned());
        Self { record, aliases }
    }
}
pub(super) struct Mutation<'a> {
    pub tenant: Uuid,
    pub id: Option<Uuid>,
    pub app: &'a str,
    pub kind: &'a str,
    pub data: &'a Value,
    pub next: DocumentState,
}
impl<'a> Mutation<'a> {
    pub fn draft(
        tenant: Uuid,
        id: Option<Uuid>,
        app: &'a str,
        kind: &'a str,
        data: &'a Value,
    ) -> Self {
        Self {
            tenant,
            id,
            app,
            kind,
            data,
            next: DocumentState::Draft,
        }
    }
    pub fn transition(d: &'a DocumentRecord, next: DocumentState) -> Self {
        Self {
            tenant: d.tenant_id,
            id: Some(d.id),
            app: &d.app,
            kind: &d.doctype,
            data: &d.data,
            next,
        }
    }
}
impl RelatedRule {
    pub(super) fn applies(&self, m: &Mutation<'_>) -> bool {
        let Some(&(_, a, k)) = self.links.first() else {
            return false;
        };
        if m.next == DocumentState::Cancelled {
            return self.protect_parent && (m.app, m.kind) == (a, k);
        }
        (m.app, m.kind) == self.source && (self.accepts)(m.data)
    }
    pub(super) fn check(
        &self,
        m: &Mutation<'_>,
        targets: &[RelatedTarget],
        others: &[DocumentRecord],
    ) -> Result<()> {
        if others.len() > 10000 {
            return Err(EngineError::Conflict(
                "related record limit exceeded".into(),
            ));
        }
        if m.next == DocumentState::Cancelled {
            if others
                .iter()
                .any(|doc| doc.status == DocumentState::Submitted)
            {
                return Err(EngineError::Conflict(
                    "Còn chứng từ đã duyệt liên kết với hồ sơ này.".into(),
                ));
            }
            return Ok(());
        }
        (self.validate)(m.data, m.next, targets, others)
    }
}
pub(super) fn missing() -> EngineError {
    EngineError::Conflict("Liên kết đã thay đổi. Hãy kiểm tra lại.".into())
}
