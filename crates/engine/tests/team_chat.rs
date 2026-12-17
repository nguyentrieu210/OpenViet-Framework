//! Live PostgreSQL team chat. Run with DATABASE_URL for a NOSUPERUSER NOBYPASSRLS role.
use ovf_core::AppRegistry;
use ovf_engine::{
    store::team_chat::{ChatAction, ChatQuery, TeamChat},
    CedarAuthorizer, DocumentService, DocumentStore, EngineError, PgDocumentStore, Principal,
    Role, UpsertTenantUserInput,
};
use std::sync::Arc;
use uuid::Uuid;

fn member(user: &str, status: &str, user_type: &str) -> UpsertTenantUserInput {
    UpsertTenantUserInput {
        user_id: user.into(),
        display_name: user.into(),
        email: None,
        roles: vec!["editor".into()],
        status: status.into(),
        user_type: user_type.into(),
    }
}
fn send(room: Uuid, operation: Uuid, text: &str) -> ChatAction {
    ChatAction::Send {
        room,
        operation,
        text: text.into(),
    }
}
fn create(id: Uuid, name: &str, members: &[&str]) -> ChatAction {
    ChatAction::Create {
        id,
        name: name.into(),
        members: members.iter().map(|m| m.to_string()).collect(),
    }
}
fn open(room: Uuid) -> ChatQuery {
    ChatQuery {
        room: Some(room),
        ..Default::default()
    }
}

#[tokio::test]
#[ignore = "requires live PostgreSQL DATABASE_URL with a NOBYPASSRLS role"]
async fn postgres_team_chat_is_member_scoped_plain_text_and_tenant_isolated() {
    let store = Arc::new(
        PgDocumentStore::connect(&std::env::var("DATABASE_URL").unwrap())
            .await
            .unwrap(),
    );
    store.migrate().await.unwrap();
    let service = DocumentService::new(
        Arc::new(AppRegistry::default()),
        Arc::new(CedarAuthorizer::new().unwrap()),
        store.clone(),
    );
    let chat = TeamChat(store.clone());
    let (tenant, other_tenant) = (Uuid::new_v4(), Uuid::new_v4());
    let user = |t, name: &str| Principal::from_verified(t, name.into(), [Role::Editor]).unwrap();
    let root = Principal::from_verified(tenant, "root".into(), [Role::Admin]).unwrap();
    for (name, status, kind) in [
        ("alice", "active", "system"),
        ("bob", "active", "system"),
        ("dave", "active", "system"),
        ("carol", "suspended", "system"),
        ("web", "active", "website"),
    ] {
        service
            .upsert_tenant_user(&root, member(name, status, kind))
            .await
            .unwrap();
    }
    let root_b = Principal::from_verified(other_tenant, "root".into(), [Role::Admin]).unwrap();
    service
        .upsert_tenant_user(&root_b, member("alice", "active", "system"))
        .await
        .unwrap();
    let (alice, bob, dave) = (user(tenant, "alice"), user(tenant, "bob"), user(tenant, "dave"));
    let shared = Uuid::nil();

    for outsider in [user(tenant, "carol"), user(tenant, "web"), user(tenant, "ghost")] {
        assert!(matches!(
            chat.read(&outsider, ChatQuery::default()).await,
            Err(EngineError::Denied)
        ));
        assert!(matches!(
            chat.write(&outsider, send(shared, Uuid::new_v4(), "xin chao")).await,
            Err(EngineError::Denied)
        ));
    }

    let operation = Uuid::new_v4();
    for _ in 0..2 {
        chat.write(&alice, send(shared, operation, "Hop luc 9 gio"))
            .await
            .unwrap();
    }
    assert!(matches!(
        chat.write(&alice, send(shared, operation, "Noi dung khac")).await,
        Err(EngineError::Conflict(_))
    ));
    let messages = chat.read(&bob, open(shared)).await.unwrap()["messages"].clone();
    assert_eq!(messages.as_array().unwrap().len(), 1);
    assert_eq!(messages[0]["text"], "Hop luc 9 gio");

    let group = Uuid::new_v4();
    let long_name = "n".repeat(65);
    for bad in [
        create(group, "Nhom\u{7}", &["bob"]),
        create(group, "Nhom\nhai", &["bob"]),
        create(group, &long_name, &["bob"]),
        create(group, "Nhom", &["bob\n"]),
        create(group, "Nhom", &["carol"]),
        create(group, "Nhom", &["web"]),
        create(group, "Nhom", &["ghost"]),
        create(group, "Nhom", &[]),
    ] {
        assert!(matches!(
            chat.write(&alice, bad).await,
            Err(EngineError::BadRequest(_))
        ));
    }
    for _ in 0..2 {
        chat.write(&alice, create(group, "Ke hoach quy", &["bob"]))
            .await
            .unwrap();
    }
    chat.write(&bob, send(group, Uuid::new_v4(), "Da nhan"))
        .await
        .unwrap();
    let long_text = "x".repeat(2001);
    for bad in ["\u{1b}[31m do", long_text.as_str(), "   "] {
        assert!(matches!(
            chat.write(&bob, send(group, Uuid::new_v4(), bad)).await,
            Err(EngineError::BadRequest(_))
        ));
    }
    assert_eq!(
        chat.read(&alice, open(group)).await.unwrap()["messages"][0]["text"],
        "Da nhan"
    );
    let outsider_view = chat.read(&dave, ChatQuery::default()).await.unwrap().to_string();
    assert!(!outsider_view.contains("Ke hoach quy") && !outsider_view.contains(&group.to_string()));
    assert!(matches!(
        chat.read(&dave, open(group)).await,
        Err(EngineError::NotFound)
    ));
    assert!(matches!(
        chat.write(&dave, send(group, Uuid::new_v4(), "chen vao")).await,
        Err(EngineError::NotFound)
    ));

    // Chat bodies never reach notifications or the tenant event bus.
    for reader in [&alice, &bob, &dave] {
        assert!(service
            .list_notifications(reader, false, None)
            .await
            .unwrap()
            .is_empty());
    }
    let outbox = serde_json::to_string(&store.list_outbox(tenant, 500).await.unwrap()).unwrap();
    assert!(!outbox.contains("Da nhan") && !outbox.contains("Hop luc"));

    // The same account name in another tenant sees neither the shared room nor the group.
    let alice_b = user(other_tenant, "alice");
    let view = chat.read(&alice_b, open(shared)).await.unwrap();
    assert!(view["messages"].as_array().unwrap().is_empty());
    assert!(!view.to_string().contains("Ke hoach quy"));
    assert!(matches!(
        chat.read(&alice_b, open(group)).await,
        Err(EngineError::NotFound)
    ));
    assert!(matches!(
        chat.write(&alice_b, send(group, Uuid::new_v4(), "x")).await,
        Err(EngineError::NotFound)
    ));
}
