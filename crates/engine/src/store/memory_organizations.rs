use super::{MemoryDocumentStore, MemoryState};
use crate::auth::{Principal, VerifiedIdentity};
use crate::error::{EngineError, Result};
use crate::model::TenantUserRecord;
use crate::organizations::*;
use crate::platform::PlatformRecord;
use async_trait::async_trait;
use chrono::Utc;
use serde_json::{json, Value};
use uuid::Uuid;

fn audit(state: &mut MemoryState, tenant: Uuid, actor: &str, action: &str, payload: Value) {
    let key = Uuid::new_v4().to_string();
    state.platform_records.insert(
        (tenant, "security_audit".into(), key.clone()),
        PlatformRecord {
            tenant_id: tenant,
            kind: "security_audit".into(),
            key,
            scope: "organizations".into(),
            revision: 1,
            payload: json!({"action":action,"details":payload}),
            updated_by: actor.into(),
            updated_at: Utc::now(),
        },
    );
}
fn profile(state: &mut MemoryState, tenant: Uuid, actor: &str, name: &str) {
    state
        .platform_records
        .entry((tenant, "organization_profile".into(), "organization".into()))
        .or_insert_with(|| PlatformRecord {
            tenant_id: tenant,
            kind: "organization_profile".into(),
            key: "organization".into(),
            scope: "".into(),
            revision: 1,
            payload: json!({"name":name}),
            updated_by: actor.into(),
            updated_at: Utc::now(),
        });
    state.tenant_index.insert(tenant, Utc::now());
}
fn membership(
    identity: &VerifiedIdentity,
    tenant: Uuid,
    user_id: String,
    origin: &str,
) -> OrganizationMembership {
    OrganizationMembership {
        tenant_id: tenant,
        identity_key: identity.identity_key().into(),
        issuer: identity.issuer().into(),
        subject: identity.subject().into(),
        user_id,
        origin: origin.into(),
        status: "active".into(),
        created_at: Utc::now(),
        updated_at: Utc::now(),
    }
}
fn existing(
    state: &MemoryState,
    identity: &VerifiedIdentity,
    tenant: Uuid,
) -> Result<Option<OrganizationMembership>> {
    let value = state
        .organization_memberships
        .get(&(identity.identity_key().into(), tenant))
        .cloned();
    if value.as_ref().is_some_and(|m| m.status != "active") {
        return Err(EngineError::Denied);
    }
    Ok(value)
}
fn add_user(
    state: &mut MemoryState,
    identity: &VerifiedIdentity,
    member: &OrganizationMembership,
    name: String,
    roles: Vec<String>,
    user_type: String,
    actor: &str,
) {
    state
        .tenant_users
        .entry((member.tenant_id, member.user_id.clone()))
        .or_insert_with(|| TenantUserRecord {
            tenant_id: member.tenant_id,
            user_id: member.user_id.clone(),
            display_name: name,
            email: if identity.email_verified() {
                identity.email().map(str::to_string)
            } else {
                None
            },
            roles,
            status: "active".into(),
            user_type,
            updated_by: actor.into(),
            updated_at: Utc::now(),
        });
}
fn active_directory(state: &MemoryState, member: &OrganizationMembership) -> Result<()> {
    if member.status != "active"
        || state
            .tenant_users
            .get(&(member.tenant_id, member.user_id.clone()))
            .is_none_or(|u| u.status != "active")
    {
        return Err(EngineError::Denied);
    }
    Ok(())
}

pub(super) fn directory_admin(state: &MemoryState, tenant: Uuid, user: &str) -> bool {
    if state
        .organization_memberships
        .values()
        .any(|m| m.tenant_id == tenant && m.user_id == user && m.status != "active")
    {
        return false;
    }
    state
        .tenant_users
        .get(&(tenant, user.into()))
        .is_some_and(|u| {
            u.status == "active"
                && u.user_type == "system"
                && u.roles.iter().any(|r| {
                    r == "admin"
                        || state
                            .platform_records
                            .get(&(tenant, "role".into(), r.clone()))
                            .is_some_and(|p| {
                                p.payload["enabled"] == true
                                    && p.payload["capability_roles"]
                                        .as_array()
                                        .is_some_and(|roles| roles.iter().any(|r| r == "admin"))
                            })
                })
        })
}

pub(super) fn directory_user(state: &MemoryState, user: &TenantUserRecord) -> TenantUserRecord {
    let mut result = user.clone();
    if user.status == "active" && !state.account_names.is_empty() {
        let name = state.organization_memberships.values()
            .find(|m| m.tenant_id == user.tenant_id && m.user_id == user.user_id && m.status == "active")
            .and_then(|m| state.account_names.get(&m.identity_key));
        if let Some(name) = name {
            result.display_name.clone_from(&name.display_name);
        }
    }
    result
}

#[async_trait]
impl OrganizationStore for MemoryDocumentStore {
    async fn account_appearance(&self, key: &str) -> Result<Option<AccountAppearance>> {
        Ok(self.state.read().await.account_appearances.get(key).cloned())
    }

    async fn set_account_appearance(&self, key: &str, value: AccountAppearance) -> Result<AccountAppearance> {
        let mut state = self.state.write().await;
        let next = value.change(state.account_appearances.get(key).cloned())?;
        state.account_appearances.insert(key.into(), next.clone());
        Ok(next)
    }

    async fn account_name(&self, key: &str) -> Result<Option<AccountName>> {
        Ok(self.state.read().await.account_names.get(key).cloned())
    }
    async fn set_account_name(&self, key: &str, revision: i64, name: String) -> Result<AccountName> {
        let mut state = self.state.write().await;
        let next = AccountName::change(state.account_names.get(key).cloned(), revision, name)?;
        state.account_names.insert(key.into(), next.clone());
        Ok(next)
    }
    async fn identity_avatar(&self, key: &str) -> Result<IdentityAvatar> {
        Ok(self.state.read().await.avatars.get(key).cloned().unwrap_or_default())
    }
    async fn update_identity_avatar(
        &self, key: &str, revision: i64, jpeg: Option<Vec<u8>>,
    ) -> Result<IdentityAvatar> {
        let mut state = self.state.write().await;
        let current = state.avatars.get(key).cloned().unwrap_or_default();
        let next = current.changed(revision, jpeg)?;
        state.avatars.insert(key.into(), next.clone());
        Ok(next)
    }
    async fn ensure_background_directory(&self, actor: &Principal) -> Result<()> {
        if !actor.capability_role_names().contains(&"admin") || !actor.can_access_workbench() {
            return Err(EngineError::Denied);
        }
        let mut state = self.state.write().await;
        let tenant = actor.tenant_id();
        let user = actor.user_id();
        if state.tenant_users.contains_key(&(tenant, user.into())) {
            return Ok(());
        }
        // A deleted managed or previously materialized creator is not a new
        // bootstrap identity. Never revive it from an old JWT's role claim.
        if state
            .organization_memberships
            .values()
            .any(|m| m.tenant_id == tenant && m.user_id == user)
            || state.platform_records.values().any(|r| {
                r.tenant_id == tenant
                    && r.kind == "security_audit"
                    && r.scope == "tenant_user"
                    && r.payload["key"] == user
            })
        {
            return Err(EngineError::Denied);
        }
        let record = TenantUserRecord {
            tenant_id: tenant,
            user_id: user.into(),
            display_name: user.into(),
            email: None,
            roles: actor.role_names().into_iter().map(str::to_string).collect(),
            status: "active".into(),
            user_type: "system".into(),
            updated_by: user.into(),
            updated_at: Utc::now(),
        };
        let key = Uuid::new_v4().to_string();
        state.platform_records.insert((tenant,"security_audit".into(),key.clone()),PlatformRecord{
            tenant_id:tenant,kind:"security_audit".into(),key,scope:"tenant_user".into(),revision:1,
            payload:json!({"key":user,"before":null,"after":record,"source":"authenticated_background_bootstrap"}),
            updated_by:user.into(),updated_at:record.updated_at,
        });
        state.tenant_users.insert((tenant, user.into()), record);
        Ok(())
    }

    async fn organization_memberships(
        &self,
        identity_key: &str,
    ) -> Result<Vec<OrganizationMembership>> {
        Ok(self
            .state
            .read()
            .await
            .organization_memberships
            .values()
            .filter(|m| m.identity_key == identity_key)
            .cloned()
            .collect())
    }
    async fn organization_membership_for_user(
        &self,
        tenant_id: Uuid,
        user_id: &str,
    ) -> Result<Option<OrganizationMembership>> {
        Ok(self
            .state
            .read()
            .await
            .organization_memberships
            .values()
            .find(|m| m.tenant_id == tenant_id && m.user_id == user_id)
            .cloned())
    }
    async fn register_legacy_organization(
        &self,
        identity: &VerifiedIdentity,
        actor: &Principal,
    ) -> Result<OrganizationMembership> {
        let mut state = self.state.write().await;
        if let Some(member) = existing(&state, identity, actor.tenant_id())? {
            active_directory(&state, &member)?;
            return Ok(member);
        }
        if state
            .organization_memberships
            .values()
            .any(|m| m.tenant_id == actor.tenant_id() && m.user_id == actor.user_id())
        {
            return Err(EngineError::Denied);
        }
        let member = membership(
            identity,
            actor.tenant_id(),
            actor.user_id().into(),
            "legacy",
        );
        add_user(
            &mut state,
            identity,
            &member,
            identity.display_name().unwrap_or(actor.user_id()).into(),
            actor.role_names().into_iter().map(str::to_string).collect(),
            actor.user_type().into(),
            actor.user_id(),
        );
        active_directory(&state, &member)?;
        profile(
            &mut state,
            actor.tenant_id(),
            actor.user_id(),
            &format!("Tổ chức {}", &actor.tenant_id().to_string()[..8]),
        );
        state.organization_memberships.insert(
            (member.identity_key.clone(), member.tenant_id),
            member.clone(),
        );
        audit(
            &mut state,
            member.tenant_id,
            actor.user_id(),
            "identity.legacy_linked",
            json!({"user_id":member.user_id,"issuer":identity.issuer()}),
        );
        Ok(member)
    }
    async fn create_organization(
        &self,
        identity: &VerifiedIdentity,
        input: &CreateOrganizationInput,
        request_hash: &str,
    ) -> Result<OrganizationMembership> {
        let mut state = self.state.write().await;
        let key = (
            identity.identity_key().into(),
            input.idempotency_key.clone(),
        );
        if let Some(previous) = state.organization_creations.get(&key) {
            if previous.request_hash != request_hash {
                return Err(EngineError::Conflict(
                    "idempotency key was used with different organization details".into(),
                ));
            }
            let member =
                existing(&state, identity, previous.tenant_id)?.ok_or(EngineError::Denied)?;
            active_directory(&state, &member)?;
            return Ok(member);
        }
        if state
            .organization_creations
            .values()
            .filter(|c| c.identity_key == identity.identity_key())
            .count()
            >= MAX_ORGANIZATIONS_PER_IDENTITY
        {
            return Err(EngineError::Conflict(
                "organization creation limit reached".into(),
            ));
        }
        let tenant = Uuid::new_v4();
        let member = membership(identity, tenant, identity.directory_user_id(), "owner");
        add_user(
            &mut state,
            identity,
            &member,
            input.display_name.clone(),
            vec!["admin".into()],
            "system".into(),
            &member.user_id,
        );
        profile(&mut state, tenant, &member.user_id, &input.name);
        state
            .organization_memberships
            .insert((member.identity_key.clone(), tenant), member.clone());
        state.organization_creations.insert(
            key,
            OrganizationCreation {
                identity_key: identity.identity_key().into(),
                idempotency_key: input.idempotency_key.clone(),
                request_hash: request_hash.into(),
                tenant_id: tenant,
            },
        );
        audit(
            &mut state,
            tenant,
            &member.user_id,
            "organization.created",
            json!({"name":input.name}),
        );
        Ok(member)
    }
    async fn organization_invitations(
        &self,
        tenant_id: Uuid,
    ) -> Result<Vec<OrganizationInvitation>> {
        let state = self.state.read().await;
        let mut values: Vec<_> = state
            .organization_invitations
            .values()
            .filter(|i| i.tenant_id == tenant_id)
            .cloned()
            .collect();
        values.sort_by_key(|i| std::cmp::Reverse(i.created_at));
        values.truncate(500);
        Ok(values)
    }
    async fn save_organization_invitation(
        &self,
        invitation: OrganizationInvitation,
    ) -> Result<OrganizationInvitation> {
        let mut state = self.state.write().await;
        if !directory_admin(&state, invitation.tenant_id, &invitation.created_by) {
            return Err(EngineError::Denied);
        }
        if state
            .organization_invitations
            .values()
            .filter(|i| {
                i.tenant_id == invitation.tenant_id
                    && i.status == "pending"
                    && i.expires_at > Utc::now()
            })
            .count()
            >= 500
        {
            return Err(EngineError::Conflict("too many pending invitations".into()));
        }
        audit(
            &mut state,
            invitation.tenant_id,
            &invitation.created_by,
            "organization.invited",
            json!({"invitation_id":invitation.id,"email":invitation.recipient_email,"subject":invitation.recipient_subject,"roles":invitation.roles,"user_type":invitation.user_type}),
        );
        state
            .organization_invitations
            .insert(invitation.token_hash.clone(), invitation.clone());
        Ok(invitation)
    }
    async fn find_organization_invitation(
        &self,
        token_hash: &str,
    ) -> Result<Option<OrganizationInvitation>> {
        Ok(self
            .state
            .read()
            .await
            .organization_invitations
            .get(token_hash)
            .cloned())
    }
    async fn revoke_organization_invitation(
        &self,
        tenant_id: Uuid,
        id: Uuid,
        actor_id: &str,
    ) -> Result<()> {
        let mut state = self.state.write().await;
        if !directory_admin(&state, tenant_id, actor_id) {
            return Err(EngineError::Denied);
        }
        let invitation = state
            .organization_invitations
            .values_mut()
            .find(|i| i.tenant_id == tenant_id && i.id == id)
            .ok_or(EngineError::NotFound)?;
        if invitation.status == "accepted" {
            return Err(EngineError::Conflict(
                "accepted invitations are immutable; revoke the member instead".into(),
            ));
        }
        invitation.status = "revoked".into();
        audit(
            &mut state,
            tenant_id,
            actor_id,
            "organization.invitation_revoked",
            json!({"invitation_id":id}),
        );
        Ok(())
    }
    async fn accept_organization_invitation(
        &self,
        identity: &VerifiedIdentity,
        token_hash: &str,
    ) -> Result<OrganizationMembership> {
        let mut state = self.state.write().await;
        let invitation = state
            .organization_invitations
            .get(token_hash)
            .cloned()
            .ok_or(EngineError::NotFound)?;
        validate_invitation_recipient(&invitation, identity)?;
        if invitation.status == "accepted" {
            if invitation.accepted_by.as_deref() != Some(identity.identity_key()) {
                return Err(EngineError::Denied);
            }
            let member =
                existing(&state, identity, invitation.tenant_id)?.ok_or(EngineError::Denied)?;
            active_directory(&state, &member)?;
            return Ok(member);
        }
        if invitation.status != "pending"
            || invitation.expires_at <= Utc::now()
            || !directory_admin(&state, invitation.tenant_id, &invitation.created_by)
        {
            return Err(EngineError::Denied);
        }
        let member = match existing(&state, identity, invitation.tenant_id)? {
            Some(member) => {
                active_directory(&state, &member)?;
                member
            }
            None => {
                let member = membership(
                    identity,
                    invitation.tenant_id,
                    identity.directory_user_id(),
                    "invitation",
                );
                if state
                    .tenant_users
                    .contains_key(&(member.tenant_id, member.user_id.clone()))
                {
                    return Err(EngineError::Conflict(
                        "directory identity already exists without a membership binding".into(),
                    ));
                }
                let name = invitation
                    .display_name
                    .clone()
                    .or_else(|| identity.display_name().map(str::to_string))
                    .or_else(|| identity.email().map(str::to_string))
                    .unwrap_or_else(|| identity.subject().into());
                add_user(
                    &mut state,
                    identity,
                    &member,
                    name,
                    invitation.roles.clone(),
                    invitation.user_type.clone(),
                    &invitation.created_by,
                );
                state.organization_memberships.insert(
                    (member.identity_key.clone(), member.tenant_id),
                    member.clone(),
                );
                member
            }
        };
        let accepted = state
            .organization_invitations
            .get_mut(token_hash)
            .ok_or(EngineError::NotFound)?;
        accepted.status = "accepted".into();
        accepted.accepted_by = Some(identity.identity_key().into());
        accepted.accepted_at = Some(Utc::now());
        audit(
            &mut state,
            member.tenant_id,
            &member.user_id,
            "organization.invitation_accepted",
            json!({"invitation_id":invitation.id,"user_id":member.user_id}),
        );
        Ok(member)
    }
    async fn save_organization_session(&self, session: OrganizationSession) -> Result<()> {
        let mut state = self.state.write().await;
        let member = state
            .organization_memberships
            .get(&(session.identity_key.clone(), session.tenant_id))
            .ok_or(EngineError::Denied)?;
        if member.user_id != session.user_id {
            return Err(EngineError::Denied);
        }
        active_directory(&state, member)?;
        state
            .organization_sessions
            .retain(|_, s| s.expires_at > Utc::now());
        let mut active: Vec<_> = state
            .organization_sessions
            .values()
            .filter(|s| {
                s.identity_key == session.identity_key
                    && s.tenant_id == session.tenant_id
                    && s.revoked_at.is_none()
            })
            .map(|s| (s.created_at, s.token_hash.clone()))
            .collect();
        active.sort();
        if active.len() >= 20 {
            for (_, key) in active.into_iter().take(1) {
                if let Some(s) = state.organization_sessions.get_mut(&key) {
                    s.revoked_at = Some(Utc::now());
                }
            }
        }
        state
            .organization_sessions
            .insert(session.token_hash.clone(), session);
        Ok(())
    }
    async fn organization_session(&self, token_hash: &str) -> Result<Option<OrganizationSession>> {
        Ok(self
            .state
            .read()
            .await
            .organization_sessions
            .get(token_hash)
            .cloned())
    }
    async fn revoke_organization_session(&self, token_hash: &str) -> Result<()> {
        if let Some(session) = self
            .state
            .write()
            .await
            .organization_sessions
            .get_mut(token_hash)
        {
            session.revoked_at = Some(Utc::now());
        }
        Ok(())
    }
    async fn revoke_organization_membership(
        &self,
        tenant_id: Uuid,
        user_id: &str,
        actor_id: &str,
    ) -> Result<()> {
        let mut state = self.state.write().await;
        if user_id == actor_id || !directory_admin(&state, tenant_id, actor_id) {
            return Err(EngineError::Denied);
        }
        let member = state
            .organization_memberships
            .values_mut()
            .find(|m| m.tenant_id == tenant_id && m.user_id == user_id)
            .ok_or(EngineError::NotFound)?;
        member.status = "revoked".into();
        member.updated_at = Utc::now();
        if let Some(user) = state.tenant_users.get_mut(&(tenant_id, user_id.into())) {
            user.status = "suspended".into();
            user.updated_at = Utc::now();
            user.updated_by = actor_id.into();
        }
        for session in state
            .organization_sessions
            .values_mut()
            .filter(|s| s.tenant_id == tenant_id && s.user_id == user_id)
        {
            session.revoked_at = Some(Utc::now());
        }
        audit(
            &mut state,
            tenant_id,
            actor_id,
            "organization.member_revoked",
            json!({"user_id":user_id}),
        );
        Ok(())
    }
}
