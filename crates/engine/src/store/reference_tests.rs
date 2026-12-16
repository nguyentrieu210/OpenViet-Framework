use super::*;
use serde_json::json;
fn edge() -> Edge {
    Edge {
        from: ("time".into(), "Log".into()),
        field: "owner".into(),
        to: ("core".into(), "Person".into()),
        codes: vec!["key".into()],
        dates: Some(("day".into(), "start".into())),
    }
}
#[test]
fn only_changes_affecting_references() {
    let e = edge();
    let old = json!({"key":"A","start":"2026-01-01"});
    assert_eq!(
        e.check(
            &old,
            &json!({"key":" A ","name":"new","start":"2025-01-01"})
        ),
        None
    );
    assert_eq!(
        e.check(&old, &json!({"key":"B","start":"2026-03-01"})),
        Some(Check::Code)
    );
    let next = json!({"key":"A","start":"2026-02-01"});
    let guard = e.check(&old, &next).unwrap();
    let row = json!({"day":"2026-01-31"});
    assert!(guard.conflicts(DocumentState::Draft, &row));
    assert!(!guard.conflicts(DocumentState::Cancelled, &row));
    assert!(!guard.conflicts(DocumentState::Submitted, &json!({"day":"2026-02-01"})));
    assert!(Check::Code.conflicts(DocumentState::Cancelled, &row));
}
#[test]
fn catalog_matches_only_declared_typed_links() {
    let c = ReferenceCatalog(vec![edge()]);
    let v = json!({"owner":"\tA  "});
    let m = Mutation::draft(uuid::Uuid::new_v4(), None, "time", "Log", &v);
    assert_eq!(c.links(&m).collect::<Vec<_>>(), [("core", "Person", "A")]);
    let other = Mutation::draft(m.tenant, None, "other", "Log", &v);
    assert_eq!(c.links(&other).count(), 0);
}
