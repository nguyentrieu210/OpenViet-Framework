use super::PgDocumentStore;
use crate::auth::{Principal, VerifiedIdentity};
use crate::error::{EngineError, Result};
use crate::organizations::*;
use async_trait::async_trait;
use chrono::Utc;
use serde_json::{json, Value};
use sqlx::{Postgres, Transaction};
use uuid::Uuid;

const MEMBER_COLS: &str =
    "tenant_id,identity_key,issuer,subject,user_id,origin,status,created_at,updated_at";
const INVITE_COLS:&str="tenant_id,id,token_hash,issuer,recipient_email,recipient_subject,display_name,roles,user_type,status,created_by,created_at,expires_at,accepted_by,accepted_at";
const SESSION_COLS:&str="token_hash,tenant_id,identity_key,user_id,issuer,subject,email,display_name,email_verified,source_expires_at,expires_at,revoked_at,created_at";

async fn identity_context(tx: &mut Transaction<'_, Postgres>, key: &str) -> Result<()> {
    sqlx::query("SELECT set_config('app.identity_key',$1,true),set_config('statement_timeout','15000',true)").bind(key).execute(&mut **tx).await?;
    Ok(())
}
async fn tenant_context(tx: &mut Transaction<'_, Postgres>, tenant: Uuid) -> Result<()> {
    sqlx::query("SELECT set_config('app.tenant_id',$1,true)")
        .bind(tenant.to_string())
        .execute(&mut **tx)
        .await?;
    Ok(())
}
async fn credential_context(tx: &mut Transaction<'_, Postgres>, hash: &str) -> Result<()> {
    sqlx::query("SELECT set_config('app.credential_hash',$1,true),set_config('statement_timeout','15000',true)").bind(hash).execute(&mut **tx).await?;
    Ok(())
}
async fn lock_identity(tx: &mut Transaction<'_, Postgres>, key: &str) -> Result<()> {
    sqlx::query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))")
        .bind(format!("ovf-identity:{key}"))
        .execute(&mut **tx)
        .await?;
    Ok(())
}
pub(super) async fn lock_tenant(tx: &mut Transaction<'_, Postgres>, tenant: Uuid) -> Result<()> {
    sqlx::query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))")
        .bind(format!("ovf-organization:{tenant}"))
        .execute(&mut **tx)
        .await?;
    Ok(())
}
async fn audit(
    tx: &mut Transaction<'_, Postgres>,
    tenant: Uuid,
    actor: &str,
    action: &str,
    payload: Value,
) -> Result<()> {
    sqlx::query("INSERT INTO ovf.platform_record(tenant_id,kind,key,scope,revision,payload,updated_by) VALUES($1,'security_audit',$2,'organizations',1,$3,$4)")
        .bind(tenant).bind(Uuid::new_v4().to_string()).bind(json!({"action":action,"details":payload})).bind(actor).execute(&mut **tx).await?;
    Ok(())
}
async fn profile(
    tx: &mut Transaction<'_, Postgres>,
    tenant: Uuid,
    actor: &str,
    name: &str,
) -> Result<()> {
    sqlx::query("INSERT INTO ovf.platform_record(tenant_id,kind,key,scope,revision,payload,updated_by) VALUES($1,'organization_profile','organization','',1,$2,$3) ON CONFLICT DO NOTHING")
        .bind(tenant).bind(json!({"name":name})).bind(actor).execute(&mut **tx).await?;
    sqlx::query("INSERT INTO ovf.tenant_index(tenant_id) VALUES($1) ON CONFLICT DO NOTHING")
        .bind(tenant)
        .execute(&mut **tx)
        .await?;
    Ok(())
}
async fn member(
    tx: &mut Transaction<'_, Postgres>,
    identity: &VerifiedIdentity,
    tenant: Uuid,
) -> Result<Option<OrganizationMembership>> {
    let item = sqlx::query_as::<_, OrganizationMembership>(&format!(
        "SELECT {MEMBER_COLS} FROM ovf.identity_membership WHERE identity_key=$1 AND tenant_id=$2"
    ))
    .bind(identity.identity_key())
    .bind(tenant)
    .fetch_optional(&mut **tx)
    .await?;
    if item.as_ref().is_some_and(|m| m.status != "active") {
        return Err(EngineError::Denied);
    }
    Ok(item)
}
async fn active_directory(
    tx: &mut Transaction<'_, Postgres>,
    member: &OrganizationMembership,
) -> Result<()> {
    let active:bool=sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM ovf.tenant_user WHERE tenant_id=$1 AND user_id=$2 AND status='active')")
        .bind(member.tenant_id).bind(&member.user_id).fetch_one(&mut **tx).await?;
    if !active || member.status != "active" {
        return Err(EngineError::Denied);
    }
    Ok(())
}
pub(super) async fn directory_admin(
    tx: &mut Transaction<'_, Postgres>,
    tenant: Uuid,
    user: &str,
) -> Result<bool> {
    Ok(sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM ovf.tenant_user u WHERE u.tenant_id=$1 AND u.user_id=$2 AND u.status='active' AND u.user_type='system' AND NOT EXISTS(SELECT 1 FROM ovf.identity_membership m WHERE m.tenant_id=u.tenant_id AND m.user_id=u.user_id AND m.status<>'active') AND ('admin'=ANY(u.roles) OR EXISTS(SELECT 1 FROM ovf.platform_record p WHERE p.tenant_id=u.tenant_id AND p.kind='role' AND p.key=ANY(u.roles) AND p.payload->>'enabled'='true' AND p.payload->'capability_roles' ? 'admin')))")
        .bind(tenant).bind(user).fetch_one(&mut **tx).await?)
}
async fn insert_member(
    tx: &mut Transaction<'_, Postgres>,
    identity: &VerifiedIdentity,
    tenant: Uuid,
    user: &str,
    origin: &str,
) -> Result<OrganizationMembership> {
    Ok(sqlx::query_as::<_,OrganizationMembership>(&format!("INSERT INTO ovf.identity_membership(identity_key,tenant_id,issuer,subject,user_id,origin) VALUES($1,$2,$3,$4,$5,$6) RETURNING {MEMBER_COLS}"))
        .bind(identity.identity_key()).bind(tenant).bind(identity.issuer()).bind(identity.subject()).bind(user).bind(origin).fetch_one(&mut **tx).await?)
}
#[allow(clippy::too_many_arguments)]
async fn insert_user(
    tx: &mut Transaction<'_, Postgres>,
    identity: &VerifiedIdentity,
    tenant: Uuid,
    user: &str,
    name: &str,
    roles: &[String],
    user_type: &str,
    actor: &str,
) -> Result<()> {
    sqlx::query("INSERT INTO ovf.tenant_user(tenant_id,user_id,display_name,email,roles,status,user_type,updated_by) VALUES($1,$2,$3,$4,$5,'active',$6,$7) ON CONFLICT DO NOTHING")
        .bind(tenant).bind(user).bind(name).bind(if identity.email_verified(){identity.email()}else{None})
        .bind(roles).bind(user_type).bind(actor).execute(&mut **tx).await?;
    Ok(())
}

async fn read_avatar(tx: &mut Transaction<'_, Postgres>, key: &str) -> Result<IdentityAvatar> {
    Ok(sqlx::query_as("SELECT revision,jpeg FROM ovf.identity_avatar WHERE identity_key=$1")
        .bind(key).fetch_optional(&mut **tx).await?.unwrap_or_default())
}

async fn read_appearance(tx: &mut Transaction<'_, Postgres>, key: &str) -> Result<Option<AccountAppearance>> {
    Ok(sqlx::query_as("SELECT revision,theme,palette FROM ovf.account_appearance WHERE identity_key=$1")
        .bind(key).fetch_optional(&mut **tx).await?)
}

async fn read_name(tx: &mut Transaction<'_, Postgres>, key: &str) -> Result<Option<AccountName>> {
    Ok(sqlx::query_as("SELECT revision,display_name FROM ovf.account_name WHERE identity_key=$1")
        .bind(key).fetch_optional(&mut **tx).await?)
}

#[async_trait]
impl OrganizationStore for PgDocumentStore {
    async fn account_appearance(&self, key: &str) -> Result<Option<AccountAppearance>> {
        let mut tx = self.pool.begin().await?;
        identity_context(&mut tx, key).await?;
        let value = read_appearance(&mut tx, key).await?;
        tx.commit().await?;
        Ok(value)
    }

    async fn set_account_appearance(&self, key: &str, value: AccountAppearance) -> Result<AccountAppearance> {
        let mut tx = self.pool.begin().await?;
        identity_context(&mut tx, key).await?;
        lock_identity(&mut tx, key).await?;
        let next = value.change(read_appearance(&mut tx, key).await?)?;
        sqlx::query("INSERT INTO ovf.account_appearance(identity_key,revision,theme,palette) VALUES($1,$2,$3,$4)
                     ON CONFLICT(identity_key) DO UPDATE SET revision=excluded.revision,theme=excluded.theme,palette=excluded.palette
                     WHERE ovf.account_appearance.revision < excluded.revision")
            .bind(key).bind(next.revision).bind(&next.theme).bind(&next.palette).execute(&mut *tx).await?;
        tx.commit().await?;
        Ok(next)
    }

    async fn account_name(&self, key: &str) -> Result<Option<AccountName>> {
        let mut tx = self.pool.begin().await?;
        identity_context(&mut tx, key).await?;
        let name = read_name(&mut tx, key).await?;
        tx.commit().await?;
        Ok(name)
    }
    async fn set_account_name(&self, key: &str, revision: i64, name: String) -> Result<AccountName> {
        let mut tx = self.pool.begin().await?;
        identity_context(&mut tx, key).await?;
        lock_identity(&mut tx, key).await?;
        let previous = read_name(&mut tx, key).await?;
        let next = AccountName::change(previous, revision, name)?;
        sqlx::query("INSERT INTO ovf.account_name(identity_key,revision,display_name) VALUES($1,$2,$3)
                     ON CONFLICT(identity_key) DO UPDATE SET revision=excluded.revision,display_name=excluded.display_name
                     WHERE ovf.account_name.revision < excluded.revision")
            .bind(key).bind(next.revision).bind(&next.display_name).execute(&mut *tx).await?;
        tx.commit().await?;
        Ok(next)
    }
    async fn identity_avatar(&self, key: &str) -> Result<IdentityAvatar> {
        let mut tx = self.pool.begin().await?;
        identity_context(&mut tx, key).await?;
        let avatar = read_avatar(&mut tx, key).await?;
        tx.commit().await?;
        Ok(avatar)
    }
    async fn update_identity_avatar(
        &self, key: &str, revision: i64, jpeg: Option<Vec<u8>>,
    ) -> Result<IdentityAvatar> {
        let mut tx = self.pool.begin().await?;
        identity_context(&mut tx, key).await?;
        lock_identity(&mut tx, key).await?;
        let current = read_avatar(&mut tx, key).await?;
        let previous = current.revision;
        let next = current.changed(revision, jpeg)?;
        if previous != next.revision {
            sqlx::query("INSERT INTO ovf.identity_avatar(identity_key,revision,jpeg) VALUES($1,$2,$3)
                         ON CONFLICT(identity_key) DO UPDATE SET revision=excluded.revision,jpeg=excluded.jpeg")
                .bind(key).bind(next.revision).bind(&next.jpeg).execute(&mut *tx).await?;
        }
        tx.commit().await?;
        Ok(next)
    }
    async fn ensure_background_directory(&self, actor: &Principal) -> Result<()> {
        if !actor.capability_role_names().contains(&"admin") || !actor.can_access_workbench() {
            return Err(EngineError::Denied);
        }
        let tenant = actor.tenant_id();
        let user = actor.user_id();
        let mut tx = self.scoped(tenant).await?;
        lock_tenant(&mut tx, tenant).await?;
        let exists: bool = sqlx::query_scalar(
            "SELECT EXISTS(SELECT 1 FROM ovf.tenant_user WHERE tenant_id=$1 AND user_id=$2)",
        )
        .bind(tenant)
        .bind(user)
        .fetch_one(&mut *tx)
        .await?;
        if exists {
            tx.commit().await?;
            return Ok(());
        }
        let managed:bool=sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM ovf.identity_membership WHERE tenant_id=$1 AND user_id=$2) OR EXISTS(SELECT 1 FROM ovf.platform_record WHERE tenant_id=$1 AND kind='security_audit' AND scope='tenant_user' AND payload->>'key'=$2)")
            .bind(tenant).bind(user).fetch_one(&mut *tx).await?;
        if managed {
            return Err(EngineError::Denied);
        }
        let roles: Vec<String> = actor.role_names().into_iter().map(str::to_string).collect();
        let inserted:Option<Value>=sqlx::query_scalar("INSERT INTO ovf.tenant_user(tenant_id,user_id,display_name,roles,status,user_type,updated_by) VALUES($1,$2,$2,$3,'active','system',$2) ON CONFLICT DO NOTHING RETURNING to_jsonb(tenant_user)")
            .bind(tenant).bind(user).bind(roles).fetch_optional(&mut *tx).await?;
        if let Some(record) = inserted {
            sqlx::query("INSERT INTO ovf.platform_record(tenant_id,kind,key,scope,revision,payload,updated_by) VALUES($1,'security_audit',$2,'tenant_user',1,$3,$4)")
                .bind(tenant).bind(Uuid::new_v4().to_string()).bind(json!({"key":user,"before":null,"after":record,"source":"authenticated_background_bootstrap"})).bind(user).execute(&mut *tx).await?;
        }
        tx.commit().await?;
        Ok(())
    }

    async fn organization_memberships(
        &self,
        identity_key: &str,
    ) -> Result<Vec<OrganizationMembership>> {
        let mut tx = self.directory().pool.begin().await?;
        identity_context(&mut tx, identity_key).await?;
        let rows=sqlx::query_as::<_,OrganizationMembership>(&format!("SELECT {MEMBER_COLS} FROM ovf.identity_membership WHERE identity_key=$1 ORDER BY created_at,tenant_id"))
            .bind(identity_key).fetch_all(&mut *tx).await?;
        tx.commit().await?;
        Ok(rows)
    }
    async fn organization_membership_for_user(
        &self,
        tenant_id: Uuid,
        user_id: &str,
    ) -> Result<Option<OrganizationMembership>> {
        let mut tx = self.directory().scoped(tenant_id).await?;
        let row = sqlx::query_as::<_, OrganizationMembership>(&format!(
            "SELECT {MEMBER_COLS} FROM ovf.identity_membership WHERE tenant_id=$1 AND user_id=$2"
        ))
        .bind(tenant_id)
        .bind(user_id)
        .fetch_optional(&mut *tx)
        .await?;
        tx.commit().await?;
        Ok(row)
    }
    async fn register_legacy_organization(
        &self,
        identity: &VerifiedIdentity,
        actor: &Principal,
    ) -> Result<OrganizationMembership> {
        let mut tx = self.scoped(actor.tenant_id()).await?;
        identity_context(&mut tx, identity.identity_key()).await?;
        lock_identity(&mut tx, identity.identity_key()).await?;
        lock_tenant(&mut tx, actor.tenant_id()).await?;
        if let Some(value) = member(&mut tx, identity, actor.tenant_id()).await? {
            active_directory(&mut tx, &value).await?;
            tx.commit().await?;
            return Ok(value);
        }
        let linked:bool=sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM ovf.identity_membership WHERE tenant_id=$1 AND user_id=$2)").bind(actor.tenant_id()).bind(actor.user_id()).fetch_one(&mut *tx).await?;
        if linked {
            return Err(EngineError::Denied);
        }
        let roles: Vec<String> = actor.role_names().into_iter().map(str::to_string).collect();
        insert_user(
            &mut tx,
            identity,
            actor.tenant_id(),
            actor.user_id(),
            identity.display_name().unwrap_or(actor.user_id()),
            &roles,
            actor.user_type(),
            actor.user_id(),
        )
        .await?;
        let value = insert_member(
            &mut tx,
            identity,
            actor.tenant_id(),
            actor.user_id(),
            "legacy",
        )
        .await?;
        active_directory(&mut tx, &value).await?;
        profile(
            &mut tx,
            actor.tenant_id(),
            actor.user_id(),
            &format!("Tổ chức {}", &actor.tenant_id().to_string()[..8]),
        )
        .await?;
        audit(
            &mut tx,
            actor.tenant_id(),
            actor.user_id(),
            "identity.legacy_linked",
            json!({"user_id":actor.user_id(),"issuer":identity.issuer()}),
        )
        .await?;
        tx.commit().await?;
        Ok(value)
    }
    async fn create_organization(
        &self,
        identity: &VerifiedIdentity,
        input: &CreateOrganizationInput,
        request_hash: &str,
    ) -> Result<OrganizationMembership> {
        let mut tx = self.pool.begin().await?;
        identity_context(&mut tx, identity.identity_key()).await?;
        lock_identity(&mut tx, identity.identity_key()).await?;
        let previous:Option<(String,Uuid)>=sqlx::query_as("SELECT request_hash,tenant_id FROM ovf.organization_creation WHERE identity_key=$1 AND idempotency_key=$2")
            .bind(identity.identity_key()).bind(&input.idempotency_key).fetch_optional(&mut *tx).await?;
        if let Some((hash, tenant)) = previous {
            if hash != request_hash {
                return Err(EngineError::Conflict(
                    "idempotency key was used with different organization details".into(),
                ));
            }
            tenant_context(&mut tx, tenant).await?;
            let value = member(&mut tx, identity, tenant)
                .await?
                .ok_or(EngineError::Denied)?;
            active_directory(&mut tx, &value).await?;
            tx.commit().await?;
            return Ok(value);
        }
        let count: i64 = sqlx::query_scalar(
            "SELECT count(*) FROM ovf.organization_creation WHERE identity_key=$1",
        )
        .bind(identity.identity_key())
        .fetch_one(&mut *tx)
        .await?;
        if count >= MAX_ORGANIZATIONS_PER_IDENTITY as i64 {
            return Err(EngineError::Conflict(
                "organization creation limit reached".into(),
            ));
        }
        let tenant = Uuid::new_v4();
        let user = identity.directory_user_id();
        tenant_context(&mut tx, tenant).await?;
        let value = insert_member(&mut tx, identity, tenant, &user, "owner").await?;
        insert_user(
            &mut tx,
            identity,
            tenant,
            &user,
            &input.display_name,
            &["admin".into()],
            "system",
            &user,
        )
        .await?;
        profile(&mut tx, tenant, &user, &input.name).await?;
        sqlx::query("INSERT INTO ovf.organization_creation(identity_key,idempotency_key,request_hash,tenant_id) VALUES($1,$2,$3,$4)")
            .bind(identity.identity_key()).bind(&input.idempotency_key).bind(request_hash).bind(tenant).execute(&mut *tx).await?;
        audit(
            &mut tx,
            tenant,
            &user,
            "organization.created",
            json!({"name":input.name}),
        )
        .await?;
        tx.commit().await?;
        Ok(value)
    }
    async fn organization_invitations(
        &self,
        tenant_id: Uuid,
    ) -> Result<Vec<OrganizationInvitation>> {
        let mut tx = self.scoped(tenant_id).await?;
        let rows=sqlx::query_as::<_,OrganizationInvitation>(&format!("SELECT {INVITE_COLS} FROM ovf.organization_invitation WHERE tenant_id=$1 ORDER BY created_at DESC LIMIT 500")).bind(tenant_id).fetch_all(&mut *tx).await?;
        tx.commit().await?;
        Ok(rows)
    }
    async fn save_organization_invitation(
        &self,
        i: OrganizationInvitation,
    ) -> Result<OrganizationInvitation> {
        let mut tx = self.scoped(i.tenant_id).await?;
        lock_tenant(&mut tx, i.tenant_id).await?;
        if !directory_admin(&mut tx, i.tenant_id, &i.created_by).await? {
            return Err(EngineError::Denied);
        }
        let count:i64=sqlx::query_scalar("SELECT count(*) FROM ovf.organization_invitation WHERE tenant_id=$1 AND status='pending' AND expires_at>now()").bind(i.tenant_id).fetch_one(&mut *tx).await?;
        if count >= 500 {
            return Err(EngineError::Conflict("too many pending invitations".into()));
        }
        sqlx::query("INSERT INTO ovf.organization_invitation(tenant_id,id,token_hash,issuer,recipient_email,recipient_subject,display_name,roles,user_type,status,created_by,created_at,expires_at) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)")
            .bind(i.tenant_id).bind(i.id).bind(&i.token_hash).bind(&i.issuer).bind(&i.recipient_email).bind(&i.recipient_subject).bind(&i.display_name).bind(&i.roles).bind(&i.user_type).bind(&i.status).bind(&i.created_by).bind(i.created_at).bind(i.expires_at).execute(&mut *tx).await?;
        audit(&mut tx,i.tenant_id,&i.created_by,"organization.invited",json!({"invitation_id":i.id,"email":i.recipient_email,"subject":i.recipient_subject,"roles":i.roles,"user_type":i.user_type})).await?;
        tx.commit().await?;
        Ok(i)
    }
    async fn find_organization_invitation(
        &self,
        token_hash: &str,
    ) -> Result<Option<OrganizationInvitation>> {
        let mut tx = self.pool.begin().await?;
        credential_context(&mut tx, token_hash).await?;
        let value = sqlx::query_as::<_, OrganizationInvitation>(&format!(
            "SELECT {INVITE_COLS} FROM ovf.organization_invitation WHERE token_hash=$1"
        ))
        .bind(token_hash)
        .fetch_optional(&mut *tx)
        .await?;
        tx.commit().await?;
        Ok(value)
    }
    async fn revoke_organization_invitation(
        &self,
        tenant_id: Uuid,
        id: Uuid,
        actor_id: &str,
    ) -> Result<()> {
        let mut tx = self.scoped(tenant_id).await?;
        lock_tenant(&mut tx, tenant_id).await?;
        if !directory_admin(&mut tx, tenant_id, actor_id).await? {
            return Err(EngineError::Denied);
        }
        let status:Option<String>=sqlx::query_scalar("SELECT status FROM ovf.organization_invitation WHERE tenant_id=$1 AND id=$2 FOR UPDATE").bind(tenant_id).bind(id).fetch_optional(&mut *tx).await?;
        match status.as_deref() {
            None => return Err(EngineError::NotFound),
            Some("accepted") => {
                return Err(EngineError::Conflict(
                    "accepted invitations are immutable; revoke the member instead".into(),
                ))
            }
            _ => {}
        }
        sqlx::query(
            "UPDATE ovf.organization_invitation SET status='revoked' WHERE tenant_id=$1 AND id=$2",
        )
        .bind(tenant_id)
        .bind(id)
        .execute(&mut *tx)
        .await?;
        audit(
            &mut tx,
            tenant_id,
            actor_id,
            "organization.invitation_revoked",
            json!({"invitation_id":id}),
        )
        .await?;
        tx.commit().await?;
        Ok(())
    }
    async fn accept_organization_invitation(
        &self,
        identity: &VerifiedIdentity,
        token_hash: &str,
    ) -> Result<OrganizationMembership> {
        let mut tx = self.pool.begin().await?;
        identity_context(&mut tx, identity.identity_key()).await?;
        credential_context(&mut tx, token_hash).await?;
        lock_identity(&mut tx, identity.identity_key()).await?;
        let initial = sqlx::query_as::<_, OrganizationInvitation>(&format!(
            "SELECT {INVITE_COLS} FROM ovf.organization_invitation WHERE token_hash=$1"
        ))
        .bind(token_hash)
        .fetch_optional(&mut *tx)
        .await?
        .ok_or(EngineError::NotFound)?;
        tenant_context(&mut tx, initial.tenant_id).await?;
        lock_tenant(&mut tx, initial.tenant_id).await?;
        let invitation = sqlx::query_as::<_, OrganizationInvitation>(&format!(
            "SELECT {INVITE_COLS} FROM ovf.organization_invitation WHERE token_hash=$1 FOR UPDATE"
        ))
        .bind(token_hash)
        .fetch_one(&mut *tx)
        .await?;
        validate_invitation_recipient(&invitation, identity)?;
        if invitation.status == "accepted" {
            if invitation.accepted_by.as_deref() != Some(identity.identity_key()) {
                return Err(EngineError::Denied);
            }
            let value = member(&mut tx, identity, invitation.tenant_id)
                .await?
                .ok_or(EngineError::Denied)?;
            active_directory(&mut tx, &value).await?;
            tx.commit().await?;
            return Ok(value);
        }
        if invitation.status != "pending"
            || invitation.expires_at <= Utc::now()
            || !directory_admin(&mut tx, invitation.tenant_id, &invitation.created_by).await?
        {
            return Err(EngineError::Denied);
        }
        let value = match member(&mut tx, identity, invitation.tenant_id).await? {
            Some(value) => {
                active_directory(&mut tx, &value).await?;
                value
            }
            None => {
                let user = identity.directory_user_id();
                let collision:bool=sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM ovf.tenant_user WHERE tenant_id=$1 AND user_id=$2)").bind(invitation.tenant_id).bind(&user).fetch_one(&mut *tx).await?;
                if collision {
                    return Err(EngineError::Conflict(
                        "directory identity already exists without a membership binding".into(),
                    ));
                }
                let value =
                    insert_member(&mut tx, identity, invitation.tenant_id, &user, "invitation")
                        .await?;
                let name = invitation
                    .display_name
                    .clone()
                    .or_else(|| identity.display_name().map(str::to_string))
                    .or_else(|| identity.email().map(str::to_string))
                    .unwrap_or_else(|| identity.subject().into());
                insert_user(
                    &mut tx,
                    identity,
                    invitation.tenant_id,
                    &user,
                    &name,
                    &invitation.roles,
                    &invitation.user_type,
                    &invitation.created_by,
                )
                .await?;
                value
            }
        };
        sqlx::query("UPDATE ovf.organization_invitation SET status='accepted',accepted_by=$2,accepted_at=now() WHERE token_hash=$1").bind(token_hash).bind(identity.identity_key()).execute(&mut *tx).await?;
        audit(
            &mut tx,
            value.tenant_id,
            &value.user_id,
            "organization.invitation_accepted",
            json!({"invitation_id":invitation.id,"user_id":value.user_id}),
        )
        .await?;
        tx.commit().await?;
        Ok(value)
    }
    async fn save_organization_session(&self, s: OrganizationSession) -> Result<()> {
        let mut tx = self.scoped(s.tenant_id).await?;
        identity_context(&mut tx, &s.identity_key).await?;
        lock_identity(&mut tx, &s.identity_key).await?;
        lock_tenant(&mut tx, s.tenant_id).await?;
        let member=sqlx::query_as::<_,OrganizationMembership>(&format!("SELECT {MEMBER_COLS} FROM ovf.identity_membership WHERE identity_key=$1 AND tenant_id=$2")).bind(&s.identity_key).bind(s.tenant_id).fetch_optional(&mut *tx).await?.ok_or(EngineError::Denied)?;
        if member.user_id != s.user_id {
            return Err(EngineError::Denied);
        }
        active_directory(&mut tx, &member).await?;
        sqlx::query("DELETE FROM ovf.organization_session WHERE identity_key=$1 AND tenant_id=$2 AND expires_at<=now()").bind(&s.identity_key).bind(s.tenant_id).execute(&mut *tx).await?;
        sqlx::query("UPDATE ovf.organization_session SET revoked_at=now() WHERE token_hash IN(SELECT token_hash FROM ovf.organization_session WHERE identity_key=$1 AND tenant_id=$2 AND revoked_at IS NULL ORDER BY created_at DESC OFFSET 19)").bind(&s.identity_key).bind(s.tenant_id).execute(&mut *tx).await?;
        sqlx::query("INSERT INTO ovf.organization_session(token_hash,tenant_id,identity_key,user_id,issuer,subject,email,display_name,email_verified,source_expires_at,expires_at,revoked_at,created_at) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)")
            .bind(&s.token_hash).bind(s.tenant_id).bind(&s.identity_key).bind(&s.user_id).bind(&s.issuer).bind(&s.subject).bind(&s.email).bind(&s.display_name).bind(s.email_verified).bind(s.source_expires_at).bind(s.expires_at).bind(s.revoked_at).bind(s.created_at).execute(&mut *tx).await?;
        tx.commit().await?;
        Ok(())
    }
    async fn organization_session(&self, token_hash: &str) -> Result<Option<OrganizationSession>> {
        let mut tx = self.directory().pool.begin().await?;
        credential_context(&mut tx, token_hash).await?;
        let row = sqlx::query_as::<_, OrganizationSession>(&format!(
            "SELECT {SESSION_COLS} FROM ovf.organization_session WHERE token_hash=$1"
        ))
        .bind(token_hash)
        .fetch_optional(&mut *tx)
        .await?;
        tx.commit().await?;
        Ok(row)
    }
    async fn revoke_organization_session(&self, token_hash: &str) -> Result<()> {
        let mut tx = self.pool.begin().await?;
        credential_context(&mut tx, token_hash).await?;
        sqlx::query("UPDATE ovf.organization_session SET revoked_at=now() WHERE token_hash=$1")
            .bind(token_hash)
            .execute(&mut *tx)
            .await?;
        tx.commit().await?;
        Ok(())
    }
    async fn revoke_organization_membership(
        &self,
        tenant_id: Uuid,
        user_id: &str,
        actor_id: &str,
    ) -> Result<()> {
        let mut tx = self.scoped(tenant_id).await?;
        lock_tenant(&mut tx, tenant_id).await?;
        if user_id == actor_id || !directory_admin(&mut tx, tenant_id, actor_id).await? {
            return Err(EngineError::Denied);
        }
        let key:Option<String>=sqlx::query_scalar("UPDATE ovf.identity_membership SET status='revoked',updated_at=now() WHERE tenant_id=$1 AND user_id=$2 RETURNING identity_key").bind(tenant_id).bind(user_id).fetch_optional(&mut *tx).await?;
        let key = key.ok_or(EngineError::NotFound)?;
        identity_context(&mut tx, &key).await?;
        sqlx::query("UPDATE ovf.tenant_user SET status='suspended',updated_by=$3,updated_at=now() WHERE tenant_id=$1 AND user_id=$2").bind(tenant_id).bind(user_id).bind(actor_id).execute(&mut *tx).await?;
        sqlx::query("UPDATE ovf.organization_session SET revoked_at=now() WHERE tenant_id=$1 AND user_id=$2").bind(tenant_id).bind(user_id).execute(&mut *tx).await?;
        audit(
            &mut tx,
            tenant_id,
            actor_id,
            "organization.member_revoked",
            json!({"user_id":user_id}),
        )
        .await?;
        tx.commit().await?;
        Ok(())
    }
}
