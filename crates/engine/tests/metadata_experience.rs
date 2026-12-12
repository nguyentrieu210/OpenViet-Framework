use ovf_core::{AppManifest, AppRegistry};
use ovf_engine::{
    CedarAuthorizer, DocumentService, EngineError, MemoryDocumentStore, Principal, Role,
};
use serde_json::json;
use std::sync::Arc;
use uuid::Uuid;

fn service() -> DocumentService {
    let app:AppManifest=serde_json::from_value(json!({
      "id":"conditional","label":"Conditional","version":1,
      "doctypes":[{"name":"Request","label":"Request","version":1,"fields":[
        {"name":"amount","label":"Amount","field_type":"decimal","required":true,"read_only_when":[{"field":"locked","op":"eq","value":true}]},
        {"name":"locked","label":"Locked","field_type":"boolean"},
        {"name":"reason","label":"Reason","field_type":"text","required_when":[{"field":"amount","op":"gte","value":"1000.01"}]}
      ],"workflow":{"version":2,"states":[
        {"name":"draft","label":"Draft","doc_status":"draft","is_initial":true},
        {"name":"review","label":"Review","doc_status":"draft","is_terminal":true}
      ],"transitions":[{"action":"review","label":"Review","from_state":"draft","to_state":"review","allowed_roles":["editor"],"conditions":[{"field":"amount","op":"gte","value":"1000.01"}]}],
      "routing_rules":[{"conditions":[{"field":"amount","op":"gt","value":"1000000"}],"required_role":"admin"},{"conditions":[],"required_role":"approver"}]}}
      ]
    })).unwrap();
    let mut registry = AppRegistry::default();
    registry.register(app).unwrap();
    DocumentService::new(
        Arc::new(registry),
        Arc::new(CedarAuthorizer::new().unwrap()),
        Arc::new(MemoryDocumentStore::new()),
    )
}

#[tokio::test]
async fn conditions_are_authoritative_even_without_generated_forms() {
    let svc = service();
    let tid = Uuid::new_v4();
    let editor = Principal::from_verified(tid, "editor".into(), [Role::Editor]).unwrap();
    assert!(matches!(
        svc.create(
            &editor,
            "conditional",
            "Request",
            json!({"amount":"1000.01"}),
            None
        )
        .await,
        Err(EngineError::Validation(_))
    ));
    let low = svc
        .create(
            &editor,
            "conditional",
            "Request",
            json!({"amount":"1000.00"}),
            None,
        )
        .await
        .unwrap();
    assert!(svc
        .available_actions(&editor, "conditional", "Request", low.id)
        .await
        .unwrap()
        .is_empty());
    assert!(matches!(
        svc.execute_workflow(&editor, "conditional", "Request", low.id, 1, "review", None)
            .await,
        Err(EngineError::Denied)
    ));
    let high = svc
        .create(
            &editor,
            "conditional",
            "Request",
            json!({"amount":"1000.01","reason":"Required"}),
            None,
        )
        .await
        .unwrap();
    let review = svc
        .execute_workflow(
            &editor,
            "conditional",
            "Request",
            high.id,
            1,
            "review",
            None,
        )
        .await
        .unwrap();
    assert_eq!(review.required_role.as_deref(), Some("approver"));
    assert_eq!(review.workflow_rule_version, Some(2));
}

#[tokio::test]
async fn clearing_a_lock_condition_does_not_unlock_the_same_write() {
    let svc = service();
    let tid = Uuid::new_v4();
    let admin = Principal::from_verified(tid, "admin".into(), [Role::Admin]).unwrap();
    let editor = Principal::from_verified(tid, "editor".into(), [Role::Editor]).unwrap();
    let record = svc
        .create(
            &admin,
            "conditional",
            "Request",
            json!({"amount":"50.01","locked":true}),
            None,
        )
        .await
        .unwrap();
    assert!(matches!(
        svc.update(
            &editor,
            "conditional",
            "Request",
            record.id,
            1,
            json!({"amount":"1.01","locked":false})
        )
        .await,
        Err(EngineError::Denied)
    ));
}
