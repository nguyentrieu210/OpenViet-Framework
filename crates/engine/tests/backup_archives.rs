use ovf_core::{AppManifest, AppRegistry};
use ovf_engine::blob::BlobStore;
use base64::{engine::general_purpose::STANDARD, Engine};
use ovf_engine::{
    archives::{
        empty_chain, next_chain, ArchiveChunkUpload, ArchiveCreateInput, ArchiveStore,
        BackupArchive,
    },
    CedarAuthorizer, DocumentQuery, DocumentService, DocumentStore, EngineError,
    MemoryDocumentStore, PgDocumentStore, Principal, Role, UpsertPermissionInput,
};
use serde_json::{json, Value};
use std::sync::Arc;
use uuid::Uuid;

fn service(store: Arc<dyn DocumentStore>) -> DocumentService {
    let mut registry = AppRegistry::default();
    let app: AppManifest =
        serde_json::from_str(include_str!("../../../examples/demo-app/app.json")).unwrap();
    registry.register(app).unwrap();
    DocumentService::new(
        Arc::new(registry),
        Arc::new(CedarAuthorizer::new().unwrap()),
        store,
    )
}
fn admin(tenant: Uuid) -> Principal {
    Principal::from_verified(tenant, "archive-admin".into(), [Role::Admin]).unwrap()
}

#[tokio::test]
async fn archive_roundtrip_upload_retry_blob_integrity_and_scope() {
    let tenant = Uuid::new_v4();
    let actor = admin(tenant);
    let source = service(Arc::new(MemoryDocumentStore::new()));
    let document = source
        .create(
            &actor,
            "demo",
            "Note",
            json!({"title":"Nội dung có dấu"}),
            None,
        )
        .await
        .unwrap();
    let attachment = source
        .upload_attachment(
            &actor,
            "demo",
            "Note",
            document.id,
            "dinh-kem.txt",
            Some("text/plain"),
            "Tài liệu đầy đủ".as_bytes().to_vec(),
        )
        .await
        .unwrap();
    let created = source
        .create_backup_archive(
            &actor,
            ArchiveCreateInput {
                label: Some("Complete".into()),
                import_manifest: None,
            },
        )
        .await
        .unwrap();
    assert_eq!(source.run_backup_archives(tenant, 1).await.unwrap(), 1);
    let ready = source
        .read_backup_archive(&actor, created.id)
        .await
        .unwrap();
    assert_eq!(ready.status, "ready");
    assert!(source
        .read_backup_archive(&admin(Uuid::new_v4()), created.id)
        .await
        .is_err());
    let viewer = Principal::from_verified(tenant, "viewer".into(), [Role::Viewer]).unwrap();
    assert!(source
        .backup_archive_chunk(&viewer, created.id, 0)
        .await
        .is_err());
    let destination = service(Arc::new(MemoryDocumentStore::new()));
    let imported = destination
        .create_backup_archive(
            &actor,
            ArchiveCreateInput {
                label: None,
                import_manifest: ready.manifest.clone(),
            },
        )
        .await
        .unwrap();
    for index in 0..ready.chunks {
        let chunk = source
            .backup_archive_chunk(&actor, created.id, index)
            .await
            .unwrap();
        if index == 0 {
            let mut corrupt = chunk.clone();
            corrupt.info.sha256 = "0".repeat(64);
            assert!(destination
                .upload_backup_archive_chunk(&actor, imported.id, corrupt)
                .await
                .is_err());
        }
        destination
            .upload_backup_archive_chunk(&actor, imported.id, chunk.clone())
            .await
            .unwrap();
        destination
            .upload_backup_archive_chunk(&actor, imported.id, chunk)
            .await
            .unwrap();
    }
    destination
        .backup_archive_action(&actor, imported.id, "finalize")
        .await
        .unwrap();
    destination.run_backup_archives(tenant, 1).await.unwrap();
    assert_eq!(
        destination
            .read_backup_archive(&actor, imported.id)
            .await
            .unwrap()
            .status,
        "ready"
    );
    destination
        .backup_archive_action(&actor, imported.id, "restore")
        .await
        .unwrap();
    destination.run_backup_archives(tenant, 1).await.unwrap();
    assert_eq!(
        destination
            .read_backup_archive(&actor, imported.id)
            .await
            .unwrap()
            .status,
        "restored"
    );
    let restored = destination
        .read(&actor, "demo", "Note", document.id)
        .await
        .unwrap();
    assert_eq!(restored.data["title"], "Nội dung có dấu");
    let files = destination
        .list_attachments(&actor, "demo", "Note", document.id)
        .await
        .unwrap();
    assert_eq!(files[0].sha256_hex, attachment.sha256_hex);
    destination
        .backup_archive_action(&actor, imported.id, "restore")
        .await
        .unwrap();
    destination.run_backup_archives(tenant, 1).await.unwrap();
    assert_eq!(
        destination
            .read_backup_archive(&actor, imported.id)
            .await
            .unwrap()
            .status,
        "restored"
    );
}

#[tokio::test]
async fn failed_archive_restore_compensates_only_new_orphans_and_resumes() {
    let tenant = Uuid::new_v4();
    let actor = admin(tenant);
    let store = Arc::new(MemoryDocumentStore::new());
    let blobs = Arc::new(ovf_engine::MemoryBlobStore::new());
    let svc = service(store.clone()).with_blobs(blobs.clone());
    let doc = svc
        .create(
            &actor,
            "demo",
            "Note",
            json!({ "title": "Recovery fixture" }),
            None,
        )
        .await
        .unwrap();
    let mut entries = Vec::new();
    for filename in ["new.txt", "repair.txt", "preexisting.txt"] {
        entries.push(
            svc.upload_attachment(
                &actor,
                "demo",
                "Note",
                doc.id,
                filename,
                Some("text/plain"),
                filename.as_bytes().to_vec(),
            )
            .await
            .unwrap(),
        );
    }
    let [new, repair, preexisting]: [_; 3] = entries.try_into().unwrap();
    let mut rule = UpsertPermissionInput {
        app: "demo".into(),
        doctype: "Note".into(),
        role: "viewer".into(),
        allow_read: true,
        allow_create: false,
        allow_update: false,
        allow_submit: false,
        allow_cancel: false,
        hidden_fields: Vec::new(),
        readonly_fields: Vec::new(),
        owner_only: false,
        operation_permissions: None,
    };
    let permission = svc.upsert_permission(&actor, rule.clone()).await.unwrap();
    let archive = svc
        .create_backup_archive(
            &actor,
            ArchiveCreateInput {
                label: None,
                import_manifest: None,
            },
        )
        .await
        .unwrap();
    svc.run_backup_archives(tenant, 1).await.unwrap();
    assert_eq!(
        store.archive_read(tenant, archive.id).await.unwrap().status,
        "ready"
    );

    // The blob phase will add one missing orphan and repair an existing reference.
    store.delete_attachment(tenant, new.id).await.unwrap();
    blobs.delete(tenant, &new.storage_key).await.unwrap();
    blobs.delete(tenant, &repair.storage_key).await.unwrap();
    store
        .delete_attachment(tenant, preexisting.id)
        .await
        .unwrap();
    rule.allow_read = false;
    let edited = svc.upsert_permission(&actor, rule).await.unwrap();
    assert_eq!(edited.id, permission.id);

    svc.backup_archive_action(&actor, archive.id, "restore")
        .await
        .unwrap();
    svc.run_backup_archives(tenant, 1).await.unwrap();
    let failed = store.archive_read(tenant, archive.id).await.unwrap();
    assert_eq!(failed.status, "failed");
    assert!(failed
        .error
        .as_deref()
        .unwrap()
        .contains("doctype_permission"));
    assert!(matches!(
        blobs.get(tenant, &new.storage_key).await,
        Err(ovf_engine::EngineError::NotFound)
    ));
    assert_eq!(
        blobs.get(tenant, &repair.storage_key).await.unwrap(),
        b"repair.txt"
    );
    assert_eq!(
        blobs.get(tenant, &preexisting.storage_key).await.unwrap(),
        b"preexisting.txt"
    );

    svc.delete_permission(&actor, edited.id).await.unwrap();
    svc.backup_archive_action(&actor, archive.id, "resume")
        .await
        .unwrap();
    svc.run_backup_archives(tenant, 1).await.unwrap();
    let restored = store.archive_read(tenant, archive.id).await.unwrap();
    assert_eq!(restored.status, "restored", "{:?}", restored.error);
    assert_eq!(
        svc.download_attachment(&actor, new.id).await.unwrap().1,
        b"new.txt"
    );
    assert_eq!(
        svc.download_attachment(&actor, repair.id).await.unwrap().1,
        b"repair.txt"
    );
    assert_eq!(
        svc.download_attachment(&actor, preexisting.id)
            .await
            .unwrap()
            .1,
        b"preexisting.txt"
    );
    assert_eq!(
        svc.reconcile_orphan_blobs(&actor)
            .await
            .unwrap()
            .deleted_orphans,
        0
    );
}

#[tokio::test]
async fn archive_cancellation_resume_missing_parts_and_revoked_requester() {
    let tenant = Uuid::new_v4();
    let actor = admin(tenant);
    let store = Arc::new(MemoryDocumentStore::new());
    let svc = service(store.clone());
    store.upsert_tenant_user(tenant,serde_json::from_value(json!({"user_id":actor.user_id(),"display_name":"Admin","roles":["admin"],"status":"active","user_type":"system"})).unwrap(),"fixture").await.unwrap();
    let archive = svc
        .create_backup_archive(
            &actor,
            ArchiveCreateInput {
                label: None,
                import_manifest: None,
            },
        )
        .await
        .unwrap();
    svc.backup_archive_action(&actor, archive.id, "cancel")
        .await
        .unwrap();
    assert_eq!(svc.run_backup_archives(tenant, 1).await.unwrap(), 0);
    svc.backup_archive_action(&actor, archive.id, "resume")
        .await
        .unwrap();
    store.upsert_tenant_user(tenant,serde_json::from_value(json!({"user_id":actor.user_id(),"display_name":"Revoked","roles":["viewer"],"status":"active","user_type":"system"})).unwrap(),"fixture").await.unwrap();
    svc.run_backup_archives(tenant, 1).await.unwrap();
    assert_eq!(
        store.archive_read(tenant, archive.id).await.unwrap().status,
        "failed"
    );
    assert!(svc.read_backup_archive(&actor, archive.id).await.is_err());
    let other = service(Arc::new(MemoryDocumentStore::new()));
    let created = other
        .create_backup_archive(
            &actor,
            ArchiveCreateInput {
                label: None,
                import_manifest: None,
            },
        )
        .await
        .unwrap();
    other.run_backup_archives(tenant, 1).await.unwrap();
    let ready = other.read_backup_archive(&actor, created.id).await.unwrap();
    let imported = other
        .create_backup_archive(
            &actor,
            ArchiveCreateInput {
                label: None,
                import_manifest: ready.manifest,
            },
        )
        .await
        .unwrap();
    other
        .backup_archive_action(&actor, imported.id, "finalize")
        .await
        .unwrap();
    other.run_backup_archives(tenant, 1).await.unwrap();
    assert_eq!(
        other
            .read_backup_archive(&actor, imported.id)
            .await
            .unwrap()
            .status,
        "failed"
    );
}

#[tokio::test]
#[ignore = "requires disposable NOBYPASSRLS PostgreSQL; verifies above the former row and byte caps"]
async fn postgres_archive_over_50000_rows_and_64_mib_restores_atomically() {
    let url = std::env::var("DATABASE_URL").expect("DATABASE_URL");
    let store = Arc::new(PgDocumentStore::connect(&url).await.unwrap());
    store.migrate().await.unwrap();
    let svc = service(store.clone());
    let tenant = Uuid::new_v4();
    let actor = admin(tenant);
    let pool = sqlx::PgPool::connect(&url).await.unwrap();
    let mut tx = pool.begin().await.unwrap();
    sqlx::query("SELECT set_config('app.tenant_id',$1,true)")
        .bind(tenant.to_string())
        .execute(&mut *tx)
        .await
        .unwrap();
    sqlx::query("INSERT INTO ovf.document(tenant_id,id,app,doctype,doctype_version,data,created_by,updated_by) SELECT $1,md5($1::text||':'||i::text)::uuid,'demo','Note',1,jsonb_build_object('title','large '||i::text,'body',repeat('x',1400)),'archive-admin','archive-admin' FROM generate_series(1,50001) i")
        .bind(tenant).execute(&mut *tx).await.unwrap();
    tx.commit().await.unwrap();
    let archive = svc
        .create_backup_archive(
            &actor,
            ArchiveCreateInput {
                label: Some("Large verified capture".into()),
                import_manifest: None,
            },
        )
        .await
        .unwrap();
    svc.run_backup_archives(tenant, 1).await.unwrap();
    let ready = svc.read_backup_archive(&actor, archive.id).await.unwrap();
    assert_eq!(ready.status, "ready", "{:?}", ready.error);
    assert!(ready.rows > 50_000);
    assert!(ready.bytes > 64 * 1024 * 1024);
    assert!(ready.chunks > 100);
    let mut tx = pool.begin().await.unwrap();
    sqlx::query("SELECT set_config('app.tenant_id',$1,true)")
        .bind(tenant.to_string())
        .execute(&mut *tx)
        .await
        .unwrap();
    sqlx::query("DELETE FROM ovf.document WHERE tenant_id=$1 AND id=md5($1::text||':50001')::uuid")
        .bind(tenant)
        .execute(&mut *tx)
        .await
        .unwrap();
    tx.commit().await.unwrap();
    svc.backup_archive_action(&actor, archive.id, "restore")
        .await
        .unwrap();
    svc.run_backup_archives(tenant, 1).await.unwrap();
    let restored = svc.read_backup_archive(&actor, archive.id).await.unwrap();
    assert_eq!(restored.status, "restored", "{:?}", restored.error);
    let mut tx = pool.begin().await.unwrap();
    sqlx::query("SELECT set_config('app.tenant_id',$1,true)")
        .bind(tenant.to_string())
        .execute(&mut *tx)
        .await
        .unwrap();
    let count: i64 = sqlx::query_scalar("SELECT count(*) FROM ovf.document WHERE tenant_id=$1")
        .bind(tenant)
        .fetch_one(&mut *tx)
        .await
        .unwrap();
    assert_eq!(count, 50001);
    sqlx::query("UPDATE ovf.document SET data=jsonb_build_object('title','changed') WHERE tenant_id=$1 AND id=md5($1::text||':50001')::uuid").bind(tenant).execute(&mut *tx).await.unwrap();
    tx.commit().await.unwrap();
    svc.backup_archive_action(&actor, archive.id, "restore")
        .await
        .unwrap();
    svc.run_backup_archives(tenant, 1).await.unwrap();
    assert_eq!(
        svc.read_backup_archive(&actor, archive.id)
            .await
            .unwrap()
            .status,
        "failed"
    );
    assert!(store
        .archive_read(Uuid::new_v4(), archive.id)
        .await
        .is_err());
    pool.close().await;
}

#[derive(Default)]
struct PausedLookupBlobStore {
    inner: ovf_engine::blob::MemoryBlobStore,
    pause_next_get: std::sync::atomic::AtomicBool,
    lookup_started: tokio::sync::Notify,
    continue_lookup: tokio::sync::Notify,
    writes: std::sync::atomic::AtomicUsize,
}
#[async_trait::async_trait]
impl ovf_engine::blob::BlobStore for PausedLookupBlobStore {
    async fn put(&self, tenant: Uuid, key: &str, data: Vec<u8>) -> ovf_engine::Result<()> {
        self.writes
            .fetch_add(1, std::sync::atomic::Ordering::SeqCst);
        self.inner.put(tenant, key, data).await
    }
    async fn get(&self, tenant: Uuid, key: &str) -> ovf_engine::Result<Vec<u8>> {
        if self
            .pause_next_get
            .swap(false, std::sync::atomic::Ordering::SeqCst)
        {
            self.lookup_started.notify_one();
            self.continue_lookup.notified().await;
        }
        self.inner.get(tenant, key).await
    }
    async fn delete(&self, tenant: Uuid, key: &str) -> ovf_engine::Result<()> {
        self.inner.delete(tenant, key).await
    }
    async fn list_keys(&self, tenant: Uuid) -> ovf_engine::Result<Vec<String>> {
        self.inner.list_keys(tenant).await
    }
}

#[tokio::test]
async fn attachment_restore_rechecks_cancel_lease_and_admin_after_blocked_lookup() {
    use std::sync::atomic::Ordering;
    use std::time::Duration;
    for change in ["cancel", "replace_lease", "revoke_admin"] {
        let tenant = Uuid::new_v4();
        let actor = admin(tenant);
        let source = service(Arc::new(MemoryDocumentStore::new()));
        let doc = source
            .create(
                &actor,
                "demo",
                "Note",
                json!({"title":"Restore guard"}),
                None,
            )
            .await
            .unwrap();
        for index in 0..3 {
            source
                .upload_attachment(
                    &actor,
                    "demo",
                    "Note",
                    doc.id,
                    &format!("guard-{index}.txt"),
                    Some("text/plain"),
                    vec![b'a' + index; 32],
                )
                .await
                .unwrap();
        }
        let archive = source
            .create_backup_archive(
                &actor,
                ArchiveCreateInput {
                    label: None,
                    import_manifest: None,
                },
            )
            .await
            .unwrap();
        source.run_backup_archives(tenant, 1).await.unwrap();
        let ready = source
            .read_backup_archive(&actor, archive.id)
            .await
            .unwrap();
        assert_eq!(ready.status, "ready");

        let store = Arc::new(MemoryDocumentStore::new());
        store
            .upsert_tenant_user(
                tenant,
                serde_json::from_value(json!({
                    "user_id":actor.user_id(),"display_name":"Admin","roles":["admin"],
                    "status":"active","user_type":"system"
                }))
                .unwrap(),
                "fixture",
            )
            .await
            .unwrap();
        let blobs = Arc::new(PausedLookupBlobStore::default());
        let destination = Arc::new(service(store.clone()).with_blobs(blobs.clone()));
        let imported = destination
            .create_backup_archive(
                &actor,
                ArchiveCreateInput {
                    label: None,
                    import_manifest: ready.manifest,
                },
            )
            .await
            .unwrap();
        for index in 0..ready.chunks {
            let chunk = source
                .backup_archive_chunk(&actor, archive.id, index)
                .await
                .unwrap();
            destination
                .upload_backup_archive_chunk(&actor, imported.id, chunk)
                .await
                .unwrap();
        }
        destination
            .backup_archive_action(&actor, imported.id, "finalize")
            .await
            .unwrap();
        destination.run_backup_archives(tenant, 1).await.unwrap();
        destination
            .backup_archive_action(&actor, imported.id, "restore")
            .await
            .unwrap();
        blobs.pause_next_get.store(true, Ordering::SeqCst);
        let worker = {
            let destination = destination.clone();
            tokio::spawn(async move { destination.run_backup_archives(tenant, 1).await })
        };
        tokio::time::timeout(Duration::from_secs(10), blobs.lookup_started.notified())
            .await
            .expect("restore reached the blocked blob lookup");
        match change {
            "cancel" => {
                destination
                    .backup_archive_action(&actor, imported.id, "cancel")
                    .await
                    .unwrap();
                assert!(matches!(
                    destination.delete_backup_archive(&actor, imported.id).await,
                    Err(ovf_engine::EngineError::Conflict(_))
                ));
            }
            "replace_lease" => {
                let mut record = store.archive_read(tenant, imported.id).await.unwrap();
                let revision = record.revision;
                record.lease_token = Some(Uuid::new_v4());
                store.archive_save(record, revision).await.unwrap();
            }
            "revoke_admin" => {
                store
                    .upsert_tenant_user(
                        tenant,
                        serde_json::from_value(json!({
                            "user_id":actor.user_id(),"display_name":"Revoked","roles":["viewer"],
                            "status":"active","user_type":"system"
                        }))
                        .unwrap(),
                        "fixture",
                    )
                    .await
                    .unwrap();
            }
            _ => unreachable!(),
        }
        blobs.continue_lookup.notify_one();
        assert_eq!(
            tokio::time::timeout(Duration::from_secs(10), worker)
                .await
                .expect("worker stops after access change")
                .unwrap()
                .unwrap(),
            1
        );
        assert_eq!(
            blobs.writes.load(Ordering::SeqCst),
            0,
            "{change}: no write after blocked lookup"
        );
        assert!(blobs.list_keys(tenant).await.unwrap().is_empty());
        assert!(matches!(
            store.read(tenant, "demo", "Note", doc.id).await,
            Err(ovf_engine::EngineError::NotFound)
        ));
        let record = store.archive_read(tenant, imported.id).await.unwrap();
        assert_eq!(
            record.status,
            match change {
                "cancel" => "cancelled",
                "replace_lease" => "running",
                _ => "failed",
            },
            "{change}"
        );
    }
}

async fn ready_archive(
    svc: &DocumentService,
    actor: &Principal,
) -> (BackupArchive, Vec<ArchiveChunkUpload>) {
    let input = ArchiveCreateInput {
        label: None,
        import_manifest: None,
    };
    let created = svc.create_backup_archive(actor, input).await.unwrap();
    svc.run_backup_archives(actor.tenant_id(), 1).await.unwrap();
    let ready = svc.read_backup_archive(actor, created.id).await.unwrap();
    assert_eq!(ready.status, "ready", "{:?}", ready.error);
    let mut chunks = Vec::new();
    for index in 0..ready.chunks {
        chunks.push(svc.backup_archive_chunk(actor, ready.id, index).await.unwrap());
    }
    (ready, chunks)
}

fn with_data(chunk: &ArchiveChunkUpload, data: &[u8], rows: u64) -> ArchiveChunkUpload {
    let mut changed = chunk.clone();
    changed.info.rows = rows;
    changed.info.bytes = data.len() as u64;
    changed.info.sha256 = ovf_engine::blob::sha256_hex(data);
    changed.data_base64 = STANDARD.encode(data);
    changed
}

// Upload every chunk, verify, and restore if verification passed. Returns the final status.
async fn import_and_restore(
    svc: &DocumentService,
    actor: &Principal,
    manifest: ovf_engine::archives::ArchiveManifest,
    chunks: &[ArchiveChunkUpload],
) -> String {
    let input = ArchiveCreateInput {
        label: None,
        import_manifest: Some(manifest),
    };
    let id = svc.create_backup_archive(actor, input).await.unwrap().id;
    for chunk in chunks {
        svc.upload_backup_archive_chunk(actor, id, chunk.clone())
            .await
            .unwrap();
    }
    svc.backup_archive_action(actor, id, "finalize").await.unwrap();
    svc.run_backup_archives(actor.tenant_id(), 1).await.unwrap();
    if svc.read_backup_archive(actor, id).await.unwrap().status == "ready" {
        svc.backup_archive_action(actor, id, "restore").await.unwrap();
        svc.run_backup_archives(actor.tenant_id(), 1).await.unwrap();
    }
    svc.read_backup_archive(actor, id).await.unwrap().status
}

// FR-001 FR-002: rejected uploads keep stored chunks; duplicate archive keys never write rows.
async fn verify_upload_rejections(store: Arc<dyn DocumentStore>) {
    let svc = service(store);
    let tenant = Uuid::new_v4();
    let actor = admin(tenant);
    let other = admin(Uuid::new_v4());
    for owner in [&actor, &other] {
        svc.create(owner, "demo", "Note", json!({"title":"Lưu trữ"}), None)
            .await
            .unwrap();
    }
    let (ready, chunks) = ready_archive(&svc, &actor).await;
    let (_, foreign_chunks) = ready_archive(&svc, &other).await;
    let manifest = ready.manifest.clone().unwrap();
    let input = ArchiveCreateInput {
        label: None,
        import_manifest: Some(manifest.clone()),
    };
    let imported = svc.create_backup_archive(&actor, input).await.unwrap().id;
    svc.upload_backup_archive_chunk(&actor, imported, chunks[0].clone())
        .await
        .unwrap();
    let mut changed = STANDARD.decode(&chunks[0].data_base64).unwrap();
    changed.push(b'\n');
    let changed = with_data(&chunks[0], &changed, chunks[0].info.rows);
    assert!(matches!(
        svc.upload_backup_archive_chunk(&actor, imported, changed).await,
        Err(EngineError::Conflict(_))
    ));
    let mut foreign = foreign_chunks
        .iter()
        .find(|c| c.info.kind == "table" && c.info.rows > 0)
        .unwrap()
        .clone();
    foreign.info.index = 1;
    assert!(matches!(
        svc.upload_backup_archive_chunk(&actor, imported, foreign).await,
        Err(EngineError::BadRequest(_))
    ));
    let mut extra = chunks[chunks.len() - 1].clone();
    extra.info.index = ready.chunks;
    assert!(matches!(
        svc.upload_backup_archive_chunk(&actor, imported, extra).await,
        Err(EngineError::BadRequest(_))
    ));
    // The stored first chunk survived the rejected retry, so the chain still verifies.
    for chunk in &chunks {
        svc.upload_backup_archive_chunk(&actor, imported, chunk.clone())
            .await
            .unwrap();
    }
    svc.backup_archive_action(&actor, imported, "finalize")
        .await
        .unwrap();
    svc.run_backup_archives(tenant, 1).await.unwrap();
    let verified = svc.read_backup_archive(&actor, imported).await.unwrap();
    assert_eq!(verified.status, "ready", "{:?}", verified.error);

    // A consistent manifest over a chunk that repeats a new primary key still cannot restore.
    let ghost = Uuid::new_v4();
    let mut tampered = chunks.clone();
    let target = tampered
        .iter_mut()
        .find(|c| c.info.name == "document" && c.info.rows > 0)
        .unwrap();
    let data = STANDARD.decode(&target.data_base64).unwrap();
    let mut lines: Vec<Vec<u8>> = data
        .split(|b| *b == b'\n')
        .filter(|line| !line.is_empty())
        .map(<[u8]>::to_vec)
        .collect();
    let mut row: Value = serde_json::from_slice(&lines[0]).unwrap();
    row["id"] = json!(ghost);
    let duplicate = serde_json::to_vec(&row).unwrap();
    lines.extend([duplicate.clone(), duplicate]);
    *target = with_data(target, &lines.join(&b'\n'), target.info.rows + 2);
    let mut manifest = manifest;
    *manifest.tables.get_mut("document").unwrap() += 2;
    manifest.byte_count = tampered.iter().map(|c| c.info.bytes).sum();
    manifest.chain_sha256 = tampered
        .iter()
        .try_fold(empty_chain(), |chain, c| next_chain(&chain, &c.info))
        .unwrap();
    assert_eq!(
        import_and_restore(&svc, &actor, manifest, &tampered).await,
        "failed"
    );
    assert!(matches!(
        svc.read(&actor, "demo", "Note", ghost).await,
        Err(EngineError::NotFound)
    ));
    let notes = svc
        .query_documents(&actor, "demo", "Note", DocumentQuery::default())
        .await
        .unwrap();
    assert_eq!(notes.total, 1);
}

#[tokio::test]
async fn memory_archive_upload_rejects_changed_foreign_extra_and_duplicate_content() {
    verify_upload_rejections(Arc::new(MemoryDocumentStore::new())).await;
}

#[tokio::test]
#[ignore = "requires disposable NOBYPASSRLS PostgreSQL"]
async fn postgres_archive_upload_rejects_changed_foreign_extra_and_duplicate_content() {
    let url = std::env::var("DATABASE_URL").expect("DATABASE_URL");
    let store = PgDocumentStore::connect(&url).await.unwrap();
    store.migrate().await.unwrap();
    verify_upload_rejections(Arc::new(store)).await;
}
