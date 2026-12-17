use ovf_engine::{
    drive::{Action, Change, DriveStore},
    store::objects::{Manifest, ObjectDrive, MAX_FILE, PART},
    EngineError, MemoryBlobStore, PgDocumentStore, Principal, Role,
};
use std::sync::Arc;
use uuid::Uuid;

#[tokio::test]
#[ignore = "requires PostgreSQL with forced RLS"]
async fn postgres_drive_blocks() {
    let db = Arc::new(
        PgDocumentStore::connect(&std::env::var("DATABASE_URL").unwrap())
            .await
            .unwrap(),
    );
    db.migrate().await.unwrap();
    let storage = Arc::new(MemoryBlobStore::new());
    let d = ObjectDrive::new(db.clone(), storage.clone());
    let t = Uuid::new_v4();
    let user =
        |tid, name: &str| Principal::from_verified(tid, name.to_string(), [Role::Viewer]).unwrap();
    let me = user(t, "owner");
    let other = user(t, "reader");
    let alien = user(Uuid::new_v4(), "owner");
    let data = vec![123; PART + 200];
    let m = Manifest::from_bytes(
        "Sample.dat".into(),
        None,
        "application/octet-stream".into(),
        &data,
    );
    let id = Uuid::new_v4();
    let mut huge = m.clone();
    huge.size = MAX_FILE + 1;
    assert!(d.start(&me, id, huge).await.is_err());
    assert_eq!(d.start(&me, id, m.clone()).await.unwrap().next, 0);
    assert_eq!(d.usage(&me).await.unwrap().reserved, data.len() as i64);
    assert!(d.put(&other, id, 0, data[..PART].to_vec()).await.is_err());
    assert!(d.put(&me, id, 1, data[PART..].to_vec()).await.is_err());
    assert!(d.put(&me, id, 0, vec![0; PART]).await.is_err());
    for _ in 0..2 {
        assert_eq!(
            d.put(&me, id, 0, data[..PART].to_vec()).await.unwrap().next,
            1
        );
    }
    assert!(d.finish(&me, id).await.is_err());
    assert!(db.drive_list(&me).await.unwrap().is_empty());
    let d = ObjectDrive::new(db.clone(), storage);
    assert_eq!(d.start(&me, id, m.clone()).await.unwrap().next, 1);
    d.put(&me, id, 1, data[PART..].to_vec()).await.unwrap();
    d.finish(&me, id).await.unwrap();
    d.finish(&me, id).await.unwrap();
    assert_eq!(d.usage(&me).await.unwrap().used, data.len() as i64);
    assert_eq!(d.usage(&me).await.unwrap().reserved, 0);
    let file = d.download(&me, id).await.unwrap().unwrap();
    assert_eq!(file.read(1).await.unwrap(), data[PART..]);
    assert!(d.download(&other, id).await.unwrap().is_none());
    let edit = |revision, change| Change {
        id,
        revision,
        operation: Uuid::new_v4(),
        change,
    };
    db.drive_write(
        &me,
        &edit(
            1,
            Action::Share {
                readers: vec!["reader".into()],
                organization: false,
            },
        ),
        None,
    )
    .await
    .unwrap();
    assert!(d.download(&other, id).await.unwrap().is_some());
    assert!(d.download(&alien, id).await.unwrap().is_none());
    db.drive_write(&me, &edit(2, Action::Trash), None)
        .await
        .unwrap();
    // Trash removes the grant, so neither object lookup nor the legacy
    // fallback can provide a body. The owner also loses download access.
    assert!(d.download(&other, id).await.unwrap().is_none());
    assert!(db.drive_read(&other, id).await.is_err());
    assert!(d.download(&me, id).await.is_err());
    db.drive_write(&me, &edit(3, Action::Purge), None)
        .await
        .unwrap();
    d.sweep(t).await.unwrap();
    assert!(file.read(0).await.is_err());
    assert!(d.start(&me, id, m.clone()).await.is_err());
    let old = Change::upload(Uuid::new_v4(), "Original".into(), None, None, &data).unwrap();
    db.drive_write(&me, &old, Some(data.clone())).await.unwrap();
    assert!(d.migrate_one(t).await.unwrap());
    assert!(!d.migrate_one(t).await.unwrap());
    let migrated = d.download(&me, old.id).await.unwrap().unwrap();
    assert_eq!(migrated.read(0).await.unwrap(), data[..PART]);
    assert_eq!(migrated.read(1).await.unwrap(), data[PART..]);
    let big = Manifest {
        size: MAX_FILE,
        hashes: vec!["0".repeat(64); 256],
        ..m
    };
    let reservation = Uuid::new_v4();
    d.start(&me, reservation, big.clone()).await.unwrap();
    assert!(d.start(&me, Uuid::new_v4(), big).await.is_err());
    d.cancel(&me, reservation).await.unwrap();
    assert_eq!(d.usage(&me).await.unwrap().reserved, 0);
}

fn over_quota<T>(result: ovf_engine::Result<T>) -> bool {
    matches!(result, Err(EngineError::Conflict(m)) if m == "drive quota exceeded")
}

#[tokio::test]
#[ignore = "requires PostgreSQL with forced RLS"]
async fn postgres_drive_quota_rejects_without_partial_uploads() {
    let db = Arc::new(
        PgDocumentStore::connect(&std::env::var("DATABASE_URL").unwrap())
            .await
            .unwrap(),
    );
    db.migrate().await.unwrap();
    let d = ObjectDrive::new(db.clone(), Arc::new(MemoryBlobStore::new()));
    let t = Uuid::new_v4();
    let user = |name: &str| Principal::from_verified(t, name.to_string(), [Role::Viewer]).unwrap();
    let small = Manifest::from_bytes(
        "Small.dat".into(),
        None,
        "application/octet-stream".into(),
        b"x",
    );
    // Declared sizes reserve quota before any byte is uploaded.
    let big = Manifest {
        size: MAX_FILE,
        hashes: vec!["0".repeat(64); 256],
        ..small.clone()
    };
    let owners: Vec<_> = (0..4).map(|i| user(&format!("owner{i}"))).collect();
    let me = &owners[0];
    let mut mine = vec![];
    for _ in 0..2 {
        let id = Uuid::new_v4();
        d.start(me, id, big.clone()).await.unwrap();
        mine.push(id);
    }
    let rejected = Uuid::new_v4();
    assert!(over_quota(d.start(me, rejected, small.clone()).await));
    // A full account leaves the other accounts' quota untouched until the organization is full.
    for owner in &owners[1..] {
        for _ in 0..2 {
            d.start(owner, Uuid::new_v4(), big.clone()).await.unwrap();
        }
    }
    let newcomer = user("newcomer");
    assert!(over_quota(d.start(&newcomer, rejected, small.clone()).await));
    for actor in [me, &newcomer] {
        assert!(matches!(
            d.put(actor, rejected, 0, b"x".to_vec()).await,
            Err(EngineError::NotFound)
        ));
        assert!(db.drive_list(actor).await.unwrap().is_empty());
    }
    assert_eq!(d.usage(me).await.unwrap().reserved, 2 * MAX_FILE as i64);
    let usage = d.usage(&newcomer).await.unwrap();
    assert_eq!((usage.reserved, usage.used), (0, 0));
    assert_eq!(usage.organization_reserved, 8 * MAX_FILE as i64);
    // Folders hold no bytes and remain available at the limit.
    let folder = Uuid::new_v4();
    db.drive_write(
        &newcomer,
        &Change {
            id: folder,
            operation: folder,
            revision: 0,
            change: Action::Folder {
                name: "Docs".into(),
                parent: None,
            },
        },
        None,
    )
    .await
    .unwrap();
    d.cancel(me, mine[0]).await.unwrap();
    d.start(&newcomer, Uuid::new_v4(), small).await.unwrap();
    for owner in &owners[1..] {
        assert_eq!(d.usage(owner).await.unwrap().reserved, 2 * MAX_FILE as i64);
    }
}
