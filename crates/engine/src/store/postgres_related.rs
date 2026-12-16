use super::*;
use crate::store::related::{missing, Mutation, RelatedRule, RelatedTarget};
impl PgDocumentStore {
    pub fn with_related_rules(mut self, rules: &'static [RelatedRule]) -> Self {
        self.related = rules;
        self
    }
    pub(super) async fn related_check(
        &self,
        tx: &mut Transaction<'_, Postgres>,
        m: Mutation<'_>,
    ) -> Result<()> {
        self.check_references(tx, &m).await?;
        for rule in self.related.iter().filter(|r| r.applies(&m)) {
            let mut targets = Vec::new();
            for &(field, a, k) in rule.links {
                let cancel = m.next == DocumentState::Cancelled;
                let raw = m.data[field].as_str().unwrap_or_default().trim();
                let id = if cancel {
                    m.id.ok_or_else(missing)?
                } else {
                    resolve_unique_link(tx, m.tenant, a, k, raw)
                        .await?
                        .ok_or_else(missing)?
                };
                // A parent lock serializes sibling writes and cancellation. Subsequent
                // statements must see the state committed while waiting for the lock.
                require_read_committed(tx).await?;
                let parent = Self::fetch_doc(tx, m.tenant, a, k, id, true).await?;
                if parent.status == DocumentState::Cancelled
                    || (!cancel && resolve_unique_link(tx, m.tenant, a, k, raw).await? != Some(id))
                {
                    return Err(missing());
                }
                let aliases=sqlx::query_scalar::<_,String>("SELECT field_value FROM ovf.document_unique WHERE tenant_id=$1 AND document_id=$2 AND field_name NOT LIKE '@%'")
                    .bind(m.tenant).bind(id).fetch_all(&mut **tx).await?;
                targets.push(RelatedTarget::new(parent, aliases));
                if cancel {
                    break;
                }
            }
            let others = if rule.peers || m.next == DocumentState::Cancelled {
                let sql=format!("SELECT {DOC_COLS} FROM ovf.live_document WHERE tenant_id=$1 AND app=$2 AND doctype=$3 AND status<>'cancelled' AND id IS DISTINCT FROM $4 AND btrim(data->>($5::text),$7)=ANY($6::text[]) LIMIT 10001");
                sqlx::query_as::<_, PgDocumentRow>(&sql)
                    .bind(m.tenant)
                    .bind(rule.source.0)
                    .bind(rule.source.1)
                    .bind(m.id)
                    .bind(rule.links[0].0)
                    .bind(&targets[0].aliases)
                    .bind(WHITESPACE)
                    .fetch_all(&mut **tx)
                    .await?
                    .into_iter()
                    .map(DocumentRecord::try_from)
                    .collect::<Result<Vec<_>>>()?
            } else {
                Vec::new()
            };
            rule.check(&m, &targets, &others)?;
        }
        Ok(())
    }
}

use crate::store::{references::Check, ReferenceCatalog};
async fn require_read_committed(tx: &mut Transaction<'_, Postgres>) -> Result<()> {
    let isolation: String = sqlx::query_scalar("SHOW transaction_isolation")
        .fetch_one(&mut **tx)
        .await?;
    if isolation != "read committed" {
        return Err(EngineError::Conflict(
            "related checks require read committed".into(),
        ));
    }
    Ok(())
}
impl PgDocumentStore {
    pub fn with_references(mut self, catalog: ReferenceCatalog) -> Self {
        self.references = catalog;
        self
    }
    async fn check_references(
        &self,
        tx: &mut Transaction<'_, Postgres>,
        m: &Mutation<'_>,
    ) -> Result<()> {
        let mut locks = BTreeSet::new();
        for (a, k, raw) in self.references.links(m) {
            let id = resolve_unique_link(tx, m.tenant, a, k, raw)
                .await?
                .ok_or_else(missing)?;
            locks.insert((a, k, id, raw));
        }
        if !locks.is_empty() {
            require_read_committed(tx).await?;
        }
        // Lock in stable order, including siblings that refer to the same two
        // masters in reverse order. Never upgrade a shared lock in a later rule.
        for (a, k, id, raw) in locks {
            Self::fetch_doc(tx, m.tenant, a, k, id, true).await?;
            if resolve_unique_link(tx, m.tenant, a, k, raw).await? != Some(id) {
                return Err(missing());
            }
        }
        for code in self.references.codes(m) {
            if resolve_unique_link(tx, m.tenant, m.app, m.kind, code)
                .await?
                .is_some_and(|id| Some(id) != m.id)
            {
                return Err(missing());
            }
        }
        Ok(())
    }
    // Called after locking the master. Only return existence, never linked content.
    pub(super) async fn check_incoming(
        &self,
        tx: &mut Transaction<'_, Postgres>,
        doc: &DocumentRecord,
        next: &Value,
    ) -> Result<()> {
        let mut changes = self.references.changes(doc, next).peekable();
        if changes.peek().is_none() {
            return Ok(());
        }
        require_read_committed(tx).await?;
        for (edge, check) in changes {
            let (key, date) = match check {
                Check::Code => (None, None),
                Check::Date(k, d) => (Some(k), Some(d)),
            };
            let found:bool=sqlx::query_scalar(
            "SELECT EXISTS(SELECT 1 FROM ovf.live_document WHERE tenant_id=$1 AND app=$2 AND doctype=$3
             AND btrim(data->>($4::text),$6)=ANY($5::text[])
             AND ($7::text IS NULL OR (status<>'cancelled' AND NULLIF(btrim(data->>($7::text),$6),'') COLLATE \"C\" < $8::text)))")
            .bind(doc.tenant_id).bind(&edge.from.0).bind(&edge.from.1).bind(&edge.field)
            .bind(edge.aliases(doc)).bind(WHITESPACE).bind(key).bind(date).fetch_one(&mut **tx).await?;
            if found {
                return Err(check.error());
            }
        }
        Ok(())
    }
}
// Match str::trim for historical Link values too.
const WHITESPACE:&str=" \t\n\r\x0b\x0c\u{85}\u{a0}\u{1680}\u{2000}\u{2001}\u{2002}\u{2003}\u{2004}\u{2005}\u{2006}\u{2007}\u{2008}\u{2009}\u{200a}\u{2028}\u{2029}\u{202f}\u{205f}\u{3000}";
