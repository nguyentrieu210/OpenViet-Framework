use super::DocumentService;
use crate::auth::{Principal, Role, VerifiedIdentity};
use crate::error::{EngineError, Result};
use crate::organizations::*;
use crate::platform::RoleProfile;
use chrono::{Duration, Utc};
use std::collections::BTreeSet;
use uuid::Uuid;

fn admin(actor: &Principal) -> Result<()> {
    if actor.can_access_workbench() && actor.capability_role_names().contains(&"admin") {
        Ok(())
    } else {
        Err(EngineError::Denied)
    }
}
fn secret(prefix: &str) -> String {
    // Two independent OS-random UUIDv4 values provide 244 random bits.
    format!(
        "{prefix}{}{}",
        Uuid::new_v4().simple(),
        Uuid::new_v4().simple()
    )
}
fn valid_secret(token: &str, prefix: &str) -> bool {
    token
        .strip_prefix(prefix)
        .is_some_and(|v| v.len() == 64 && v.bytes().all(|b| b.is_ascii_hexdigit()))
}
impl DocumentService {
    pub async fn account_appearance(&self, identity: &VerifiedIdentity) -> Result<Option<AccountAppearance>> {
        identity.require_live()?;
        self.store.account_appearance(identity.identity_key()).await
    }

    pub async fn set_account_appearance(
        &self, identity: &VerifiedIdentity, value: AccountAppearance,
    ) -> Result<AccountAppearance> {
        identity.require_live()?;
        if !matches!(value.theme.as_str(), "light" | "dark" | "enterprise")
            || !matches!(value.palette.as_str(), "classic" | "rose" | "iris" | "sky" | "mint" | "amber" | "dusk")
            || !(0..i64::MAX).contains(&value.revision)
        {
            return Err(EngineError::BadRequest("Giao diện không hợp lệ.".into()));
        }
        self.store.set_account_appearance(identity.identity_key(), value).await
    }

    pub async fn account_name(&self, identity: &VerifiedIdentity) -> Result<Option<AccountName>> {
        identity.require_live()?;
        self.store.account_name(identity.identity_key()).await
    }

    pub async fn set_account_name(
        &self, identity: &VerifiedIdentity, revision: i64, name: &str,
    ) -> Result<AccountName> {
        identity.require_live()?;
        let clean = name.split_whitespace().collect::<Vec<_>>().join(" ");
        if clean.is_empty() || clean.chars().count() > DISPLAY_NAME_LIMIT || clean.starts_with("identity:")
            || name.chars().any(|c| c.is_control() || matches!(c, '\u{202a}'..='\u{202e}' | '\u{2066}'..='\u{2069}')) {
            return Err(EngineError::BadRequest("Tên hiển thị cần từ 1 đến 200 ký tự hợp lệ.".into()));
        }
        self.store.set_account_name(identity.identity_key(), revision, clean).await
    }

    pub async fn identity_avatar(&self, identity: &VerifiedIdentity) -> Result<IdentityAvatar> {
        identity.require_live()?;
        self.store.identity_avatar(identity.identity_key()).await
    }
    pub async fn update_identity_avatar(
        &self, identity: &VerifiedIdentity, revision: i64, jpeg: Option<Vec<u8>>,
    ) -> Result<IdentityAvatar> {
        identity.require_live()?;
        if jpeg.as_ref().is_some_and(|data| data.is_empty() || data.len() > 131_072) {
            return Err(EngineError::BadRequest("invalid avatar size".into()));
        }
        self.store.update_identity_avatar(identity.identity_key(), revision, jpeg).await
    }
    /// A legacy tenant claim can select only its own verified tenant. Once a
    /// membership exists, its immutable issuer/subject binding wins over claims.
    pub async fn resolve_identity_tenant(&self, identity: &VerifiedIdentity) -> Result<Principal> {
        identity.require_live()?;
        let legacy = identity
            .legacy_principal()
            .ok_or(EngineError::IdentityAccessPending)?;
        if let Some(member) = self
            .store
            .organization_memberships(identity.identity_key())
            .await?
            .into_iter()
            .find(|m| m.tenant_id == legacy.tenant_id())
        {
            return self.resolve_organization_member(&member).await;
        }
        self.resolve_bound_principal(legacy.clone(), Some(identity.identity_key()))
            .await
    }
    /// Validate only the immutable account binding. No session or general API token is returned.
    pub async fn check_gateway_member(
        &self, tenant: uuid::Uuid, member: &str, account: &str, issuer: Option<&str>,
    ) -> Result<()> {
        let row = self.store.organization_membership_for_user(tenant, member).await?
            .ok_or(EngineError::Denied)?;
        if row.identity_key != account || issuer.is_some_and(|id| id != row.issuer)
            || !self.resolve_organization_member(&row).await?.can_access_workbench() {
            return Err(EngineError::Denied);
        }
        Ok(())
    }

    async fn resolve_organization_member(
        &self,
        member: &OrganizationMembership,
    ) -> Result<Principal> {
        Ok(self.resolve_member_profile(member).await?.0)
    }
    async fn resolve_member_profile(
        &self,
        member: &OrganizationMembership,
    ) -> Result<(Principal, String)> {
        if member.status != "active" {
            return Err(EngineError::Denied);
        }
        let user = self
            .store
            .read_tenant_user(member.tenant_id, &member.user_id)
            .await?
            .ok_or(EngineError::Denied)?;
        let actor = self
            .resolve_principal(Principal::from_verified(
                member.tenant_id,
                member.user_id.clone(),
                [Role::Viewer],
            )?)
            .await?;
        Ok((actor, user.display_name))
    }
    pub async fn enroll_legacy_identity(&self, identity: &VerifiedIdentity) -> Result<()> {
        if identity.legacy_principal().is_some() {
            let actor = self.resolve_identity_tenant(identity).await?;
            self.store
                .register_legacy_organization(identity, &actor)
                .await?;
        }
        Ok(())
    }
    async fn organization_summary(
        &self,
        member: &OrganizationMembership,
    ) -> Result<OrganizationSummary> {
        let name = self
            .store
            .platform_record(member.tenant_id, "organization_profile", "organization")
            .await?
            .and_then(|p| {
                p.payload
                    .get("name")
                    .and_then(serde_json::Value::as_str)
                    .map(str::to_string)
            })
            .unwrap_or_else(|| format!("Tổ chức {}", &member.tenant_id.to_string()[..8]));
        let (actor, display_name) = match self.resolve_member_profile(member).await {
            Ok((actor, name)) => (Some(actor), Some(name)),
            Err(EngineError::Denied | EngineError::IdentityAccessPending) => (None, None),
            Err(error) => return Err(error),
        };
        Ok(OrganizationSummary {
            tenant_id: member.tenant_id,
            name,
            user_id: member.user_id.clone(),
            display_name,
            status: if actor.is_some() {
                "active".into()
            } else {
                if member.status == "revoked" {
                    "revoked"
                } else {
                    "suspended"
                }
                .into()
            },
            roles: actor
                .as_ref()
                .map(|a| a.role_names().into_iter().map(str::to_string).collect())
                .unwrap_or_default(),
            user_type: actor
                .as_ref()
                .map(|a| a.user_type().into())
                .unwrap_or_else(|| "website".into()),
            can_access_workbench: actor.as_ref().is_some_and(Principal::can_access_workbench),
        })
    }
    pub async fn list_organizations(
        &self,
        identity: &VerifiedIdentity,
    ) -> Result<Vec<OrganizationSummary>> {
        Ok(self.identity_overview(identity).await?.0)
    }

    /// Before the first profile edit, use the oldest active owner name in the
    /// private shell. Never take a name assigned by an inviting organization.
    pub async fn identity_overview(
        &self,
        identity: &VerifiedIdentity,
    ) -> Result<(Vec<OrganizationSummary>, Option<String>)> {
        identity.require_live()?;
        // A suspended legacy tenant does not conceal the identity's other memberships.
        match self.enroll_legacy_identity(identity).await {
            Ok(()) | Err(EngineError::Denied | EngineError::IdentityAccessPending) => {}
            Err(error) => return Err(error),
        }
        let mut memberships = self.store.organization_memberships(identity.identity_key()).await?;
        memberships.sort_by_key(|item| (item.created_at, item.tenant_id));
        let mut fallback = None;
        let mut values = Vec::with_capacity(memberships.len());
        for member in memberships {
            let summary = self.organization_summary(&member).await?;
            if fallback.is_none() && member.origin == "owner" && summary.status == "active" {
                fallback = summary.display_name.clone().filter(|s| !s.trim().is_empty() && !s.starts_with("identity:"));
            }
            values.push(summary);
        }
        Ok((values, fallback.or_else(|| identity.display_name().map(str::to_owned))))
    }
    pub async fn create_organization(
        &self,
        identity: &VerifiedIdentity,
        mut input: CreateOrganizationInput,
    ) -> Result<IssuedOrganizationSession> {
        identity.require_live()?;
        input.name = input.name.trim().into();
        input.display_name = input.display_name.trim().into();
        for (label, value, limit) in [
            ("organization name", &input.name, 200),
            ("display name", &input.display_name, DISPLAY_NAME_LIMIT),
        ] {
            if value.is_empty()
                || value.chars().count() > limit
                || value.chars().any(char::is_control)
            {
                return Err(EngineError::BadRequest(format!(
                    "{label} must be 1..{limit} characters without control characters"
                )));
            }
        }
        if !(16..=128).contains(&input.idempotency_key.len())
            || !input
                .idempotency_key
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
        {
            return Err(EngineError::BadRequest(
                "idempotency_key must be 16..128 letters, digits, hyphens or underscores".into(),
            ));
        }
        let hash = credential_hash(
            &serde_json::to_string(&(&input.name, &input.display_name))
                .map_err(|e| EngineError::Internal(e.to_string()))?,
        );
        let member = self
            .store
            .create_organization(identity, &input, &hash)
            .await?;
        self.track_tenant(member.tenant_id).await;
        self.issue_organization_session(identity, member).await
    }
    pub async fn switch_organization(
        &self,
        identity: &VerifiedIdentity,
        tenant_id: Uuid,
    ) -> Result<IssuedOrganizationSession> {
        identity.require_live()?;
        match self.enroll_legacy_identity(identity).await {
            Ok(()) | Err(EngineError::Denied | EngineError::IdentityAccessPending) => {}
            Err(error) => return Err(error),
        }
        let member = self
            .store
            .organization_memberships(identity.identity_key())
            .await?
            .into_iter()
            .find(|m| m.tenant_id == tenant_id)
            .ok_or(EngineError::Denied)?;
        self.issue_organization_session(identity, member).await
    }
    async fn issue_organization_session(
        &self,
        identity: &VerifiedIdentity,
        member: OrganizationMembership,
    ) -> Result<IssuedOrganizationSession> {
        identity.require_live()?;
        let principal = self.resolve_organization_member(&member).await?;
        let organization = self.organization_summary(&member).await?;
        let token = secret(SESSION_PREFIX);
        let expires_at = identity
            .expires_at()
            .min(Utc::now() + Duration::seconds(SESSION_TTL_SECONDS));
        self.store
            .save_organization_session(OrganizationSession {
                token_hash: credential_hash(&token),
                tenant_id: member.tenant_id,
                identity_key: identity.identity_key().into(),
                user_id: member.user_id,
                issuer: identity.issuer().into(),
                subject: identity.subject().into(),
                email: identity.email().map(str::to_string),
                display_name: identity.display_name().map(str::to_string),
                email_verified: identity.email_verified(),
                source_expires_at: identity.expires_at(),
                expires_at,
                revoked_at: None,
                created_at: Utc::now(),
            })
            .await?;
        Ok(IssuedOrganizationSession {
            token,
            expires_at,
            organization,
            principal,
        })
    }
    async fn live_organization_session(&self, token: &str) -> Result<OrganizationSession> {
        if !valid_secret(token, SESSION_PREFIX) {
            return Err(EngineError::Unauthorized(
                "invalid organization session".into(),
            ));
        }
        let session = self
            .store
            .organization_session(&credential_hash(token))
            .await?
            .ok_or_else(|| EngineError::Unauthorized("unknown organization session".into()))?;
        if session.revoked_at.is_some()
            || session.expires_at <= Utc::now()
            || session.source_expires_at <= Utc::now()
        {
            return Err(EngineError::Unauthorized(
                "organization session expired or revoked".into(),
            ));
        }
        if session.identity()?.identity_key() != session.identity_key {
            return Err(EngineError::Denied);
        }
        Ok(session)
    }
    pub async fn organization_session_identity(&self, token: &str) -> Result<VerifiedIdentity> {
        self.organization_session_identity_for_issuer(token, None)
            .await
    }
    pub async fn organization_session_identity_for_issuer(
        &self,
        token: &str,
        issuer: Option<&str>,
    ) -> Result<VerifiedIdentity> {
        let session = self.live_organization_session(token).await?;
        if issuer.is_some_and(|expected| expected != session.issuer) {
            return Err(EngineError::Unauthorized(
                "identity provider changed; sign in again".into(),
            ));
        }
        session.identity()
    }
    pub async fn resolve_organization_session(&self, token: &str) -> Result<Principal> {
        self.resolve_organization_session_for_issuer(token, None)
            .await
    }
    pub async fn resolve_organization_session_for_issuer(
        &self,
        token: &str,
        issuer: Option<&str>,
    ) -> Result<Principal> {
        let session = self.live_organization_session(token).await?;
        if issuer.is_some_and(|expected| expected != session.issuer) {
            return Err(EngineError::Unauthorized(
                "identity provider changed; sign in again".into(),
            ));
        }
        let member = self
            .store
            .organization_membership_for_user(session.tenant_id, &session.user_id)
            .await?
            .ok_or(EngineError::Denied)?;
        if member.identity_key != session.identity_key {
            return Err(EngineError::Denied);
        }
        self.resolve_organization_member(&member).await
    }
    pub async fn revoke_organization_session(&self, token: &str) -> Result<()> {
        if valid_secret(token, SESSION_PREFIX) {
            self.store
                .revoke_organization_session(&credential_hash(token))
                .await?;
        }
        Ok(())
    }
    async fn validate_invited_roles(
        &self,
        tenant_id: Uuid,
        roles: &[String],
        user_type: &str,
    ) -> Result<Vec<String>> {
        if !matches!(user_type, "system" | "website") || roles.is_empty() || roles.len() > 64 {
            return Err(EngineError::BadRequest(
                "valid user_type and 1..64 roles are required".into(),
            ));
        }
        let mut names = BTreeSet::new();
        for name in roles {
            let name = name.trim().to_ascii_lowercase();
            if !self.role_is_assignable(tenant_id, &name).await? {
                return Err(EngineError::BadRequest(
                    "invitation contains an unknown or disabled role".into(),
                ));
            }
            let is_admin = if name == "admin" {
                true
            } else if Role::parse(&name).is_some() {
                false
            } else {
                let role = self
                    .store
                    .platform_record(tenant_id, "role", &name)
                    .await?
                    .ok_or(EngineError::Denied)?;
                let role: RoleProfile =
                    serde_json::from_value(role.payload).map_err(|_| EngineError::Denied)?;
                role.capability_roles.iter().any(|r| r == "admin")
            };
            if user_type == "website" && is_admin {
                return Err(EngineError::BadRequest(
                    "website members cannot receive administrator capabilities".into(),
                ));
            }
            names.insert(name);
        }
        Ok(names.into_iter().collect())
    }
    pub async fn list_organization_invitations(
        &self,
        actor: &Principal,
    ) -> Result<Vec<OrganizationInvitation>> {
        admin(actor)?;
        self.store.organization_invitations(actor.tenant_id()).await
    }
    pub async fn create_organization_invitation(
        &self,
        actor: &Principal,
        identity: &VerifiedIdentity,
        mut input: CreateInvitationInput,
    ) -> Result<CreatedInvitation> {
        admin(actor)?;
        identity.require_live()?;
        let bound = self
            .store
            .organization_membership_for_user(actor.tenant_id(), actor.user_id())
            .await?
            .ok_or(EngineError::Denied)?;
        if bound.identity_key != identity.identity_key() || bound.status != "active" {
            return Err(EngineError::Denied);
        }
        input.email = input
            .email
            .map(|v| v.trim().to_ascii_lowercase())
            .filter(|v| !v.is_empty());
        input.subject = input
            .subject
            .map(|v| v.trim().into())
            .filter(|v: &String| !v.is_empty());
        if input.email.is_none() && input.subject.is_none() {
            return Err(EngineError::BadRequest(
                "an email or exact identity subject is required".into(),
            ));
        }
        if input.email.as_ref().is_some_and(|v| {
            v.len() > 320
                || !v.contains('@')
                || v.chars().any(|c| c.is_whitespace() || c.is_control())
        }) || input
            .subject
            .as_ref()
            .is_some_and(|v| v.chars().count() > 200 || v.chars().any(char::is_control))
        {
            return Err(EngineError::BadRequest(
                "invalid invitation recipient".into(),
            ));
        }
        if !(1..=168).contains(&input.expires_in_hours) {
            return Err(EngineError::BadRequest(
                "invitation expiry must be 1..168 hours".into(),
            ));
        }
        input.display_name = input
            .display_name
            .map(|v| v.trim().into())
            .filter(|v: &String| !v.is_empty());
        if input
            .display_name
            .as_ref()
            .is_some_and(|v| v.chars().count() > DISPLAY_NAME_LIMIT || v.chars().any(char::is_control))
        {
            return Err(EngineError::BadRequest("invalid display name".into()));
        }
        let roles = self
            .validate_invited_roles(actor.tenant_id(), &input.roles, &input.user_type)
            .await?;
        let token = secret("ovf_invite_");
        let now = Utc::now();
        let invitation = self
            .store
            .save_organization_invitation(OrganizationInvitation {
                tenant_id: actor.tenant_id(),
                id: Uuid::new_v4(),
                token_hash: credential_hash(&token),
                issuer: identity.issuer().into(),
                recipient_email: input.email,
                recipient_subject: input.subject,
                display_name: input.display_name,
                roles,
                user_type: input.user_type,
                status: "pending".into(),
                created_by: actor.user_id().into(),
                created_at: now,
                expires_at: now + Duration::hours(input.expires_in_hours.into()),
                accepted_by: None,
                accepted_at: None,
            })
            .await?;
        Ok(CreatedInvitation {
            invitation,
            invitation_token: token,
        })
    }
    pub async fn revoke_organization_invitation(&self, actor: &Principal, id: Uuid) -> Result<()> {
        admin(actor)?;
        self.store
            .revoke_organization_invitation(actor.tenant_id(), id, actor.user_id())
            .await
    }
    pub async fn accept_organization_invitation(
        &self,
        identity: &VerifiedIdentity,
        token: &str,
    ) -> Result<IssuedOrganizationSession> {
        identity.require_live()?;
        if !valid_secret(token, "ovf_invite_") {
            return Err(EngineError::BadRequest("invalid invitation token".into()));
        }
        let hash = credential_hash(token);
        let invitation = self
            .store
            .find_organization_invitation(&hash)
            .await?
            .ok_or(EngineError::NotFound)?;
        validate_invitation_recipient(&invitation, identity)?;
        if invitation.status == "pending" {
            let creator = self
                .resolve_principal(Principal::from_verified(
                    invitation.tenant_id,
                    invitation.created_by.clone(),
                    [Role::Viewer],
                )?)
                .await?;
            admin(&creator)?;
            self.validate_invited_roles(
                invitation.tenant_id,
                &invitation.roles,
                &invitation.user_type,
            )
            .await?;
        }
        let member = self
            .store
            .accept_organization_invitation(identity, &hash)
            .await?;
        self.issue_organization_session(identity, member).await
    }
    pub async fn revoke_organization_member(&self, actor: &Principal, user_id: &str) -> Result<()> {
        admin(actor)?;
        if user_id == actor.user_id() {
            return Err(EngineError::BadRequest(
                "cannot revoke your own administrator membership".into(),
            ));
        }
        if self
            .store
            .organization_membership_for_user(actor.tenant_id(), user_id)
            .await?
            .is_none()
        {
            // Legacy directory entries may predate the first verified identity link.
            return self.delete_tenant_user(actor, user_id).await;
        }
        self.store
            .revoke_organization_membership(actor.tenant_id(), user_id, actor.user_id())
            .await
    }
}
