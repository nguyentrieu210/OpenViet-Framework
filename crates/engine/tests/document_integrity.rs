use ovf_core::{AppManifest, AppRegistry, DocType};
use ovf_engine::platform::UserDataScopeInput;
use ovf_engine::{
    CedarAuthorizer, DocumentService, DocumentStore, EngineError, MemoryDocumentStore,
    PgDocumentStore, Principal, Role, UpsertTenantUserInput,
};
use serde_json::{json, Value};
use std::sync::Arc;
use uuid::Uuid;

fn service(store: Arc<dyn DocumentStore>) -> DocumentService {
    let manifest: AppManifest = serde_json::from_value(json!({
        "id":"integrity","label":"Integrity","version":1,"dependencies":[],"doctypes":[
            {"name":"Region","label":"Region","version":1,"fields":[
                {"name":"code","label":"Code","field_type":"text","unique":true,"required":true}
            ]},
            {"name":"Customer","label":"Customer","version":1,"fields":[
                {"name":"code","label":"Code","field_type":"text","unique":true,"required":true},
                {"name":"region","label":"Region","field_type":"link","target_doctype":"Region","required":true}
            ]},
            {"name":"Line","label":"Line","version":1,"is_child":true,"fields":[
                {"name":"customer","label":"Customer","field_type":"link","target_doctype":"Customer"}
            ]},
            {"name":"Order","label":"Order","version":1,"fields":[
                {"name":"title","label":"Title","field_type":"text","required":true},
                {"name":"lines","label":"Lines","field_type":"table","child_doctype":"Line"}
            ]}
        ]
    }))
    .unwrap();
    let mut registry = AppRegistry::default();
    registry.register(manifest).unwrap();
    DocumentService::new(
        Arc::new(registry),
        Arc::new(CedarAuthorizer::new().unwrap()),
        store,
    )
    .with_all_declared_workflows()
}

fn invoice(name: &str, version: u32, rate: Option<&str>, workflow: bool) -> DocType {
    let mut doc = json!({
        "name":name,"label":"Invoice","version":version,"is_submittable":true,
        "fields":[{"name":"title","label":"Title","field_type":"text","required":true}]
    });
    if let Some(rate) = rate {
        doc["fields"].as_array_mut().unwrap().push(
            json!({"name":"tax_rate","label":"Tax","field_type":"decimal","scale":2,"default":rate}),
        );
    }
    if workflow {
        doc["workflow"] = json!({"version":1,"states":[
            {"name":"draft","label":"Draft","doc_status":"draft","is_initial":true},
            {"name":"approved","label":"Approved","doc_status":"submitted"},
            {"name":"cancelled","label":"Cancelled","doc_status":"cancelled","is_terminal":true}
        ],"transitions":[
            {"action":"approve","label":"Approve","from_state":"draft","to_state":"approved","allowed_roles":["admin"]},
            {"action":"cancel","label":"Cancel","from_state":"approved","to_state":"cancelled","allowed_roles":["admin"]}
        ]});
    }
    serde_json::from_value(doc).unwrap()
}

async fn verify_submitted_defaults(store: Arc<dyn DocumentStore>) {
    let service = service(store);
    let admin = Principal::from_verified(Uuid::new_v4(), "admin".into(), [Role::Admin]).unwrap();
    for (name, workflow) in [("PlainInvoice", false), ("FlowInvoice", true)] {
        service
            .create_custom_doctype(&admin, invoice(name, 1, None, workflow))
            .await
            .unwrap();
        let draft = service
            .create(&admin, "custom", name, json!({"title":"A"}), None)
            .await
            .unwrap();
        service
            .update_custom_doctype(&admin, name, invoice(name, 1, Some("8.00"), workflow), None)
            .await
            .unwrap();
        let submitted = if workflow {
            service
                .execute_workflow(&admin, "custom", name, draft.id, draft.version, "approve", None)
                .await
        } else {
            service
                .submit(&admin, "custom", name, draft.id, draft.version)
                .await
        }
        .unwrap();
        assert_eq!(submitted.data["tax_rate"], "8.00", "{name}");
        service
            .update_custom_doctype(&admin, name, invoice(name, 2, Some("10.00"), workflow), None)
            .await
            .unwrap();
        let read = service
            .read(&admin, "custom", name, draft.id)
            .await
            .unwrap();
        assert_eq!(read.data["tax_rate"], "8.00", "{name} after a new default");
        let audit = service
            .audit(&admin, "custom", name, draft.id)
            .await
            .unwrap();
        let last = serde_json::to_value(audit.last().unwrap()).unwrap();
        assert_eq!(last["data_snapshot"]["tax_rate"], "8.00", "{name} audit");
        let cancelled = if workflow {
            service
                .execute_workflow(&admin, "custom", name, draft.id, read.version, "cancel", None)
                .await
        } else {
            service
                .cancel(&admin, "custom", name, draft.id, read.version)
                .await
        }
        .unwrap();
        assert_eq!(cancelled.data["tax_rate"], "8.00", "{name} cancelled");
    }
}

async fn verify_unique_defaults(store: Arc<dyn DocumentStore>) {
    let service = service(store);
    let admin = Principal::from_verified(Uuid::new_v4(), "admin".into(), [Role::Admin]).unwrap();
    for (name, workflow) in [("PlainCode", false), ("FlowCode", true)] {
        service
            .create_custom_doctype(&admin, invoice(name, 1, None, workflow))
            .await
            .unwrap();
        let draft = service
            .create(&admin, "custom", name, json!({"title":"A"}), None)
            .await
            .unwrap();
        let mut changed = serde_json::to_value(invoice(name, 1, None, workflow)).unwrap();
        changed["fields"].as_array_mut().unwrap().push(
            json!({"name":"code","label":"Code","field_type":"text","unique":true,"default":"X"}),
        );
        service
            .update_custom_doctype(&admin, name, serde_json::from_value(changed).unwrap(), None)
            .await
            .unwrap();
        let submit = |version| {
            let (service, admin) = (&service, &admin);
            async move {
                if workflow {
                    service
                        .execute_workflow(admin, "custom", name, draft.id, version, "approve", None)
                        .await
                } else {
                    service.submit(admin, "custom", name, draft.id, version).await
                }
            }
        };
        assert!(
            matches!(submit(draft.version).await, Err(EngineError::Conflict(_))),
            "{name} submitted an unreserved unique default"
        );
        let saved = service
            .update(&admin, "custom", name, draft.id, draft.version, json!({"title":"A"}))
            .await
            .unwrap();
        assert_eq!(submit(saved.version).await.unwrap().data["code"], "X");
    }
}

async fn verify_child_scopes(store: Arc<dyn DocumentStore>) {
    let service = service(store);
    let tenant = Uuid::new_v4();
    let admin = Principal::from_verified(tenant, "admin".into(), [Role::Admin]).unwrap();
    for region in ["NORTH", "SOUTH"] {
        service
            .create(&admin, "integrity", "Region", json!({"code":region}), None)
            .await
            .unwrap();
        service
            .create(
                &admin,
                "integrity",
                "Customer",
                json!({"code":format!("C-{region}"),"region":region}),
                None,
            )
            .await
            .unwrap();
    }
    service
        .upsert_tenant_user(
            &admin,
            UpsertTenantUserInput {
                user_id: "alice".into(),
                display_name: "alice".into(),
                email: None,
                roles: vec!["editor".into()],
                status: "active".into(),
                user_type: "system".into(),
            },
        )
        .await
        .unwrap();
    service
        .upsert_user_data_scope(
            &admin,
            UserDataScopeInput {
                user_id: "alice".into(),
                app: "integrity".into(),
                doctype: "Customer".into(),
                field: "region".into(),
                allowed_values: vec!["NORTH".into()],
                enabled: true,
                expected_revision: None,
            },
        )
        .await
        .unwrap();
    let alice = service
        .resolve_principal(
            Principal::from_verified(tenant, "alice".into(), [Role::Editor]).unwrap(),
        )
        .await
        .unwrap();
    let order = |customer: &str| -> Value {
        json!({"title":"Order","lines":[{"customer":"C-NORTH"},{"customer":customer}]})
    };
    let saved = service
        .create(&alice, "integrity", "Order", order("C-NORTH"), None)
        .await
        .unwrap();
    // A hidden target and a missing one look the same to the scoped user.
    for customer in ["C-SOUTH", "C-MISSING"] {
        assert!(
            matches!(
                service
                    .create(&alice, "integrity", "Order", order(customer), None)
                    .await,
                Err(EngineError::Denied)
            ),
            "create {customer}"
        );
        assert!(
            matches!(
                service
                    .update(
                        &alice,
                        "integrity",
                        "Order",
                        saved.id,
                        saved.version,
                        order(customer)
                    )
                    .await,
                Err(EngineError::Denied)
            ),
            "update {customer}"
        );
    }
    service
        .create(&admin, "integrity", "Order", order("C-SOUTH"), None)
        .await
        .unwrap();
}

async fn postgres() -> Arc<dyn DocumentStore> {
    let store = PgDocumentStore::connect(&std::env::var("DATABASE_URL").expect("DATABASE_URL"))
        .await
        .unwrap();
    store.migrate().await.unwrap();
    Arc::new(store)
}

#[tokio::test]
async fn memory_submission_keeps_the_defaults_it_validated() {
    verify_submitted_defaults(Arc::new(MemoryDocumentStore::new())).await;
}

#[tokio::test]
#[ignore = "requires a disposable live PostgreSQL DATABASE_URL with NOBYPASSRLS"]
async fn postgres_submission_keeps_the_defaults_it_validated() {
    verify_submitted_defaults(postgres().await).await;
}

#[tokio::test]
async fn memory_unique_defaults_are_reserved_before_submission() {
    verify_unique_defaults(Arc::new(MemoryDocumentStore::new())).await;
}

#[tokio::test]
#[ignore = "requires a disposable live PostgreSQL DATABASE_URL with NOBYPASSRLS"]
async fn postgres_unique_defaults_are_reserved_before_submission() {
    verify_unique_defaults(postgres().await).await;
}

#[tokio::test]
async fn memory_child_links_respect_data_scopes() {
    verify_child_scopes(Arc::new(MemoryDocumentStore::new())).await;
}

#[tokio::test]
#[ignore = "requires a disposable live PostgreSQL DATABASE_URL with NOBYPASSRLS"]
async fn postgres_child_links_respect_data_scopes() {
    verify_child_scopes(postgres().await).await;
}
