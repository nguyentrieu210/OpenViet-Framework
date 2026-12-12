use ovf_core::{AppManifest, AppRegistry};
use ovf_engine::{
    CedarAuthorizer, DocumentService, DocumentStore, EngineError, MemoryDocumentStore,
    PgDocumentStore, Principal, Role, UpsertPermissionInput,
};
use serde_json::{json, Value};
use std::sync::Arc;
use uuid::Uuid;

fn registry() -> Arc<AppRegistry> {
    let manifest: AppManifest = serde_json::from_value(json!({
        "id":"file_test","label":"File references","version":1,"dependencies":[],
        "doctypes":[
            {"name":"Vault","label":"Vault","version":1,"is_submittable":false,"fields":[
                {"name":"title","label":"Title","field_type":"text","required":true}
            ]},
            {"name":"FileRow","label":"File row","version":1,"is_child":true,"is_submittable":false,"fields":[
                {"name":"file","label":"File","field_type":"attach"},
                {"name":"photo","label":"Photo","field_type":"image"}
            ]},
            {"name":"Record","label":"Record","version":1,"is_submittable":true,"fields":[
                {"name":"title","label":"Title","field_type":"text","required":true},
                {"name":"file","label":"File","field_type":"attach"},
                {"name":"photo","label":"Photo","field_type":"image"},
                {"name":"rows","label":"Files","field_type":"table","child_doctype":"FileRow"}
            ]},
            {"name":"FlowRecord","label":"Flow record","version":1,"is_submittable":true,
                "workflow":{"version":1,"states":[
                    {"name":"draft","label":"Draft","doc_status":"draft","is_initial":true},
                    {"name":"approved","label":"Approved","doc_status":"submitted"}
                ],"transitions":[{"action":"approve","label":"Approve","from_state":"draft","to_state":"approved","allowed_roles":["admin"]}]},
                "fields":[
                    {"name":"title","label":"Title","field_type":"text","required":true},
                    {"name":"file","label":"File","field_type":"attach"}
                ]
            }
        ]
    })).unwrap();
    let mut registry = AppRegistry::default();
    registry.register(manifest).unwrap();
    Arc::new(registry)
}
fn actor(tenant: Uuid, id: &str, role: Role) -> Principal {
    Principal::from_verified(tenant, id.into(), [role]).unwrap()
}
fn attachment_errors(error: EngineError) -> Value {
    match error {
        EngineError::Validation(errors) => serde_json::to_value(errors).unwrap(),
        other => panic!("expected validation error, got {other}"),
    }
}

async fn verify_references(store: Arc<dyn DocumentStore>) {
    let service =
        DocumentService::new(registry(), Arc::new(CedarAuthorizer::new().unwrap()), store);
    let tenant = Uuid::new_v4();
    let admin = actor(tenant, "admin", Role::Admin);
    let alice = actor(tenant, "alice", Role::Editor);
    let bob = actor(tenant, "bob", Role::Editor);
    let other = actor(Uuid::new_v4(), "other", Role::Admin);
    let own_parent = service
        .create(
            &alice,
            "file_test",
            "Vault",
            json!({"title":"Own files"}),
            None,
        )
        .await
        .unwrap();
    let other_parent = service
        .create(
            &bob,
            "file_test",
            "Vault",
            json!({"title":"Other files"}),
            None,
        )
        .await
        .unwrap();
    let foreign_parent = service
        .create(
            &other,
            "file_test",
            "Vault",
            json!({"title":"Foreign files"}),
            None,
        )
        .await
        .unwrap();
    let own = service
        .upload_attachment(
            &alice,
            "file_test",
            "Vault",
            own_parent.id,
            "document.pdf",
            Some("application/pdf"),
            b"%PDF-test".to_vec(),
        )
        .await
        .unwrap();
    let image = service
        .upload_attachment(
            &alice,
            "file_test",
            "Vault",
            own_parent.id,
            "image.png",
            Some("image/png"),
            b"\x89PNG\r\n\x1a\n".to_vec(),
        )
        .await
        .unwrap();
    let readable = service
        .upload_attachment(
            &bob,
            "file_test",
            "Vault",
            other_parent.id,
            "other.pdf",
            Some("application/pdf"),
            b"%PDF-other".to_vec(),
        )
        .await
        .unwrap();
    let foreign = service
        .upload_attachment(
            &other,
            "file_test",
            "Vault",
            foreign_parent.id,
            "foreign.pdf",
            Some("application/pdf"),
            b"%PDF-foreign".to_vec(),
        )
        .await
        .unwrap();

    // A same-tenant attachment need not be owned when the parent is readable.
    service
        .create(
            &alice,
            "file_test",
            "Record",
            json!({"title":"Readable parent","file":readable.id}),
            None,
        )
        .await
        .unwrap();
    let good=service.create(&alice,"file_test","Record",json!({
        "title":"Valid references","file":own.id,"photo":image.id,"rows":[{"file":own.id,"photo":image.id}]
    }),None).await.unwrap();
    service
        .upsert_permission(
            &admin,
            UpsertPermissionInput {
                app: "file_test".into(),
                doctype: "Vault".into(),
                role: "editor".into(),
                allow_read: true,
                allow_create: true,
                allow_update: true,
                allow_submit: false,
                allow_cancel: false,
                hidden_fields: vec![],
                readonly_fields: vec![],
                owner_only: true,
                operation_permissions: None,
            },
        )
        .await
        .unwrap();

    // Unknown, foreign-tenant and denied-parent UUIDs produce the same public error.
    let mut errors = Vec::new();
    for id in [Uuid::new_v4(), foreign.id, readable.id] {
        let error = service
            .create(
                &alice,
                "file_test",
                "Record",
                json!({"title":"Denied reference","file":id}),
                None,
            )
            .await
            .unwrap_err();
        errors.push(attachment_errors(error));
    }
    assert_eq!(errors[0], errors[1]);
    assert_eq!(errors[1], errors[2]);
    assert_eq!(errors[0][0]["field"], "file");
    assert_eq!(errors[0][0]["code"], "invalid_attachment");
    let wrong_image = attachment_errors(
        service
            .create(
                &alice,
                "file_test",
                "Record",
                json!({"title":"Wrong MIME","photo":own.id}),
                None,
            )
            .await
            .unwrap_err(),
    );
    assert_eq!(wrong_image[0]["field"], "photo");
    assert_eq!(wrong_image[0]["code"], "invalid_attachment");
    let child = attachment_errors(
        service
            .create(
                &alice,
                "file_test",
                "Record",
                json!({"title":"Denied child","rows":[{"file":readable.id}]}),
                None,
            )
            .await
            .unwrap_err(),
    );
    assert_eq!(child[0]["field"], "rows[0].file");
    assert!(matches!(
        service
            .update(
                &alice,
                "file_test",
                "Record",
                good.id,
                1,
                json!({"file":foreign.id})
            )
            .await,
        Err(EngineError::Validation(_))
    ));
    assert_eq!(
        service
            .read(&admin, "file_test", "Record", good.id)
            .await
            .unwrap()
            .version,
        1
    );

    // References must still exist when a draft is submitted or moves through workflow.
    let temporary = service
        .upload_attachment(
            &alice,
            "file_test",
            "Vault",
            own_parent.id,
            "temporary.pdf",
            Some("application/pdf"),
            b"%PDF-temp".to_vec(),
        )
        .await
        .unwrap();
    let draft = service
        .create(
            &admin,
            "file_test",
            "Record",
            json!({"title":"Stale before submit","file":temporary.id}),
            None,
        )
        .await
        .unwrap();
    let workflow = service
        .create(
            &admin,
            "file_test",
            "FlowRecord",
            json!({"title":"Stale before workflow","file":temporary.id}),
            None,
        )
        .await
        .unwrap();
    service
        .delete_attachment(&alice, temporary.id)
        .await
        .unwrap();
    let submit_error = attachment_errors(
        service
            .submit(&admin, "file_test", "Record", draft.id, 1)
            .await
            .unwrap_err(),
    );
    let workflow_error = attachment_errors(
        service
            .execute_workflow(
                &admin,
                "file_test",
                "FlowRecord",
                workflow.id,
                1,
                "approve",
                None,
            )
            .await
            .unwrap_err(),
    );
    assert_eq!(submit_error, workflow_error);
    assert_eq!(
        service
            .read(&admin, "file_test", "Record", draft.id)
            .await
            .unwrap()
            .version,
        1
    );
    assert_eq!(
        service
            .read(&admin, "file_test", "FlowRecord", workflow.id)
            .await
            .unwrap()
            .version,
        1
    );
}

#[tokio::test]
async fn memory_attachment_references_recheck_tenant_parent_permission_and_image_mime() {
    verify_references(Arc::new(MemoryDocumentStore::new())).await;
}

#[tokio::test]
#[ignore = "requires a disposable live PostgreSQL DATABASE_URL with NOBYPASSRLS"]
async fn postgres_attachment_references_recheck_tenant_parent_permission_and_image_mime() {
    let store = PgDocumentStore::connect(&std::env::var("DATABASE_URL").expect("DATABASE_URL"))
        .await
        .unwrap();
    store.migrate().await.unwrap();
    verify_references(Arc::new(store)).await;
}
