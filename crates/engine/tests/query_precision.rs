use ovf_core::{AppManifest, AppRegistry};
use ovf_engine::{
    CedarAuthorizer, DocumentQuery, DocumentService, DocumentStore, EngineError, FilterOp,
    MemoryDocumentStore, PgDocumentStore, Principal, QueryFilter, ReportAggregate, ReportQuery,
    Role, SortDirection,
};
use serde_json::{json, Value};
use std::sync::Arc;
use uuid::Uuid;

fn registry() -> Arc<AppRegistry> {
    let manifest: AppManifest = serde_json::from_value(json!({
        "id":"precision_test","label":"Precision","version":1,"dependencies":[],
        "doctypes":[{
            "name":"Measurement","label":"Measurement","version":1,"is_submittable":false,"fields":[
                {"name":"code","label":"Code","field_type":"text","required":true,"unique":true},
                {"name":"bucket","label":"Bucket","field_type":"text","required":true},
                {"name":"amount","label":"Amount","field_type":"decimal","required":true,"scale":18},
                {"name":"stamp","label":"Timestamp","field_type":"datetime"},
                {"name":"clock","label":"Time","field_type":"time"},
                {"name":"optional_note","label":"Note","field_type":"text"}
            ]
        }]
    })).unwrap();
    let mut registry = AppRegistry::default();
    registry.register(manifest).unwrap();
    Arc::new(registry)
}
fn filter(field: &str, op: FilterOp, value: Value) -> QueryFilter {
    QueryFilter {
        field: field.into(),
        op,
        value,
    }
}
fn report(bucket: &str, ops: &[&str]) -> ReportQuery {
    ReportQuery {
        app: "precision_test".into(),
        doctype: "Measurement".into(),
        filters: vec![filter("bucket", FilterOp::Eq, json!(bucket))],
        aggregates: ops
            .iter()
            .map(|op| ReportAggregate {
                field: Some("amount".into()),
                op: (*op).into(),
                alias: None,
            })
            .collect(),
        ..Default::default()
    }
}

async fn verify_precision(store: Arc<dyn DocumentStore>) {
    let service =
        DocumentService::new(registry(), Arc::new(CedarAuthorizer::new().unwrap()), store);
    let admin = Principal::from_verified(Uuid::new_v4(), "admin".into(), [Role::Admin]).unwrap();
    let huge = "999999999999999999999999999999999999.99";
    for code in ["HUGE-1", "HUGE-2"] {
        service
            .create(
                &admin,
                "precision_test",
                "Measurement",
                json!({"code":code,"bucket":"huge","amount":huge}),
                None,
            )
            .await
            .unwrap();
    }
    let exact = service
        .query_documents(
            &admin,
            "precision_test",
            "Measurement",
            DocumentQuery {
                filters: vec![filter("amount", FilterOp::Eq, json!(huge))],
                ..Default::default()
            },
        )
        .await
        .unwrap();
    assert_eq!(exact.total, 2);
    let sums = service
        .run_report(&admin, report("huge", &["sum", "min", "max", "avg"]))
        .await
        .unwrap();
    assert_eq!(
        sums.rows[0]["sum_amount"],
        "1999999999999999999999999999999999999.98"
    );
    assert_eq!(sums.rows[0]["min_amount"], huge);
    assert_eq!(sums.rows[0]["max_amount"], huge);
    assert_eq!(sums.rows[0]["avg_amount"], huge);
    for (bucket, values, average) in [
        ("third", vec!["1", "0", "0"], "0.333333333333333333"),
        ("even_zero", vec!["0.000000000000000001", "0"], "0"),
        (
            "even_two",
            vec!["0.000000000000000003", "0"],
            "0.000000000000000002",
        ),
        (
            "negative_even",
            vec!["-0.000000000000000003", "0"],
            "-0.000000000000000002",
        ),
    ] {
        for (index, amount) in values.iter().enumerate() {
            service
                .create(
                    &admin,
                    "precision_test",
                    "Measurement",
                    json!({"code":format!("{bucket}-{index}"),"bucket":bucket,"amount":amount}),
                    None,
                )
                .await
                .unwrap();
        }
        let average_report = service
            .run_report(&admin, report(bucket, &["avg"]))
            .await
            .unwrap();
        assert_eq!(average_report.rows[0]["avg_amount"], average);
    }
    for (code, amount) in [("N10", "10"), ("N2", "2"), ("N-1", "-1")] {
        service
            .create(
                &admin,
                "precision_test",
                "Measurement",
                json!({"code":code,"bucket":"numeric","amount":amount}),
                None,
            )
            .await
            .unwrap();
    }
    let ordered = service
        .query_documents(
            &admin,
            "precision_test",
            "Measurement",
            DocumentQuery {
                filters: vec![filter("bucket", FilterOp::Eq, json!("numeric"))],
                sort_by: Some("amount".into()),
                sort_dir: Some(SortDirection::Asc),
                ..Default::default()
            },
        )
        .await
        .unwrap();
    let codes: Vec<_> = ordered
        .items
        .iter()
        .map(|r| r.data["code"].as_str().unwrap())
        .collect();
    assert_eq!(codes, vec!["N-1", "N2", "N10"]);
    for invalid in ["1e999999999", "NaN", "Infinity", "--1", "1.2.3"] {
        assert!(matches!(
            service
                .query_documents(
                    &admin,
                    "precision_test",
                    "Measurement",
                    DocumentQuery {
                        filters: vec![filter("amount", FilterOp::Eq, json!(invalid))],
                        ..Default::default()
                    }
                )
                .await,
            Err(EngineError::BadRequest(_))
        ));
    }

    service
        .create(
            &admin,
            "precision_test",
            "Measurement",
            json!({"code":"POSITIVE-SIGN","bucket":"plus","amount":"+1.20"}),
            None,
        )
        .await
        .unwrap();
    let positive = service
        .query_documents(
            &admin,
            "precision_test",
            "Measurement",
            DocumentQuery {
                filters: vec![
                    filter("amount", FilterOp::Eq, json!("+1.2")),
                    filter("bucket", FilterOp::Eq, json!("plus")),
                ],
                ..Default::default()
            },
        )
        .await
        .unwrap();
    assert_eq!(positive.total, 1);
    assert_eq!(
        service
            .run_report(&admin, report("plus", &["sum"]))
            .await
            .unwrap()
            .rows[0]["sum_amount"],
        "1.2"
    );

    let mut later = Uuid::nil();
    for (code, stamp, clock) in [
        ("TZ-A", "2026-12-09T10:00:00+07:00", "10:00"),
        ("TZ-B", "2026-12-09T03:00:00Z", "10:00:00"),
        ("TZ-C", "2026-12-09T04:00:00Z", "09:59:59"),
    ] {
        let record = service
            .create(
                &admin,
                "precision_test",
                "Measurement",
                json!({"code":code,"bucket":"time","amount":"0","stamp":stamp,"clock":clock}),
                None,
            )
            .await
            .unwrap();
        if code == "TZ-C" {
            later = record.id;
        }
    }
    assert!(matches!(
        service
            .query_documents(
                &admin,
                "precision_test",
                "Measurement",
                DocumentQuery {
                    filters: vec![filter(
                        "stamp",
                        FilterOp::Eq,
                        json!("2026-12-09T03:00:00.000000001Z")
                    )],
                    ..Default::default()
                }
            )
            .await,
        Err(EngineError::BadRequest(_))
    ));
    let same_time = service
        .query_documents(
            &admin,
            "precision_test",
            "Measurement",
            DocumentQuery {
                filters: vec![filter(
                    "stamp",
                    FilterOp::Eq,
                    json!("2026-12-09T03:00:00+00:00"),
                )],
                ..Default::default()
            },
        )
        .await
        .unwrap();
    assert_eq!(same_time.total, 2);
    let timestamps = service
        .query_documents(
            &admin,
            "precision_test",
            "Measurement",
            DocumentQuery {
                filters: vec![filter("bucket", FilterOp::Eq, json!("time"))],
                sort_by: Some("stamp".into()),
                sort_dir: Some(SortDirection::Desc),
                ..Default::default()
            },
        )
        .await
        .unwrap();
    assert_eq!(timestamps.items[0].id, later);
    let clocks = service
        .query_documents(
            &admin,
            "precision_test",
            "Measurement",
            DocumentQuery {
                filters: vec![filter("clock", FilterOp::Eq, json!("10:00:00"))],
                ..Default::default()
            },
        )
        .await
        .unwrap();
    assert_eq!(clocks.total, 2);
    let before = service
        .query_documents(
            &admin,
            "precision_test",
            "Measurement",
            DocumentQuery {
                filters: vec![filter("clock", FilterOp::Lt, json!("10:00"))],
                ..Default::default()
            },
        )
        .await
        .unwrap();
    assert_eq!(before.total, 1);
    assert_eq!(before.items[0].id, later);

    service
        .create(
            &admin,
            "precision_test",
            "Measurement",
            json!({
                "code":"  =SUM(1+1)","bucket":"x' OR 1=1 --","amount":"1","optional_note":"ĐẤT VIỆT"
            }),
            None,
        )
        .await
        .unwrap();
    let quoted = service
        .query_documents(
            &admin,
            "precision_test",
            "Measurement",
            DocumentQuery {
                filters: vec![filter("bucket", FilterOp::Eq, json!("x' OR 1=1 --"))],
                ..Default::default()
            },
        )
        .await
        .unwrap();
    assert_eq!(quoted.total, 1);
    let unicode = service
        .query_documents(
            &admin,
            "precision_test",
            "Measurement",
            DocumentQuery {
                q: Some("đất việt".into()),
                ..Default::default()
            },
        )
        .await
        .unwrap();
    assert_eq!(unicode.total, 1);
    for (op, needle) in [(FilterOp::StartsWith, "đất"), (FilterOp::Contains, "việt")] {
        let page = service.query_documents(
            &admin, "precision_test", "Measurement", DocumentQuery {
                filters: vec![filter("optional_note", op, json!(needle))],
                ..Default::default()
            },
        ).await.unwrap();
        assert_eq!(page.total, 1);
    }
    let csv = service
        .export_report_csv(
            &admin,
            ReportQuery {
                app: "precision_test".into(),
                doctype: "Measurement".into(),
                columns: vec!["code".into()],
                filters: vec![filter("bucket", FilterOp::Eq, json!("x' OR 1=1 --"))],
                ..Default::default()
            },
        )
        .await
        .unwrap();
    assert!(csv.contains("'  =SUM(1+1)"));
}

#[tokio::test]
async fn memory_arbitrary_precision_half_even_and_timezone_semantics() {
    verify_precision(Arc::new(MemoryDocumentStore::new())).await;
}

#[tokio::test]
#[ignore = "requires a disposable live PostgreSQL DATABASE_URL with NOBYPASSRLS"]
async fn postgres_arbitrary_precision_half_even_and_timezone_semantics() {
    let store = PgDocumentStore::connect(&std::env::var("DATABASE_URL").expect("DATABASE_URL"))
        .await
        .unwrap();
    store.migrate().await.unwrap();
    verify_precision(Arc::new(store)).await;
}
