use ovf_core::{dry_run_frappe_import, AppRegistry, FieldType, FrappeDocTypeInput};
use serde_json::json;
#[test]
fn importer_preserves_datetime_semantics_and_rejects_plaintext_password_mapping() {
    let input: FrappeDocTypeInput = serde_json::from_value(json!({"name":"Migration","fields":[
        {"fieldname":"when","label":"When","fieldtype":"Datetime"},
        {"fieldname":"credential","label":"Credential","fieldtype":"Password"}
    ]}))
    .unwrap();
    let report = dry_run_frappe_import(&AppRegistry::default(), &[], &input);
    assert_eq!(report.doctype.fields[0].field_type, FieldType::Datetime);
    assert!(!report.dry_run_valid);
    assert!(report
        .conflicts
        .iter()
        .any(|error| error.contains("plaintext")));
    assert!(!report.doctype.fields.iter().any(|f| f.name == "credential"));
}
