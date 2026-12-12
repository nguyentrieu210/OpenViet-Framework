use super::DocumentService;
use crate::{
    auth::Principal,
    authz::Action,
    error::{EngineError, Result},
    platform::{PlatformRecord, RecordScope},
};
use chrono::Utc;
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, BTreeSet};

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Unit {
    pub code: String,
    pub name: String,
    pub kind: String,
    pub parent: Option<String>,
    pub manager: Option<String>,
    pub members: Vec<String>,
    // Exact Link value in the document store, independent of the unit's display code.
    pub link_value: Option<String>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct DepartmentFilter {
    pub role: String,
    pub app: String,
    pub doctype: String,
    pub field: String,
    pub descendants: bool,
}

#[derive(Clone, Default, Debug, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Structure {
    pub revision: Option<i64>,
    pub units: Vec<Unit>,
    pub filters: Vec<DepartmentFilter>,
}

const KIND: &str = "org_structure";

impl Structure {
    fn validate(&self, users: &BTreeSet<String>) -> Result<()> {
        let fail = |s: &str| EngineError::BadRequest(s.to_string());
        if self.units.len() > 100 || self.filters.len() > 32 {
            return Err(fail("maximum 100 units or 32 scope rules"));
        }
        let mut codes = BTreeMap::new();
        let mut links = BTreeSet::new();
        for u in &self.units {
            if !crate::platform::valid_key(&u.code)
                || codes.insert(&u.code, u.parent.as_ref()).is_some()
                || u.name.trim().is_empty()
                || u.name.len() > 200
                || !matches!(
                    u.kind.as_str(),
                    "company" | "branch" | "department" | "team"
                )
                || u.link_value.as_ref().is_some_and(|v| {
                    v.trim().is_empty() || v.trim() != v || v.len() > 200 || !links.insert(v)
                })
            {
                return Err(fail(
                    "invalid or duplicate unit code, name, kind or Link value",
                ));
            }
            if u.members.iter().collect::<BTreeSet<_>>().len() != u.members.len()
                || u.members.iter().any(|member| !users.contains(member))
                || u.manager.as_ref().is_some_and(|id| !u.members.contains(id))
            {
                return Err(fail(
                    "unit members must be active system users and include the manager",
                ));
            }
        }
        for u in &self.units {
            let mut current = Some(&u.code);
            let mut visited = BTreeSet::new();
            while let Some(id) = current {
                if !visited.insert(id) {
                    return Err(fail("organization cycle"));
                }
                current = *codes.get(id).ok_or_else(|| fail("unknown parent"))?;
            }
        }
        let mut targets = BTreeSet::new();
        for f in &self.filters {
            if f.role == "admin" || !targets.insert((&f.role, &f.app, &f.doctype, &f.field)) {
                return Err(fail("invalid or duplicate role scope"));
            }
        }
        Ok(())
    }

    fn scopes(&self, actor: &Principal) -> Vec<RecordScope> {
        let roles = actor.role_names();
        let own: BTreeSet<_> = self
            .units
            .iter()
            .filter(|u| u.members.iter().any(|id| id == actor.user_id()))
            .map(|u| &u.code)
            .collect();
        let mut below = own.clone();
        loop {
            let before = below.len();
            for u in &self.units {
                if u.parent.as_ref().is_some_and(|p| below.contains(p)) {
                    below.insert(&u.code);
                }
            }
            if before == below.len() {
                break;
            }
        }
        self.filters
            .iter()
            .filter(|f| roles.contains(&f.role.as_str()))
            .map(|f| {
                let visible = if f.descendants { &below } else { &own };
                RecordScope {
                    app: f.app.clone(),
                    doctype: f.doctype.clone(),
                    field: f.field.clone(),
                    allowed_values: self
                        .units
                        .iter()
                        .filter(|u| visible.contains(&u.code))
                        .filter_map(|u| u.link_value.clone())
                        .collect(),
                }
            })
            .collect()
    }
}

impl DocumentService {
    async fn current_structure(&self, actor: &Principal) -> Result<Structure> {
        let Some(row) = self
            .store
            .platform_record(actor.tenant_id(), KIND, "current")
            .await?
        else {
            return Ok(Structure::default());
        };
        let mut data: Structure =
            serde_json::from_value(row.payload).map_err(|_| EngineError::Denied)?;
        data.revision = Some(row.revision);
        Ok(data)
    }

    pub(super) async fn organization_scopes(&self, actor: &Principal) -> Result<Vec<RecordScope>> {
        if actor.capability_role_names().contains(&"admin") {
            return Ok(Vec::new());
        }
        Ok(self.current_structure(actor).await?.scopes(actor))
    }

    pub async fn organization_structure(&self, actor: &Principal) -> Result<Structure> {
        self.authorizer.authorize(
            actor,
            actor.tenant_id(),
            "_system",
            KIND,
            None,
            Action::ManageSchema,
        )?;
        self.current_structure(actor).await
    }

    pub async fn save_organization_structure(
        &self,
        actor: &Principal,
        mut input: Structure,
    ) -> Result<Structure> {
        let users = self
            .list_tenant_users(actor)
            .await?
            .into_iter()
            .filter(|u| u.status == "active" && u.user_type == "system")
            .map(|u| u.user_id)
            .collect();
        input.validate(&users)?;
        crate::platform::validate_revision(input.revision)?;
        for f in &input.filters {
            if !self.role_is_assignable(actor.tenant_id(), &f.role).await? {
                return Err(EngineError::BadRequest("unknown role".into()));
            }
            let (_, registered) = self
                .resolve_standalone_doctype(actor.tenant_id(), &f.app, &f.doctype)
                .await?;
            if !registered.metadata.fields.iter().any(|field| {
                field.name == f.field
                    && field.field_type == ovf_core::FieldType::Link
                    && !field
                        .target_doctype
                        .as_deref()
                        .is_some_and(|t| t.starts_with('@'))
            }) {
                return Err(EngineError::BadRequest("expected a Link field".into()));
            }
        }
        let expected = input.revision;
        let revision = expected.unwrap_or(0) + 1;
        input.revision = Some(revision);
        let row = PlatformRecord {
            tenant_id: actor.tenant_id(),
            kind: KIND.into(),
            key: "current".into(),
            scope: String::new(),
            revision,
            updated_by: actor.user_id().into(),
            updated_at: Utc::now(),
            payload: serde_json::to_value(&input)
                .map_err(|e| EngineError::Internal(e.to_string()))?,
        };
        self.store.save_platform_record(row, expected, None).await?;
        Ok(input)
    }
}
