//! Opt-in related-record rules (SPEC 003 FR-003) on memory and PostgreSQL.
use ovf_core::{AppRegistry, DocumentState};
use ovf_engine::{
    store::{RelatedRule, RelatedTarget},
    CedarAuthorizer, DocumentRecord, DocumentService, DocumentStore, EngineError,
    MemoryDocumentStore, PgDocumentStore, Principal, Role,
};
use serde_json::{json, Value};
use std::sync::Arc;
use uuid::Uuid;

fn qty(data: &Value) -> i64 {
    data["qty"].as_i64().unwrap_or(0)
}
// Seed rows skip the rule on their own write but still count as peers.
fn counted(data: &Value) -> bool {
    data["seed"].as_bool() != Some(true)
}
fn within_order(
    data: &Value,
    _: DocumentState,
    targets: &[RelatedTarget],
    peers: &[DocumentRecord],
) -> ovf_engine::Result<()> {
    if peers.iter().map(|d| qty(&d.data)).sum::<i64>() + qty(data) > qty(&targets[0].record.data) {
        return Err(EngineError::Conflict("order quantity exceeded".into()));
    }
    Ok(())
}
static RULES: &[RelatedRule] = &[RelatedRule {
    source: ("qa", "Line"),
    links: &[("order", "qa", "Order")],
    accepts: counted,
    peers: true,
    protect_parent: true,
    validate: within_order,
}];

fn service(store: Arc<dyn DocumentStore>) -> DocumentService {
    let mut registry = AppRegistry::default();
    registry
        .register(
            serde_json::from_value(json!({
                "id":"qa","label":"QA","version":1,"doctypes":[
                    {"name":"Order","label":"Order","version":1,"is_submittable":true,"fields":[
                        {"name":"code","label":"Code","field_type":"text","unique":true,"required":true},
                        {"name":"qty","label":"Qty","field_type":"integer"}]},
                    {"name":"Line","label":"Line","version":1,"is_submittable":true,"fields":[
                        {"name":"order","label":"Order","field_type":"text","required":true},
                        {"name":"qty","label":"Qty","field_type":"integer"},
                        {"name":"seed","label":"Seed","field_type":"boolean"},
                        {"name":"note","label":"Note","field_type":"text"}]}]
            }))
            .unwrap(),
        )
        .unwrap();
    DocumentService::new(
        Arc::new(registry),
        Arc::new(CedarAuthorizer::new().unwrap()),
        store,
    )
}

fn conflict<T>(result: ovf_engine::Result<T>, text: &str) -> bool {
    matches!(result, Err(EngineError::Conflict(m)) if m.contains(text))
}

async fn exercise(store: Arc<dyn DocumentStore>) {
    let tenant = Uuid::new_v4();
    let admin = Principal::from_verified(tenant, "admin".into(), [Role::Admin]).unwrap();
    let service = service(store);
    let order = |code: &str, qty: i64| json!({"code": code, "qty": qty});
    let line = |order: &str, qty: i64| json!({"order": order, "qty": qty});

    let po = service.create(&admin, "qa", "Order", order("PO-1", 10), None).await.unwrap();
    let po = service.submit(&admin, "qa", "Order", po.id, po.version).await.unwrap();
    let first = service
        .create(&admin, "qa", "Line", line("PO-1", 6), Some("line-1".into()))
        .await
        .unwrap();
    assert!(conflict(
        service.create(&admin, "qa", "Line", line("PO-1", 5), None).await,
        "order quantity exceeded"
    ));
    // The parent UUID is an alias of the same group.
    let second = service
        .create(&admin, "qa", "Line", line(&po.id.to_string(), 4), None)
        .await
        .unwrap();
    // A matching creation retry returns the existing record although the group is full.
    let replay = service
        .create(&admin, "qa", "Line", line("PO-1", 6), Some("line-1".into()))
        .await
        .unwrap();
    assert_eq!((replay.id, replay.version), (first.id, first.version));
    assert!(conflict(
        service.update(&admin, "qa", "Line", first.id, first.version, line("PO-1", 7)).await,
        "order quantity exceeded"
    ));

    // Unknown and ambiguous links fail closed.
    assert!(conflict(
        service.create(&admin, "qa", "Line", line("PO-404", 1), None).await,
        "Liên kết"
    ));
    let other = service.create(&admin, "qa", "Order", order("PO-2", 10), None).await.unwrap();
    service
        .create(&admin, "qa", "Order", order(&other.id.to_string(), 10), None)
        .await
        .unwrap();
    assert!(conflict(
        service.create(&admin, "qa", "Line", line(&other.id.to_string(), 1), None).await,
        "ambiguous"
    ));

    // Concurrent siblings serialize on the parent.
    service.create(&admin, "qa", "Order", order("PO-3", 10), None).await.unwrap();
    let (x, y) = tokio::join!(
        service.create(&admin, "qa", "Line", line("PO-3", 6), None),
        service.create(&admin, "qa", "Line", line("PO-3", 6), None)
    );
    assert_ne!(x.is_ok(), y.is_ok());
    assert!(conflict(x.and(y), "order quantity exceeded"));

    // A protected parent cannot be cancelled while an approved related record remains.
    let second = service.submit(&admin, "qa", "Line", second.id, second.version).await.unwrap();
    assert!(conflict(
        service.cancel(&admin, "qa", "Order", po.id, po.version).await,
        "đã duyệt"
    ));
    assert_eq!(
        service.read(&admin, "qa", "Order", po.id).await.unwrap().status,
        DocumentState::Submitted
    );
    service.cancel(&admin, "qa", "Line", second.id, second.version).await.unwrap();
    service.cancel(&admin, "qa", "Order", po.id, po.version).await.unwrap();

    // Groups above 10,000 peers are refused without echoing peer data.
    service.create(&admin, "qa", "Order", order("PO-BIG", 1_000_000), None).await.unwrap();
    for _ in 0..10_001 {
        service
            .create(
                &admin,
                "qa",
                "Line",
                json!({"order":"PO-BIG","qty":1,"seed":true,"note":"peer-secret"}),
                None,
            )
            .await
            .unwrap();
    }
    let error = service
        .create(&admin, "qa", "Line", line("PO-BIG", 1), None)
        .await
        .unwrap_err();
    assert!(matches!(&error, EngineError::Conflict(m) if m == "related record limit exceeded"));
    assert!(!error.to_string().contains("peer-secret"));
}

#[tokio::test]
async fn memory_related_rules() {
    exercise(Arc::new(MemoryDocumentStore::new().with_related_rules(RULES))).await;
}

#[tokio::test]
#[ignore = "requires PostgreSQL DATABASE_URL with a NOBYPASSRLS role"]
async fn postgres_related_rules() {
    let store = PgDocumentStore::connect(&std::env::var("DATABASE_URL").unwrap())
        .await
        .unwrap()
        .with_related_rules(RULES);
    store.migrate().await.unwrap();
    exercise(Arc::new(store)).await;
}
