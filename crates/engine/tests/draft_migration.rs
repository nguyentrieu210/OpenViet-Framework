//! Bounded forward draft migrations (SPEC 004 FR-003) on memory and PostgreSQL.
use ovf_core::AppRegistry;
use ovf_engine::{
    service::draft_migration::{DraftMigration, MigrationRow},
    CedarAuthorizer, DocumentService, DocumentStore, EngineError, MemoryDocumentStore,
    PgDocumentStore, Principal, Role,
};
use serde_json::{json, Value};
use std::sync::Arc;
use uuid::Uuid;

fn service(store: Arc<dyn DocumentStore>, version: u32) -> DocumentService {
    let mut registry = AppRegistry::default();
    registry
        .register(
            serde_json::from_value(json!({
                "id":"qa","label":"QA","version":version,"doctypes":[
                    {"name":"Form","label":"Form","version":version,"fields":[
                        {"name":"code","label":"Code","field_type":"text","unique":true,"required":true},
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

fn batch(
    source_version: u32,
    target_version: u32,
    rows: Vec<(Uuid, i64, Value)>,
) -> DraftMigration {
    DraftMigration {
        source_version,
        target_version,
        rows: rows
            .into_iter()
            .map(|(id, expected_version, data)| MigrationRow {
                id,
                expected_version,
                data,
            })
            .collect(),
    }
}

async fn unchanged(service: &DocumentService, admin: &Principal, ids: [Uuid; 2]) {
    for id in ids {
        let doc = service.read(admin, "qa", "Form", id).await.unwrap();
        assert_eq!((doc.version, doc.doctype_version), (1, 1));
        assert_ne!(doc.data["note"], "x");
    }
}

async fn exercise(store: Arc<dyn DocumentStore>) {
    let tenant = Uuid::new_v4();
    let admin = Principal::from_verified(tenant, "admin".into(), [Role::Admin]).unwrap();
    let editor = Principal::from_verified(tenant, "editor".into(), [Role::Editor]).unwrap();
    let (old, new) = (service(store.clone(), 1), service(store.clone(), 2));
    let a = old
        .create(&admin, "qa", "Form", json!({"code":"A"}), None)
        .await
        .unwrap()
        .id;
    let b = old
        .create(&admin, "qa", "Form", json!({"code":"B"}), None)
        .await
        .unwrap()
        .id;
    let rows = |note: &str| {
        vec![
            (a, 1, json!({"code":"A","note":note})),
            (b, 1, json!({"code":"B","note":note})),
        ]
    };

    let too_many = (0..101).map(|_| (Uuid::new_v4(), 1, json!({}))).collect();
    for input in [
        batch(2, 2, rows("x")),
        batch(0, 2, rows("x")),
        batch(3, 2, rows("x")),
        batch(1, 2, vec![]),
        batch(1, 2, too_many),
        batch(
            1,
            2,
            vec![(a, 1, json!({"code":"A"})), (a, 1, json!({"code":"A"}))],
        ),
        batch(1, 2, vec![(a, 1, json!("not an object"))]),
    ] {
        assert!(matches!(
            new.migrate_drafts(&admin, "qa", "Form", input).await,
            Err(EngineError::BadRequest(_))
        ));
    }
    for (writer, input) in [
        (&new, batch(1, 3, rows("x"))),
        (&old, batch(1, 2, rows("x"))),
    ] {
        assert!(matches!(
            writer.migrate_drafts(&admin, "qa", "Form", input).await,
            Err(EngineError::Conflict(_))
        ));
    }
    // One stale row rolls back the whole batch.
    let stale = batch(
        1,
        2,
        vec![
            (a, 1, json!({"code":"A","note":"x"})),
            (b, 7, json!({"code":"B","note":"x"})),
        ],
    );
    assert!(matches!(
        new.migrate_drafts(&admin, "qa", "Form", stale).await,
        Err(EngineError::Conflict(_))
    ));
    unchanged(&new, &admin, [a, b]).await;
    assert!(matches!(
        new.migrate_drafts(&editor, "qa", "Form", batch(1, 2, rows("x")))
            .await,
        Err(EngineError::Denied)
    ));
    // Schema management is admin-only, and admins bypass tenant operation rules,
    // so a caller without schema management is the reachable import refusal.

    let events = store.list_outbox(tenant, 500).await.unwrap().len();
    assert_eq!(
        new.migrate_drafts(&admin, "qa", "Form", batch(1, 2, rows("migrated")))
            .await
            .unwrap(),
        2
    );
    for id in [a, b] {
        let doc = new.read(&admin, "qa", "Form", id).await.unwrap();
        assert_eq!((doc.version, doc.doctype_version), (2, 2));
        assert_eq!(doc.data["note"], "migrated");
        assert!(store
            .audit(tenant, "qa", "Form", id)
            .await
            .unwrap()
            .iter()
            .any(|e| e.action == "migrate" && e.version == 2));
    }
    let outbox = store.list_outbox(tenant, 500).await.unwrap();
    assert_eq!(outbox.len(), events + 2);
    assert_eq!(
        outbox
            .iter()
            .filter(|e| e.event_type == "document.updated" && e.version == 2)
            .count(),
        2
    );
    // Unique reservations moved with the drafts.
    assert!(new
        .create(&admin, "qa", "Form", json!({"code":"A"}), None)
        .await
        .is_err());
    // A stale replay cannot overwrite a later edit.
    new.update(
        &admin,
        "qa",
        "Form",
        a,
        2,
        json!({"code":"A","note":"edited"}),
    )
    .await
    .unwrap();
    assert!(matches!(
        new.migrate_drafts(&admin, "qa", "Form", batch(1, 2, rows("migrated")))
            .await,
        Err(EngineError::Conflict(_))
    ));
    let doc = new.read(&admin, "qa", "Form", a).await.unwrap();
    assert_eq!(
        (doc.version, doc.data["note"].as_str()),
        (3, Some("edited"))
    );
}

// SPEC 004 T005: signed Marketplace DocTypes are never patched by draft migration.
#[tokio::test]
async fn signed_marketplace_doctypes_are_not_draft_migrated() {
    use base64::{engine::general_purpose::STANDARD, Engine};
    use ovf_engine::marketplace::*;
    use rsa::{
        pkcs8::{EncodePublicKey, LineEnding},
        Pkcs1v15Sign, RsaPrivateKey, RsaPublicKey,
    };
    use sha2::{Digest, Sha256};

    let key = RsaPrivateKey::new(&mut rand::thread_rng(), 2048).unwrap();
    let payload = PackagePayload {
        publisher_id: "publisher".into(),
        format_version: 1,
        app: serde_json::from_value(
            json!({"id":"market_app","label":"Signed application","version":1,"doctypes":[
            {"name":"Note","label":"Note","version":1,"fields":[
                {"name":"title","label":"Title","field_type":"text","required":true}]}]}),
        )
        .unwrap(),
        license: "Apache-2.0".into(),
        homepage: "https://example.com".into(),
        capabilities: vec!["metadata".into()],
        plugins: vec![],
        previous_digest: None,
        requires_subscription: false,
    };
    let bytes = serde_json::to_vec(&payload).unwrap();
    let signature = key
        .sign(Pkcs1v15Sign::new::<Sha256>(), &Sha256::digest(&bytes))
        .unwrap();
    let envelope = serde_json::to_vec(&SignedPackage {
        publisher_id: "publisher".into(),
        payload_base64: STANDARD.encode(bytes),
        signature_base64: STANDARD.encode(signature),
    })
    .unwrap();
    let trust = [TrustedPublisher {
        id: "publisher".into(),
        public_key_pem: RsaPublicKey::from(&key)
            .to_public_key_pem(LineEnding::LF)
            .unwrap(),
        capabilities: vec!["metadata".into()],
    }];
    let package = verify_package(&envelope, &trust).unwrap();
    let mut registry = AppRegistry::default();
    registry.register(package.payload.app.clone()).unwrap();
    let svc = DocumentService::new(
        Arc::new(registry),
        Arc::new(CedarAuthorizer::new().unwrap()),
        Arc::new(MemoryDocumentStore::new()),
    )
    .with_marketplace(
        Arc::new(MarketplaceCatalog::from_packages(vec![package.clone()]).unwrap()),
        None,
    );
    let admin = Principal::from_verified(Uuid::new_v4(), "admin".into(), [Role::Admin]).unwrap();
    svc.install_marketplace_package(
        &admin,
        MarketplaceInstall {
            app_id: "market_app".into(),
            version: 1,
            digest: package.digest.clone(),
            accept_capabilities: vec!["metadata".into()],
        },
    )
    .await
    .unwrap();
    let id = svc
        .create(&admin, "market_app", "Note", json!({"title":"kept"}), None)
        .await
        .unwrap()
        .id;
    // Denied (not Conflict/BadRequest) proves the Marketplace guard fired before any version check.
    assert!(matches!(
        svc.migrate_drafts(
            &admin,
            "market_app",
            "Note",
            batch(1, 2, vec![(id, 1, json!({"title":"patched"}))])
        )
        .await,
        Err(EngineError::Denied)
    ));
    let doc = svc.read(&admin, "market_app", "Note", id).await.unwrap();
    assert_eq!((doc.version, doc.data["title"].as_str()), (1, Some("kept")));
}

#[tokio::test]
async fn memory_draft_migration() {
    exercise(Arc::new(MemoryDocumentStore::new())).await;
}

#[tokio::test]
#[ignore = "requires PostgreSQL DATABASE_URL with a NOBYPASSRLS role"]
async fn postgres_draft_migration() {
    let store = PgDocumentStore::connect(&std::env::var("DATABASE_URL").unwrap())
        .await
        .unwrap();
    store.migrate().await.unwrap();
    exercise(Arc::new(store)).await;
}
