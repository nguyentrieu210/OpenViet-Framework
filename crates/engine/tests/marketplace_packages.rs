use async_trait::async_trait;
use base64::{engine::general_purpose::STANDARD, Engine};
use chrono::{Duration, Utc};
use ovf_core::{AppManifest, AppRegistry};
use ovf_engine::{
    hooks::{DocumentHookContext, DocumentValidationHooks},
    marketplace::*,
    CedarAuthorizer, DocumentService, DocumentStore, EngineError, InstallAppInput,
    MemoryDocumentStore, PgDocumentStore, Principal, Role,
};
use rsa::{
    pkcs8::{EncodePublicKey, LineEnding},
    Pkcs1v15Sign, RsaPrivateKey, RsaPublicKey,
};
use serde_json::json;
use sha2::{Digest, Sha256};
use std::sync::{Arc, LazyLock};
use tokio::sync::Notify;
use uuid::Uuid;
static KEY: LazyLock<RsaPrivateKey> =
    LazyLock::new(|| RsaPrivateKey::new(&mut rand::thread_rng(), 2048).unwrap());
fn trust() -> Vec<TrustedPublisher> {
    vec![TrustedPublisher {
        id: "publisher".into(),
        public_key_pem: RsaPublicKey::from(&*KEY)
            .to_public_key_pem(LineEnding::LF)
            .unwrap(),
        capabilities: vec!["metadata".into()],
    }]
}
fn payload(version: u32, paid: bool, previous: Option<String>) -> PackagePayload {
    let mut fields =
        vec![json!({"name":"title","label":"Title","field_type":"text","required":true})];
    if version > 1 {
        fields.push(json!({"name":"note","label":"Note","field_type":"text"}));
    }
    PackagePayload{publisher_id:"publisher".into(),format_version:1,app:serde_json::from_value::<AppManifest>(json!({"id":"market_app","label":"Signed application","version":version,"doctypes":[{"name":"Note","label":"Note","version":version,"fields":fields}]})).unwrap(),license:"Apache-2.0".into(),homepage:"https://example.com".into(),capabilities:vec!["metadata".into()],plugins:vec![],previous_digest:previous,requires_subscription:paid}
}
fn signed(payload: &PackagePayload) -> Vec<u8> {
    let bytes = serde_json::to_vec(payload).unwrap();
    let signature = KEY
        .sign(Pkcs1v15Sign::new::<Sha256>(), &Sha256::digest(&bytes))
        .unwrap();
    serde_json::to_vec(&SignedPackage {
        publisher_id: "publisher".into(),
        payload_base64: STANDARD.encode(bytes),
        signature_base64: STANDARD.encode(signature),
    })
    .unwrap()
}
fn package(payload: &PackagePayload) -> VerifiedPackage {
    verify_package(&signed(payload), &trust()).unwrap()
}
fn service(store: Arc<dyn DocumentStore>, catalog: MarketplaceCatalog) -> DocumentService {
    let mut registry = AppRegistry::default();
    registry
        .register_all(
            catalog
                .packages
                .values()
                .map(|versions| versions.last().unwrap().payload.app.clone())
                .collect(),
        )
        .unwrap();
    DocumentService::new(
        Arc::new(registry),
        Arc::new(CedarAuthorizer::new().unwrap()),
        store,
    )
    .with_marketplace(Arc::new(catalog), None)
}
#[test]
fn signature_publisher_capability_tampering_and_breaking_upgrades_are_rejected() {
    let first = payload(1, false, None);
    let envelope = signed(&first);
    let mut tampered: SignedPackage = serde_json::from_slice(&envelope).unwrap();
    tampered.payload_base64 = STANDARD.encode(b"{\"changed\":true}");
    assert!(verify_package(&serde_json::to_vec(&tampered).unwrap(), &trust()).is_err());
    assert!(verify_package(&envelope, &[]).is_err());
    let mut invalid = first.clone();
    invalid.capabilities.push("network".into());
    assert!(verify_package(&signed(&invalid), &trust()).is_err());
    let one = package(&first);
    let mut second = payload(2, false, Some(one.digest.clone()));
    let two = package(&second);
    assert!(MarketplaceCatalog::from_packages(vec![one.clone(), two]).is_ok());
    second.app.doctypes[0].fields.clear();
    assert!(MarketplaceCatalog::from_packages(vec![one.clone(), package(&second)]).is_err());
    second = payload(2, false, Some("wrong_digest".into()));
    assert!(MarketplaceCatalog::from_packages(vec![one, package(&second)]).is_err());
}
#[test]
fn signed_hooks_may_only_target_the_package_own_declared_doctypes() {
    let mut publishers = trust();
    publishers[0].capabilities.push("validate_hook".into());
    let hooked = |app: &str, doctype: &str| {
        let mut signed_payload = payload(1, false, None);
        signed_payload.capabilities.push("validate_hook".into());
        signed_payload.plugins = vec![PackagePlugin {
            manifest: json!({"capabilities":["validate_hook"],
                "document_hooks":[{"app":app,"doctype":doctype,"phases":["create"]}]}),
            wasm_base64: STANDARD.encode(b"\0asm\x01\0\0\0"),
        }];
        verify_package(&signed(&signed_payload), &publishers)
    };
    for (app, doctype) in [("other_app", "Note"), ("market_app", "Undeclared")] {
        let Err(EngineError::BadRequest(message)) = hooked(app, doctype) else {
            panic!("hook on {app}.{doctype} was accepted");
        };
        assert!(message.contains("own declared DocTypes"), "{message}");
    }
    assert!(hooked("market_app", "Note").is_ok());
}
async fn verify_install(store: Arc<dyn DocumentStore>) {
    let one = package(&payload(1, false, None));
    let catalog = MarketplaceCatalog::from_packages(vec![one.clone()]).unwrap();
    let svc = service(store.clone(), catalog);
    let tenant = Uuid::new_v4();
    let admin = Principal::from_verified(tenant, "admin".into(), [Role::Admin]).unwrap();
    let viewer = Principal::from_verified(tenant, "viewer".into(), [Role::Viewer]).unwrap();
    assert!(!svc
        .application_is_enabled(tenant, "market_app")
        .await
        .unwrap());
    assert!(svc
        .create(
            &admin,
            "market_app",
            "Note",
            json!({"title":"blocked"}),
            None
        )
        .await
        .is_err());
    assert!(svc
        .install_or_upgrade_app(
            &admin,
            InstallAppInput {
                app_id: "market_app".into(),
                enabled: Some(true),
                settings: json!({})
            }
        )
        .await
        .is_err());
    let input = MarketplaceInstall {
        app_id: "market_app".into(),
        version: 1,
        digest: one.digest.clone(),
        accept_capabilities: vec!["metadata".into()],
    };
    assert!(matches!(
        svc.preview_marketplace_install(&viewer, input.clone())
            .await,
        Err(EngineError::Denied)
    ));
    let preview = svc
        .preview_marketplace_install(&admin, input.clone())
        .await
        .unwrap();
    assert!(preview.ready);
    assert_eq!(preview.installed_version, None);
    assert_eq!(preview.verified_chain, vec![1]);
    assert!(store.list_installed_apps(tenant).await.unwrap().is_empty());
    assert!(matches!(
        svc.install_marketplace_package(&viewer, input.clone())
            .await,
        Err(EngineError::Denied)
    ));
    let mut missing = input.clone();
    missing.accept_capabilities.clear();
    assert!(svc
        .install_marketplace_package(&admin, missing)
        .await
        .is_err());
    svc.install_marketplace_package(&admin, input.clone())
        .await
        .unwrap();
    let record = svc
        .create(
            &admin,
            "market_app",
            "Note",
            json!({"title":"Persist across updates"}),
            None,
        )
        .await
        .unwrap();
    svc.uninstall_app(&admin, "market_app").await.unwrap();
    assert!(svc
        .read(&admin, "market_app", "Note", record.id)
        .await
        .is_err());
    svc.install_marketplace_package(&admin, input)
        .await
        .unwrap();
    assert_eq!(
        svc.read(&admin, "market_app", "Note", record.id)
            .await
            .unwrap()
            .data["title"],
        "Persist across updates"
    );
    let mut replaced_payload = payload(1, false, None);
    replaced_payload.app.label = "Changed bytes under the same version".into();
    let replaced = package(&replaced_payload);
    assert_ne!(replaced.digest, one.digest);
    let changed_same_version = service(
        store.clone(),
        MarketplaceCatalog::from_packages(vec![replaced.clone()]).unwrap(),
    );
    assert!(
        matches!(
            changed_same_version
                .install_marketplace_package(
                    &admin,
                    MarketplaceInstall {
                        app_id: "market_app".into(),
                        version: 1,
                        digest: replaced.digest.clone(),
                        accept_capabilities: vec!["metadata".into()],
                    }
                )
                .await,
            Err(EngineError::Conflict(_))
        ),
        "a valid signature cannot replace an installed immutable release"
    );
    assert!(matches!(
        changed_same_version.install_or_upgrade_app(&admin, InstallAppInput {
            app_id: "market_app".into(), enabled: Some(true),
            settings: json!({"marketplace_digest":replaced.digest,"accepted_capabilities":["metadata"]}),
        }).await,
        Err(EngineError::Conflict(_))
    ), "legacy installer cannot bypass immutable version validation");
    assert_eq!(
        svc.read(&admin, "market_app", "Note", record.id)
            .await
            .unwrap()
            .data["title"],
        "Persist across updates"
    );
    let two = package(&payload(2, false, Some(one.digest.clone())));
    let upgraded = service(
        store.clone(),
        MarketplaceCatalog::from_packages(vec![one.clone(), two.clone()]).unwrap(),
    );
    assert!(
        !upgraded
            .application_is_enabled(tenant, "market_app")
            .await
            .unwrap(),
        "new version requires administrator review"
    );
    let upgrade = MarketplaceInstall {
        app_id: "market_app".into(),
        version: 2,
        digest: two.digest.clone(),
        accept_capabilities: vec!["metadata".into()],
    };
    let mut stale = upgrade.clone();
    stale.digest = one.digest.clone();
    assert!(matches!(
        upgraded.preview_marketplace_install(&admin, stale).await,
        Err(EngineError::Conflict(_))
    ));
    let preview = upgraded
        .preview_marketplace_install(&admin, upgrade.clone())
        .await
        .unwrap();
    assert!(preview.ready);
    assert_eq!(preview.installed_version.as_deref(), Some("1"));
    assert_eq!(
        preview.installed_digest.as_deref(),
        Some(one.digest.as_str())
    );
    assert_eq!(preview.target_digest, two.digest);
    assert_eq!(preview.verified_chain, vec![1, 2]);
    let disabled = upgraded
        .install_or_upgrade_app(
            &admin,
            InstallAppInput {
                app_id: "market_app".into(),
                enabled: Some(false),
                settings: json!({}),
            },
        )
        .await
        .unwrap();
    assert!(!disabled.enabled);
    assert_eq!(disabled.installed_version, "1");
    assert_eq!(disabled.settings["marketplace_digest"], one.digest);
    upgraded
        .install_marketplace_package(&admin, upgrade)
        .await
        .unwrap();
    assert_eq!(
        upgraded
            .read(&admin, "market_app", "Note", record.id)
            .await
            .unwrap()
            .data["title"],
        "Persist across updates"
    );
    let old = service(
        store,
        MarketplaceCatalog::from_packages(vec![one.clone()]).unwrap(),
    );
    assert!(
        old.install_marketplace_package(
            &admin,
            MarketplaceInstall {
                app_id: "market_app".into(),
                version: 1,
                digest: one.digest,
                accept_capabilities: vec!["metadata".into()]
            }
        )
        .await
        .is_err(),
        "cannot downgrade a tenant"
    );
}

struct PauseRetainedValidation {
    retained_digest: String,
    entered: Notify,
    resume: Notify,
}

#[async_trait]
impl DocumentValidationHooks for PauseRetainedValidation {
    async fn validate(&self, context: DocumentHookContext) -> ovf_engine::Result<()> {
        if context.marketplace_digest.as_deref() == Some(self.retained_digest.as_str()) {
            self.entered.notify_one();
            self.resume.notified().await;
        }
        Ok(())
    }
}

async fn verify_upgrade_fences_in_flight_validation(store: Arc<dyn DocumentStore>) {
    let first = package(&payload(1, false, None));
    let mut second = payload(2, false, Some(first.digest.clone()));
    second.app.doctypes = first.payload.app.doctypes.clone();
    second.app.label = "Same DocType definitions".into();
    let second = package(&second);
    let input = |release: &VerifiedPackage| MarketplaceInstall {
        app_id: release.payload.app.id.clone(),
        version: release.payload.app.version,
        digest: release.digest.clone(),
        accept_capabilities: release.payload.capabilities.clone(),
    };
    let tenant = Uuid::new_v4();
    let admin = Principal::from_verified(tenant, "admin".into(), [Role::Admin]).unwrap();
    let first_runtime = service(
        store.clone(),
        MarketplaceCatalog::from_packages(vec![first.clone()]).unwrap(),
    );
    first_runtime
        .install_marketplace_package(&admin, input(&first))
        .await
        .unwrap();
    let hooks = Arc::new(PauseRetainedValidation {
        retained_digest: first.digest.clone(),
        entered: Notify::new(),
        resume: Notify::new(),
    });
    let current_runtime = Arc::new(
        service(
            store.clone(),
            MarketplaceCatalog::from_packages(vec![first.clone(), second.clone()]).unwrap(),
        )
        .with_validation_hooks(hooks.clone()),
    );
    assert_eq!(
        current_runtime
            .active_marketplace_release(tenant, "market_app")
            .await
            .unwrap()
            .unwrap()
            .digest,
        first.digest
    );
    let pending = {
        let runtime = current_runtime.clone();
        let actor = admin.clone();
        tokio::spawn(async move {
            runtime
                .create(
                    &actor,
                    "market_app",
                    "Note",
                    json!({"title":"In flight under v1"}),
                    None,
                )
                .await
        })
    };
    tokio::time::timeout(std::time::Duration::from_secs(10), hooks.entered.notified())
        .await
        .unwrap();
    current_runtime
        .install_marketplace_package(&admin, input(&second))
        .await
        .unwrap();
    hooks.resume.notify_one();
    assert!(matches!(
        pending.await.unwrap(),
        Err(EngineError::Conflict(_))
    ));
    assert!(store.list_outbox(tenant, 10).await.unwrap().is_empty());
    assert!(store
        .upsert_installed_app(
            tenant,
            "market_app",
            "1",
            true,
            json!({
                "marketplace_digest":first.digest, "accepted_capabilities":["metadata"],
            }),
            admin.user_id()
        )
        .await
        .is_err());

    let saved = current_runtime
        .create(
            &admin,
            "market_app",
            "Note",
            json!({"title":"Committed under v2"}),
            None,
        )
        .await
        .unwrap();
    assert_eq!(saved.data["title"], "Committed under v2");
}

#[tokio::test]
async fn retained_runtime_write_is_fenced_when_installation_changes_in_memory() {
    verify_upgrade_fences_in_flight_validation(Arc::new(MemoryDocumentStore::new())).await;
}

#[tokio::test]
#[ignore = "requires disposable NOBYPASSRLS PostgreSQL"]
async fn retained_runtime_write_is_fenced_when_installation_changes_in_postgres() {
    let database = std::env::var("DATABASE_URL").expect("DATABASE_URL");
    let store = Arc::new(PgDocumentStore::connect(&database).await.unwrap());
    store.migrate().await.unwrap();
    verify_upgrade_fences_in_flight_validation(store).await;
}
fn event(tenant: Uuid, id: &str, created: i64, status: &str) -> BillingEvent {
    BillingEvent {
        event_id: id.into(),
        payload_sha256: format!("{:x}", Sha256::digest(id.as_bytes())),
        entitlement: Entitlement {
            tenant_id: tenant,
            app_id: "market_app".into(),
            subscription_id: "sub_one".into(),
            customer_id: "cus_one".into(),
            subscription_created: 1,
            status: status.into(),
            expires_at: Utc::now() + Duration::days(30),
            event_created: created,
            event_id: id.into(),
        },
    }
}

#[tokio::test]
async fn preview_checks_transitive_dependency_entitlement_and_installer_rechecks() {
    let mut leaf = payload(1, true, None);
    leaf.app.id = "leaf_package".into();
    let mut dependency = payload(1, false, None);
    dependency.app.id = "dependent_package".into();
    dependency.app.dependencies.push(leaf.app.id.clone());
    let mut target = payload(1, false, None);
    target.app.dependencies.push(dependency.app.id.clone());
    let packages = [&leaf, &dependency, &target].map(package);
    let [leaf, dependency, target] = packages.clone();
    let svc = service(
        Arc::new(MemoryDocumentStore::new()),
        MarketplaceCatalog::from_packages(packages.to_vec()).unwrap(),
    );
    let tenant = Uuid::new_v4();
    let admin = Principal::from_verified(tenant, "admin".into(), [Role::Admin]).unwrap();
    let install = |package: &VerifiedPackage| MarketplaceInstall {
        app_id: package.payload.app.id.clone(),
        version: package.payload.app.version,
        digest: package.digest.clone(),
        accept_capabilities: vec!["metadata".into()],
    };
    let mut unaccepted = install(&target);
    unaccepted.accept_capabilities.clear();
    let preview = svc
        .preview_marketplace_install(&admin, unaccepted)
        .await
        .unwrap();
    assert!(!preview.ready);
    assert_eq!(preview.missing_capabilities, vec!["metadata"]);
    assert!(preview
        .blockers
        .contains(&MarketplaceInstallBlocker::DependencyUnavailable));
    assert_eq!(preview.dependencies.len(), 2);
    assert!(preview
        .dependencies
        .iter()
        .all(|row| row.state == MarketplaceDependencyState::NotInstalled));

    let mut active = event(tenant, "leaf_active", 10, "active");
    active.entitlement.app_id = leaf.payload.app.id.clone();
    svc.apply_marketplace_event(active).await.unwrap();
    svc.install_marketplace_package(&admin, install(&leaf))
        .await
        .unwrap();
    svc.install_marketplace_package(&admin, install(&dependency))
        .await
        .unwrap();
    let preview = svc
        .preview_marketplace_install(&admin, install(&target))
        .await
        .unwrap();
    assert!(preview.ready);

    let mut revoked = event(tenant, "leaf_revoked", 20, "canceled");
    revoked.entitlement.app_id = leaf.payload.app.id.clone();
    svc.apply_marketplace_event(revoked).await.unwrap();
    let preview = svc
        .preview_marketplace_install(&admin, install(&target))
        .await
        .unwrap();
    assert!(!preview.ready);
    let leaf_check = preview
        .dependencies
        .iter()
        .find(|row| row.app_id == leaf.payload.app.id)
        .unwrap();
    assert_eq!(
        leaf_check.state,
        MarketplaceDependencyState::EntitlementRequired
    );
    assert_eq!(
        leaf_check.runtime_digest.as_deref(),
        Some(leaf.digest.as_str())
    );
    assert!(matches!(
        svc.install_marketplace_package(&admin, install(&target))
            .await,
        Err(EngineError::Conflict(_))
    ));
}
async fn verify_billing(store: Arc<dyn DocumentStore>) {
    let package = package(&payload(1, true, None));
    let svc = service(
        store.clone(),
        MarketplaceCatalog::from_packages(vec![package.clone()]).unwrap(),
    );
    let tenant = Uuid::new_v4();
    let admin = Principal::from_verified(tenant, "admin".into(), [Role::Admin]).unwrap();
    let install = MarketplaceInstall {
        app_id: "market_app".into(),
        version: 1,
        digest: package.digest,
        accept_capabilities: vec!["metadata".into()],
    };
    assert!(svc
        .install_marketplace_package(&admin, install.clone())
        .await
        .is_err());
    let active = event(tenant, "evt_active", 10, "active");
    assert!(svc.apply_marketplace_event(active.clone()).await.unwrap());
    assert!(
        !svc.apply_marketplace_event(active.clone()).await.unwrap(),
        "replay acknowledged without mutation"
    );
    let mut changed = active.clone();
    changed.payload_sha256 = "f".repeat(64);
    assert!(matches!(
        svc.apply_marketplace_event(changed).await,
        Err(EngineError::Conflict(_))
    ));
    svc.install_marketplace_package(&admin, install.clone())
        .await
        .unwrap();
    let record = svc
        .create(
            &admin,
            "market_app",
            "Note",
            json!({"title":"Paid data retained"}),
            None,
        )
        .await
        .unwrap();
    svc.apply_marketplace_event(event(tenant, "evt_deleted", 20, "canceled"))
        .await
        .unwrap();
    assert!(!svc
        .application_is_enabled(tenant, "market_app")
        .await
        .unwrap());
    assert!(!svc
        .apply_marketplace_event(event(tenant, "evt_old", 15, "active"))
        .await
        .unwrap());
    assert!(
        !svc.apply_marketplace_event(event(tenant, "evt_later_same_subscription", 30, "active"))
            .await
            .unwrap(),
        "deleted subscription cannot revive"
    );
    assert!(svc
        .read(&admin, "market_app", "Note", record.id)
        .await
        .is_err());
    let mut renewed = event(tenant, "evt_new_subscription", 40, "active");
    renewed.entitlement.subscription_id = "sub_two".into();
    renewed.entitlement.subscription_created = 35;
    svc.apply_marketplace_event(renewed).await.unwrap();
    assert_eq!(
        svc.read(&admin, "market_app", "Note", record.id)
            .await
            .unwrap()
            .data["title"],
        "Paid data retained"
    );
    assert!(store
        .marketplace_entitlements(Uuid::new_v4())
        .await
        .unwrap()
        .is_empty());
}
#[tokio::test]
async fn memory_signed_install_update_disable_and_anti_rollback() {
    verify_install(Arc::new(MemoryDocumentStore::new())).await;
}
#[tokio::test]
async fn memory_entitlement_replay_ordering_revocation_and_tenant_isolation() {
    verify_billing(Arc::new(MemoryDocumentStore::new())).await;
}
#[tokio::test]
#[ignore = "requires disposable PostgreSQL DATABASE_URL with NOBYPASSRLS"]
async fn postgres_signed_packages_and_entitlement_ledger() {
    let store = Arc::new(
        PgDocumentStore::connect(&std::env::var("DATABASE_URL").expect("DATABASE_URL"))
            .await
            .unwrap(),
    );
    verify_install(store.clone()).await;
    verify_billing(store).await;
}

async fn verify_tenant_rollout(store: Arc<dyn DocumentStore>) {
    let mut dep = payload(1, false, None);
    dep.app.id = "base_notes".into();
    let dep = package(&dep);
    let mut initial = payload(1, false, None);
    initial.app.dependencies.push(dep.payload.app.id.clone());
    let first = package(&initial);
    let mut update = initial.clone();
    update.app.version = 2;
    update.app.label = "Updated notes".into();
    update.previous_digest = Some(first.digest.clone());
    let second = package(&update);
    let mut recovery = initial;
    recovery.app.version = 3;
    recovery.previous_digest = Some(second.digest.clone());
    let third = package(&recovery);
    let runtime = |versions: Vec<VerifiedPackage>| {
        service(store.clone(), MarketplaceCatalog::from_packages(versions).unwrap())
    };
    let install = |source: &VerifiedPackage| MarketplaceInstall {
        app_id: source.payload.app.id.clone(),
        version: source.payload.app.version,
        digest: source.digest.clone(),
        accept_capabilities: vec!["metadata".into()],
    };
    let before = runtime(vec![dep.clone(), first.clone()]);
    let [a, b] = [Uuid::new_v4(), Uuid::new_v4()]
        .map(|id| Principal::from_verified(id, "admin".into(), [Role::Admin]).unwrap());
    let viewer = Principal::from_verified(a.tenant_id(), "reader".into(), [Role::Viewer]).unwrap();
    for admin in [&a, &b] {
        before.install_marketplace_package(admin, install(&dep)).await.unwrap();
        before.install_or_upgrade_app(admin, InstallAppInput {
            app_id: "market_app".into(), enabled: Some(true),
            settings: json!({"marketplace_digest":first.digest, "accepted_capabilities":["metadata"], "locale":"vi"}),
        }).await.unwrap();
    }
    let note = before.create(&a, "market_app", "Note", json!({"title":"before rollout"}), None).await.unwrap();
    let other = before.create(&b, "market_app", "Note", json!({"title":"tenant B"}), None).await.unwrap();
    let current = runtime(vec![dep.clone(), first.clone(), second.clone()]);
    let request = RolloutRequest { app_id: "market_app".into(), recover_from_digest: None };
    assert!(current.plan_rollout(&viewer, request.clone()).await.is_err());
    let plan = current.plan_rollout(&a, request.clone()).await.unwrap();
    assert_eq!(plan.release.verified_chain, [1, 2]);
    assert_eq!(plan.release.dependencies.len(), 1);
    assert_eq!(plan.affected_documents, 0);
    let approve = |plan| ApplyRollout { plan, accept_capabilities: vec!["metadata".into()] };
    let input = approve(plan);
    assert!(current.apply_rollout(&b, input.clone()).await.is_err());
    assert!(current.apply_rollout(&viewer, input.clone()).await.is_err());
    let mut forged = input.clone();
    forged.plan.release.target_digest = first.digest.clone();
    assert!(current.apply_rollout(&a, forged).await.is_err());
    let mut forged = input.clone();
    forged.plan.release.installed_version = Some("0".into());
    assert!(current.apply_rollout(&a, forged).await.is_err());
    let mut missing = input.clone();
    missing.accept_capabilities.clear();
    assert!(current.apply_rollout(&a, missing).await.is_err());
    current.uninstall_app(&a, "base_notes").await.unwrap();
    assert!(current.apply_rollout(&a, input.clone()).await.is_err());
    current.install_marketplace_package(&a, install(&dep)).await.unwrap();
    assert!(current.apply_rollout(&a, input).await.is_err());
    let input = approve(current.plan_rollout(&a, request.clone()).await.unwrap());
    let (x, y) = tokio::join!(
        current.apply_rollout(&a, input.clone()),
        current.apply_rollout(&a, input.clone()),
    );
    assert_ne!(x.is_ok(), y.is_ok());
    let updated = x.or(y).unwrap();
    assert_eq!(updated.settings["locale"], "vi");
    assert_eq!(updated.settings["marketplace_digest"], second.digest);
    assert!(current.apply_rollout(&a, input).await.is_err());
    assert_eq!(current.read(&a, "market_app", "Note", note.id).await.unwrap().data, note.data);
    let middle = current.create(&a, "market_app", "Note", json!({"title":"during v2"}), None).await.unwrap();
    assert_eq!(current.active_marketplace_release(b.tenant_id(), "market_app").await.unwrap().unwrap().digest, first.digest);

    let recover = RolloutRequest { recover_from_digest: Some(first.digest.clone()), ..request };
    let mut invalid = recovery.clone();
    invalid.homepage = "https://other.example".into();
    let altered = runtime(vec![dep.clone(), first.clone(), second.clone(), package(&invalid)]);
    assert!(altered.plan_rollout(&a, recover.clone()).await.is_err());
    let after = runtime(vec![dep, first.clone(), second, third.clone()]);
    assert!(after.plan_rollout(&b, recover.clone()).await.is_err());
    let rollback = after.plan_rollout(&a, recover).await.unwrap();
    let restored = after.apply_rollout(&a, approve(rollback)).await.unwrap();
    assert!(restored.enabled);
    assert_eq!(restored.settings["marketplace_digest"], third.digest);
    assert_eq!(restored.installed_version, "3");
    assert_eq!(restored.installed_at, updated.installed_at);
    let audit = store.platform_records(a.tenant_id(), "security_audit", "marketplace_rollout", 10).await.unwrap();
    assert_eq!(audit.len(), 2);
    assert!(audit.iter().any(|r| r.payload["recover_from_digest"] == first.digest
        && r.payload["after"]["digest"] == third.digest));
    assert!(store.platform_records(b.tenant_id(), "security_audit", "marketplace_rollout", 10).await.unwrap().is_empty());
    let active = after.active_marketplace_release(a.tenant_id(), "market_app").await.unwrap().unwrap();
    assert_eq!(active.payload.app.label, first.payload.app.label);
    for doc in [note, middle] {
        assert_eq!(after.read(&a, "market_app", "Note", doc.id).await.unwrap().data, doc.data);
        assert!(after.read(&b, "market_app", "Note", doc.id).await.is_err());
    }
    assert_eq!(after.read(&b, "market_app", "Note", other.id).await.unwrap().data, other.data);
    assert_eq!(after.active_marketplace_release(b.tenant_id(), "market_app").await.unwrap().unwrap().digest, first.digest);
    after.create(&b, "market_app", "Note", json!({"title":"still v1"}), None).await.unwrap();
    after.create(&a, "market_app", "Note", json!({"title":"restored"}), None).await.unwrap();
}

#[tokio::test]
async fn memory_two_tenant_rollout_and_forward_signed_recovery() {
    verify_tenant_rollout(Arc::new(MemoryDocumentStore::new())).await;
}

#[tokio::test]
#[ignore = "requires disposable PostgreSQL DATABASE_URL with NOBYPASSRLS"]
async fn postgres_two_tenant_rollout_and_forward_signed_recovery() {
    let store = PgDocumentStore::connect(&std::env::var("DATABASE_URL").unwrap()).await.unwrap();
    verify_tenant_rollout(Arc::new(store)).await;
}
