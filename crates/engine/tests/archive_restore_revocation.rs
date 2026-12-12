use ovf_core::{AppManifest, AppRegistry};
use ovf_engine::{
    archives::{ArchiveCreateInput, ArchiveStore},
    BlobStore, CedarAuthorizer, DocumentService, DocumentStore, EngineError, MemoryBlobStore,
    PgDocumentStore, Principal, Role,
};
use serde_json::json;
use std::sync::Arc;
use uuid::Uuid;

#[tokio::test]
#[ignore = "requires DATABASE_URL with NOBYPASSRLS"]
async fn postgres_archive_restore_revocation_before_commit_rolls_back_all_rows() {
    let url = std::env::var("DATABASE_URL").expect("DATABASE_URL");
    let store = Arc::new(PgDocumentStore::connect(&url).await.unwrap());
    store.migrate().await.unwrap();
    let tenant = Uuid::new_v4();
    let actor = Principal::from_verified(tenant, "archive-admin".into(), [Role::Admin]).unwrap();
    let user = |roles| {
        serde_json::from_value(json!({"user_id":"archive-admin","display_name":"Archive admin","roles":roles,"status":"active","user_type":"system"})).unwrap()
    };
    store
        .upsert_tenant_user(tenant, user(vec!["admin"]), "fixture")
        .await
        .unwrap();
    let mut registry = AppRegistry::default();
    let app: AppManifest =
        serde_json::from_str(include_str!("../../../examples/demo-app/app.json")).unwrap();
    registry.register(app).unwrap();
    let blobs = Arc::new(MemoryBlobStore::new());
    let svc = Arc::new(
        DocumentService::new(
            Arc::new(registry),
            Arc::new(CedarAuthorizer::new().unwrap()),
            store.clone(),
        )
        .with_blobs(blobs.clone()),
    );
    let kept = Uuid::new_v4();
    let missing = Uuid::new_v4();
    let attachment = Uuid::new_v4();
    let bytes = b"archived attachment";
    let digest = ovf_engine::blob::sha256_hex(bytes);
    let key = format!("{attachment}_{digest}");
    let mut tx = store.pool().begin().await.unwrap();
    sqlx::query("SELECT set_config('app.tenant_id',$1,true)")
        .bind(tenant.to_string())
        .execute(&mut *tx)
        .await
        .unwrap();
    sqlx::query("INSERT INTO ovf.document(tenant_id,id,app,doctype,doctype_version,data,created_by,updated_by) VALUES($1,$2,'demo','Note',1,'{\"title\":\"kept\"}','archive-admin','archive-admin'),($1,$3,'demo','Note',1,'{\"title\":\"missing\"}','archive-admin','archive-admin')")
        .bind(tenant).bind(kept).bind(missing).execute(&mut *tx).await.unwrap();
    sqlx::query("INSERT INTO ovf.attachment(tenant_id,id,app,doctype,document_id,filename,content_type,size_bytes,sha256_hex,storage_key,created_by) VALUES($1,$2,'demo','Note',$3,'fixture.txt','text/plain',$4,$5,$6,'archive-admin')")
        .bind(tenant).bind(attachment).bind(missing).bind(bytes.len() as i64).bind(&digest).bind(&key)
        .execute(&mut *tx).await.unwrap();
    tx.commit().await.unwrap();
    blobs.put(tenant, &key, bytes.to_vec()).await.unwrap();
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
    let mut tx = store.pool().begin().await.unwrap();
    sqlx::query("SELECT set_config('app.tenant_id',$1,true)")
        .bind(tenant.to_string())
        .execute(&mut *tx)
        .await
        .unwrap();
    sqlx::query("DELETE FROM ovf.attachment WHERE tenant_id=$1 AND id=$2")
        .bind(tenant)
        .bind(attachment)
        .execute(&mut *tx)
        .await
        .unwrap();
    sqlx::query("DELETE FROM ovf.document WHERE tenant_id=$1 AND id=$2")
        .bind(tenant)
        .bind(missing)
        .execute(&mut *tx)
        .await
        .unwrap();
    tx.commit().await.unwrap();
    blobs.delete(tenant, &key).await.unwrap();
    svc.backup_archive_action(&actor, archive.id, "restore")
        .await
        .unwrap();

    // Hold the organization mutation fence so the restore is forced to wait
    // immediately before its final authorization read and commit.
    let mut blocker = store.pool().begin().await.unwrap();
    sqlx::query("SELECT set_config('app.tenant_id',$1,true)")
        .bind(tenant.to_string())
        .execute(&mut *blocker)
        .await
        .unwrap();
    sqlx::query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))")
        .bind(format!("ovf-organization:{tenant}"))
        .execute(&mut *blocker)
        .await
        .unwrap();
    let pid: i32 = sqlx::query_scalar("SELECT pg_backend_pid()")
        .fetch_one(&mut *blocker)
        .await
        .unwrap();
    let runner = {
        let svc = svc.clone();
        tokio::spawn(async move { svc.run_backup_archives(tenant, 1).await })
    };
    let mut waiting = false;
    for _ in 0..200 {
        waiting = sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM pg_stat_activity a WHERE $1 = ANY(pg_blocking_pids(a.pid)))").bind(pid).fetch_one(store.pool()).await.unwrap();
        if waiting {
            break;
        }
        tokio::time::sleep(std::time::Duration::from_millis(20)).await;
    }
    assert!(waiting, "restore did not reach its commit fence");
    assert_eq!(blobs.get(tenant, &key).await.unwrap(), bytes);
    sqlx::query("UPDATE ovf.tenant_user SET roles=ARRAY['viewer'] WHERE tenant_id=$1 AND user_id='archive-admin'").bind(tenant).execute(&mut *blocker).await.unwrap();
    blocker.commit().await.unwrap();
    tokio::time::timeout(std::time::Duration::from_secs(20), runner)
        .await
        .unwrap()
        .unwrap()
        .unwrap();
    let result = store.archive_read(tenant, archive.id).await.unwrap();
    assert_eq!(result.status, "failed", "{:?}", result.error);
    assert!(matches!(
        blobs.get(tenant, &key).await,
        Err(EngineError::NotFound)
    ));
    let mut tx = store.pool().begin().await.unwrap();
    sqlx::query("SELECT set_config('app.tenant_id',$1,true)")
        .bind(tenant.to_string())
        .execute(&mut *tx)
        .await
        .unwrap();
    let restored: bool = sqlx::query_scalar(
        "SELECT EXISTS(SELECT 1 FROM ovf.document WHERE tenant_id=$1 AND id=$2)",
    )
    .bind(tenant)
    .bind(missing)
    .fetch_one(&mut *tx)
    .await
    .unwrap();
    assert!(!restored, "revoked restore committed a missing document");
    tx.commit().await.unwrap();
}
