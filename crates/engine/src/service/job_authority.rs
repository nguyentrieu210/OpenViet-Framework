//! Business jobs execute as their current directory-backed creator. The worker
//! supplies execution capacity and a tenant boundary, never replacement privileges.
use super::DocumentService;
use crate::auth::{Principal, Role};
use crate::authz::Action;
use crate::error::{EngineError, Result};
use uuid::Uuid;

impl DocumentService {
    /// Called only at an authenticated submission boundary. Legacy bootstrap
    /// administrators are materialized once so later revocation is authoritative.
    pub(super) async fn ensure_background_creator(&self, actor: &Principal) -> Result<Principal> {
        let actor = self.resolve_principal(actor.clone()).await?;
        self.authorizer.authorize(
            &actor,
            actor.tenant_id(),
            "_system",
            "jobs",
            None,
            Action::Outbox,
        )?;
        if !actor.can_access_workbench() {
            return Err(EngineError::Denied);
        }
        self.store.ensure_background_directory(&actor).await?;
        self.authoritative_background_creator(actor.tenant_id(), actor.user_id())
            .await
    }
    /// Deliberately starts with Viewer and requires a stored directory entry.
    /// A deleted/orphan creator can never fall back to saved or worker Admin claims.
    pub(super) async fn authoritative_background_creator(
        &self,
        tenant: Uuid,
        user: &str,
    ) -> Result<Principal> {
        let directory = self
            .store
            .read_tenant_user(tenant, user)
            .await?
            .ok_or(EngineError::Denied)?;
        if directory.status != "active" || directory.user_type != "system" {
            return Err(EngineError::Denied);
        }
        let actor = self
            .resolve_principal(Principal::from_verified(
                tenant,
                user.into(),
                [Role::Viewer],
            )?)
            .await?;
        self.authorizer
            .authorize(&actor, tenant, "_system", "jobs", None, Action::Outbox)?;
        Ok(actor)
    }
}
