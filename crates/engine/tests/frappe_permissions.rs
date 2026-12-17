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
    let actor = |id: &str, role: Role| Principal::from_verified(tenant, id.into(), [role]).unwrap();
    let admin = actor("admin", Role::Admin);
    let editor = actor("maker", Role::Editor);
    let viewer = actor("viewer", Role::Viewer);
    let approver = actor("approver", Role::Approver);
    let other = Principal::from_verified(Uuid::new_v4(), "other".into(), [Role::Admin]).unwrap();
    let service = DocumentService::new(
        Arc::new(AppRegistry::default()),
        Arc::new(CedarAuthorizer::new().unwrap()),
        store.clone(),
    );
    let source = json!({
        "name":"Inspection",
        "fields":[
            {"fieldname":"title","fieldtype":"Data","reqd":1},
            {"fieldname":"note","fieldtype":"Data","permlevel":1}
        ],
        "permissions":[
            {"role":"Inspector","read":1,"write":1,"create":1,"if_owner":1},
            {"role":"Inspector","permlevel":1,"read":1},
            {"role":"Reader","read":1}
        ],
        "openviet_role_map":{"Inspector":"editor","Reader":"viewer"}
    });
    let input = serde_json::from_value(source.clone()).unwrap();
    let preview = service
        .import_frappe_doctype(&admin, &input, false)
        .await
        .unwrap();
    assert!(preview.dry_run_valid, "{:?}", preview.conflicts);
    assert_eq!(preview.permission_plan.len(), 3);
    assert!(service
        .import_frappe_doctype(&editor, &input, true)
        .await
        .is_err());
    assert!(store.list_custom_doctypes(tenant).await.unwrap().is_empty());
    assert!(store.list_permissions(tenant).await.unwrap().is_empty());
    service
        .import_frappe_doctype(&admin, &input, true)
        .await
        .unwrap();
    let rules = store.list_permissions(tenant).await.unwrap();
    assert_eq!(rules.len(), 3);
    assert!(rules
        .iter()
        .all(|r| r.operation_permissions.share == Some(false)));
    assert!(store
        .list_permissions(other.tenant_id())
        .await
        .unwrap()
        .is_empty());
    let (app, name) = ("custom", "Inspection");
    let data = json!({"title":"A","note":"internal"});
    let id = service
        .create(&admin, app, name, data.clone(), None)
        .await
        .unwrap()
        .id;
    let public = service.read(&viewer, app, name, id).await.unwrap();
    assert_eq!(public.data, json!({"title":"A"}));
    for denied in [&editor, &approver, &other] {
        assert!(service.read(denied, app, name, id).await.is_err());
    }
    assert!(matches!(
        service.create(&editor, app, name, data, None).await,
        Err(EngineError::Denied)
    ));
    let own = service
        .create(&editor, app, name, json!({"title":"B"}), None)
        .await
        .unwrap();
    service
        .update(&admin, app, name, own.id, 1, json!({"note":"read only"}))
        .await
        .unwrap();
    let visible = service.read(&editor, app, name, own.id).await.unwrap();
    assert_eq!(visible.data["note"], "read only");
    assert!(matches!(
        service
            .update(&editor, app, name, own.id, 2, json!({"note":"changed"}))
            .await,
        Err(EngineError::Denied)
    ));
    assert!(service
        .update(&editor, app, name, own.id, 2, json!({"title":"C"}))
        .await
        .is_ok());
    assert!(
        !service
            .import_frappe_doctype(&admin, &input, true)
            .await
            .unwrap()
            .dry_run_valid
    );
    assert_eq!(store.list_permissions(tenant).await.unwrap().len(), 3);

    // FR-001: role rules left by a removed schema block a planned re-import without side effects.
    let named = |name: &str| {
        let mut value = source.clone();
        value["name"] = json!(name);
        value
    };
    let probe = serde_json::from_value(named("Probe")).unwrap();
    service
        .import_frappe_doctype(&admin, &probe, true)
        .await
        .unwrap();
    service
        .delete_custom_doctype(&admin, "Probe", 1)
        .await
        .unwrap();
    let history = service
        .list_custom_doctype_history(&admin, "Probe")
        .await
        .unwrap()
        .len();
    assert!(matches!(
        service.import_frappe_doctype(&admin, &probe, true).await,
        Err(EngineError::Conflict(_))
    ));
    assert!(store
        .list_custom_doctypes(tenant)
        .await
        .unwrap()
        .iter()
        .all(|doc| doc.name != "Probe"));
    assert_eq!(
        service
            .list_custom_doctype_history(&admin, "Probe")
            .await
            .unwrap()
            .len(),
        history
    );
    assert_eq!(store.list_permissions(tenant).await.unwrap().len(), 6);

    // FR-002: 32 valid named profiles pass the DocPerm review; a 33rd is a conflict, even in a preview.
    for (count, over) in [(32, false), (33, true)] {
        let mut crowded = named("Crowded");
        crowded["openviet_role_map"] = (0..count)
            .map(|i| (format!("Source{i}"), json!(format!("profile{i}"))))
            .collect::<serde_json::Map<_, _>>()
            .into();
        crowded["openviet_role_profiles"] = (0..count)
            .map(|i| (format!("profile{i}"), json!("viewer")))
            .collect::<serde_json::Map<_, _>>()
            .into();
        crowded["permissions"] = (0..count)
            .map(|i| json!({"role": format!("Source{i}"), "read": 1}))
            .collect();
        let report = service
            .import_frappe_doctype(&admin, &serde_json::from_value(crowded).unwrap(), false)
            .await
            .unwrap();
        assert!(!report.dry_run_valid);
        if over {
            assert_eq!(report.conflicts.len(), 1, "{:?}", report.conflicts);
            assert!(report.conflicts[0].starts_with("DocPerm:"));
        } else {
            // Below the cap only the tenant's missing role records block the import.
            assert_eq!(report.conflicts.len(), count, "{:?}", report.conflicts);
            assert!(report.conflicts.iter().all(|c| c.starts_with("role 'profile")));
        }
    }
}

#[tokio::test]
async fn memory_docperm_import() {
    exercise(Arc::new(MemoryDocumentStore::new())).await;
}

#[tokio::test]
#[ignore = "requires disposable PostgreSQL"]
async fn postgres_docperm_import() {
    let store = PgDocumentStore::connect(&std::env::var("DATABASE_URL").unwrap())
        .await
        .unwrap();
    store.migrate().await.unwrap();
    exercise(Arc::new(store)).await;
}
