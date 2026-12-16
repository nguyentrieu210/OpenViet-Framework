use super::*;
use crate::store::related::{missing, Mutation, RelatedRule, RelatedTarget};
impl MemoryDocumentStore {
    pub fn with_related_rules(mut self, rules: &'static [RelatedRule]) -> Self {
        self.related = rules;
        self
    }
    pub(super) fn related_check(&self, state: &MemoryState, m: Mutation<'_>) -> Result<()> {
        self.check_references(state, &m)?;
        for rule in self.related.iter().filter(|r| r.applies(&m)) {
            let mut targets = Vec::new();
            for &(field, a, k) in rule.links {
                let cancel = m.next == DocumentState::Cancelled;
                let id = if cancel {
                    m.id.ok_or_else(missing)?
                } else {
                    let raw = m.data[field].as_str().ok_or_else(missing)?.trim();
                    resolve_unique_link(state, m.tenant, a, k, raw)?.ok_or_else(missing)?
                };
                let doc = state.docs.get(&(m.tenant, id)).ok_or_else(missing)?;
                let aliases = state
                    .uniques
                    .iter()
                    .filter(|((t, _, _, f, _), owner)| {
                        *t == m.tenant && **owner == id && !f.starts_with('@')
                    })
                    .map(|((_, _, _, _, v), _)| v.clone())
                    .collect();
                targets.push(RelatedTarget::new(doc.clone(), aliases));
                if cancel {
                    break;
                }
            }
            let others = if rule.peers || m.next == DocumentState::Cancelled {
                state
                    .docs
                    .values()
                    .filter(|d| {
                        d.tenant_id == m.tenant
                            && Some(d.id) != m.id
                            && (d.app.as_str(), d.doctype.as_str()) == rule.source
                            && d.status != DocumentState::Cancelled
                            && targets[0].matches(&d.data[rule.links[0].0])
                    })
                    .take(10001)
                    .cloned()
                    .collect()
            } else {
                Vec::new()
            };
            rule.check(&m, &targets, &others)?;
        }
        Ok(())
    }
}

use crate::store::ReferenceCatalog;
impl MemoryDocumentStore {
    pub fn with_references(mut self, catalog: ReferenceCatalog) -> Self {
        self.references = catalog;
        self
    }
    fn check_references(&self, state: &MemoryState, m: &Mutation<'_>) -> Result<()> {
        for (a, k, raw) in self.references.links(m) {
            resolve_unique_link(state, m.tenant, a, k, raw)?.ok_or_else(missing)?;
        }
        for code in self.references.codes(m) {
            if resolve_unique_link(state, m.tenant, m.app, m.kind, code)?
                .is_some_and(|id| Some(id) != m.id)
            {
                return Err(missing());
            }
        }
        Ok(())
    }
    pub(super) fn check_incoming(
        &self,
        state: &MemoryState,
        doc: &DocumentRecord,
        next: &Value,
    ) -> Result<()> {
        for (edge, check) in self.references.changes(doc, next) {
            let keys = edge.aliases(doc);
            if state.docs.values().any(|r| {
                r.tenant_id == doc.tenant_id
                    && r.app == edge.from.0
                    && r.doctype == edge.from.1
                    && keys
                        .iter()
                        .any(|k| k == crate::store::references::text(&r.data, &edge.field))
                    && check.conflicts(r.status, &r.data)
            }) {
                return Err(check.error());
            }
        }
        Ok(())
    }
}
