//! Server-authoritative identity memberships. These tables are deliberately outside
//! tenant logical backups: restoring business data must never restore identity grants.
use crate::auth::{Principal, VerifiedIdentity};
use crate::error::Result;
use async_trait::async_trait;
use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use uuid::Uuid;

pub const SESSION_PREFIX: &str = "ovf_session_";
pub const MAX_ORGANIZATIONS_PER_IDENTITY: usize = 20;
pub const DISPLAY_NAME_LIMIT: usize = 200;
pub const SESSION_TTL_SECONDS: i64 = 3600;

#[derive(Debug, Clone, Serialize, Deserialize, sqlx::FromRow)]
pub struct OrganizationMembership {
    pub tenant_id: Uuid,
    pub identity_key: String,
    pub issuer: String,
    pub subject: String,
    pub user_id: String,
    pub origin: String,
    pub status: String,
    pub created_at: DateTime<Utc>,
    pub updated_at: DateTime<Utc>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct OrganizationSummary {
    pub tenant_id: Uuid,
    pub name: String,
    pub user_id: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub display_name: Option<String>,
    pub status: String,
    pub roles: Vec<String>,
    pub user_type: String,
    pub can_access_workbench: bool,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct CreateOrganizationInput {
    pub name: String,
    pub display_name: String,
    pub idempotency_key: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct CreateInvitationInput {
    pub email: Option<String>,
    pub subject: Option<String>,
    pub display_name: Option<String>,
    pub roles: Vec<String>,
    #[serde(default = "system_user")]
    pub user_type: String,
    #[serde(default = "invitation_ttl")]
    pub expires_in_hours: u32,
}
fn system_user() -> String {
    "system".into()
}
fn invitation_ttl() -> u32 {
    72
}

#[derive(Debug, Clone, Serialize, Deserialize, sqlx::FromRow)]
pub struct OrganizationInvitation {
    pub tenant_id: Uuid,
    pub id: Uuid,
    #[serde(skip)]
    pub token_hash: String,
    pub issuer: String,
    pub recipient_email: Option<String>,
    pub recipient_subject: Option<String>,
    pub display_name: Option<String>,
    pub roles: Vec<String>,
    pub user_type: String,
    pub status: String,
    pub created_by: String,
    pub created_at: DateTime<Utc>,
    pub expires_at: DateTime<Utc>,
    pub accepted_by: Option<String>,
    pub accepted_at: Option<DateTime<Utc>>,
}

#[derive(Debug, Serialize)]
pub struct CreatedInvitation {
    pub invitation: OrganizationInvitation,
    /// Returned once. Never persisted, logged, included in list responses or emailed.
    pub invitation_token: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, sqlx::FromRow)]
pub struct OrganizationSession {
    pub token_hash: String,
    pub tenant_id: Uuid,
    pub identity_key: String,
    pub user_id: String,
    pub issuer: String,
    pub subject: String,
    pub email: Option<String>,
    pub display_name: Option<String>,
    pub email_verified: bool,
    pub source_expires_at: DateTime<Utc>,
    pub expires_at: DateTime<Utc>,
    pub revoked_at: Option<DateTime<Utc>>,
    pub created_at: DateTime<Utc>,
}
impl OrganizationSession {
    pub fn identity(&self) -> Result<VerifiedIdentity> {
        VerifiedIdentity::from_verified(
            self.issuer.clone(),
            self.subject.clone(),
            self.email.clone(),
            self.email_verified,
            self.display_name.clone(),
            self.source_expires_at,
            None,
        )
    }
}

#[derive(Debug, Serialize)]
pub struct IssuedOrganizationSession {
    pub token: String,
    pub expires_at: DateTime<Utc>,
    pub organization: OrganizationSummary,
    pub principal: Principal,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct OrganizationCreation {
    pub identity_key: String,
    pub idempotency_key: String,
    pub request_hash: String,
    pub tenant_id: Uuid,
}

#[derive(Clone, Default, sqlx::FromRow)]
pub struct IdentityAvatar {
    pub revision: i64,
    pub jpeg: Option<Vec<u8>>,
}

impl IdentityAvatar {
    pub(crate) fn changed(self, revision: i64, jpeg: Option<Vec<u8>>) -> Result<Self> {
        if self.jpeg == jpeg {
            return Ok(self);
        }
        if self.revision != revision {
            return Err(crate::EngineError::Conflict("avatar changed".into()));
        }
        Ok(Self { revision: revision + 1, jpeg })
    }
}

#[derive(Clone, Serialize, sqlx::FromRow)]
pub struct AccountAppearance {
    pub revision: i64,
    pub theme: String,
    pub palette: String,
}

impl AccountAppearance {
    pub(crate) fn change(mut self, previous: Option<Self>) -> Result<Self> {
        if let Some(current) = previous {
            if current.theme == self.theme && current.palette == self.palette {
                return Ok(current);
            }
            if current.revision != self.revision {
                return Err(crate::EngineError::Conflict("account appearance changed".into()));
            }
        } else if self.revision != 0 {
            return Err(crate::EngineError::Conflict("account appearance changed".into()));
        }
        self.revision += 1;
        Ok(self)
    }
}

#[derive(Clone, Serialize, sqlx::FromRow)]
pub struct AccountName {
    pub revision: i64,
    pub display_name: String,
}

impl AccountName {
    pub(crate) fn change(previous: Option<Self>, revision: i64, display_name: String) -> Result<Self> {
        if let Some(name) = previous.as_ref().filter(|v| v.display_name == display_name) {
            return Ok(name.clone());
        }
        if previous.map_or(0, |n| n.revision) != revision {
            return Err(crate::EngineError::Conflict("account name changed".into()));
        }
        Ok(Self { revision: revision + 1, display_name })
    }
}

#[async_trait]
pub trait OrganizationStore: Send + Sync {
    async fn account_appearance(&self, key: &str) -> Result<Option<AccountAppearance>>;
    async fn set_account_appearance(&self, key: &str, value: AccountAppearance) -> Result<AccountAppearance>;
    async fn account_name(&self, key: &str) -> Result<Option<AccountName>>;
    async fn set_account_name(&self, key: &str, revision: i64, name: String) -> Result<AccountName>;
    async fn identity_avatar(&self, key: &str) -> Result<IdentityAvatar>;
    async fn update_identity_avatar(
        &self, key: &str, revision: i64, jpeg: Option<Vec<u8>>,
    ) -> Result<IdentityAvatar>;
    /// Inserts only a previously unmanaged authenticated bootstrap creator; never overwrites a directory record.
    async fn ensure_background_directory(&self, actor: &Principal) -> Result<()>;
    async fn organization_memberships(
        &self,
        identity_key: &str,
    ) -> Result<Vec<OrganizationMembership>>;
    async fn organization_membership_for_user(
        &self,
        tenant_id: Uuid,
        user_id: &str,
    ) -> Result<Option<OrganizationMembership>>;
    async fn register_legacy_organization(
        &self,
        identity: &VerifiedIdentity,
        actor: &Principal,
    ) -> Result<OrganizationMembership>;
    async fn create_organization(
        &self,
        identity: &VerifiedIdentity,
        input: &CreateOrganizationInput,
        request_hash: &str,
    ) -> Result<OrganizationMembership>;
    async fn organization_invitations(
        &self,
        tenant_id: Uuid,
    ) -> Result<Vec<OrganizationInvitation>>;
    async fn save_organization_invitation(
        &self,
        invitation: OrganizationInvitation,
    ) -> Result<OrganizationInvitation>;
    async fn find_organization_invitation(
        &self,
        token_hash: &str,
    ) -> Result<Option<OrganizationInvitation>>;
    async fn revoke_organization_invitation(
        &self,
        tenant_id: Uuid,
        id: Uuid,
        actor_id: &str,
    ) -> Result<()>;
    async fn accept_organization_invitation(
        &self,
        identity: &VerifiedIdentity,
        token_hash: &str,
    ) -> Result<OrganizationMembership>;
    async fn save_organization_session(&self, session: OrganizationSession) -> Result<()>;
    async fn organization_session(&self, token_hash: &str) -> Result<Option<OrganizationSession>>;
    async fn revoke_organization_session(&self, token_hash: &str) -> Result<()>;
    async fn revoke_organization_membership(
        &self,
        tenant_id: Uuid,
        user_id: &str,
        actor_id: &str,
    ) -> Result<()>;
}

pub(crate) fn credential_hash(value: &str) -> String {
    use sha2::{Digest, Sha256};
    format!("{:x}", Sha256::digest(value.as_bytes()))
}

pub(crate) fn validate_invitation_recipient(
    invitation: &OrganizationInvitation,
    identity: &VerifiedIdentity,
) -> Result<()> {
    use crate::error::EngineError;
    if invitation.issuer != identity.issuer() {
        return Err(EngineError::Denied);
    }
    if let Some(subject) = &invitation.recipient_subject {
        if subject != identity.subject() {
            return Err(EngineError::Denied);
        }
    }
    if let Some(email) = &invitation.recipient_email {
        if !identity.email_verified()
            || identity.email().map(str::to_ascii_lowercase).as_ref() != Some(email)
        {
            return Err(EngineError::Denied);
        }
    }
    if invitation.recipient_subject.is_none() && invitation.recipient_email.is_none() {
        return Err(EngineError::Denied);
    }
    Ok(())
}
