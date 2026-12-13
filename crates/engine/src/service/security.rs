use super::DocumentService;
use crate::auth::{Principal, Role};
use crate::authz::Action;
use crate::error::{EngineError, Result};
use crate::platform::{valid_key, PlatformRecord, RoleProfile, RoleProfileInput};
use chrono::Utc;
use std::collections::BTreeSet;
use uuid::Uuid;

pub(super) enum DirectoryAuthority {
    Active(Principal),
    Missing { managed: bool },
    Inactive,
    NoActiveGrants,
    RecordSecurity,
}

impl DocumentService {
    /// A stored directory entry is authoritative on every authenticated request.
    /// A missing entry retains administrator-managed IdP grants for bootstrap.
    pub async fn resolve_principal(&self, verified: Principal) -> Result<Principal> {
        self.resolve_bound_principal(verified, None).await
    }

    pub(super) async fn resolve_bound_principal(
        &self,
        verified: Principal,
        identity_key: Option<&str>,
    ) -> Result<Principal> {
        match self
            .bound_authority(verified.tenant_id(), verified.user_id(), identity_key)
            .await?
        {
            DirectoryAuthority::Active(actor) => Ok(actor),
            DirectoryAuthority::Missing { managed: true } => Err(EngineError::Denied),
            DirectoryAuthority::Missing { managed: false }
                if verified.capability_role_names().is_empty() =>
            {
                Err(EngineError::IdentityAccessPending)
            }
            DirectoryAuthority::Missing { managed: false } => {
                let scopes = self.organization_scopes(&verified).await?;
                if scopes.is_empty() { return Ok(verified); }
                Ok(verified.with_record_security(scopes, BTreeSet::new()))
            }
            DirectoryAuthority::Inactive
            | DirectoryAuthority::NoActiveGrants
            | DirectoryAuthority::RecordSecurity => Err(EngineError::Denied),
        }
    }

    pub(super) async fn directory_authority(
        &self,
        tenant_id: Uuid,
        user_id: &str,
    ) -> Result<DirectoryAuthority> {
        self.bound_authority(tenant_id, user_id, None).await
    }

    async fn bound_authority(
        &self,
        tenant_id: Uuid,
        user_id: &str,
        identity_key: Option<&str>,
    ) -> Result<DirectoryAuthority> {
        let (membership, user) = self.store.directory_entry(tenant_id, user_id).await?;
        if membership.as_ref().is_some_and(|m| identity_key.is_some_and(|key| key != m.identity_key)) {
            return Ok(DirectoryAuthority::Inactive);
        }
        let Some(user) = user else {
            // A directory-managed membership can never fall back to old JWT grants,
            // including after directory deletion or a tenant data restore.
            return Ok(DirectoryAuthority::Missing {
                managed: membership.is_some(),
            });
        };
        if user.status != "active" || membership.as_ref().is_some_and(|m| m.status != "active") {
            return Ok(DirectoryAuthority::Inactive);
        }
        if !matches!(user.user_type.as_str(), "system" | "website") {
            return Ok(DirectoryAuthority::NoActiveGrants);
        }
        let mut capabilities = BTreeSet::new();
        let mut names = BTreeSet::new();
        for name in user.roles {
            if let Some(role) = Role::parse(&name) {
                capabilities.insert(role);
            } else {
                let Some(profile) = self.store.platform_record(tenant_id, "role", &name).await?
                else {
                    return Ok(DirectoryAuthority::NoActiveGrants);
                };
                let Ok(profile) = serde_json::from_value::<RoleProfile>(profile.payload) else {
                    return Ok(DirectoryAuthority::NoActiveGrants);
                };
                if !profile.enabled {
                    continue;
                }
                for capability in profile.capability_roles {
                    let Some(role) = Role::parse(&capability) else {
                        return Ok(DirectoryAuthority::NoActiveGrants);
                    };
                    capabilities.insert(role);
                }
                names.insert(name);
            }
        }
        if capabilities.is_empty() {
            return Ok(DirectoryAuthority::NoActiveGrants);
        }
        if user.user_type == "website" && capabilities.contains(&Role::Admin) {
            return Ok(DirectoryAuthority::NoActiveGrants);
        }
        match self
            .apply_record_security(
                Principal::from_verified(tenant_id, user_id.into(), capabilities)?
                    .with_directory(names, user.user_type),
            )
            .await
        {
            Ok(actor) => Ok(DirectoryAuthority::Active(actor)),
            Err(EngineError::Denied) => Ok(DirectoryAuthority::RecordSecurity),
            Err(error) => Err(error),
        }
    }

    pub async fn list_role_profiles(&self, actor: &Principal) -> Result<Vec<RoleProfile>> {
        self.authorizer.authorize(
            actor,
            actor.tenant_id(),
            "_system",
            "roles",
            None,
            Action::List,
        )?;
        self.store
            .platform_records(actor.tenant_id(), "role", "", 1000)
            .await?
            .into_iter()
            .map(|record| {
                let mut role: RoleProfile = serde_json::from_value(record.payload)
                    .map_err(|e| EngineError::Internal(e.to_string()))?;
                role.revision = record.revision;
                Ok(role)
            })
            .collect()
    }

    pub async fn upsert_role_profile(
        &self,
        actor: &Principal,
        mut input: RoleProfileInput,
    ) -> Result<RoleProfile> {
        self.authorizer.authorize(
            actor,
            actor.tenant_id(),
            "_system",
            "roles",
            None,
            Action::ManageSchema,
        )?;
        crate::platform::validate_revision(input.expected_revision)?;
        input.name = input.name.trim().to_ascii_lowercase();
        input.label = input.label.trim().into();
        if !valid_key(&input.name)
            || Role::parse(&input.name).is_some()
            || input.name.starts_with("system")
        {
            return Err(EngineError::BadRequest(
                "custom role name must be a non-reserved identifier".into(),
            ));
        }
        if input.label.is_empty() || input.label.len() > 200 || input.capability_roles.len() > 4 {
            return Err(EngineError::BadRequest(
                "invalid role label or capability count".into(),
            ));
        }
        let mut roles = BTreeSet::new();
        for value in input.capability_roles {
            roles.insert(
                Role::parse(&value)
                    .ok_or_else(|| EngineError::BadRequest("unknown capability role".into()))?,
            );
        }
        if roles.is_empty() {
            return Err(EngineError::BadRequest(
                "at least one capability role is required".into(),
            ));
        }
        let role = RoleProfile {
            name: input.name.clone(),
            label: input.label,
            capability_roles: roles.into_iter().map(|r| r.as_str().into()).collect(),
            enabled: input.enabled,
            revision: input.expected_revision.unwrap_or(0) + 1,
            updated_by: actor.user_id().into(),
            updated_at: Utc::now(),
        };
        let record = PlatformRecord {
            tenant_id: actor.tenant_id(),
            kind: "role".into(),
            key: input.name,
            scope: "".into(),
            revision: role.revision,
            payload: serde_json::to_value(&role)
                .map_err(|e| EngineError::Internal(e.to_string()))?,
            updated_by: actor.user_id().into(),
            updated_at: role.updated_at,
        };
        self.store
            .save_platform_record(record, input.expected_revision, None)
            .await?;
        Ok(role)
    }

    pub(super) async fn role_is_assignable(&self, tenant_id: Uuid, name: &str) -> Result<bool> {
        if Role::parse(name).is_some() {
            return Ok(true);
        }
        let Some(rec) = self.store.platform_record(tenant_id, "role", name).await? else {
            return Ok(false);
        };
        let role: RoleProfile = serde_json::from_value(rec.payload)
            .map_err(|e| EngineError::Internal(e.to_string()))?;
        Ok(role.enabled)
    }
}
