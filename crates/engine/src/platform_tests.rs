use crate::platform::{ActivityInput, JobScheduleInput, RoleProfileInput};
use crate::store::DocumentStore;
use crate::*;
use chrono::{Duration, Utc};
use ovf_core::{AppManifest, AppRegistry};
use serde_json::json;
use std::sync::Arc;
use uuid::Uuid;

fn setup() -> (DocumentService, Arc<MemoryDocumentStore>) {
    let mut registry = AppRegistry::default();
    let manifest: AppManifest =
        serde_json::from_str(include_str!("../../../examples/demo-app/app.json")).unwrap();
    registry.register(manifest).unwrap();
    let store = Arc::new(MemoryDocumentStore::new());
    (
        DocumentService::new(
            Arc::new(registry),
            Arc::new(CedarAuthorizer::new().unwrap()),
            store.clone(),
        ),
        store,
    )
}
fn actor(tenant: Uuid, user: &str, role: Role) -> Principal {
    Principal::from_verified(tenant, user.into(), [role]).unwrap()
}
fn member(user: &str, roles: &[&str]) -> UpsertTenantUserInput {
    UpsertTenantUserInput {
        user_id: user.into(),
        display_name: user.into(),
        email: None,
        roles: roles.iter().map(|r| r.to_string()).collect(),
        status: "active".into(),
        user_type: "system".into(),
    }
}
async fn category(service: &DocumentService, actor: &Principal, code: &str) -> DocumentRecord {
    service
        .create(
            actor,
            "demo",
            "Category",
            json!({"category_code":code,"category_name":"Operations","active":true}),
            None,
        )
        .await
        .unwrap()
}

#[tokio::test]
async fn directory_overrides_stale_jwt_and_role_profile_updates() {
    let (service, store) = setup();
    let tenant = Uuid::new_v4();
    let admin = actor(tenant, "root", Role::Admin);
    let old_token = actor(tenant, "alice", Role::Admin);
    service
        .upsert_tenant_user(&admin, member("alice", &["viewer"]))
        .await
        .unwrap();
    let resolved = service.resolve_principal(old_token.clone()).await.unwrap();
    assert_eq!(resolved.capability_role_names(), vec!["viewer"]);
    assert!(matches!(
        service
            .upsert_role_profile(
                &resolved,
                RoleProfileInput {
                    name: "manager".into(),
                    label: "Manager".into(),
                    capability_roles: vec!["admin".into()],
                    enabled: true,
                    expected_revision: None
                }
            )
            .await,
        Err(EngineError::Denied)
    ));
    let role = service
        .upsert_role_profile(
            &admin,
            RoleProfileInput {
                name: "finance_manager".into(),
                label: "Finance manager".into(),
                capability_roles: vec!["editor".into(), "approver".into()],
                enabled: true,
                expected_revision: None,
            },
        )
        .await
        .unwrap();
    service
        .upsert_tenant_user(&admin, member("alice", &["finance_manager"]))
        .await
        .unwrap();
    let resolved = service.resolve_principal(old_token.clone()).await.unwrap();
    assert!(resolved.role_names().contains(&"finance_manager"));
    assert_eq!(resolved.capability_role_names(), vec!["editor", "approver"]);
    service
        .upsert_role_profile(
            &admin,
            RoleProfileInput {
                name: role.name,
                label: role.label,
                capability_roles: vec!["viewer".into()],
                enabled: true,
                expected_revision: Some(role.revision),
            },
        )
        .await
        .unwrap();
    assert_eq!(
        service
            .resolve_principal(old_token.clone())
            .await
            .unwrap()
            .capability_role_names(),
        vec!["viewer"]
    );
    service.delete_tenant_user(&admin, "alice").await.unwrap();
    assert!(matches!(
        service.resolve_principal(old_token).await,
        Err(EngineError::Denied)
    ));
    assert_eq!(
        store.list_tenant_users(tenant).await.unwrap()[0].status,
        "suspended"
    );
    let other = actor(Uuid::new_v4(), "root", Role::Admin);
    assert!(service.list_role_profiles(&other).await.unwrap().is_empty());
}

async fn tenant_user_audits(store: &MemoryDocumentStore, tenant: Uuid) -> usize {
    store
        .platform_records(tenant, "security_audit", "tenant_user", 100)
        .await
        .unwrap()
        .len()
}

#[tokio::test]
async fn current_admin_cannot_suspend_demote_or_convert_themselves() {
    let (service, store) = setup();
    let tenant = Uuid::new_v4();
    let root = actor(tenant, "root", Role::Admin);
    service
        .upsert_tenant_user(&root, member("root", &["admin"]))
        .await
        .unwrap();
    let directory = store.list_tenant_users(tenant).await.unwrap();
    let audited = tenant_user_audits(&store, tenant).await;
    for change in [
        UpsertTenantUserInput {
            status: "suspended".into(),
            ..member("root", &["admin"])
        },
        member("root", &["editor"]),
        member(" root ", &["viewer"]),
        UpsertTenantUserInput {
            user_type: "website".into(),
            ..member("root", &["admin"])
        },
    ] {
        assert!(matches!(
            service.upsert_tenant_user(&root, change).await,
            Err(EngineError::BadRequest(_))
        ));
    }
    assert_eq!(store.list_tenant_users(tenant).await.unwrap(), directory);
    assert_eq!(tenant_user_audits(&store, tenant).await, audited);
    let ops = actor(tenant, "ops", Role::Admin);
    service
        .upsert_tenant_user(&ops, member("root", &["editor"]))
        .await
        .unwrap();
    let root_row = store
        .list_tenant_users(tenant)
        .await
        .unwrap()
        .into_iter()
        .find(|u| u.user_id == "root")
        .unwrap();
    assert_eq!(root_row.roles, ["editor"]);
    assert_eq!(tenant_user_audits(&store, tenant).await, audited + 1);
}

#[tokio::test]
async fn website_members_are_distinct_and_require_explicit_doctype_grants() {
    let (service, _) = setup();
    let tenant = Uuid::new_v4();
    let admin = actor(tenant, "root", Role::Admin);
    let doc = category(&service, &admin, "PORTAL").await;
    let mut input = member("visitor", &["viewer"]);
    input.user_type = "website".into();
    service.upsert_tenant_user(&admin, input).await.unwrap();
    let visitor = service
        .resolve_principal(actor(tenant, "visitor", Role::Admin))
        .await
        .unwrap();
    assert!(!visitor.can_access_workbench());
    assert_eq!(visitor.user_type(), "website");
    assert!(matches!(
        service.read(&visitor, "demo", "Category", doc.id).await,
        Err(EngineError::Denied)
    ));
    let mut invalid = member("visitor", &["admin"]);
    invalid.user_type = "website".into();
    service.upsert_tenant_user(&admin, invalid).await.unwrap();
    assert!(matches!(
        service
            .resolve_principal(actor(tenant, "visitor", Role::Admin))
            .await,
        Err(EngineError::Denied)
    ));
}

#[tokio::test]
async fn job_failures_are_recorded_and_do_not_strand_remaining_jobs() {
    let (service, _) = setup();
    let tenant = Uuid::new_v4();
    let admin = actor(tenant, "root", Role::Admin);
    let failed = service
        .enqueue_job(
            &admin,
            EnqueueJobInput {
                job_type: "report.snapshot".into(),
                payload: json!({"bad":"payload"}),
                max_attempts: 1,
            },
        )
        .await
        .unwrap();
    let valid = service
        .enqueue_job(
            &admin,
            EnqueueJobInput {
                job_type: "blobs.reconcile".into(),
                payload: json!({}),
                max_attempts: 3,
            },
        )
        .await
        .unwrap();
    let summary = service.run_pending_jobs(&admin, Some(10)).await.unwrap();
    assert_eq!(
        (
            summary.jobs_claimed,
            summary.jobs_failed,
            summary.jobs_completed
        ),
        (2, 1, 1)
    );
    let jobs = service.list_jobs(&admin, None).await.unwrap();
    assert_eq!(
        jobs.iter().find(|j| j.id == failed.id).unwrap().status,
        "failed"
    );
    assert_eq!(
        jobs.iter().find(|j| j.id == valid.id).unwrap().status,
        "completed"
    );
    assert!(jobs
        .iter()
        .all(|j| j.lease_token.is_none() && j.status != "running"));
}

#[tokio::test]
async fn interval_schedules_enqueue_atomically_and_respect_revision() {
    let (service, _) = setup();
    let admin = actor(Uuid::new_v4(), "root", Role::Admin);
    let schedule = service
        .upsert_schedule(
            &admin,
            JobScheduleInput {
                id: None,
                name: "Blob check".into(),
                job_type: "blobs.reconcile".into(),
                payload: json!({}),
                interval_seconds: 60,
                enabled: true,
                next_run_at: Some(Utc::now() - Duration::seconds(1)),
                expected_revision: None,
            },
        )
        .await
        .unwrap();
    let (one, two) = tokio::join!(
        service.enqueue_due_schedules(&admin),
        service.enqueue_due_schedules(&admin)
    );
    assert_eq!(one.unwrap() + two.unwrap(), 1);
    let current = service.list_schedules(&admin).await.unwrap().remove(0);
    assert_eq!(current.revision, 2);
    assert!(current.last_job_id.is_some());
    assert_eq!(service.list_jobs(&admin, None).await.unwrap().len(), 1);
    let stale = service
        .upsert_schedule(
            &admin,
            JobScheduleInput {
                id: Some(schedule.id),
                name: schedule.name.clone(),
                job_type: schedule.job_type.clone(),
                payload: json!({}),
                interval_seconds: 60,
                enabled: false,
                next_run_at: None,
                expected_revision: Some(1),
            },
        )
        .await;
    assert!(matches!(stale, Err(EngineError::Conflict(_))));
    let viewer = actor(admin.tenant_id(), "viewer", Role::Viewer);
    assert!(matches!(
        service.list_schedules(&viewer).await,
        Err(EngineError::Denied)
    ));
}

#[tokio::test]
async fn assignment_requires_entitled_recipient_and_creates_notification() {
    let (service, store) = setup();
    let tenant = Uuid::new_v4();
    let admin = actor(tenant, "root", Role::Admin);
    let doc = category(&service, &admin, "TASK").await;
    service
        .upsert_tenant_user(&admin, member("alice", &["viewer"]))
        .await
        .unwrap();
    let activity = service
        .add_document_activity(
            &admin,
            "demo",
            "Category",
            doc.id,
            ActivityInput {
                kind: "assignment".into(),
                body: "Please review".into(),
                assignee_user_id: Some("alice".into()),
            },
        )
        .await
        .unwrap();
    assert_eq!(activity.assignee_user_id.as_deref(), Some("alice"));
    assert_eq!(
        service
            .list_document_activity(&admin, "demo", "Category", doc.id)
            .await
            .unwrap()
            .len(),
        1
    );
    let notifications = store
        .list_notifications(tenant, "alice", false, 20)
        .await
        .unwrap();
    assert_eq!(notifications.len(), 1);
    assert_eq!(notifications[0].document_id, Some(doc.id));
    service.delete_tenant_user(&admin, "alice").await.unwrap();
    assert!(service
        .add_document_activity(
            &admin,
            "demo",
            "Category",
            doc.id,
            ActivityInput {
                kind: "assignment".into(),
                body: String::new(),
                assignee_user_id: Some("alice".into())
            }
        )
        .await
        .is_err());
    assert_eq!(
        store
            .list_notifications(tenant, "alice", false, 20)
            .await
            .unwrap()
            .len(),
        1
    );
}

#[tokio::test]
async fn complete_backup_recovers_documents_audit_and_attachment_bytes_and_rejects_tampering() {
    let (source, _) = setup();
    let tenant = Uuid::new_v4();
    let admin = actor(tenant, "root", Role::Admin);
    let doc = category(&source, &admin, "BACKUP").await;
    let attachment = source
        .upload_attachment(
            &admin,
            "demo",
            "Category",
            doc.id,
            "evidence.txt",
            Some("text/plain"),
            b"restorable bytes".to_vec(),
        )
        .await
        .unwrap();
    let snapshot = source
        .create_backup_snapshot(
            &admin,
            CreateBackupInput {
                label: Some("complete".into()),
            },
        )
        .await
        .unwrap();
    let record = source
        .read_backup_snapshot(&admin, snapshot.id)
        .await
        .unwrap();
    assert_eq!(record.payload["format_version"], "2.0.0");
    assert_eq!(
        record.payload["tables"]["document"]
            .as_array()
            .unwrap()
            .len(),
        1
    );
    let (target, store) = setup();
    let imported = target
        .import_backup_snapshot(
            &admin,
            None,
            &record.summary.checksum_sha256,
            record.payload.clone(),
        )
        .await
        .unwrap();
    let restored = target
        .restore_backup_snapshot(&admin, imported.id)
        .await
        .unwrap();
    assert_eq!(
        (
            restored.documents_restored,
            restored.audits_restored,
            restored.attachments_restored
        ),
        (1, 1, 1)
    );
    assert_eq!(
        target
            .read(&admin, "demo", "Category", doc.id)
            .await
            .unwrap(),
        doc
    );
    assert_eq!(
        target
            .download_attachment(&admin, attachment.id)
            .await
            .unwrap()
            .1,
        b"restorable bytes"
    );
    assert_eq!(
        store
            .audit(tenant, "demo", "Category", doc.id)
            .await
            .unwrap()
            .len(),
        1
    );
    // Repeat identical restore is idempotent and never rewrites the audit.
    target
        .restore_backup_snapshot(&admin, imported.id)
        .await
        .unwrap();
    assert_eq!(
        store
            .audit(tenant, "demo", "Category", doc.id)
            .await
            .unwrap()
            .len(),
        1
    );
    let wrong_tenant = actor(Uuid::new_v4(), "root", Role::Admin);
    assert!(matches!(
        target
            .import_backup_snapshot(
                &wrong_tenant,
                None,
                &record.summary.checksum_sha256,
                record.payload.clone()
            )
            .await,
        Err(EngineError::Denied)
    ));
    let mut tampered = record.payload.clone();
    tampered["blobs"][0]["data_base64"] = json!("c3dhcHBlZA==");
    let hash = crate::blob::sha256_hex(&serde_json::to_vec(&tampered).unwrap());
    assert!(matches!(
        target
            .import_backup_snapshot(&admin, None, &hash, tampered)
            .await,
        Err(EngineError::Conflict(_))
    ));
    // A valid checksum does not make conflicting history safe to restore.
    source
        .update(
            &admin,
            "demo",
            "Category",
            doc.id,
            1,
            json!({"category_code":"BACKUP","category_name":"Changed","active":true}),
        )
        .await
        .unwrap();
    assert!(matches!(
        source.restore_backup_snapshot(&admin, snapshot.id).await,
        Err(EngineError::Conflict(_))
    ));
    assert_eq!(
        source
            .read(&admin, "demo", "Category", doc.id)
            .await
            .unwrap()
            .data["category_name"],
        "Changed"
    );
}

#[tokio::test]
async fn configured_notification_email_is_durable_and_uses_current_directory() {
    let (service, store) = setup();
    let sender = Arc::new(crate::mail::MockMailSender::new(0));
    let service = service.with_mail_sender(sender.clone());
    let tenant = Uuid::new_v4();
    let admin = actor(tenant, "root", Role::Admin);
    let mut alice = member("alice", &["viewer"]);
    alice.email = Some("alice@example.invalid".into());
    service.upsert_tenant_user(&admin, alice).await.unwrap();
    let notification = service
        .create_notification(
            &admin,
            CreateNotificationInput {
                recipient_user_id: "alice".into(),
                title: "Review ready".into(),
                body: "Open your notification center.".into(),
                severity: "info".into(),
                app: None,
                doctype: None,
                document_id: None,
            },
        )
        .await
        .unwrap();
    let queued = store.list_jobs(tenant, 10).await.unwrap();
    assert_eq!(queued.len(), 1);
    assert_eq!(queued[0].job_type, "notification.email");
    assert_eq!(
        queued[0].payload["notification_id"],
        notification.id.to_string()
    );
    let summary = service.run_pending_jobs(&admin, Some(10)).await.unwrap();
    assert_eq!(summary.jobs_completed, 1);
    let messages = sender.messages.lock().await;
    assert_eq!(messages.len(), 1);
    assert_eq!(messages[0].recipient, "alice@example.invalid");
    assert_eq!(
        messages[0].message_id,
        format!("<ovf.{tenant}.{}@openviet.invalid>", notification.id)
    );
    drop(messages);
    assert_eq!(
        store.list_jobs(tenant, 10).await.unwrap()[0]
            .result
            .as_ref()
            .unwrap()["smtp_accepted"],
        true
    );
    assert!(service
        .enqueue_job(
            &admin,
            EnqueueJobInput {
                job_type: "notification.email".into(),
                payload: json!({"recipient":"other@example.invalid"}),
                max_attempts: 3
            }
        )
        .await
        .is_err());
    let editor = actor(tenant, "editor", Role::Editor);
    assert!(matches!(
        service
            .create_notification(
                &editor,
                CreateNotificationInput {
                    recipient_user_id: "alice".into(),
                    title: "Not allowed".into(),
                    body: "body".into(),
                    severity: "info".into(),
                    app: None,
                    doctype: None,
                    document_id: None
                }
            )
            .await,
        Err(EngineError::Denied)
    ));
}

#[tokio::test]
async fn revoked_notification_recipient_is_never_emailed_and_transport_failure_retries() {
    let (service, store) = setup();
    let sender = Arc::new(crate::mail::MockMailSender::new(1));
    let service = service.with_mail_sender(sender.clone());
    let tenant = Uuid::new_v4();
    let admin = actor(tenant, "root", Role::Admin);
    let mut alice = member("alice", &["viewer"]);
    alice.email = Some("alice@example.invalid".into());
    service.upsert_tenant_user(&admin, alice).await.unwrap();
    let input = CreateNotificationInput {
        recipient_user_id: "alice".into(),
        title: "Queued".into(),
        body: "body".into(),
        severity: "info".into(),
        app: None,
        doctype: None,
        document_id: None,
    };
    service
        .create_notification(&admin, input.clone())
        .await
        .unwrap();
    assert_eq!(
        service
            .run_pending_jobs(&admin, Some(1))
            .await
            .unwrap()
            .jobs_failed,
        1
    );
    let retry = store.list_jobs(tenant, 10).await.unwrap().remove(0);
    assert_eq!(retry.status, "queued");
    assert_eq!(retry.attempt_count, 1);
    assert!(retry.next_attempt_at > Utc::now());
    service.create_notification(&admin, input).await.unwrap();
    service.delete_tenant_user(&admin, "alice").await.unwrap();
    assert_eq!(
        service
            .run_pending_jobs(&admin, Some(1))
            .await
            .unwrap()
            .jobs_failed,
        1
    );
    assert!(sender.messages.lock().await.is_empty());
}

#[tokio::test]
async fn principal_link_scopes_validate_metadata_and_refresh_on_each_request() {
    use crate::platform::UserDataScopeInput;
    let (service, _) = setup();
    let tenant = Uuid::new_v4();
    let admin = actor(tenant, "root", Role::Admin);
    service
        .upsert_tenant_user(&admin, member("alice", &["editor"]))
        .await
        .unwrap();
    let input = UserDataScopeInput {
        user_id: "alice".into(),
        app: "demo".into(),
        doctype: "Task".into(),
        field: "category".into(),
        allowed_values: vec!["OPS".into()],
        enabled: true,
        expected_revision: None,
    };
    let scope = service
        .upsert_user_data_scope(&admin, input.clone())
        .await
        .unwrap();
    let token = actor(tenant, "alice", Role::Admin);
    let resolved = service.resolve_principal(token.clone()).await.unwrap();
    assert_eq!(resolved.record_scopes().len(), 1);
    assert!(resolved
        .check_record_scopes("demo", "Task", &json!({"category":"OPS"}))
        .is_ok());
    assert!(matches!(
        resolved.check_record_scopes("demo", "Task", &json!({"category":"OTHER"})),
        Err(EngineError::Denied)
    ));
    assert!(matches!(
        resolved.check_record_scopes("demo", "Task", &json!({})),
        Err(EngineError::Denied)
    ));
    let mut invalid = input.clone();
    invalid.field = "subject".into();
    assert!(service
        .upsert_user_data_scope(&admin, invalid)
        .await
        .is_err());
    let mut disabled = input;
    disabled.enabled = false;
    disabled.expected_revision = Some(scope.revision);
    service
        .upsert_user_data_scope(&admin, disabled)
        .await
        .unwrap();
    assert!(service
        .resolve_principal(token)
        .await
        .unwrap()
        .record_scopes()
        .is_empty());
}

struct PausingBlobStore {
    inner: MemoryBlobStore,
    written: tokio::sync::Notify,
    resume: tokio::sync::Notify,
}
#[async_trait::async_trait]
impl BlobStore for PausingBlobStore {
    async fn put(&self, tenant: Uuid, key: &str, bytes: Vec<u8>) -> Result<()> {
        self.inner.put(tenant, key, bytes).await?;
        self.written.notify_one();
        self.resume.notified().await;
        Ok(())
    }
    async fn get(&self, tenant: Uuid, key: &str) -> Result<Vec<u8>> {
        self.inner.get(tenant, key).await
    }
    async fn delete(&self, tenant: Uuid, key: &str) -> Result<()> {
        self.inner.delete(tenant, key).await
    }
    async fn list_keys(&self, tenant: Uuid) -> Result<Vec<String>> {
        self.inner.list_keys(tenant).await
    }
}

#[tokio::test]
async fn reconciliation_cannot_delete_restore_bytes_before_attachment_metadata_commits() {
    let (source, _) = setup();
    let tenant = Uuid::new_v4();
    let admin = actor(tenant, "root", Role::Admin);
    let doc = category(&source, &admin, "LOCKED").await;
    let attachment = source
        .upload_attachment(
            &admin,
            "demo",
            "Category",
            doc.id,
            "protected.txt",
            Some("text/plain"),
            b"concurrent recovery".to_vec(),
        )
        .await
        .unwrap();
    let snapshot = source
        .create_backup_snapshot(&admin, CreateBackupInput { label: None })
        .await
        .unwrap();
    let backup = source
        .read_backup_snapshot(&admin, snapshot.id)
        .await
        .unwrap();
    let blobs = Arc::new(PausingBlobStore {
        inner: MemoryBlobStore::new(),
        written: tokio::sync::Notify::new(),
        resume: tokio::sync::Notify::new(),
    });
    let (target, _) = setup();
    let target = Arc::new(target.with_blobs(blobs.clone()));
    let imported = target
        .import_backup_snapshot(
            &admin,
            None,
            &backup.summary.checksum_sha256,
            backup.payload,
        )
        .await
        .unwrap();
    let restoring = {
        let target = target.clone();
        let admin = admin.clone();
        tokio::spawn(async move { target.restore_backup_snapshot(&admin, imported.id).await })
    };
    tokio::time::timeout(std::time::Duration::from_secs(10), blobs.written.notified())
        .await
        .unwrap();
    // The file exists, but its attachment row has not committed yet.
    assert!(matches!(
        target.reconcile_orphan_blobs(&admin).await,
        Err(EngineError::Conflict(_))
    ));
    blobs.resume.notify_one();
    tokio::time::timeout(std::time::Duration::from_secs(10), restoring)
        .await
        .unwrap()
        .unwrap()
        .unwrap();
    assert_eq!(
        target
            .download_attachment(&admin, attachment.id)
            .await
            .unwrap()
            .1,
        b"concurrent recovery"
    );
    blobs
        .inner
        .put(tenant, "real_orphan", b"unused".to_vec())
        .await
        .unwrap();
    let report = target.reconcile_orphan_blobs(&admin).await.unwrap();
    assert_eq!((report.referenced_blobs, report.deleted_orphans), (1, 1));
    assert_eq!(
        target
            .download_attachment(&admin, attachment.id)
            .await
            .unwrap()
            .1,
        b"concurrent recovery"
    );
}

#[tokio::test]
async fn disabled_application_cannot_be_searched_or_accessed_through_attachment_ids() {
    use crate::service::GlobalSearchInput;
    let (service, _) = setup();
    let tenant = Uuid::new_v4();
    let admin = actor(tenant, "root", Role::Admin);
    let doc = category(&service, &admin, "DISABLED").await;
    let attachment = service
        .upload_attachment(
            &admin,
            "demo",
            "Category",
            doc.id,
            "proof.txt",
            Some("text/plain"),
            b"private proof".to_vec(),
        )
        .await
        .unwrap();
    let search = GlobalSearchInput {
        q: "Operations".into(),
        ..GlobalSearchInput::default()
    };
    assert!(!service
        .global_search(&admin, search.clone())
        .await
        .unwrap()
        .items
        .is_empty());
    service
        .install_or_upgrade_app(
            &admin,
            InstallAppInput {
                app_id: "demo".into(),
                enabled: Some(false),
                settings: json!({}),
            },
        )
        .await
        .unwrap();
    assert!(service
        .global_search(&admin, search)
        .await
        .unwrap()
        .items
        .is_empty());
    assert!(matches!(
        service.download_attachment(&admin, attachment.id).await,
        Err(EngineError::Denied)
    ));
    assert!(matches!(
        service.delete_attachment(&admin, attachment.id).await,
        Err(EngineError::Denied)
    ));
    assert!(matches!(
        service
            .list_document_activity(&admin, "demo", "Category", doc.id)
            .await,
        Err(EngineError::Denied)
    ));
    service
        .install_or_upgrade_app(
            &admin,
            InstallAppInput {
                app_id: "demo".into(),
                enabled: Some(true),
                settings: json!({}),
            },
        )
        .await
        .unwrap();
    assert_eq!(
        service
            .download_attachment(&admin, attachment.id)
            .await
            .unwrap()
            .1,
        b"private proof"
    );
}

#[tokio::test]
async fn disabled_app_scope_preserves_login_and_administration_without_dropping_restrictions() {
    use crate::platform::UserDataScopeInput;
    let (service, _) = setup();
    let tenant = Uuid::new_v4();
    let token = actor(tenant, "root", Role::Admin);
    service
        .upsert_tenant_user(&token, member("root", &["admin"]))
        .await
        .unwrap();
    service
        .upsert_user_data_scope(
            &token,
            UserDataScopeInput {
                user_id: "root".into(),
                app: "demo".into(),
                doctype: "Task".into(),
                field: "category".into(),
                allowed_values: vec!["OPS".into()],
                enabled: true,
                expected_revision: None,
            },
        )
        .await
        .unwrap();
    let before = service.resolve_principal(token.clone()).await.unwrap();
    assert_eq!(before.record_scopes().len(), 1);
    service
        .install_or_upgrade_app(
            &before,
            InstallAppInput {
                app_id: "demo".into(),
                enabled: Some(false),
                settings: json!({}),
            },
        )
        .await
        .unwrap();

    let signed_in = service.resolve_principal(token.clone()).await.unwrap();
    assert!(signed_in.can_access_workbench());
    assert_eq!(signed_in.record_scopes(), before.record_scopes());
    assert!(matches!(
        service
            .list(
                &signed_in,
                "demo",
                "Task",
                ListQuery::bounded(None, Some(1), None)
            )
            .await,
        Err(EngineError::Denied)
    ));
    service
        .create_backup_snapshot(
            &signed_in,
            CreateBackupInput {
                label: Some("Disabled application checkpoint".into()),
            },
        )
        .await
        .unwrap();
    service
        .install_or_upgrade_app(
            &signed_in,
            InstallAppInput {
                app_id: "demo".into(),
                enabled: Some(true),
                settings: json!({}),
            },
        )
        .await
        .unwrap();

    let reenabled = service.resolve_principal(token).await.unwrap();
    assert_eq!(reenabled.record_scopes(), before.record_scopes());
    assert!(reenabled
        .check_record_scopes("demo", "Task", &json!({"category":"OPS"}))
        .is_ok());
    assert!(matches!(
        reenabled.check_record_scopes("demo", "Task", &json!({"category":"OTHER"})),
        Err(EngineError::Denied)
    ));
    assert!(service
        .list(
            &reenabled,
            "demo",
            "Task",
            ListQuery::bounded(None, Some(1), None)
        )
        .await
        .is_ok());
}
