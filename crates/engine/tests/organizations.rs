use chrono::{Duration, Utc};
use ovf_core::{AppManifest, AppRegistry};
use ovf_engine::organizations::{CreateInvitationInput, CreateOrganizationInput};
use ovf_engine::{
    CedarAuthorizer, DocumentService, DocumentStore, EngineError, MemoryDocumentStore,
    PgDocumentStore, Principal, Role, UpsertTenantUserInput, VerifiedIdentity,
};
use serde_json::json;
use std::sync::Arc;
use uuid::Uuid;

fn registry() -> Arc<AppRegistry> {
    let mut registry = AppRegistry::default();
    registry.register(serde_json::from_value::<AppManifest>(json!({"id":"org_test","label":"Organization isolation","version":1,"dependencies":[],"doctypes":[{"name":"Note","label":"Note","version":1,"is_submittable":false,"fields":[{"name":"title","label":"Title","field_type":"text","required":true}]}]})).unwrap()).unwrap();
    Arc::new(registry)
}
fn identity(subject: &str, email: &str, verified: bool) -> VerifiedIdentity {
    VerifiedIdentity::from_verified(
        "https://identity.example.test".into(),
        subject.into(),
        Some(email.into()),
        verified,
        Some(subject.into()),
        Utc::now() + Duration::minutes(15),
        None,
    )
    .unwrap()
}
fn input(name: &str) -> CreateOrganizationInput {
    CreateOrganizationInput {
        name: name.into(),
        display_name: "Organization owner".into(),
        idempotency_key: Uuid::new_v4().to_string(),
    }
}
fn invite(email: &str, role: &str, user_type: &str) -> CreateInvitationInput {
    CreateInvitationInput {
        email: Some(email.into()),
        subject: None,
        display_name: None,
        roles: vec![role.into()],
        user_type: user_type.into(),
        expires_in_hours: 24,
    }
}
fn user(id: &str, role: &str, status: &str, user_type: &str) -> UpsertTenantUserInput {
    UpsertTenantUserInput {
        user_id: id.into(),
        display_name: "Member".into(),
        email: None,
        roles: vec![role.into()],
        status: status.into(),
        user_type: user_type.into(),
    }
}
async fn exercise(store: Arc<dyn DocumentStore>) {
    let service = Arc::new(DocumentService::new(
        registry(),
        Arc::new(CedarAuthorizer::new().unwrap()),
        store.clone(),
    ));
    let seed = Uuid::new_v4().to_string();
    let owner = identity(&format!("owner-{seed}"), "owner@example.test", true);
    let applicant = identity(&format!("applicant-{seed}"), "member@example.test", true);
    let saved = service.update_identity_avatar(&owner, 0, Some(vec![1])).await.unwrap();
    assert_eq!(saved.revision, 1);
    assert_eq!(service.identity_avatar(&owner).await.unwrap().jpeg, Some(vec![1]));
    assert!(service.identity_avatar(&applicant).await.unwrap().jpeg.is_none());
    assert!(matches!(service.update_identity_avatar(&owner, 0, None).await, Err(EngineError::Conflict(_))));
    assert_eq!(service.update_identity_avatar(&owner, 1, None).await.unwrap().revision, 2);
    assert!(service.identity_avatar(&owner).await.unwrap().jpeg.is_none());
    assert!(matches!(
        service.resolve_identity_tenant(&applicant).await,
        Err(EngineError::IdentityAccessPending)
    ));
    assert!(service
        .list_organizations(&applicant)
        .await
        .unwrap()
        .is_empty());
    assert!(service
        .switch_organization(&applicant, Uuid::new_v4())
        .await
        .is_err());

    let create = input("Organization A");
    let (a, b) = tokio::join!(
        service.create_organization(&owner, create.clone()),
        service.create_organization(&owner, create.clone())
    );
    let a = a.unwrap();
    let b = b.unwrap();
    assert_eq!(a.organization.tenant_id, b.organization.tenant_id);
    assert_eq!(a.principal.user_id(), owner.directory_user_id());
    assert!(a.principal.capability_role_names().contains(&"admin"));
    assert!(a.expires_at <= owner.expires_at());
    assert!(service
        .resolve_organization_session_for_issuer(
            &a.token,
            Some("https://changed-issuer.example.test")
        )
        .await
        .is_err());
    assert_eq!(service.list_organizations(&owner).await.unwrap().len(), 1);
    let mut conflicting = create;
    conflicting.name = "Different".into();
    assert!(matches!(
        service.create_organization(&owner, conflicting).await,
        Err(EngineError::Conflict(_))
    ));
    let c = service
        .create_organization(&owner, input("Organization B"))
        .await
        .unwrap();
    let appearance = ovf_engine::organizations::AccountAppearance {
        theme: "dark".into(), palette: "rose".into(), revision: 0,
    };
    assert_eq!(service.set_account_appearance(&owner, appearance.clone()).await.unwrap().revision, 1);
    assert_eq!(service.set_account_appearance(&owner, appearance.clone()).await.unwrap().revision, 1);
    assert_eq!(service.account_appearance(&owner).await.unwrap().unwrap().palette, "rose");
    assert!(service.account_appearance(&applicant).await.unwrap().is_none());
    let mut stale = appearance;
    stale.theme = "light".into();
    assert!(matches!(service.set_account_appearance(&owner, stale).await, Err(EngineError::Conflict(_))));
    let name = service.set_account_name(&owner, 0, "  Mây   Trần ").await.unwrap();
    assert_eq!(name.display_name, "Mây Trần");
    assert!(service.account_name(&applicant).await.unwrap().is_none());
    assert!(matches!(service.set_account_name(&owner, 0, "Other").await, Err(EngineError::Conflict(_))));
    for org in service.list_organizations(&owner).await.unwrap() {
        assert_eq!(org.display_name.as_deref(), Some("Mây Trần"));
        let users = store.list_tenant_users(org.tenant_id).await.unwrap();
        assert_eq!(users[0].display_name, "Mây Trần");
    }
    let own_note = service
        .create(
            &a.principal,
            "org_test",
            "Note",
            json!({"title":"A private note"}),
            None,
        )
        .await
        .unwrap();
    assert!(service
        .read(&c.principal, "org_test", "Note", own_note.id)
        .await
        .is_err());
    assert_eq!(
        service
            .switch_organization(&owner, a.organization.tenant_id)
            .await
            .unwrap()
            .organization
            .tenant_id,
        a.organization.tenant_id
    );
    assert!(service
        .switch_organization(&applicant, a.organization.tenant_id)
        .await
        .is_err());

    let invitation = service
        .create_organization_invitation(
            &a.principal,
            &owner,
            invite("member@example.test", "editor", "system"),
        )
        .await
        .unwrap();
    let serialized = serde_json::to_value(
        service
            .list_organization_invitations(&a.principal)
            .await
            .unwrap(),
    )
    .unwrap()
    .to_string();
    assert!(
        !serialized.contains("token_hash") && !serialized.contains(&invitation.invitation_token)
    );
    assert!(service
        .accept_organization_invitation(
            &identity(&format!("wrong-{seed}"), "other@example.test", true),
            &invitation.invitation_token
        )
        .await
        .is_err());
    assert!(service
        .accept_organization_invitation(
            &identity(applicant.subject(), "member@example.test", false),
            &invitation.invitation_token
        )
        .await
        .is_err());
    let other_issuer = VerifiedIdentity::from_verified(
        "https://other-issuer.example.test".into(),
        applicant.subject().into(),
        Some("member@example.test".into()),
        true,
        None,
        applicant.expires_at(),
        None,
    )
    .unwrap();
    assert!(service
        .accept_organization_invitation(&other_issuer, &invitation.invitation_token)
        .await
        .is_err());
    let (joined, repeat) = tokio::join!(
        service.accept_organization_invitation(&applicant, &invitation.invitation_token),
        service.accept_organization_invitation(&applicant, &invitation.invitation_token)
    );
    let joined = joined.unwrap();
    let repeat = repeat.unwrap();
    assert_eq!(joined.principal.user_id(), repeat.principal.user_id());
    assert_eq!(joined.principal.capability_role_names(), vec!["editor"]);
    assert_eq!(
        service.list_organizations(&applicant).await.unwrap().len(),
        1
    );
    let recycled_email = identity(
        &format!("different-subject-{seed}"),
        "member@example.test",
        true,
    );
    assert!(service
        .accept_organization_invitation(&recycled_email, &invitation.invitation_token)
        .await
        .is_err());
    let escalation = service
        .create_organization_invitation(
            &a.principal,
            &owner,
            invite("member@example.test", "admin", "system"),
        )
        .await
        .unwrap();
    let unchanged = service
        .accept_organization_invitation(&applicant, &escalation.invitation_token)
        .await
        .unwrap();
    assert_eq!(unchanged.principal.capability_role_names(), vec!["editor"]);

    service
        .upsert_tenant_user(
            &a.principal,
            user(joined.principal.user_id(), "viewer", "active", "system"),
        )
        .await
        .unwrap();
    assert_eq!(
        service
            .resolve_organization_session(&joined.token)
            .await
            .unwrap()
            .capability_role_names(),
        vec!["viewer"]
    );
    service
        .upsert_tenant_user(
            &a.principal,
            user(joined.principal.user_id(), "viewer", "suspended", "system"),
        )
        .await
        .unwrap();
    assert!(service
        .resolve_organization_session(&joined.token)
        .await
        .is_err());
    assert!(service
        .switch_organization(&applicant, a.organization.tenant_id)
        .await
        .is_err());
    service
        .upsert_tenant_user(
            &a.principal,
            user(joined.principal.user_id(), "viewer", "active", "system"),
        )
        .await
        .unwrap();
    let restored = service
        .switch_organization(&applicant, a.organization.tenant_id)
        .await
        .unwrap();
    service
        .revoke_organization_member(&a.principal, joined.principal.user_id())
        .await
        .unwrap();
    assert!(service
        .resolve_organization_session(&restored.token)
        .await
        .is_err());
    assert!(service
        .resolve_principal(joined.principal.clone())
        .await
        .is_err());
    assert!(service
        .accept_organization_invitation(&applicant, &invitation.invitation_token)
        .await
        .is_err());
    assert!(service
        .revoke_organization_member(&a.principal, a.principal.user_id())
        .await
        .is_err());
    // Explicit administrator reactivation permits a fresh session, never an old revoked token.
    service
        .upsert_tenant_user(
            &a.principal,
            user(joined.principal.user_id(), "viewer", "active", "system"),
        )
        .await
        .unwrap();
    assert!(service
        .resolve_organization_session(&restored.token)
        .await
        .is_err());
    let fresh = service
        .switch_organization(&applicant, a.organization.tenant_id)
        .await
        .unwrap();
    service
        .revoke_organization_session(&fresh.token)
        .await
        .unwrap();
    assert!(service
        .resolve_organization_session(&fresh.token)
        .await
        .is_err());
    assert!(service
        .resolve_organization_session("ovf_session_forged")
        .await
        .is_err());
    // Issuance racing revocation must not leave a reusable session after later reactivation.
    let (racing_session, revoked_member) = tokio::join!(
        service.switch_organization(&applicant, a.organization.tenant_id),
        service.revoke_organization_member(&a.principal, joined.principal.user_id())
    );
    revoked_member.unwrap();
    service
        .upsert_tenant_user(
            &a.principal,
            user(joined.principal.user_id(), "viewer", "active", "system"),
        )
        .await
        .unwrap();
    if let Ok(racing_session) = racing_session {
        assert!(service
            .resolve_organization_session(&racing_session.token)
            .await
            .is_err());
    }

    let revoked = service
        .create_organization_invitation(
            &a.principal,
            &owner,
            invite("later@example.test", "viewer", "website"),
        )
        .await
        .unwrap();
    service
        .revoke_organization_invitation(&a.principal, revoked.invitation.id)
        .await
        .unwrap();
    assert!(service
        .accept_organization_invitation(
            &identity(&format!("later-{seed}"), "later@example.test", true),
            &revoked.invitation_token
        )
        .await
        .is_err());
    assert!(service
        .create_organization_invitation(
            &a.principal,
            &owner,
            invite("later@example.test", "admin", "website")
        )
        .await
        .is_err());
    let portal_invite = service
        .create_organization_invitation(
            &a.principal,
            &owner,
            invite("portal@example.test", "viewer", "website"),
        )
        .await
        .unwrap();
    let portal = service
        .accept_organization_invitation(
            &identity(&format!("portal-{seed}"), "portal@example.test", true),
            &portal_invite.invitation_token,
        )
        .await
        .unwrap();
    assert!(!portal.principal.can_access_workbench());
    assert!(service
        .create_organization_invitation(
            &portal.principal,
            &owner,
            invite("x@example.test", "viewer", "system")
        )
        .await
        .is_err());
    // A fresh organization never imports the caller's rights or data from an existing one.
    let independent = service
        .create_organization(&applicant, input("Independent"))
        .await
        .unwrap();
    assert_ne!(independent.organization.tenant_id, a.organization.tenant_id);
    assert!(service
        .read(&independent.principal, "org_test", "Note", own_note.id)
        .await
        .is_err());

    // Legacy verified tenant claims bind once; an issuer change cannot take over the same sub.
    let legacy_tenant = Uuid::new_v4();
    let legacy_principal =
        Principal::from_verified(legacy_tenant, format!("legacy-{seed}"), [Role::Admin]).unwrap();
    let legacy = VerifiedIdentity::from_verified(
        owner.issuer().into(),
        legacy_principal.user_id().into(),
        None,
        false,
        None,
        owner.expires_at(),
        Some(legacy_principal.clone()),
    )
    .unwrap();
    assert_eq!(
        service.list_organizations(&legacy).await.unwrap()[0].user_id,
        legacy_principal.user_id()
    );
    let impostor = VerifiedIdentity::from_verified(
        "https://another.example.test".into(),
        legacy_principal.user_id().into(),
        None,
        false,
        None,
        owner.expires_at(),
        Some(legacy_principal.clone()),
    )
    .unwrap();
    assert!(service.resolve_identity_tenant(&impostor).await.is_err());
    assert!(service
        .switch_organization(&impostor, legacy_tenant)
        .await
        .is_err());
    store
        .delete_tenant_user(legacy_tenant, legacy_principal.user_id())
        .await
        .unwrap();
    assert!(service.resolve_principal(legacy_principal).await.is_err());
}

#[tokio::test]
async fn organization_memberships_and_sessions_enforce_isolation_and_revocation() {
    exercise(Arc::new(MemoryDocumentStore::new())).await;
}
#[tokio::test]
#[ignore = "requires DATABASE_URL with NOBYPASSRLS"]
async fn postgres_organization_memberships_sessions_and_rls() {
    let store = Arc::new(
        PgDocumentStore::connect(
            &std::env::var("DATABASE_URL")
                .or_else(|_| std::env::var("OVF_TEST_DATABASE_URL"))
                .expect("DATABASE_URL"),
        )
        .await
        .unwrap(),
    );
    store.migrate().await.unwrap();
    exercise(store.clone()).await;
    for table in [
        "identity_membership",
        "identity_avatar",
        "account_name",
        "account_appearance",
        "organization_invitation",
        "organization_session",
        "organization_creation",
    ] {
        let count: i64 = sqlx::query_scalar(&format!("SELECT count(*) FROM ovf.{table}"))
            .fetch_one(store.pool())
            .await
            .unwrap();
        assert_eq!(
            count, 0,
            "{table} must be invisible without a server-derived RLS context"
        );
    }
}
