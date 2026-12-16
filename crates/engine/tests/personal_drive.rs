use ovf_engine::{
    drive::{Action, Change, DriveStore},
    MemoryDocumentStore, PgDocumentStore, Principal, Role,
};
use uuid::Uuid;

#[tokio::test]
async fn memory_drive() {
    verify(&MemoryDocumentStore::new()).await;
}

#[tokio::test]
#[ignore = "requires a live PostgreSQL role with forced RLS"]
async fn postgres_drive() {
    let url = std::env::var("DATABASE_URL").unwrap();
    let store = PgDocumentStore::connect(&url).await.unwrap();
    store.migrate().await.unwrap();
    verify(&store).await;
}

async fn verify(store: &dyn DriveStore) {
    let tenant = Uuid::new_v4();
    let actor =
        |t, name: &str| Principal::from_verified(t, name.to_string(), [Role::Viewer]).unwrap();
    let me = actor(tenant, "owner");
    let peer = actor(tenant, "member");
    let outsider = actor(Uuid::new_v4(), "owner");
    let id = Uuid::new_v4();
    let bytes = b"drive";
    let upload = Change::upload(id, "Báo cáo.pdf".into(), None, None, bytes).unwrap();
    assert!(Change::upload(id, "../no".into(), None, None, bytes).is_err());
    for _ in 0..2 {
        store
            .drive_write(&me, &upload, Some(bytes.to_vec()))
            .await
            .unwrap();
    }
    assert_eq!(store.drive_list(&me).await.unwrap().len(), 1);
    assert_eq!(store.drive_read(&me, id).await.unwrap().1, bytes);
    assert!(store.drive_list(&peer).await.unwrap().is_empty());
    assert!(store.drive_read(&peer, id).await.is_err());
    let edit = |revision, change| Change {
        id,
        operation: Uuid::new_v4(),
        revision,
        change,
    };
    let grant = edit(
        1,
        Action::Share {
            organization: true,
            readers: vec![],
        },
    );
    assert!(store.drive_write(&peer, &grant, None).await.is_err());
    store.drive_write(&me, &grant, None).await.unwrap();
    assert!(store.drive_read(&peer, id).await.is_ok());
    assert!(store.drive_read(&outsider, id).await.is_err());
    assert!(store.drive_list(&outsider).await.unwrap().is_empty());
    assert!(store
        .drive_write(&me, &edit(1, Action::Trash), None)
        .await
        .is_err());
    let folder = Uuid::new_v4();
    store
        .drive_write(
            &me,
            &Change {
                id: folder,
                operation: folder,
                revision: 0,
                change: Action::Folder {
                    name: "Hồ sơ".into(),
                    parent: None,
                },
            },
            None,
        )
        .await
        .unwrap();
    let cyclic = Change {
        id: folder,
        ..edit(
            1,
            Action::Move {
                parent: Some(folder),
            },
        )
    };
    assert!(store.drive_write(&me, &cyclic, None).await.is_err());
    store
        .drive_write(
            &me,
            &edit(
                2,
                Action::Move {
                    parent: Some(folder),
                },
            ),
            None,
        )
        .await
        .unwrap();
    assert!(store
        .drive_write(
            &me,
            &Change {
                id: folder,
                ..edit(1, Action::Trash)
            },
            None
        )
        .await
        .is_err());
    store
        .drive_write(&me, &edit(3, Action::Trash), None)
        .await
        .unwrap();
    assert!(store.drive_read(&peer, id).await.is_err());
    store
        .drive_write(&me, &edit(4, Action::Restore), None)
        .await
        .unwrap();
    assert!(store.drive_read(&peer, id).await.is_err());
    assert!(store.drive_read(&me, id).await.is_ok());
    store
        .drive_write(&me, &edit(5, Action::Trash), None)
        .await
        .unwrap();
    store
        .drive_write(&me, &edit(6, Action::Purge), None)
        .await
        .unwrap();
    assert!(store.drive_read(&me, id).await.is_err());
}
