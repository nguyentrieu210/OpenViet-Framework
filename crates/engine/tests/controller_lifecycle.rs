use ovf_core::AppRegistry;
use ovf_engine::{
    controller::{After, Before, Change, DocTypeController},
    CedarAuthorizer, DocumentService, EngineError, MemoryDocumentStore, OutboxEvent, Principal,
    Role,
};
use serde_json::json;
use std::sync::{Arc, Mutex};
use uuid::Uuid;

#[derive(Default)]
struct Observer(Mutex<Vec<After>>);
#[async_trait::async_trait]
impl DocTypeController for Observer {
    fn before(&self, phase: Before, change: &Change<'_>) -> ovf_engine::Result<()> {
        if phase == Before::Save && change.data["qty"] == 0 {
            return Err(EngineError::Denied);
        }
        Ok(())
    }
    async fn after(&self, phase: After, _: &OutboxEvent) -> ovf_engine::Result<()> {
        self.0.lock().unwrap().push(phase);
        Ok(())
    }
}

#[tokio::test]
async fn receipt_lifecycle_and_single_settings() {
    let actor = Principal::from_verified(Uuid::new_v4(), "qa".into(), [Role::Admin]).unwrap();
    let observer = Arc::new(Observer::default());
    let mut registry = AppRegistry::default();
    registry.register(serde_json::from_value(json!({
        "id":"warehouse","version":1,"label":"Inventory","doctypes":[
        {"name":"Reference","version":1,"label":"Reference","is_submittable":true,"fields":[
          {"name":"kind","field_type":"select","required":true,"options":["Receipt","Settings"],"label":"Kind"},
          {"name":"document","label":"Document","field_type":"link","target_doctype":"@kind","required":true}]},
        {"name":"Settings","label":"Settings","version":1,"is_single":true,
        "fields":[{"name":"unit","label":"Unit","field_type":"text"}]},
        {"name":"Receipt","label":"Receipt","version":1,"is_submittable":true,
        "business_rules":[
          {"when":[{"field":"amount","op":"lt","value":"0"}],"action":"reject","value":"Negative amount"},
          {"when":[{"field":"qty","op":"gte","value":3}],"action":"naming_series","value":"BULK-.####"}],
        "unique_together":[["order_no","line_no"]],
        "formulas":[{"target":"amount","operator":"multiply","left":"qty","right":"price"}],
        "fields":[
        {"name":"order_no","label":"Order","field_type":"text","required":true},
        {"name":"line_no","label":"Line","field_type":"integer","required":true},
        {"name":"qty","label":"Quantity","field_type":"integer","required":true},
        {"name":"price","label":"Price","field_type":"decimal","required":true,"scale":2},
        {"name":"amount","label":"Amount","field_type":"decimal","read_only":true,"scale":2}]}]
    })).unwrap()).unwrap();
    let service = DocumentService::new(
        Arc::new(registry),
        Arc::new(CedarAuthorizer::new().unwrap()),
        Arc::new(MemoryDocumentStore::new()),
    )
    .with_controller("warehouse", "Receipt", observer.clone());
    let row = |qty| json!({"order_no":"PO-1","line_no":1,"qty":qty,"price":"0.10"});
    let create = |n| service.create(&actor, "warehouse", "Receipt", row(n), None);
    assert!(matches!(create(-1).await, Err(EngineError::Validation(_))));
    assert!(matches!(create(0).await, Err(EngineError::Denied)));
    assert!(service.list_outbox(&actor, None).await.unwrap().is_empty());
    let first = create(3).await.unwrap();
    assert_eq!(first.data["amount"], "0.3");
    assert_eq!(first.doc_no.as_deref(), Some("BULK-0001"));
    assert!(matches!(create(4).await, Err(EngineError::Conflict(_))));
    let reference = |actor_id: Uuid, kind: &str| json!({"kind":kind,"document":actor_id});
    let foreign = Principal::from_verified(Uuid::new_v4(), "qa".into(), [Role::Admin]).unwrap();
    assert!(service
        .create(
            &foreign,
            "warehouse",
            "Reference",
            reference(first.id, "Receipt"),
            None
        )
        .await
        .is_err());
    assert!(service
        .create(
            &actor,
            "warehouse",
            "Reference",
            reference(first.id, "Settings"),
            None
        )
        .await
        .is_err());
    let linked = service
        .create(
            &actor,
            "warehouse",
            "Reference",
            reference(first.id, "Receipt"),
            None,
        )
        .await
        .unwrap();
    let saved = service
        .update(
            &actor,
            "warehouse",
            "Receipt",
            first.id,
            1,
            json!({"qty":9}),
        )
        .await
        .unwrap();
    assert_eq!(saved.data["amount"], "0.9");
    service
        .submit(&actor, "warehouse", "Receipt", first.id, 2)
        .await
        .unwrap();
    service
        .cancel(&actor, "warehouse", "Receipt", first.id, 3)
        .await
        .unwrap();
    assert!(service
        .submit(&actor, "warehouse", "Reference", linked.id, 1)
        .await
        .is_err());
    assert!(observer.0.lock().unwrap().is_empty());
    service.dispatch_outbox(&actor, None).await.unwrap();
    service.dispatch_outbox(&actor, None).await.unwrap();
    let events = observer.0.lock().unwrap().clone();
    assert_eq!(events.iter().filter(|e| **e == After::Change).count(), 4);
    for phase in [After::Insert, After::Submit, After::Cancel] {
        assert!(events.contains(&phase));
    }
    service
        .create(&actor, "warehouse", "Settings", json!({"unit":"kg"}), None)
        .await
        .unwrap();
    assert!(matches!(
        service
            .create(&actor, "warehouse", "Settings", json!({"unit":"m"}), None)
            .await,
        Err(EngineError::Conflict(_))
    ));
}
