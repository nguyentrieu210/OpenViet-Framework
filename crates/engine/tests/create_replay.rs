use ovf_core::AppRegistry;
use ovf_engine::{
    CedarAuthorizer, DocumentService, DocumentStore, EngineError, ImportInput, MemoryDocumentStore,
    PgDocumentStore, Principal, Role, UpsertPermissionInput,
};
use serde_json::json;
use std::sync::Arc;
use uuid::Uuid;

async fn exercise(store: Arc<dyn DocumentStore>) {
    let tenant = Uuid::new_v4();
    let actor = Principal::from_verified(tenant, "alice".into(), [Role::Admin]).unwrap();
    let other = Principal::from_verified(tenant, "bob".into(), [Role::Admin]).unwrap();
    let mut registry = AppRegistry::default();
    registry
        .register(
            serde_json::from_value(json!({
                "id":"qa","label":"QA","version":1,"doctypes":[{
                    "name":"Form","label":"Form","version":1,"is_submittable":true,"naming_series":"QA-.####",
                    "fields":[{"name":"title","label":"Title","field_type":"text","required":true}]
                }]
            }))
            .unwrap(),
        )
        .unwrap();
    let service = DocumentService::new(
        Arc::new(registry),
        Arc::new(CedarAuthorizer::new().unwrap()),
        store.clone(),
    );
    let mut events = service.subscribe_events();
    let original = json!({"title":"A"});
    let edited = json!({"title":"B"});
    let create = || {
        service.create(
            &actor,
            "qa",
            "Form",
            original.clone(),
            Some("request".into()),
        )
    };
    let (first, second, third) = tokio::join!(create(), create(), create());
    let first = first.unwrap();
    assert_eq!(second.unwrap().id, first.id);
    assert_eq!(third.unwrap().id, first.id);
    assert_eq!(events.try_recv().unwrap().document_id, first.id);
    assert!(events.try_recv().is_err());
    assert_eq!(store.list_outbox(tenant, 20).await.unwrap().len(), 1);
    assert!(matches!(
        service
            .create(
                &other,
                "qa",
                "Form",
                original.clone(),
                Some("request".into())
            )
            .await,
        Err(EngineError::Conflict(_))
    ));
    service
        .update(&other, "qa", "Form", first.id, 1, edited.clone())
        .await
        .unwrap();
    let replay = create().await.unwrap();
    assert_eq!(replay.id, first.id);
    assert_eq!(replay.version, 2);
    assert_eq!(replay.data, edited);
    assert!(matches!(
        service
            .create(&actor, "qa", "Form", edited.clone(), Some("request".into()))
            .await,
        Err(EngineError::Conflict(_))
    ));
    assert_eq!(events.try_recv().unwrap().event_type, "document.updated");
    assert!(events.try_recv().is_err());
    assert_eq!(
        service
            .audit(&actor, "qa", "Form", first.id)
            .await
            .unwrap()
            .len(),
        2
    );

    // A derived create must also retain its original provenance.
    let copy = || {
        service.copy_document(
            &actor,
            "qa",
            "Form",
            first.id,
            Default::default(),
            Some("duplicate".into()),
        )
    };
    let copied = copy().await.unwrap();
    assert_eq!(copied.doc_no.as_deref(), Some("QA-0002"));
    assert_eq!(copy().await.unwrap().id, copied.id);
    assert_eq!(events.try_recv().unwrap().document_id, copied.id);
    assert!(events.try_recv().is_err());
    assert!(matches!(
        service
            .create(
                &actor,
                "qa",
                "Form",
                edited.clone(),
                Some(format!("copy:{}:duplicate", first.id))
            )
            .await,
        Err(EngineError::Conflict(_))
    ));

    let input = ImportInput {
        batch_id: Uuid::new_v4(),
        source_utc_offset: None,
        mapping: None,
        rows: vec![original.clone()],
    };
    let import = || service.apply_import(&actor, "qa", "Form", input.clone());
    let imported = import().await.unwrap().rows[0].document_id.unwrap();
    service
        .update(&other, "qa", "Form", imported, 1, edited.clone())
        .await
        .unwrap();
    let preview = service
        .preview_import(&actor, "qa", "Form", input.clone())
        .await
        .unwrap();
    assert_eq!(preview.rows[0].document_id, Some(imported));
    assert_eq!(import().await.unwrap().rows[0].document_id, Some(imported));
    assert_eq!(events.try_recv().unwrap().document_id, imported);
    assert_eq!(events.try_recv().unwrap().event_type, "document.updated");
    assert!(events.try_recv().is_err());
    let mut changed = input;
    changed.rows[0] = edited;
    assert_eq!(
        service
            .apply_import(&actor, "qa", "Form", changed)
            .await
            .unwrap()
            .failed_rows,
        1
    );

    service
        .delete_draft(&actor, "qa", "Form", first.id, 2)
        .await
        .unwrap();
    assert!(matches!(create().await, Err(EngineError::Conflict(_))));
    service
        .restore_draft(&actor, "qa", "Form", first.id, 3)
        .await
        .unwrap();
    assert_eq!(create().await.unwrap().id, first.id);
    assert_eq!(events.try_recv().unwrap().event_type, "document.restored");
    assert!(events.try_recv().is_err());

    // Same user ID, now allowed to create but no longer to read another user's edits.
    service
        .upsert_permission(
            &other,
            UpsertPermissionInput {
                app: "qa".into(),
                doctype: "Form".into(),
                role: "editor".into(),
                allow_read: false,
                allow_create: true,
                allow_update: false,
                allow_submit: false,
                allow_cancel: false,
                hidden_fields: vec![],
                readonly_fields: vec![],
                owner_only: false,
                operation_permissions: None,
            },
        )
        .await
        .unwrap();
    let restricted = Principal::from_verified(tenant, "alice".into(), [Role::Editor]).unwrap();
    assert!(matches!(
        service
            .create(
                &restricted,
                "qa",
                "Form",
                original.clone(),
                Some("request".into())
            )
            .await,
        Err(EngineError::Denied)
    ));
    assert!(events.try_recv().is_err());
}

#[tokio::test]
async fn memory_create_replay() {
    exercise(Arc::new(MemoryDocumentStore::new())).await;
}

#[tokio::test]
#[ignore = "requires disposable PostgreSQL"]
async fn postgres_create_replay() {
    let store = PgDocumentStore::connect(&std::env::var("DATABASE_URL").unwrap())
        .await
        .unwrap();
    store.migrate().await.unwrap();
    exercise(Arc::new(store)).await;
}
