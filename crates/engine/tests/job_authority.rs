use chrono::{Duration, Utc};
use ovf_core::{AppManifest, AppRegistry};
use ovf_engine::platform::{JobSchedule, JobScheduleInput, PlatformRecord, RoleProfileInput};
use ovf_engine::{
    CedarAuthorizer, DocumentService, DocumentStore, EngineError, EnqueueJobInput,
    MemoryDocumentStore, PgDocumentStore, Principal, Role, UpsertTenantUserInput, VerifiedIdentity,
};
use serde_json::json;
use std::sync::Arc;
use uuid::Uuid;

fn principal(tenant: Uuid, user: &str, role: Role) -> Principal {
    Principal::from_verified(tenant, user.into(), [role]).unwrap()
}
fn member(user: &str, roles: &[&str], status: &str) -> UpsertTenantUserInput {
    UpsertTenantUserInput {
        user_id: user.into(),
        display_name: user.into(),
        email: None,
        roles: roles.iter().map(|role| (*role).into()).collect(),
        status: status.into(),
        user_type: "system".into(),
    }
}
fn input(kind: &str) -> EnqueueJobInput {
    EnqueueJobInput {
        job_type: kind.into(),
        payload: if kind == "report.snapshot" {
            json!({"app":"job_test","doctype":"Note","limit":20})
        } else {
            json!({})
        },
        max_attempts: 1,
    }
}
fn schedule(kind: &str) -> JobScheduleInput {
    JobScheduleInput {
        id: None,
        name: format!("Scheduled {kind}"),
        job_type: kind.into(),
        payload: input(kind).payload,
        interval_seconds: 60,
        enabled: true,
        next_run_at: Some(Utc::now() - Duration::seconds(1)),
        expected_revision: None,
    }
}

async fn exercise(store: Arc<dyn DocumentStore>) {
    let mut registry = AppRegistry::default();
    registry.register(serde_json::from_value::<AppManifest>(json!({
        "id":"job_test","label":"Jobs","version":1,"dependencies":[],
        "doctypes":[{"name":"Note","label":"Note","version":1,"is_submittable":false,
            "fields":[{"name":"title","label":"Title","field_type":"text","required":true}]}]
    })).unwrap()).unwrap();
    let service = DocumentService::new(
        Arc::new(registry),
        Arc::new(CedarAuthorizer::new().unwrap()),
        store.clone(),
    );
    let tenant = Uuid::new_v4();
    let admin = principal(tenant, "root", Role::Admin);
    let worker = principal(tenant, "system:outbox-worker", Role::Admin);
    let creator = principal(tenant, "scheduler", Role::Admin);
    service
        .upsert_tenant_user(&admin, member("root", &["admin"], "active"))
        .await
        .unwrap();
    service
        .upsert_tenant_user(&admin, member("scheduler", &["admin"], "active"))
        .await
        .unwrap();

    // Queued work never inherits the worker's Admin after the creator is demoted.
    for kind in ["report.snapshot", "backup.snapshot"] {
        service.enqueue_job(&creator, input(kind)).await.unwrap();
    }
    service
        .upsert_tenant_user(&admin, member("scheduler", &["viewer"], "active"))
        .await
        .unwrap();
    let run = service.run_pending_jobs(&worker, Some(10)).await.unwrap();
    assert_eq!(
        (run.jobs_claimed, run.jobs_failed, run.jobs_completed),
        (2, 2, 0)
    );
    assert!(store
        .list_jobs(tenant, 100)
        .await
        .unwrap()
        .iter()
        .all(|j| j.status == "failed" && j.result.is_none() && j.lease_token.is_none()));
    assert!(service
        .list_backup_archives(&admin, 0, 20)
        .await
        .unwrap()
        .is_empty());
    assert!(matches!(
        service
            .enqueue_job(&creator, input("backup.snapshot"))
            .await,
        Err(EngineError::Denied)
    ));

    // Deleting a creator is fail-closed. Old claims cannot silently recreate it.
    service
        .upsert_tenant_user(&admin, member("scheduler", &["admin"], "active"))
        .await
        .unwrap();
    service
        .enqueue_job(&creator, input("backup.snapshot"))
        .await
        .unwrap();
    store.delete_tenant_user(tenant, "scheduler").await.unwrap();
    let run = service.run_pending_jobs(&worker, Some(10)).await.unwrap();
    assert_eq!((run.jobs_claimed, run.jobs_failed), (1, 1));
    assert!(matches!(
        service
            .enqueue_job(&creator, input("backup.snapshot"))
            .await,
        Err(EngineError::Denied)
    ));

    // A managed membership is authoritative even if its saved directory role was Admin.
    service
        .upsert_tenant_user(&admin, member("scheduler", &["admin"], "active"))
        .await
        .unwrap();
    let identity = VerifiedIdentity::from_verified(
        "https://identity.example.test".into(),
        "scheduler".into(),
        None,
        false,
        None,
        Utc::now() + Duration::minutes(15),
        Some(creator.clone()),
    )
    .unwrap();
    service.resolve_identity_tenant(&identity).await.unwrap();
    service
        .enqueue_job(&creator, input("report.snapshot"))
        .await
        .unwrap();
    service
        .revoke_organization_member(&admin, "scheduler")
        .await
        .unwrap();
    let run = service.run_pending_jobs(&worker, Some(10)).await.unwrap();
    assert_eq!((run.jobs_claimed, run.jobs_failed), (1, 1));

    // Explicit directory-backed service accounts retain legitimate automation.
    let role = service
        .upsert_role_profile(
            &admin,
            RoleProfileInput {
                name: "job_operator".into(),
                label: "Job operator".into(),
                capability_roles: vec!["admin".into()],
                enabled: true,
                expected_revision: None,
            },
        )
        .await
        .unwrap();
    service
        .upsert_tenant_user(
            &admin,
            member("service-account", &["job_operator"], "active"),
        )
        .await
        .unwrap();
    let account = service
        .resolve_principal(principal(tenant, "service-account", Role::Viewer))
        .await
        .unwrap();
    let backup = service
        .enqueue_job(&account, input("backup.snapshot"))
        .await
        .unwrap();
    let run = service.run_pending_jobs(&worker, Some(10)).await.unwrap();
    assert_eq!((run.jobs_claimed, run.jobs_completed), (1, 1));
    let job = store
        .list_jobs(tenant, 100)
        .await
        .unwrap()
        .into_iter()
        .find(|j| j.id == backup.id)
        .unwrap();
    let result = job.result.unwrap();
    assert_eq!(result["requested_by"], "service-account");
    assert_eq!(result["status"], "queued");
    assert_eq!(
        service
            .list_backup_archives(&admin, 0, 20)
            .await
            .unwrap()
            .len(),
        1
    );

    for kind in ["report.snapshot", "backup.snapshot"] {
        service
            .upsert_schedule(&account, schedule(kind))
            .await
            .unwrap();
    }
    service
        .upsert_role_profile(
            &admin,
            RoleProfileInput {
                name: role.name,
                label: role.label,
                capability_roles: role.capability_roles,
                enabled: false,
                expected_revision: Some(role.revision),
            },
        )
        .await
        .unwrap();
    assert_eq!(service.enqueue_due_schedules(&worker).await.unwrap(), 0);
    let schedules = service.list_schedules(&admin).await.unwrap();
    assert_eq!(schedules.len(), 2);
    assert!(schedules
        .iter()
        .all(|s| !s.enabled && s.revision == 2 && s.last_job_id.is_none()));

    // Old orphan schedules (including names that look like a system account)
    // are disabled and audited, rather than borrowing executor privileges.
    let orphan = JobSchedule {
        id: Uuid::new_v4(),
        name: "Legacy orphan".into(),
        job_type: "backup.snapshot".into(),
        payload: json!({}),
        interval_seconds: 60,
        enabled: true,
        next_run_at: Utc::now() - Duration::seconds(1),
        last_job_id: None,
        revision: 1,
        created_by: worker.user_id().into(),
    };
    store
        .save_platform_record(
            PlatformRecord {
                tenant_id: tenant,
                kind: "schedule".into(),
                key: orphan.id.to_string(),
                scope: "".into(),
                revision: 1,
                payload: serde_json::to_value(&orphan).unwrap(),
                updated_by: admin.user_id().into(),
                updated_at: Utc::now(),
            },
            None,
            None,
        )
        .await
        .unwrap();
    // An equally named account in another tenant grants no authority here.
    let other = Uuid::new_v4();
    store
        .upsert_tenant_user(
            other,
            member(worker.user_id(), &["admin"], "active"),
            "fixture",
        )
        .await
        .unwrap();
    assert_eq!(service.enqueue_due_schedules(&worker).await.unwrap(), 0);
    let audits = store
        .platform_records(tenant, "security_audit", "schedule", 100)
        .await
        .unwrap();
    assert_eq!(
        audits
            .iter()
            .filter(|a| a.payload["action"] == "schedule.disabled"
                && a.payload["reason"] == "creator_authority_unavailable")
            .count(),
        3
    );
    assert!(service
        .list_schedules(&admin)
        .await
        .unwrap()
        .iter()
        .all(|s| !s.enabled));
    assert_eq!(
        service
            .list_backup_archives(&admin, 0, 20)
            .await
            .unwrap()
            .len(),
        1
    );

    // Atomic bootstrap cannot overwrite a concurrent administrator suspension.
    let bootstrap = principal(tenant, "bootstrap", Role::Admin);
    let (materialized, suspended) = tokio::join!(
        store.ensure_background_directory(&bootstrap),
        service.upsert_tenant_user(&admin, member("bootstrap", &["admin"], "suspended")),
    );
    materialized.unwrap();
    suspended.unwrap();
    assert_eq!(
        store
            .read_tenant_user(tenant, "bootstrap")
            .await
            .unwrap()
            .unwrap()
            .status,
        "suspended"
    );
    assert!(matches!(
        service
            .enqueue_job(&bootstrap, input("backup.snapshot"))
            .await,
        Err(EngineError::Denied)
    ));
}

#[tokio::test]
async fn jobs_use_current_creator_authority_and_disable_orphan_schedules() {
    exercise(Arc::new(MemoryDocumentStore::new())).await;
}

#[tokio::test]
#[ignore = "requires disposable DATABASE_URL with NOBYPASSRLS"]
async fn postgres_jobs_use_current_creator_authority_and_disable_orphan_schedules() {
    let store = Arc::new(
        PgDocumentStore::connect(&std::env::var("DATABASE_URL").expect("DATABASE_URL"))
            .await
            .unwrap(),
    );
    store.migrate().await.unwrap();
    exercise(store).await;
}
