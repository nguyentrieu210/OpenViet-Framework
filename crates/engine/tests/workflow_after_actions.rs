use async_trait::async_trait;
use ovf_core::{AppManifest, AppRegistry};
use ovf_engine::{
    mail::{MailSender, OutboundEmail},
    CedarAuthorizer, DocumentService, DocumentStore, EngineError, MemoryDocumentStore,
    PgDocumentStore, Principal, Role, UpsertTenantUserInput,
};
use serde_json::json;
use std::sync::Arc;
use uuid::Uuid;

struct ConfiguredTestMail;

#[async_trait]
impl MailSender for ConfiguredTestMail {
    fn configured(&self) -> bool {
        true
    }

    async fn send(&self, _message: OutboundEmail) -> ovf_engine::Result<()> {
        panic!("the test fixture invokes no mail transport")
    }
}

async fn verify_creator_notification(store: Arc<dyn DocumentStore>) {
    let manifest: AppManifest = serde_json::from_value(json!({
        "id": "workflow_actions", "label": "Workflow actions", "version": 1,
        "doctypes": [{
            "name": "Request", "label": "Request", "version": 1, "is_submittable": true,
            "fields": [{ "name": "title", "label": "Title", "field_type": "text", "required": true }],
            "workflow": {
                "version": 1,
                "states": [
                    { "name": "draft", "label": "Draft", "doc_status": "draft", "is_initial": true },
                    { "name": "review", "label": "Review", "doc_status": "draft" },
                    { "name": "approved", "label": "Approved", "doc_status": "submitted" },
                    { "name": "cancelled", "label": "Cancelled", "doc_status": "cancelled", "is_terminal": true }
                ],
                "transitions": [
                    { "action": "review", "label": "Review", "from_state": "draft", "to_state": "review", "allowed_roles": ["editor"], "after_actions": ["notify_creator"] },
                    { "action": "legacy_review", "label": "Legacy review", "from_state": "draft", "to_state": "review", "allowed_roles": ["admin"] },
                    { "action": "approve", "label": "Approve", "from_state": "review", "to_state": "approved", "allowed_roles": ["approver"], "after_actions": ["notify_creator"] },
                    { "action": "cancel", "label": "Cancel", "from_state": "approved", "to_state": "cancelled", "allowed_roles": ["approver"], "after_actions": [] }
                ]
            }
        }]
    })).unwrap();
    let mut registry = AppRegistry::default();
    registry.register(manifest).unwrap();
    let service = DocumentService::new(
        Arc::new(registry),
        Arc::new(CedarAuthorizer::new().unwrap()),
        store.clone(),
    )
    .with_all_declared_workflows()
    .with_mail_sender(Arc::new(ConfiguredTestMail));
    let tenant = Uuid::new_v4();
    let creator = Principal::from_verified(tenant, "creator".into(), [Role::Editor]).unwrap();
    let admin = Principal::from_verified(tenant, "admin".into(), [Role::Admin]).unwrap();
    let approver = Principal::from_verified(tenant, "approver".into(), [Role::Approver]).unwrap();
    service
        .upsert_tenant_user(
            &admin,
            UpsertTenantUserInput {
                user_id: "creator".into(),
                display_name: "Creator".into(),
                email: Some("creator@example.test".into()),
                roles: vec!["editor".into()],
                status: "active".into(),
                user_type: "system".into(),
            },
        )
        .await
        .unwrap();

    let app = "workflow_actions";
    let doctype = "Request";
    let document = service
        .create(
            &creator,
            app,
            doctype,
            json!({"title":"Private record value"}),
            None,
        )
        .await
        .unwrap();
    assert!(matches!(
        service
            .execute_workflow(
                &creator,
                app,
                doctype,
                document.id,
                document.version + 1,
                "review",
                None
            )
            .await,
        Err(EngineError::Conflict(_))
    ));
    assert!(service
        .list_notifications(&creator, false, None)
        .await
        .unwrap()
        .is_empty());
    assert!(matches!(
        service.submit(&approver, app, doctype, document.id, document.version).await,
        Err(EngineError::Conflict(reason)) if reason == "workflow_required"
    ));
    let review = service
        .execute_workflow(
            &creator,
            app,
            doctype,
            document.id,
            document.version,
            "review",
            None,
        )
        .await
        .unwrap();
    assert!(matches!(
        service
            .execute_workflow(
                &creator,
                app,
                doctype,
                document.id,
                document.version,
                "review",
                None
            )
            .await,
        Err(EngineError::Conflict(_))
    ));
    let approval = service
        .execute_workflow(
            &approver,
            app,
            doctype,
            document.id,
            review.version,
            "approve",
            None,
        )
        .await
        .unwrap();
    assert!(matches!(
        service.cancel(&approver, app, doctype, document.id, approval.version).await,
        Err(EngineError::Conflict(reason)) if reason == "workflow_required"
    ));
    service
        .execute_workflow(
            &approver,
            app,
            doctype,
            document.id,
            approval.version,
            "cancel",
            None,
        )
        .await
        .unwrap();
    let notifications = service
        .list_notifications(&creator, false, None)
        .await
        .unwrap();
    assert_eq!(notifications.len(), 2);
    assert!(notifications.iter().all(|notice| {
        notice.document_id == Some(document.id)
            && notice.title == "Hồ sơ của bạn đã chuyển bước"
            && !notice.body.contains("Private record value")
    }));
    assert!(service
        .list_notifications(&approver, false, None)
        .await
        .unwrap()
        .is_empty());
    assert!(store.list_jobs(tenant, 20).await.unwrap().is_empty());

    let legacy = service
        .create(
            &creator,
            app,
            doctype,
            json!({"title":"Legacy review"}),
            None,
        )
        .await
        .unwrap();
    service
        .execute_workflow(
            &admin,
            app,
            doctype,
            legacy.id,
            legacy.version,
            "legacy_review",
            None,
        )
        .await
        .unwrap();
    assert_eq!(
        service
            .list_notifications(&creator, false, None)
            .await
            .unwrap()
            .len(),
        3
    );
    let jobs = store.list_jobs(tenant, 20).await.unwrap();
    assert_eq!(jobs.len(), 1);
    assert_eq!(jobs[0].job_type, "notification.email");
}

#[tokio::test]
async fn memory_workflow_actions_use_committed_in_app_notifications() {
    verify_creator_notification(Arc::new(MemoryDocumentStore::new())).await;
}

#[tokio::test]
#[ignore = "requires disposable NOBYPASSRLS PostgreSQL"]
async fn postgres_workflow_actions_use_committed_in_app_notifications() {
    let database = std::env::var("DATABASE_URL").expect("DATABASE_URL");
    let store = Arc::new(PgDocumentStore::connect(&database).await.unwrap());
    store.migrate().await.unwrap();
    verify_creator_notification(store).await;
}
