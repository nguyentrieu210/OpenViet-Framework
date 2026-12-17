use ovf_core::{AppManifest, AppRegistry};
use ovf_engine::{
    experience::PrintRequest, website::SiteContentInput, CedarAuthorizer, DocumentService,
    DocumentStore, EngineError, MemoryDocumentStore, PgDocumentStore, Principal, Role,
    UpsertPermissionInput,
};
use serde_json::{json, Value};
use std::sync::Arc;
use uuid::Uuid;

fn service(store: Arc<dyn DocumentStore>) -> DocumentService {
    let mut registry = AppRegistry::default();
    registry.register(serde_json::from_value::<AppManifest>(json!({
        "id":"experience","label":"Experience","version":1,"doctypes":[{
            "name":"Task","label":"Công việc","version":1,"fields":[
                {"name":"code","label":"Mã","field_type":"text","unique":true,"required":true},
                {"name":"title","label":"Tiêu đề","field_type":"text","required":true},
                {"name":"start","label":"Bắt đầu","field_type":"date"},
                {"name":"end","label":"Kết thúc","field_type":"date"},
                {"name":"instant","label":"Thời điểm","field_type":"datetime"},
                {"name":"stage","label":"Tiến độ","field_type":"select","options":["Open","Done"]},
                {"name":"parent","label":"Cha","field_type":"link","target_doctype":"Task"},
                {"name":"private_note","label":"Bí mật","field_type":"text"}
            ]
        }]
    })).unwrap()).unwrap();
    DocumentService::new(
        Arc::new(registry),
        Arc::new(CedarAuthorizer::new().unwrap()),
        store,
    )
}
fn actor(tenant: Uuid, name: &str, role: Role) -> Principal {
    Principal::from_verified(tenant, name.into(), [role]).unwrap()
}
fn input(payload: Value, version: Option<i64>, publish: Option<bool>) -> SiteContentInput {
    SiteContentInput {
        payload,
        expected_version: version,
        publish,
    }
}
async fn verify_cms(store: Arc<dyn DocumentStore>) {
    let service = service(store);
    let tenant = Uuid::new_v4();
    let admin = actor(tenant, "admin", Role::Admin);
    let viewer = actor(tenant, "viewer", Role::Viewer);
    let theme = json!({"title":"Brand","brand_name":"Tiếng Việt","primary_color":"#136b69","background_color":"#ffffff","text_color":"#172b3a","font":"sans","max_width":"normal"});
    assert!(matches!(
        service
            .save_site_content(
                &viewer,
                "theme",
                "main",
                input(theme.clone(), None, Some(true))
            )
            .await,
        Err(EngineError::Denied)
    ));
    service
        .save_site_content(&admin, "theme", "main", input(theme.clone(), None, None))
        .await
        .unwrap();
    assert!(service.public_site_context(tenant).await.unwrap()["theme"].is_null());
    service
        .save_site_content(
            &admin,
            "theme",
            "main",
            input(theme.clone(), Some(1), Some(true)),
        )
        .await
        .unwrap();
    let mut draft = theme.clone();
    draft["brand_name"] = json!("Not yet public");
    service
        .save_site_content(&admin, "theme", "main", input(draft, Some(2), None))
        .await
        .unwrap();
    assert_eq!(
        service.public_site_context(tenant).await.unwrap()["theme"]["payload"]["brand_name"],
        "Tiếng Việt"
    );
    assert!(service.public_site_context(Uuid::new_v4()).await.unwrap()["theme"].is_null());
    let mut bad_theme = theme.clone();
    bad_theme["primary_color"] = json!("red; background:url(http://internal)");
    assert!(service
        .save_site_content(&admin, "theme", "bad", input(bad_theme, None, Some(true)))
        .await
        .is_err());
    assert!(service
        .save_site_content(
            &admin,
            "menu",
            "main",
            input(
                json!({"title":"Menu","items":[{"label":"Unsafe","url":"javascript:alert(1)"}]}),
                None,
                Some(true)
            )
        )
        .await
        .is_err());
    service.save_site_content(&admin,"menu","main",input(json!({"title":"Menu","items":[{"label":"Bài viết","url":format!("/blog/{tenant}"),"children":[{"label":"Sản phẩm","url":"https://example.com/products"}]}]}),None,Some(true))).await.unwrap();
    assert_eq!(
        service.public_site_context(tenant).await.unwrap()["menu"]["payload"]["items"][0]["label"],
        "Bài viết"
    );
    let blocks = json!([{"type":"hero","heading":"Xin chào","text":"<script>text only</script>","image_url":"","action_label":"","action_url":""},{"type":"section","columns":[[{"type":"paragraph","text":"Cột trái"}],[{"type":"quote","text":"Tiếng Việt","attribution":"Tác giả"}]],"tone":"muted","spacing":"normal"}]);
    service
        .save_site_content(
            &admin,
            "page",
            "visual",
            input(json!({"title":"Visual","blocks":blocks}), None, Some(true)),
        )
        .await
        .unwrap();
    assert_eq!(
        service
            .public_site_page(tenant, "visual")
            .await
            .unwrap()
            .payload["blocks"][0]["text"],
        "<script>text only</script>"
    );
    let post = json!({"title":"Thông báo mới","description":"Sản phẩm Việt","author":"OpenViet","published_at":"2026-01-01T00:00:00Z","tags":["sản phẩm"],"blocks":[{"type":"paragraph","text":"Nội dung"}]});
    service
        .save_site_content(&admin, "blog_post", "news", input(post.clone(), None, None))
        .await
        .unwrap();
    assert!(service.public_blog_post(tenant, "news").await.is_err());
    assert_eq!(
        service
            .public_blog_posts(tenant, None, None, 0, 12)
            .await
            .unwrap()["total"],
        0
    );
    service
        .save_site_content(
            &admin,
            "blog_post",
            "news",
            input(post.clone(), Some(1), Some(true)),
        )
        .await
        .unwrap();
    let listing = service
        .public_blog_posts(tenant, Some("sản phẩm"), Some("Việt"), 0, 12)
        .await
        .unwrap();
    assert_eq!(listing["total"], 1);
    assert!(listing["items"][0]["payload"].get("blocks").is_none());
    assert!(service
        .public_blog_posts(tenant, Some("other"), None, 0, 12)
        .await
        .unwrap()["items"]
        .as_array()
        .unwrap()
        .is_empty());
    assert_eq!(
        service
            .public_blog_posts(Uuid::new_v4(), None, None, 0, 12)
            .await
            .unwrap()["total"],
        0
    );
    let mut future = post.clone();
    future["published_at"] = json!("2099-01-01T00:00:00Z");
    service
        .save_site_content(
            &admin,
            "blog_post",
            "future",
            input(future, None, Some(true)),
        )
        .await
        .unwrap();
    assert!(service.public_blog_post(tenant, "future").await.is_err());
    assert_eq!(
        service
            .public_blog_posts(tenant, None, None, 0, 12)
            .await
            .unwrap()["total"],
        1
    );
    service
        .save_site_content(
            &admin,
            "blog_post",
            "news",
            input(post, Some(2), Some(false)),
        )
        .await
        .unwrap();
    assert!(service.public_blog_post(tenant, "news").await.is_err());

    // FR-004: at most 100 blocks in total and three section levels; menus stay two levels deep.
    let paragraph = json!({"type":"paragraph","text":"x"});
    let section =
        |inner: Value| json!({"type":"section","columns":[inner],"tone":"plain","spacing":"normal"});
    let flat = |count: usize| json!([section(Value::Array(vec![paragraph.clone(); count]))]);
    let deep = |levels: usize| (0..levels).fold(json!([paragraph]), |inner, _| json!([section(inner)]));
    for (key, blocks, accepted) in [
        ("blocks-100", flat(99), true),
        ("blocks-101", flat(100), false),
        ("depth-3", deep(3), true),
        ("depth-4", deep(4), false),
    ] {
        let saved = service
            .save_site_content(&admin, "page", key, input(json!({"title":key,"blocks":blocks}), None, None))
            .await;
        match saved {
            Ok(_) => assert!(accepted, "{key} was accepted"),
            Err(error) => assert!(!accepted && matches!(error, EngineError::BadRequest(_)), "{key}: {error}"),
        }
    }
    let item = |children: Value| json!({"label":"Mục","url":"https://example.com/menu","children":children});
    let menu = json!({"title":"Deep","items":[item(json!([item(json!([item(json!([]))]))]))]});
    assert!(matches!(
        service.save_site_content(&admin, "menu", "deep", input(menu, None, None)).await,
        Err(EngineError::BadRequest(_))
    ));
}
async fn verify_views_and_print(store: Arc<dyn DocumentStore>) {
    let service = service(store);
    let tenant = Uuid::new_v4();
    let admin = actor(tenant, "admin", Role::Admin);
    let editor = actor(tenant, "alice", Role::Editor);
    let viewer = actor(tenant, "alice", Role::Viewer);
    let view = json!({"title":"Lịch công việc","app":"experience","doctype":"Task","view":"calendar","title_field":"title","start_field":"start","end_field":"end","timezone":"Asia/Ho_Chi_Minh"});
    service
        .save_site_content(
            &admin,
            "doctype_view",
            "calendar",
            input(view.clone(), None, Some(true)),
        )
        .await
        .unwrap();
    let mut bad_view = view.clone();
    bad_view["start_field"] = json!("title");
    assert!(service
        .save_site_content(
            &admin,
            "doctype_view",
            "bad",
            input(bad_view, None, Some(true))
        )
        .await
        .is_err());
    let mut mixed = view.clone();
    mixed["end_field"] = json!("instant");
    assert!(service
        .save_site_content(
            &admin,
            "doctype_view",
            "mixed",
            input(mixed, None, Some(true))
        )
        .await
        .is_err());
    let tree = json!({"title":"Cây công việc","app":"experience","doctype":"Task","view":"tree","title_field":"title","parent_field":"parent","identity_field":"code"});
    service
        .save_site_content(
            &admin,
            "doctype_view",
            "tree",
            input(tree, None, Some(true)),
        )
        .await
        .unwrap();
    let mut board = view;
    board["view"] = json!("kanban");
    board["status_field"] = json!("title");
    assert!(service
        .save_site_content(
            &admin,
            "doctype_view",
            "bad-board",
            input(board, None, Some(true))
        )
        .await
        .is_err());
    let own = service
        .create(
            &editor,
            "experience",
            "Task",
            json!({"code":"OWN","title":"Công việc của tôi","private_note":"HIDDEN_SECRET"}),
            None,
        )
        .await
        .unwrap();
    let other = service
        .create(
            &admin,
            "experience",
            "Task",
            json!({"code":"OTHER","title":"Người khác"}),
            None,
        )
        .await
        .unwrap();
    let permission: UpsertPermissionInput=serde_json::from_value(json!({"app":"experience","doctype":"Task","role":"viewer","allow_read":true,"allow_create":false,"allow_update":false,"allow_submit":false,"allow_cancel":false,"owner_only":true,"hidden_fields":["private_note"],"readonly_fields":[]})).unwrap();
    service.upsert_permission(&admin, permission).await.unwrap();
    assert_eq!(
        service
            .published_member_content(&viewer, "doctype_view")
            .await
            .unwrap()
            .len(),
        2
    );
    service.save_site_content(&admin,"print_format","task",input(json!({"title":"Phiếu công việc","app":"experience","doctype":"Task","fields":["title","private_note"],"page_size":"A4","letterhead":"Công ty Việt Nam","footer":"Đã kiểm tra"}),None,Some(true))).await.unwrap();
    let print = service
        .prepare_document_print(
            &viewer,
            "experience",
            "Task",
            own.id,
            PrintRequest {
                format_key: Some("task".into()),
                expected_version: Some(own.version),
                ..Default::default()
            },
        )
        .await
        .unwrap();
    assert_eq!(print.fields.len(), 1);
    assert_eq!(print.fields[0].value, "Công việc của tôi");
    assert!(matches!(
        service
            .prepare_document_print(
                &viewer,
                "experience",
                "Task",
                other.id,
                PrintRequest::default()
            )
            .await,
        Err(EngineError::Denied)
    ));
    let outsider = actor(Uuid::new_v4(), "other", Role::Admin);
    assert!(service
        .prepare_document_print(
            &outsider,
            "experience",
            "Task",
            own.id,
            PrintRequest::default()
        )
        .await
        .is_err());
    assert!(matches!(
        service
            .prepare_document_print(
                &viewer,
                "experience",
                "Task",
                own.id,
                PrintRequest {
                    expected_version: Some(999),
                    ..Default::default()
                }
            )
            .await,
        Err(EngineError::Conflict(_))
    ));
    assert!(service
        .prepare_document_print(
            &viewer,
            "experience",
            "Task",
            own.id,
            PrintRequest {
                fields: Some(vec!["not_a_field".into()]),
                ..Default::default()
            }
        )
        .await
        .is_err());
    assert!(serde_json::from_value::<PrintRequest>(json!({"html":"<script/>"})).is_err());
}
#[tokio::test]
async fn memory_cms_publication_theme_menu_blog_and_safe_blocks() {
    verify_cms(Arc::new(MemoryDocumentStore::new())).await;
}
#[tokio::test]
async fn memory_metadata_views_and_print_preserve_permissions_versions_and_masks() {
    verify_views_and_print(Arc::new(MemoryDocumentStore::new())).await;
}
#[tokio::test]
#[ignore = "requires disposable PostgreSQL DATABASE_URL with NOBYPASSRLS"]
async fn postgres_cms_views_and_print_permissions() {
    let store = Arc::new(
        PgDocumentStore::connect(&std::env::var("DATABASE_URL").expect("DATABASE_URL"))
            .await
            .unwrap(),
    );
    verify_cms(store.clone()).await;
    verify_views_and_print(store).await;
}
