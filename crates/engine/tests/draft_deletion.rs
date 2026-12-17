use ovf_core::AppRegistry;
use ovf_engine::{
    CedarAuthorizer, DocumentService, DocumentStore, EngineError, MemoryDocumentStore,
    PgDocumentStore, Principal, Role,
};
use serde_json::json;
use std::sync::Arc;
use uuid::Uuid;

async fn exercise(store: Arc<dyn DocumentStore>) {
    let tenant = Uuid::new_v4();
    let admin = Principal::from_verified(tenant, "admin".into(), [Role::Admin]).unwrap();
    let editor = Principal::from_verified(tenant, "editor".into(), [Role::Editor]).unwrap();
    let other = Principal::from_verified(Uuid::new_v4(), "admin".into(), [Role::Admin]).unwrap();
    let mut registry = AppRegistry::default();
    registry.register(serde_json::from_value(json!({
        "id":"qa","label":"QA","version":1,"doctypes":[
            {"name":"Form","label":"Form","version":1,"is_submittable":true,"fields":[
                {"name":"code","label":"Code","field_type":"text","unique":true,"required":true},
                {"name":"kind","label":"Kind","field_type":"link","target_doctype":"Kind"}]},
            {"name":"Kind","label":"Kind","version":1,"fields":[
                {"name":"title","label":"Title","field_type":"text"}]}
        ]
    })).unwrap()).unwrap();
    let service = DocumentService::new(
        Arc::new(registry),
        Arc::new(CedarAuthorizer::new().unwrap()),
        store.clone(),
    );
    let data = json!({"code":"A1"});
    let id = service
        .create(&admin, "qa", "Form", data.clone(), Some("old".into()))
        .await
        .unwrap()
        .id;
    for denied in [&editor, &other] {
        assert!(service
            .delete_draft(denied, "qa", "Form", id, 1)
            .await
            .is_err());
    }
    assert!(matches!(
        service.delete_draft(&admin, "qa", "Form", id, 2).await,
        Err(EngineError::Conflict(_))
    ));
    service
        .delete_draft(&admin, "qa", "Form", id, 1)
        .await
        .unwrap();
    assert!(matches!(
        service.read(&admin, "qa", "Form", id).await,
        Err(EngineError::NotFound)
    ));
    assert!(service
        .delete_draft(&admin, "qa", "Form", id, 1)
        .await
        .is_err());
    assert_eq!(
        service
            .query_documents(&admin, "qa", "Form", Default::default())
            .await
            .unwrap()
            .total,
        0
    );
    assert_eq!(
        store
            .list_outbox(tenant, 20)
            .await
            .unwrap()
            .iter()
            .filter(|e| e.event_type == "document.deleted" && e.version == 2)
            .count(),
        1
    );
    assert!(matches!(
        service
            .create(&admin, "qa", "Form", data.clone(), Some("old".into()))
            .await,
        Err(EngineError::Conflict(_))
    ));
    let backup = store.export_tenant_backup(tenant).await.unwrap();
    assert!(backup["document_audit"]
        .as_array()
        .unwrap()
        .iter()
        .any(|a| a["action"] == "delete" && a["version"] == 2));
    let restored = MemoryDocumentStore::new();
    restored
        .restore_tenant_backup(tenant, &backup, false)
        .await
        .unwrap();
    assert!(matches!(
        restored.read(tenant, "qa", "Form", id).await,
        Err(EngineError::NotFound)
    ));
    let page = service
        .list_deleted_drafts(&admin, "qa", "Form", None)
        .await
        .unwrap();
    assert_eq!(page["items"][0]["id"], id.to_string());
    assert!(page["items"][0].get("data").is_none());
    assert!(service
        .list_deleted_drafts(&editor, "qa", "Form", None)
        .await
        .is_err());
    assert_eq!(
        service
            .list_deleted_drafts(&other, "qa", "Form", None)
            .await
            .unwrap()["items"],
        json!([])
    );
    for denied in [&other, &editor] {
        assert!(service
            .restore_draft(denied, "qa", "Form", id, 2)
            .await
            .is_err());
    }
    assert!(matches!(
        service.restore_draft(&admin, "qa", "Form", id, 1).await,
        Err(EngineError::Conflict(_))
    ));
    let next = service
        .create(&admin, "qa", "Form", data, None)
        .await
        .unwrap();
    assert!(matches!(
        service.restore_draft(&admin, "qa", "Form", id, 2).await,
        Err(EngineError::Conflict(_))
    ));
    assert!(service.read(&admin, "qa", "Form", id).await.is_err());
    service
        .update(&admin, "qa", "Form", next.id, 1, json!({"code":"B2"}))
        .await
        .unwrap();
    let (a, b) = tokio::join!(
        service.restore_draft(&admin, "qa", "Form", id, 2),
        service.restore_draft(&admin, "qa", "Form", id, 2)
    );
    assert_ne!(a.is_ok(), b.is_ok());
    let live = a.or(b).unwrap();
    assert_eq!(live.version, 3);
    assert_eq!(live.id, id);
    assert_eq!(live.data["code"], "A1");
    assert!(service
        .create(&admin, "qa", "Form", json!({"code":"A1"}), None)
        .await
        .is_err());
    assert_eq!(
        store
            .audit(tenant, "qa", "Form", id)
            .await
            .unwrap()
            .iter()
            .filter(|e| e.action == "restore")
            .count(),
        1
    );
    assert_eq!(
        store
            .list_outbox(tenant, 30)
            .await
            .unwrap()
            .iter()
            .filter(|e| e.event_type == "document.restored")
            .count(),
        1
    );
    assert_eq!(
        service
            .list_deleted_drafts(&admin, "qa", "Form", None)
            .await
            .unwrap()["items"],
        json!([])
    );
    service
        .submit(&admin, "qa", "Form", next.id, 2)
        .await
        .unwrap();
    assert!(service
        .delete_draft(&admin, "qa", "Form", next.id, 3)
        .await
        .is_err());
    let kind = service
        .create(&admin, "qa", "Kind", json!({"title":"X"}), None)
        .await
        .unwrap();
    assert!(matches!(
        service.delete_draft(&admin, "qa", "Kind", kind.id, 1).await,
        Err(EngineError::Conflict(_))
    ));

    let attached = service
        .create(&admin, "qa", "Form", json!({"code":"C3"}), None)
        .await
        .unwrap();
    service
        .upload_attachment(
            &admin,
            "qa",
            "Form",
            attached.id,
            "note.txt",
            Some("text/plain"),
            b"keep".to_vec(),
        )
        .await
        .unwrap();
    let current = service.read(&admin, "qa", "Form", attached.id).await.unwrap();
    let events = store.list_outbox(tenant, 500).await.unwrap().len();
    assert!(matches!(
        service
            .delete_draft(&admin, "qa", "Form", attached.id, current.version)
            .await,
        Err(EngineError::Conflict(_))
    ));
    assert_eq!(
        service.read(&admin, "qa", "Form", attached.id).await.unwrap(),
        current
    );
    assert!(store
        .audit(tenant, "qa", "Form", attached.id)
        .await
        .unwrap()
        .iter()
        .all(|e| e.action != "delete"));
    assert_eq!(store.list_outbox(tenant, 500).await.unwrap().len(), events);
    assert!(service
        .create(&admin, "qa", "Form", json!({"code":"C3"}), None)
        .await
        .is_err());
}

#[tokio::test]
async fn memory_draft_deletion() {
    exercise(Arc::new(MemoryDocumentStore::new())).await;
}

#[tokio::test]
#[ignore = "requires disposable PostgreSQL"]
async fn postgres_draft_deletion() {
    let store = PgDocumentStore::connect(&std::env::var("DATABASE_URL").unwrap())
        .await
        .unwrap();
    store.migrate().await.unwrap();
    exercise(Arc::new(store)).await;
}
