//! Identical publication and public form boundaries in memory and live PostgreSQL.
use ovf_core::{AppManifest, AppRegistry};
use ovf_engine::website::{SiteContentInput, WebSubmission};
use ovf_engine::{
    CedarAuthorizer, DocumentService, DocumentStore, EngineError, MemoryDocumentStore,
    PgDocumentStore, Principal, Role,
};
use serde_json::json;
use std::sync::Arc;
use uuid::Uuid;

async fn verify_publication(store: Arc<dyn DocumentStore>) {
    let mut registry = AppRegistry::default();
    registry
        .register(
            serde_json::from_value::<AppManifest>(json!({
                "id":"publication","label":"Publication","version":1,"doctypes":[{
                    "name":"Lead","label":"Lead","version":1,"fields":[
                        {"name":"name","label":"Name","field_type":"text","required":true},
                        {"name":"private_note","label":"Private note","field_type":"text"}
                    ]
                }]
            }))
            .unwrap(),
        )
        .unwrap();
    let svc = DocumentService::new(
        Arc::new(registry),
        Arc::new(CedarAuthorizer::new().unwrap()),
        store.clone(),
    );
    let tenant = Uuid::new_v4();
    let admin = Principal::from_verified(tenant, "publisher".into(), [Role::Admin]).unwrap();
    let outsider =
        Principal::from_verified(Uuid::new_v4(), "outsider".into(), [Role::Admin]).unwrap();
    let viewer = Principal::from_verified(tenant, "viewer".into(), [Role::Viewer]).unwrap();
    let draft = SiteContentInput {
        expected_version: None,
        publish: None,
        payload: json!({"title":"Draft","blocks":[{"type":"paragraph","text":"<script>not executable</script>"}]}),
    };
    assert!(matches!(
        svc.save_site_content(&viewer, "page", "home", draft.clone())
            .await,
        Err(EngineError::Denied)
    ));
    svc.save_site_content(&admin, "page", "home", draft.clone())
        .await
        .unwrap();
    assert!(matches!(
        svc.public_site_page(tenant, "home").await,
        Err(EngineError::NotFound)
    ));
    svc.save_site_content(
        &admin,
        "page",
        "home",
        SiteContentInput {
            expected_version: Some(1),
            publish: Some(true),
            ..draft.clone()
        },
    )
    .await
    .unwrap();
    svc.save_site_content(
        &admin,
        "page",
        "home",
        SiteContentInput {
            expected_version: Some(2),
            publish: None,
            payload: json!({"title":"Private edit","blocks":[]}),
        },
    )
    .await
    .unwrap();
    let published = svc.public_site_page(tenant, "home").await.unwrap();
    assert_eq!(published.version, 2);
    assert_eq!(published.payload["title"], "Draft");
    assert!(matches!(
        svc.save_site_content(
            &admin,
            "page",
            "home",
            SiteContentInput {
                expected_version: Some(2),
                ..draft.clone()
            }
        )
        .await,
        Err(EngineError::Conflict(_))
    ));
    assert!(svc
        .public_site_page(outsider.tenant_id(), "home")
        .await
        .is_err());
    assert!(svc
        .list_site_content(&outsider, "page")
        .await
        .unwrap()
        .is_empty());
    svc.save_site_content(
        &admin,
        "page",
        "home",
        SiteContentInput {
            expected_version: Some(3),
            publish: Some(false),
            ..draft
        },
    )
    .await
    .unwrap();
    assert!(matches!(
        svc.public_site_page(tenant, "home").await,
        Err(EngineError::NotFound)
    ));
    assert!(svc.save_site_content(&admin,"page","bad-link",SiteContentInput{expected_version:None,publish:Some(true),payload:json!({"title":"Unsafe","blocks":[{"type":"link","url":"javascript:alert(1)","label":"Open"}]})}).await.is_err());
    svc.save_site_content(&admin,"form","contact",SiteContentInput{expected_version:None,publish:Some(true),payload:json!({
        "title":"Contact","app":"publication","doctype":"Lead","fields":["name"],"allow_anonymous":true,
        "fixed_values":{"private_note":"Server supplied"},"success_message":"Received"
    })}).await.unwrap();
    let schema = svc.public_web_form(tenant, "contact", None).await.unwrap();
    assert!(schema.get("fixed_values").is_none());
    assert_eq!(schema["fields"].as_array().unwrap().len(), 1);
    let input = WebSubmission {
        submission_id: Uuid::new_v4(),
        website: String::new(),
        data: json!({"name":"Visitor"}),
    };
    let first = svc
        .submit_web_form(tenant, "contact", None, input.clone())
        .await
        .unwrap();
    assert_eq!(
        first.document_id,
        svc.submit_web_form(tenant, "contact", None, input.clone())
            .await
            .unwrap()
            .document_id
    );
    assert_eq!(
        svc.read(&admin, "publication", "Lead", first.document_id)
            .await
            .unwrap()
            .data["private_note"],
        "Server supplied"
    );
    assert!(matches!(
        svc.submit_web_form(
            tenant,
            "contact",
            None,
            WebSubmission {
                data: json!({"name":"Visitor","private_note":"override"}),
                ..input.clone()
            }
        )
        .await,
        Err(EngineError::Denied)
    ));
    assert!(svc
        .submit_web_form(tenant, "contact", Some(&outsider), input.clone())
        .await
        .is_err());
    assert!(svc
        .submit_web_form(
            tenant,
            "contact",
            None,
            WebSubmission {
                website: "bot".into(),
                ..input
            }
        )
        .await
        .is_err());
    svc.save_site_content(
        &admin,
        "form",
        "members",
        SiteContentInput {
            expected_version: None,
            publish: Some(true),
            payload: json!({
                "title":"Members","app":"publication","doctype":"Lead","fields":["name"]
            }),
        },
    )
    .await
    .unwrap();
    assert!(matches!(
        svc.public_web_form(tenant, "members", None).await,
        Err(EngineError::Unauthorized(_))
    ));
    let rows = store.export_tenant_backup(tenant).await.unwrap();
    assert_eq!(rows["site_content"].as_array().unwrap().len(), 3);
    assert_eq!(rows["site_content_history"].as_array().unwrap().len(), 6);
    store
        .restore_tenant_backup(tenant, &rows, true)
        .await
        .unwrap();
    store
        .restore_tenant_backup(tenant, &rows, false)
        .await
        .unwrap();
    assert_eq!(
        svc.list_site_content(&admin, "page").await.unwrap()[0].version,
        4
    );

    // FR-002: launcher links with roles reach only those members; links without roles reach all.
    let publish = |payload| SiteContentInput {
        expected_version: None,
        publish: Some(true),
        payload,
    };
    for (key, roles) in [("finance", json!(["approver"])), ("handbook", json!([]))] {
        svc.save_site_content(
            &admin,
            "external_app",
            key,
            publish(json!({"title":key,"url":"https://apps.example.com/","roles":roles})),
        )
        .await
        .unwrap();
    }
    let approver = Principal::from_verified(tenant, "approver".into(), [Role::Approver]).unwrap();
    for (member, expected) in [(&viewer, vec!["handbook"]), (&approver, vec!["finance", "handbook"])] {
        let mut keys: Vec<String> = svc
            .published_member_content(member, "external_app")
            .await
            .unwrap()
            .into_iter()
            .map(|content| content.key)
            .collect();
        keys.sort();
        assert_eq!(keys, expected);
    }

    // FR-003: dashboard widgets must reference an existing saved report of the same tenant.
    let report = |name: &str| {
        serde_json::from_value::<ovf_engine::UpsertSavedReportInput>(json!({
            "name":name,"label":name,"app":"publication","doctype":"Lead","columns":["name"]
        }))
        .unwrap()
    };
    let own = svc.upsert_saved_report(&admin, report("leads")).await.unwrap().id;
    let foreign = svc.upsert_saved_report(&outsider, report("leads")).await.unwrap().id;
    for (key, report_id) in [("missing", Uuid::new_v4()), ("foreign", foreign), ("own", own)] {
        let saved = svc
            .save_site_content(
                &admin,
                "dashboard",
                key,
                publish(json!({"title":key,"widgets":[{"report_id":report_id,"width":"half"}]})),
            )
            .await;
        if key == "own" {
            saved.unwrap();
        } else {
            assert!(matches!(saved, Err(EngineError::BadRequest(_))), "{key}");
        }
    }
}

#[tokio::test]
async fn memory_publication_and_form_boundaries() {
    verify_publication(Arc::new(MemoryDocumentStore::new())).await;
}

#[tokio::test]
#[ignore = "requires disposable PostgreSQL DATABASE_URL with NOBYPASSRLS"]
async fn postgres_publication_and_form_boundaries() {
    let store = PgDocumentStore::connect(&std::env::var("DATABASE_URL").expect("DATABASE_URL"))
        .await
        .unwrap();
    store.migrate().await.unwrap();
    verify_publication(Arc::new(store)).await;
}
