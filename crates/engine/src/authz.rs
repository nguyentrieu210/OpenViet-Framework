use crate::auth::Principal;
use crate::error::{EngineError, Result};
use cedar_policy::{
    Authorizer, Context, Decision, Entities, EntityId, EntityTypeName, EntityUid, PolicySet,
    Request,
};
use serde_json::json;
use std::str::FromStr;
use uuid::Uuid;

const POLICY_SOURCE: &str = include_str!("../policies/document.cedar");

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Action {
    List,
    Read,
    Create,
    Update,
    Submit,
    Cancel,
    Audit,
    Workflow,
    Outbox,
    ManageSchema,
}

impl Action {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::List => "list",
            Self::Read => "read",
            Self::Create => "create",
            Self::Update => "update",
            Self::Submit => "submit",
            Self::Cancel => "cancel",
            Self::Audit => "audit",
            Self::Workflow => "workflow",
            Self::Outbox => "outbox",
            Self::ManageSchema => "manage_schema",
        }
    }
}

pub struct CedarAuthorizer {
    policies: PolicySet,
    app_roles: std::collections::BTreeMap<String, String>,
}

impl CedarAuthorizer {
    pub fn new() -> Result<Self> {
        let policies: PolicySet = POLICY_SOURCE
            .parse()
            .map_err(|e: cedar_policy::ParseErrors| EngineError::Internal(e.to_string()))?;
        Ok(Self { policies, app_roles: Default::default() })
    }

    /// Native suites can require an additional business role for sensitive modules.
    /// This guard can only narrow grants. Cedar still checks the requested action.
    pub fn require_app_role(mut self, app: &str, role: &str) -> Self {
        self.app_roles.insert(app.to_owned(), role.to_owned());
        self
    }

    pub fn authorize(
        &self,
        actor: &Principal,
        resource_tenant: Uuid,
        app: &str,
        doctype: &str,
        doc_id: Option<Uuid>,
        action: Action,
    ) -> Result<()> {
        if let Some(role) = self.app_roles.get(app) {
            if !actor.capability_role_names().contains(&"admin")
                && !actor.role_names().contains(&role.as_str())
            {
                return Err(EngineError::Denied);
            }
        }
        let uid = |kind: &str, id: &str| -> Result<EntityUid> {
            let ty =
                EntityTypeName::from_str(kind).map_err(|e| EngineError::Internal(e.to_string()))?;
            let eid = EntityId::from_str(id).expect("EntityId parsing is infallible");
            Ok(EntityUid::from_type_name_and_id(ty, eid))
        };

        let resource_id = match doc_id {
            Some(id) => format!("{resource_tenant}:{app}:{doctype}:{id}"),
            None => format!("{resource_tenant}:{app}:{doctype}"),
        };

        let context = Context::from_json_value(
            json!({
                "actor_tenant": actor.tenant_id().to_string(),
                "resource_tenant": resource_tenant.to_string(),
                "roles": actor.capability_role_names(),
                "app": app,
                "doctype": doctype,
                "action_name": action.as_str(),
            }),
            None,
        )
        .map_err(|e| EngineError::Internal(e.to_string()))?;

        let request = Request::new(
            uid("User", actor.user_id())?,
            uid("Action", action.as_str())?,
            uid("Document", &resource_id)?,
            context,
            None,
        )
        .map_err(|e| EngineError::Internal(e.to_string()))?;

        let response =
            Authorizer::new().is_authorized(&request, &self.policies, &Entities::empty());
        if response.decision() == Decision::Allow
            && response.diagnostics().errors().next().is_none()
        {
            Ok(())
        } else {
            Err(EngineError::Denied)
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::auth::Role;

    #[test]
    fn restricted_module_requires_membership_and_tenant() {
        let authz = CedarAuthorizer::new().unwrap().require_app_role("vault", "custodian");
        let t = Uuid::new_v4();
        let editor = Principal::from_verified(t, "staff".into(), [Role::Editor]).unwrap();
        let admin = Principal::from_verified(t, "admin".into(), [Role::Admin]).unwrap();
        for action in [Action::List, Action::Read, Action::Create, Action::Audit] {
            assert!(authz.authorize(&editor, t, "vault", "Entry", None, action).is_err());
            assert!(authz.authorize(&admin, t, "vault", "Entry", None, action).is_ok());
            assert!(authz.authorize(&admin, Uuid::new_v4(), "vault", "Entry", None, action).is_err());
        }
    }

    #[test]
    fn enforce_roles_and_tenant_isolation() {
        let authz = CedarAuthorizer::new().unwrap();
        let tenant_a = Uuid::new_v4();
        let tenant_b = Uuid::new_v4();

        let viewer = Principal::from_verified(tenant_a, "v1".into(), [Role::Viewer]).unwrap();
        let editor = Principal::from_verified(tenant_a, "e1".into(), [Role::Editor]).unwrap();
        let approver = Principal::from_verified(tenant_a, "a1".into(), [Role::Approver]).unwrap();
        let admin = Principal::from_verified(tenant_a, "ad1".into(), [Role::Admin]).unwrap();

        // Viewer: read/list only
        assert!(authz
            .authorize(&viewer, tenant_a, "demo", "Task", None, Action::List)
            .is_ok());
        assert!(authz
            .authorize(&viewer, tenant_a, "demo", "Task", None, Action::Read)
            .is_ok());
        assert!(authz
            .authorize(&viewer, tenant_a, "demo", "Task", None, Action::Create)
            .is_err());
        assert!(authz
            .authorize(&viewer, tenant_a, "demo", "Task", None, Action::Submit)
            .is_err());

        // Editor: create/update/audit, no submit/cancel
        assert!(authz
            .authorize(
                &editor,
                tenant_a,
                "demo",
                "ExpenseClaim",
                None,
                Action::Create
            )
            .is_ok());
        assert!(authz
            .authorize(
                &editor,
                tenant_a,
                "demo",
                "ExpenseClaim",
                None,
                Action::Update
            )
            .is_ok());
        assert!(authz
            .authorize(
                &editor,
                tenant_a,
                "demo",
                "ExpenseClaim",
                None,
                Action::Audit
            )
            .is_ok());
        assert!(authz
            .authorize(
                &editor,
                tenant_a,
                "demo",
                "ExpenseClaim",
                None,
                Action::Submit
            )
            .is_err());
        assert!(authz
            .authorize(
                &editor,
                tenant_a,
                "demo",
                "ExpenseClaim",
                None,
                Action::Cancel
            )
            .is_err());

        // Approver: submit/cancel/read/list/audit, no create/update
        assert!(authz
            .authorize(
                &approver,
                tenant_a,
                "demo",
                "ExpenseClaim",
                None,
                Action::Submit
            )
            .is_ok());
        assert!(authz
            .authorize(
                &approver,
                tenant_a,
                "demo",
                "ExpenseClaim",
                None,
                Action::Cancel
            )
            .is_ok());
        assert!(authz
            .authorize(
                &approver,
                tenant_a,
                "demo",
                "ExpenseClaim",
                None,
                Action::Create
            )
            .is_err());

        // Admin: all in own tenant, denied cross-tenant
        assert!(authz
            .authorize(
                &admin,
                tenant_a,
                "demo",
                "ApprovalRequest",
                None,
                Action::Submit
            )
            .is_ok());
        assert!(authz
            .authorize(
                &admin,
                tenant_a,
                "custom",
                "Ticket",
                None,
                Action::ManageSchema
            )
            .is_ok());
        assert!(authz
            .authorize(
                &editor,
                tenant_a,
                "custom",
                "Ticket",
                None,
                Action::ManageSchema
            )
            .is_err());
        assert!(authz
            .authorize(
                &approver,
                tenant_a,
                "custom",
                "Ticket",
                None,
                Action::ManageSchema
            )
            .is_err());
        assert!(authz
            .authorize(
                &admin,
                tenant_b,
                "demo",
                "ApprovalRequest",
                None,
                Action::Read
            )
            .is_err());
        assert!(authz
            .authorize(
                &admin,
                tenant_b,
                "demo",
                "ApprovalRequest",
                None,
                Action::List
            )
            .is_err());
        assert!(authz
            .authorize(
                &admin,
                tenant_b,
                "custom",
                "Ticket",
                None,
                Action::ManageSchema
            )
            .is_err());
    }
}
