use ovf_server::{
    bind_addr_from_env, build_demo_registry, build_plugin_runtime, build_router_with_ecosystem,
    check_marketplace_configuration, init_document_runtime, maybe_spawn_data_operation_worker,
    maybe_spawn_outbox_worker, runtime_mode_from_env, shutdown_signal, AppState, EcosystemBindings,
};
use std::sync::Arc;

#[tokio::main]
async fn main() -> Result<(), Box<dyn std::error::Error>> {
    if std::env::args().nth(1).as_deref() == Some("--check-marketplace") {
        let report = check_marketplace_configuration()?;
        println!("{}", serde_json::to_string_pretty(&report)?);
        return Ok(());
    }

    let ecosystem = EcosystemBindings::from_env()?;
    let registry = Arc::new(build_demo_registry()?);
    let plugins = Arc::new(build_plugin_runtime()?);
    let documents = init_document_runtime(registry.clone()).await?;
    ovf_server::start_service_apps(documents.as_ref().map(|d| d.service.clone()))?;
    let backend = documents.as_ref().map_or("disabled", |d| d.backend);
    let auth_mode = documents.as_ref().map_or("disabled", |d| d.auth_mode);

    let (shutdown_tx, shutdown_rx) = tokio::sync::watch::channel(false);
    let relay_handle = ecosystem.spawn_forwarder(documents.as_ref(), shutdown_rx.clone())?;
    let worker_handle = documents
        .as_ref()
        .and_then(|d| maybe_spawn_outbox_worker(d.service.clone(), shutdown_rx.clone()));

    let archive_handle = if std::env::var("OVF_OUTBOX_WORKER").as_deref() == Ok("1") {
        documents.as_ref().map(|d| {
            ovf_engine::spawn_archive_worker(
                d.service.clone(),
                std::time::Duration::from_secs(5),
                shutdown_rx.clone(),
            )
        })
    } else {
        None
    };
    let data_worker_handle = documents
        .as_ref()
        .and_then(|d| maybe_spawn_data_operation_worker(d.service.clone(), shutdown_rx));

    let app = build_router_with_ecosystem(AppState {
        platform: "OpenVietFramework",
        registry,
        plugins,
        documents,
    }, ecosystem);
    let bind_addr = bind_addr_from_env();
    let mode = runtime_mode_from_env();
    let listener = tokio::net::TcpListener::bind(&bind_addr).await?;
    println!(
        "OpenVietFramework API ({mode}): http://{bind_addr} (storage: {backend}, auth: {auth_mode})"
    );
    axum::serve(listener, app)
        .with_graceful_shutdown(async move {
            shutdown_signal().await;
            let _ = shutdown_tx.send(true);
        })
        .await?;
    if let Some(handle) = relay_handle {
        let _ = handle.await;
    }
    if let Some(handle) = archive_handle {
        let _ = handle.await;
    }
    if let Some(handle) = worker_handle {
        let _ = handle.await;
    }
    if let Some(handle) = data_worker_handle {
        let _ = handle.await;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use axum::{
        body::Body,
        http::{header, Method, Request, StatusCode},
        response::Response,
        Router,
    };
    use http_body_util::BodyExt;
    use ovf_engine::{
        CedarAuthorizer, DocumentService, Hs256JwtVerifier, MemoryDocumentStore, Principal, Role,
        DEFAULT_AUDIENCE, DEFAULT_ISSUER,
    };
    use ovf_server::{build_router, DocumentRuntime};
    use serde_json::{json, Value};
    use tower::ServiceExt;
    use uuid::Uuid;

    const TEST_SECRET: &[u8] = b"0123456789abcdef0123456789abcdef";

    fn metadata_only_app() -> Router {
        build_router(AppState {
            platform: "OpenVietFramework",
            registry: Arc::new(build_demo_registry().unwrap()),
            plugins: Arc::new(build_plugin_runtime().unwrap()),
            documents: None,
        })
    }

    fn authenticated_app() -> (Router, Hs256JwtVerifier) {
        app_with_authorizer(CedarAuthorizer::new().unwrap())
    }

    fn app_with_authorizer(authorizer: CedarAuthorizer) -> (Router, Hs256JwtVerifier) {
        let registry = Arc::new(build_demo_registry().unwrap());
        let plugins = Arc::new(build_plugin_runtime().unwrap());
        let verifier =
            Hs256JwtVerifier::new(TEST_SECRET, DEFAULT_ISSUER, DEFAULT_AUDIENCE).unwrap();
        let router = build_router(AppState {
            platform: "OpenVietFramework",
            registry: registry.clone(),
            plugins,
            documents: Some(DocumentRuntime {
                service: Arc::new(DocumentService::new(
                    registry,
                    Arc::new(authorizer),
                    Arc::new(MemoryDocumentStore::new()),
                )),
                verifier: Arc::new(verifier.clone()),
                backend: "memory",
                auth_mode: "hs256_dev",
            }),
        });
        (router, verifier)
    }

    async fn json_body(response: Response) -> Value {
        let bytes = response.into_body().collect().await.unwrap().to_bytes();
        serde_json::from_slice(&bytes).unwrap()
    }

    fn mcp_request(token: Option<&str>, name: &str, arguments: Value) -> Request<Body> {
        let mut request = Request::post("/api/mcp").header(header::CONTENT_TYPE, "application/json");
        if let Some(token) = token {
            request = request.header(header::AUTHORIZATION, format!("Bearer {token}"));
        }
        let body = json!({"jsonrpc":"2.0","id":1,"method":"tools/call",
            "params":{"name":name,"arguments":arguments}});
        request.body(Body::from(body.to_string())).unwrap()
    }

    async fn mcp_call(app: &Router, token: &str, name: &str, arguments: Value) -> Value {
        let response = app
            .clone()
            .oneshot(mcp_request(Some(token), name, arguments))
            .await
            .unwrap();
        assert_eq!(response.status(), StatusCode::OK);
        json_body(response).await["result"].clone()
    }

    fn tool_payload(result: &Value) -> Value {
        assert_eq!(result["isError"], false, "{result}");
        serde_json::from_str(result["content"][0]["text"].as_str().unwrap()).unwrap()
    }

    #[tokio::test]
    async fn mcp_lists_custom_doctypes_reads_documents_and_runs_workflow() {
        // Viewers lack the business role guarding custom schemas, so listing them is denied.
        let (app, verifier) = app_with_authorizer(
            CedarAuthorizer::new()
                .unwrap()
                .require_app_role("custom", "schema_reader"),
        );
        let tenant = Uuid::new_v4();
        let token = |user: &str, role: Role| {
            let principal = Principal::from_verified(tenant, user.into(), [role]).unwrap();
            verifier.issue_token(&principal, 300).unwrap()
        };
        let (admin, editor, viewer) = (
            token("admin", Role::Admin),
            token("editor", Role::Editor),
            token("viewer", Role::Viewer),
        );
        let schema = json!({"name":"SupportTicket","label":"Ticket","version":1,
            "fields":[{"name":"subject","label":"Subject","field_type":"text","required":true}]});
        let created = app
            .clone()
            .oneshot(
                Request::post("/api/custom-doctypes")
                    .header(header::AUTHORIZATION, format!("Bearer {admin}"))
                    .header(header::CONTENT_TYPE, "application/json")
                    .body(Body::from(schema.to_string()))
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(created.status(), StatusCode::CREATED);
        let names = |result: &Value| -> Vec<String> {
            tool_payload(result)["doctypes"]
                .as_array()
                .unwrap()
                .iter()
                .map(|d| format!("{}.{}", d["app"].as_str().unwrap(), d["name"].as_str().unwrap()))
                .collect()
        };
        let all = names(&mcp_call(&app, &admin, "list_doctypes", json!({})).await);
        assert!(all.contains(&"custom.SupportTicket".into()) && all.contains(&"demo.Note".into()));
        let base = names(&mcp_call(&app, &viewer, "list_doctypes", json!({})).await);
        assert!(base.contains(&"demo.Note".into()) && !base.contains(&"custom.SupportTicket".into()));

        let note = tool_payload(
            &mcp_call(&app, &admin, "create_document",
                json!({"app":"demo","doctype":"Note","data":{"title":"Read through MCP"}})).await,
        );
        let read = tool_payload(
            &mcp_call(&app, &viewer, "get_document",
                json!({"app":"demo","doctype":"Note","id":note["id"]})).await,
        );
        assert_eq!(read["id"], note["id"]);
        assert_eq!(read["data"]["title"], "Read through MCP");

        tool_payload(
            &mcp_call(&app, &editor, "create_document", json!({"app":"demo","doctype":"Category",
                "data":{"category_code":"OPS","category_name":"Operations","active":true}})).await,
        );
        let request = tool_payload(
            &mcp_call(&app, &editor, "create_document", json!({"app":"demo","doctype":"ApprovalRequest",
                "data":{"category":"OPS","request_date":"2026-12-08","priority":"normal","amount":"2500000",
                    "items":[{"item_type":"service","description":"DNS","qty":1,"amount":"2500000"}],
                    "summary":"Gia hạn tên miền"}})).await,
        );
        let transition = json!({"app":"demo","doctype":"ApprovalRequest","id":request["id"],
            "expected_version":1,"action":"request_approval"});
        let moved = tool_payload(&mcp_call(&app, &editor, "execute_workflow", transition.clone()).await);
        assert_eq!(moved["version"], 2);
        assert_eq!(moved["workflow_state"], "pending_approval");
        let stale = mcp_call(&app, &editor, "execute_workflow", transition).await;
        assert_eq!(stale["isError"], true);
    }

    #[tokio::test]
    async fn mcp_requires_bearer_engine_and_tenant_and_audits_the_caller() {
        let (app, verifier) = authenticated_app();
        let args = json!({});
        for token in [None, Some("not-a-jwt")] {
            let response = app
                .clone()
                .oneshot(mcp_request(token, "list_doctypes", args.clone()))
                .await
                .unwrap();
            assert_eq!(response.status(), StatusCode::UNAUTHORIZED, "{token:?}");
        }
        let (tenant, other) = (Uuid::new_v4(), Uuid::new_v4());
        let token = |tenant: Uuid, user: &str| {
            let principal = Principal::from_verified(tenant, user.into(), [Role::Admin]).unwrap();
            verifier.issue_token(&principal, 300).unwrap()
        };
        let (caller, outsider) = (token(tenant, "mcp-agent"), token(other, "outsider"));
        let response = metadata_only_app()
            .oneshot(mcp_request(Some(&caller), "list_doctypes", args))
            .await
            .unwrap();
        assert_eq!(response.status(), StatusCode::SERVICE_UNAVAILABLE);

        let note = tool_payload(
            &mcp_call(&app, &caller, "create_document",
                json!({"app":"demo","doctype":"Note","data":{"title":"Tenant secret"}})).await,
        );
        let id = note["id"].as_str().unwrap();
        let foreign = mcp_call(&app, &outsider, "get_document",
            json!({"app":"demo","doctype":"Note","id":id})).await;
        assert_eq!(foreign["isError"], true);
        assert!(!foreign.to_string().contains("Tenant secret"));

        let get = |uri: String| {
            app.clone().oneshot(
                Request::get(uri)
                    .header(header::AUTHORIZATION, format!("Bearer {caller}"))
                    .body(Body::empty())
                    .unwrap(),
            )
        };
        let audit = json_body(get(format!("/api/docs/demo/Note/{id}/audit")).await.unwrap()).await;
        assert_eq!(audit[0]["actor_id"], "mcp-agent");
        let outbox = json_body(get("/api/outbox".into()).await.unwrap()).await;
        let event = outbox
            .as_array()
            .unwrap()
            .iter()
            .find(|e| e["document_id"] == id)
            .unwrap();
        assert_eq!(event["payload"]["actor_id"], "mcp-agent");
    }

    #[tokio::test]
    async fn health_apps_doctypes_and_plugins_endpoints() {
        let app = metadata_only_app();

        let res = app
            .clone()
            .oneshot(Request::get("/api/health").body(Body::empty()).unwrap())
            .await
            .unwrap();
        assert_eq!(res.status(), StatusCode::OK);
        let body = json_body(res).await;
        assert_eq!(body["platform"], "OpenVietFramework");
        assert_eq!(body["apps"], 1);
        assert_eq!(body["doctypes"], 5);
        assert_eq!(body["plugins"], 1);
        assert_eq!(body["documents_enabled"], false);

        let res = app
            .clone()
            .oneshot(Request::get("/api/plugins").body(Body::empty()).unwrap())
            .await
            .unwrap();
        assert_eq!(res.status(), StatusCode::OK);
        let plugins = json_body(res).await;
        assert_eq!(plugins[0]["id"], "sample-audit-tagger");

        let res = app
            .clone()
            .oneshot(
                Request::get("/api/doctypes/demo/ApprovalRequest")
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(res.status(), StatusCode::OK);

        let res = app
            .clone()
            .oneshot(
                Request::get("/api/openapi.json")
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(res.status(), StatusCode::OK);
        let openapi = json_body(res).await;
        assert_eq!(openapi["openapi"], "3.1.0");
        assert!(openapi["components"]["schemas"]["demo_ApprovalRequest"].is_object());

        let res = app
            .oneshot(
                Request::get("/api/docs/demo/Task")
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(res.status(), StatusCode::SERVICE_UNAVAILABLE);
    }

    #[tokio::test]
    async fn ready_endpoint_reports_the_store_and_is_never_cached() {
        for (app, status) in [
            (authenticated_app().0, StatusCode::OK),
            (metadata_only_app(), StatusCode::SERVICE_UNAVAILABLE),
        ] {
            let res = app
                .oneshot(Request::get("/api/ready").body(Body::empty()).unwrap())
                .await
                .unwrap();
            assert_eq!(res.status(), status);
            assert_eq!(res.headers()[header::CACHE_CONTROL], "no-store");
            assert_eq!(json_body(res).await["ready"], status == StatusCode::OK);
        }
    }

    #[tokio::test]
    async fn validate_endpoint_accepts_valid_and_rejects_invalid_payloads() {
        let app = metadata_only_app();

        let valid_req = Request::builder()
            .method(Method::POST)
            .uri("/api/doctypes/demo/ApprovalRequest/validate")
            .header(header::CONTENT_TYPE, "application/json")
            .body(Body::from(
                json!({
                    "category": "OPS",
                    "request_date": "2026-12-08",
                    "priority": "normal",
                    "amount": "2500000",
                    "items": [
                        {"item_type": "service", "description": "Cloud hosting", "qty": 1, "amount": "2500000"}
                    ],
                    "summary": "Gia hạn dịch vụ hạ tầng"
                })
                .to_string(),
            ))
            .unwrap();
        let res = app.clone().oneshot(valid_req).await.unwrap();
        assert_eq!(res.status(), StatusCode::OK);

        let invalid_req = Request::builder()
            .method(Method::POST)
            .uri("/api/doctypes/demo/ApprovalRequest/validate")
            .header(header::CONTENT_TYPE, "application/json")
            .body(Body::from(
                json!({
                    "category": "OPS",
                    "request_date": "2026-02-30",
                    "priority": "invalid",
                    "amount": 2500000,
                    "items": [
                        {"item_type": "invalid_kind", "description": " ", "qty": 1, "amount": "100"}
                    ],
                    "summary": " ",
                    "extra": true
                })
                .to_string(),
            ))
            .unwrap();
        let res = app.oneshot(invalid_req).await.unwrap();
        assert_eq!(res.status(), StatusCode::UNPROCESSABLE_ENTITY);
        let body = json_body(res).await;
        assert_eq!(body["errors"].as_array().unwrap().len(), 7);
    }

    #[tokio::test]
    async fn authenticated_documents_workflow_and_wasmtime_plugin() {
        let (app, verifier) = authenticated_app();
        let tenant_a = Uuid::new_v4();

        let editor_token = verifier
            .issue_token(
                &Principal::from_verified(tenant_a, "alice".into(), [Role::Editor]).unwrap(),
                300,
            )
            .unwrap();
        let approver_token = verifier
            .issue_token(
                &Principal::from_verified(tenant_a, "bob".into(), [Role::Approver]).unwrap(),
                300,
            )
            .unwrap();

        // 1. Wasmtime plugin execution via authenticated HTTP endpoint
        let res = app
            .clone()
            .oneshot(
                Request::builder()
                    .method(Method::POST)
                    .uri("/api/plugins/sample-audit-tagger/validate")
                    .header(header::AUTHORIZATION, format!("Bearer {editor_token}"))
                    .header(header::CONTENT_TYPE, "application/json")
                    .body(Body::from(json!({"amount": "1000000"}).to_string()))
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(res.status(), StatusCode::OK);
        let plugin_report = json_body(res).await;
        assert_eq!(plugin_report["result"]["ok"], true);
        assert_eq!(plugin_report["logs"][0], "sample-audit-tagger invoked");

        // 2. Seed Category "OPS", then create ApprovalRequest -> request_approval -> approve
        let res = app
            .clone()
            .oneshot(
                Request::builder()
                    .method(Method::POST)
                    .uri("/api/docs/demo/Category")
                    .header(header::AUTHORIZATION, format!("Bearer {editor_token}"))
                    .header(header::CONTENT_TYPE, "application/json")
                    .body(Body::from(
                        json!({"data": {"category_code": "OPS", "category_name": "Operations", "active": true}})
                            .to_string(),
                    ))
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(res.status(), StatusCode::CREATED);

        let res = app
            .clone()
            .oneshot(
                Request::builder()
                    .method(Method::POST)
                    .uri("/api/docs/demo/ApprovalRequest")
                    .header(header::AUTHORIZATION, format!("Bearer {editor_token}"))
                    .header(header::CONTENT_TYPE, "application/json")
                    .body(Body::from(
                        json!({
                            "data": {
                                "category": "OPS",
                                "request_date": "2026-12-08",
                                "priority": "normal",
                                "amount": "2500000",
                                "items": [
                                    {"item_type": "service", "description": "DNS", "qty": 1, "amount": "2500000"}
                                ],
                                "summary": "Gia hạn tên miền"
                            }
                        })
                        .to_string(),
                    ))
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(res.status(), StatusCode::CREATED);
        let created = json_body(res).await;
        let doc_id = created["id"].as_str().unwrap().to_string();

        let res = app
            .clone()
            .oneshot(
                Request::builder()
                    .method(Method::POST)
                    .uri(format!("/api/docs/demo/ApprovalRequest/{doc_id}/workflow"))
                    .header(header::AUTHORIZATION, format!("Bearer {editor_token}"))
                    .header(header::CONTENT_TYPE, "application/json")
                    .body(Body::from(
                        json!({"expected_version": 1, "action": "request_approval"}).to_string(),
                    ))
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(res.status(), StatusCode::OK);

        let res = app
            .oneshot(
                Request::builder()
                    .method(Method::POST)
                    .uri(format!("/api/docs/demo/ApprovalRequest/{doc_id}/workflow"))
                    .header(header::AUTHORIZATION, format!("Bearer {approver_token}"))
                    .header(header::CONTENT_TYPE, "application/json")
                    .body(Body::from(
                        json!({"expected_version": 2, "action": "approve", "comment": "OK"})
                            .to_string(),
                    ))
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(res.status(), StatusCode::OK);
        let approved = json_body(res).await;
        assert_eq!(approved["status"], "submitted");
        assert_eq!(approved["workflow_state"], "approved");
    }

    #[tokio::test]
    async fn custom_doctype_http_endpoints_enforce_admin_rbac_and_work_live() {
        let (app, verifier) = authenticated_app();
        let tenant = Uuid::new_v4();
        let admin_token = verifier
            .issue_token(
                &Principal::from_verified(tenant, "admin".into(), [Role::Admin]).unwrap(),
                300,
            )
            .unwrap();
        let editor_token = verifier
            .issue_token(
                &Principal::from_verified(tenant, "editor".into(), [Role::Editor]).unwrap(),
                300,
            )
            .unwrap();

        let schema = json!({
            "name": "SupportTicket",
            "label": "Phiếu hỗ trợ",
            "version": 1,
            "is_submittable": false,
            "naming_series": "TKT-.####",
            "title_field": "subject",
            "fields": [
                {"name": "subject", "label": "Tiêu đề", "field_type": "text", "required": true, "in_list_view": true}
            ]
        });

        // Editor is denied (403)
        let res = app
            .clone()
            .oneshot(
                Request::builder()
                    .method(Method::POST)
                    .uri("/api/custom-doctypes")
                    .header(header::AUTHORIZATION, format!("Bearer {editor_token}"))
                    .header(header::CONTENT_TYPE, "application/json")
                    .body(Body::from(schema.to_string()))
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(res.status(), StatusCode::FORBIDDEN);

        // Admin creates custom DocType (201)
        let res = app
            .clone()
            .oneshot(
                Request::builder()
                    .method(Method::POST)
                    .uri("/api/custom-doctypes")
                    .header(header::AUTHORIZATION, format!("Bearer {admin_token}"))
                    .header(header::CONTENT_TYPE, "application/json")
                    .body(Body::from(schema.to_string()))
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(res.status(), StatusCode::CREATED);

        // List custom DocTypes returns SupportTicket
        let res = app
            .clone()
            .oneshot(
                Request::get("/api/custom-doctypes")
                    .header(header::AUTHORIZATION, format!("Bearer {editor_token}"))
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(res.status(), StatusCode::OK);
        let list = json_body(res).await;
        assert_eq!(list.as_array().unwrap().len(), 1);
        assert_eq!(list[0]["name"], "SupportTicket");

        // Validate + Create document of custom.SupportTicket immediately works
        let res = app
            .clone()
            .oneshot(
                Request::builder()
                    .method(Method::POST)
                    .uri("/api/doctypes/custom/SupportTicket/validate")
                    .header(header::AUTHORIZATION, format!("Bearer {editor_token}"))
                    .header(header::CONTENT_TYPE, "application/json")
                    .body(Body::from(json!({"subject": "Hello"}).to_string()))
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(res.status(), StatusCode::OK);

        let res = app
            .oneshot(
                Request::builder()
                    .method(Method::POST)
                    .uri("/api/docs/custom/SupportTicket")
                    .header(header::AUTHORIZATION, format!("Bearer {editor_token}"))
                    .header(header::CONTENT_TYPE, "application/json")
                    .body(Body::from(
                        json!({"data": {"subject": "First ticket"}}).to_string(),
                    ))
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(res.status(), StatusCode::CREATED);
        let created = json_body(res).await;
        assert_eq!(created["doc_no"], "TKT-0001");
    }

    #[tokio::test]
    async fn attachments_webhooks_and_mcp_jsonrpc_endpoints() {
        let registry = Arc::new(build_demo_registry().unwrap());
        let plugins = Arc::new(build_plugin_runtime().unwrap());
        let verifier =
            Hs256JwtVerifier::new(TEST_SECRET, DEFAULT_ISSUER, DEFAULT_AUDIENCE).unwrap();
        let mock_sender = Arc::new(ovf_engine::MockWebhookSender::new());
        let app = build_router(AppState {
            platform: "OpenVietFramework",
            registry: registry.clone(),
            plugins,
            documents: Some(DocumentRuntime {
                service: Arc::new(
                    DocumentService::new(
                        registry,
                        Arc::new(CedarAuthorizer::new().unwrap()),
                        Arc::new(MemoryDocumentStore::new()),
                    )
                    .with_webhook_sender(mock_sender.clone()),
                ),
                verifier: Arc::new(verifier.clone()),
                backend: "memory",
                auth_mode: "hs256_dev",
            }),
        });

        let tenant = Uuid::new_v4();
        let admin_token = verifier
            .issue_token(
                &Principal::from_verified(tenant, "admin".into(), [Role::Admin]).unwrap(),
                300,
            )
            .unwrap();
        let viewer_token = verifier
            .issue_token(
                &Principal::from_verified(tenant, "viewer".into(), [Role::Viewer]).unwrap(),
                300,
            )
            .unwrap();

        // 1. MCP initialize & tools/list
        let res = app
            .clone()
            .oneshot(
                Request::builder()
                    .method(Method::POST)
                    .uri("/api/mcp")
                    .header(header::AUTHORIZATION, format!("Bearer {admin_token}"))
                    .header(header::CONTENT_TYPE, "application/json")
                    .body(Body::from(
                        json!({"jsonrpc": "2.0", "id": 1, "method": "initialize"}).to_string(),
                    ))
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(res.status(), StatusCode::OK);
        let init_body = json_body(res).await;
        assert_eq!(init_body["result"]["protocolVersion"], "2025-03-26");

        let res = app
            .clone()
            .oneshot(
                Request::builder()
                    .method(Method::POST)
                    .uri("/api/mcp")
                    .header(header::AUTHORIZATION, format!("Bearer {admin_token}"))
                    .header(header::CONTENT_TYPE, "application/json")
                    .body(Body::from(
                        json!({"jsonrpc": "2.0", "id": 2, "method": "tools/list"}).to_string(),
                    ))
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(res.status(), StatusCode::OK);
        let tools_body = json_body(res).await;
        assert!(tools_body["result"]["tools"]
            .as_array()
            .unwrap()
            .iter()
            .any(|tool| tool["name"] == "search_documents"));

        // 2. MCP Viewer cannot create_document (Cedar denies -> isError: true)
        let res = app
            .clone()
            .oneshot(
                Request::builder()
                    .method(Method::POST)
                    .uri("/api/mcp")
                    .header(header::AUTHORIZATION, format!("Bearer {viewer_token}"))
                    .header(header::CONTENT_TYPE, "application/json")
                    .body(Body::from(
                        json!({
                            "jsonrpc": "2.0",
                            "id": 3,
                            "method": "tools/call",
                            "params": {
                                "name": "create_document",
                                "arguments": {"app": "demo", "doctype": "Note", "data": {"title": "Denied"}}
                            }
                        })
                        .to_string(),
                    ))
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(res.status(), StatusCode::OK);
        let denied_body = json_body(res).await;
        assert_eq!(denied_body["result"]["isError"], true);

        // 3. MCP Admin creates Note document -> audited + emits outbox
        let res = app
            .clone()
            .oneshot(
                Request::builder()
                    .method(Method::POST)
                    .uri("/api/mcp")
                    .header(header::AUTHORIZATION, format!("Bearer {admin_token}"))
                    .header(header::CONTENT_TYPE, "application/json")
                    .body(Body::from(
                        json!({
                            "jsonrpc": "2.0",
                            "id": 4,
                            "method": "tools/call",
                            "params": {
                                "name": "create_document",
                                "arguments": {"app": "demo", "doctype": "Note", "data": {"title": "Via MCP"}}
                            }
                        })
                        .to_string(),
                    ))
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(res.status(), StatusCode::OK);
        let mcp_created = json_body(res).await;
        assert_eq!(mcp_created["result"]["isError"], false);
        let created_doc: Value = serde_json::from_str(
            mcp_created["result"]["content"][0]["text"]
                .as_str()
                .unwrap(),
        )
        .unwrap();
        let note_id = created_doc["id"].as_str().unwrap().to_string();

        // Typed query arguments must be honored through MCP, including invalid input rejection.
        for (arguments, expected_total, expected_error) in [
            (
                json!({"app":"demo","doctype":"Note","q":"Via","sort_by":"title","sort_dir":"asc",
                "filters":[{"field":"title","op":"eq","value":"Via MCP"}]}),
                Some(1),
                false,
            ),
            (
                json!({"app":"demo","doctype":"Note","q":"absent"}),
                Some(0),
                false,
            ),
            (
                json!({"app":"demo","doctype":"Note","offset":-1}),
                None,
                true,
            ),
        ] {
            let response = app
                .clone()
                .oneshot(
                    Request::builder()
                        .method(Method::POST)
                        .uri("/api/mcp")
                        .header(header::AUTHORIZATION, format!("Bearer {admin_token}"))
                        .header(header::CONTENT_TYPE, "application/json")
                        .body(Body::from(
                            json!({"jsonrpc":"2.0","id":20,"method":"tools/call",
                    "params":{"name":"list_documents","arguments":arguments}})
                            .to_string(),
                        ))
                        .unwrap(),
                )
                .await
                .unwrap();
            let payload = json_body(response).await;
            assert_eq!(payload["result"]["isError"], expected_error);
            if let Some(total) = expected_total {
                let records: Value =
                    serde_json::from_str(payload["result"]["content"][0]["text"].as_str().unwrap())
                        .unwrap();
                assert_eq!(records["total"], total);
            }
        }
        let search = app
            .clone()
            .oneshot(
                Request::get("/api/search?q=Via&limit=20")
                    .header(header::AUTHORIZATION, format!("Bearer {admin_token}"))
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(search.status(), StatusCode::OK);
        let search = json_body(search).await;
        assert_eq!(search["items"][0]["id"], note_id);
        assert_eq!(search["complete"], true);

        // 4. Upload attachment + download with nosniff
        let res = app
            .clone()
            .oneshot(
                Request::builder()
                    .method(Method::POST)
                    .uri(format!("/api/docs/demo/Note/{note_id}/attachments"))
                    .header(header::AUTHORIZATION, format!("Bearer {admin_token}"))
                    .header("x-filename", "spec.txt")
                    .header(header::CONTENT_TYPE, "text/plain")
                    .body(Body::from("file bytes"))
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(res.status(), StatusCode::CREATED);
        let att = json_body(res).await;
        let att_id = att["id"].as_str().unwrap().to_string();

        let res = app
            .clone()
            .oneshot(
                Request::get(format!("/api/attachments/{att_id}/download"))
                    .header(header::AUTHORIZATION, format!("Bearer {viewer_token}"))
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(res.status(), StatusCode::OK);
        assert_eq!(
            res.headers().get(header::X_CONTENT_TYPE_OPTIONS).unwrap(),
            "nosniff"
        );

        let upload = app
            .clone()
            .oneshot(
                Request::post(format!("/api/docs/demo/Note/{note_id}/attachments"))
                    .header(header::AUTHORIZATION, format!("Bearer {admin_token}"))
                    .header("x-filename-utf8", "%C4%90%E1%BB%81%20ngh%E1%BB%8B.txt")
                    .header(header::CONTENT_TYPE, "text/plain")
                    .body(Body::from("another file"))
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(upload.status(), StatusCode::CREATED);
        let cloud = app
            .clone()
            .oneshot(
                Request::get("/api/cloud/files?q=ngh")
                    .header(header::AUTHORIZATION, format!("Bearer {viewer_token}"))
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(cloud.status(), StatusCode::OK);
        let page = json_body(cloud).await;
        assert_eq!(page["items"].as_array().unwrap().len(), 1);
        assert_eq!(page["items"][0]["filename"], "Đề nghị.txt");
        assert!(page["items"][0].get("storage_key").is_none());
        assert!(page["next"].is_null());

        // 5. Register webhook + dispatch outbox
        let res = app
            .clone()
            .oneshot(
                Request::builder()
                    .method(Method::POST)
                    .uri("/api/webhooks")
                    .header(header::AUTHORIZATION, format!("Bearer {admin_token}"))
                    .header(header::CONTENT_TYPE, "application/json")
                    .body(Body::from(
                        json!({
                            "name": "MCP Hook",
                            "target_url": "https://hooks.example.com/mcp",
                            "event_types": ["*"],
                            "signing_secret": "webhook-signing-secret-12345"
                        })
                        .to_string(),
                    ))
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(res.status(), StatusCode::CREATED);

        let res = app
            .oneshot(
                Request::builder()
                    .method(Method::POST)
                    .uri("/api/outbox/dispatch")
                    .header(header::AUTHORIZATION, format!("Bearer {admin_token}"))
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(res.status(), StatusCode::OK);
        let summary = json_body(res).await;
        assert_eq!(summary["events_claimed"], 1);
        assert_eq!(summary["deliveries_succeeded"], 1);
        assert_eq!(mock_sender.calls().await.len(), 1);
    }

    #[tokio::test]
    async fn frappe_import_dry_run_apply_and_realtime_event_isolation() {
        let registry = Arc::new(build_demo_registry().unwrap());
        let plugins = Arc::new(build_plugin_runtime().unwrap());
        let verifier =
            Hs256JwtVerifier::new(TEST_SECRET, DEFAULT_ISSUER, DEFAULT_AUDIENCE).unwrap();
        let doc_service = Arc::new(DocumentService::new(
            registry.clone(),
            Arc::new(CedarAuthorizer::new().unwrap()),
            Arc::new(MemoryDocumentStore::new()),
        ));
        let mut rx = doc_service.subscribe_events();
        let app = build_router(AppState {
            platform: "OpenVietFramework",
            registry,
            plugins,
            documents: Some(DocumentRuntime {
                service: doc_service,
                verifier: Arc::new(verifier.clone()),
                backend: "memory",
                auth_mode: "hs256_dev",
            }),
        });

        let tenant_a = Uuid::new_v4();
        let admin_token = verifier
            .issue_token(
                &Principal::from_verified(tenant_a, "admin".into(), [Role::Admin]).unwrap(),
                300,
            )
            .unwrap();
        let editor_token = verifier
            .issue_token(
                &Principal::from_verified(tenant_a, "editor".into(), [Role::Editor]).unwrap(),
                300,
            )
            .unwrap();

        let frappe_payload = json!({
            "doctype": "DocType",
            "name": "Helpdesk Case",
            "is_submittable": 0,
            "autoname": "naming_series:HD-.YYYY.-.####",
            "title_field": "subject",
            "fields": [
                {"fieldname": "subject", "label": "Subject", "fieldtype": "Data", "reqd": 1, "in_list_view": 1},
                {"fieldname": "category", "label": "Category", "fieldtype": "Link", "options": "Category"},
                {"fieldname": "priority", "label": "Priority", "fieldtype": "Select", "options": "Low\nHigh", "default": "Low", "reqd": 1}
            ]
        });

        // 1. Dry-run allowed for Editor with zero side effects
        let res = app
            .clone()
            .oneshot(
                Request::builder()
                    .method(Method::POST)
                    .uri("/api/import/frappe")
                    .header(header::AUTHORIZATION, format!("Bearer {editor_token}"))
                    .header(header::CONTENT_TYPE, "application/json")
                    .body(Body::from(frappe_payload.to_string()))
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(res.status(), StatusCode::OK);
        let dry = json_body(res).await;
        assert_eq!(dry["dry_run_valid"], true);
        assert_eq!(dry["doctype"]["name"], "HelpdeskCase");

        // 2. Apply denied for Editor (403)
        let res = app
            .clone()
            .oneshot(
                Request::builder()
                    .method(Method::POST)
                    .uri("/api/import/frappe?apply=true")
                    .header(header::AUTHORIZATION, format!("Bearer {editor_token}"))
                    .header(header::CONTENT_TYPE, "application/json")
                    .body(Body::from(frappe_payload.to_string()))
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(res.status(), StatusCode::FORBIDDEN);

        // 3. Apply succeeds for Admin (201)
        let res = app
            .clone()
            .oneshot(
                Request::builder()
                    .method(Method::POST)
                    .uri("/api/import/frappe?apply=true")
                    .header(header::AUTHORIZATION, format!("Bearer {admin_token}"))
                    .header(header::CONTENT_TYPE, "application/json")
                    .body(Body::from(frappe_payload.to_string()))
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(res.status(), StatusCode::CREATED);

        // 4. Create document of imported HelpdeskCase -> emits realtime event scoped to tenant_a
        let res = app
            .oneshot(
                Request::builder()
                    .method(Method::POST)
                    .uri("/api/docs/custom/HelpdeskCase")
                    .header(header::AUTHORIZATION, format!("Bearer {editor_token}"))
                    .header(header::CONTENT_TYPE, "application/json")
                    .body(Body::from(
                        json!({"data": {"subject": "Imported from Frappe", "priority": "High"}})
                            .to_string(),
                    ))
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(res.status(), StatusCode::CREATED);

        let ev = rx.try_recv().unwrap();
        assert_eq!(ev.tenant_id, tenant_a);
        assert_eq!(ev.app, "custom");
        assert_eq!(ev.doctype, "HelpdeskCase");
        assert_eq!(ev.event_type, "document.created");
    }

    #[tokio::test]
    async fn permissions_api_and_custom_doctype_update_history_delete() {
        let (app, verifier) = authenticated_app();
        let tenant = Uuid::new_v4();
        let admin_token = verifier
            .issue_token(
                &Principal::from_verified(tenant, "admin".into(), [Role::Admin]).unwrap(),
                300,
            )
            .unwrap();
        let viewer_token = verifier
            .issue_token(
                &Principal::from_verified(tenant, "viewer".into(), [Role::Viewer]).unwrap(),
                300,
            )
            .unwrap();

        // 1. Upsert field-level permission hiding `amount` on demo.ApprovalRequest from viewer
        let res = app
            .clone()
            .oneshot(
                Request::builder()
                    .method(Method::PUT)
                    .uri("/api/permissions")
                    .header(header::AUTHORIZATION, format!("Bearer {admin_token}"))
                    .header(header::CONTENT_TYPE, "application/json")
                    .body(Body::from(
                        json!({
                            "app": "demo",
                            "doctype": "ApprovalRequest",
                            "role": "viewer",
                            "allow_read": true,
                            "allow_create": false,
                            "allow_update": false,
                            "allow_submit": false,
                            "allow_cancel": false,
                            "hidden_fields": ["amount"],
                            "readonly_fields": []
                        })
                        .to_string(),
                    ))
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(res.status(), StatusCode::OK);
        let perm = json_body(res).await;
        let perm_id = perm["id"].as_str().unwrap().to_string();

        // Seed Category "OPS" for ApprovalRequest link integrity
        let res = app
            .clone()
            .oneshot(
                Request::builder()
                    .method(Method::POST)
                    .uri("/api/docs/demo/Category")
                    .header(header::AUTHORIZATION, format!("Bearer {admin_token}"))
                    .header(header::CONTENT_TYPE, "application/json")
                    .body(Body::from(
                        json!({"data": {"category_code": "OPS", "category_name": "Operations", "active": true}})
                            .to_string(),
                    ))
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(res.status(), StatusCode::CREATED);

        // Viewer creates blocked; Admin creates; Viewer reads with `amount` stripped
        let res = app
            .clone()
            .oneshot(
                Request::builder()
                    .method(Method::POST)
                    .uri("/api/docs/demo/ApprovalRequest")
                    .header(header::AUTHORIZATION, format!("Bearer {admin_token}"))
                    .header(header::CONTENT_TYPE, "application/json")
                    .body(Body::from(
                        json!({
                            "data": {
                                "category": "OPS",
                                "request_date": "2026-12-08",
                                "priority": "normal",
                                "amount": "5000000",
                                "items": [{"item_type": "service", "description": "DNS", "qty": 1, "amount": "5000000"}],
                                "summary": "Secret amount test"
                            }
                        })
                        .to_string(),
                    ))
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(res.status(), StatusCode::CREATED);
        let created = json_body(res).await;
        let doc_id = created["id"].as_str().unwrap().to_string();

        let res = app
            .clone()
            .oneshot(
                Request::get(format!("/api/docs/demo/ApprovalRequest/{doc_id}"))
                    .header(header::AUTHORIZATION, format!("Bearer {viewer_token}"))
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(res.status(), StatusCode::OK);
        let masked = json_body(res).await;
        assert!(masked["data"].get("amount").is_none());
        assert_eq!(masked["data"]["summary"], "Secret amount test");

        // Delete permission rule
        let res = app
            .clone()
            .oneshot(
                Request::builder()
                    .method(Method::DELETE)
                    .uri(format!("/api/permissions/{perm_id}"))
                    .header(header::AUTHORIZATION, format!("Bearer {admin_token}"))
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(res.status(), StatusCode::NO_CONTENT);

        // 2. Custom DocType create -> PUT update (v2) -> GET history -> DELETE
        let v1 = json!({
            "name": "TempSchema",
            "label": "Temp v1",
            "version": 1,
            "fields": [{"name": "title", "label": "Title", "field_type": "text", "required": true}]
        });
        let res = app
            .clone()
            .oneshot(
                Request::builder()
                    .method(Method::POST)
                    .uri("/api/custom-doctypes")
                    .header(header::AUTHORIZATION, format!("Bearer {admin_token}"))
                    .header(header::CONTENT_TYPE, "application/json")
                    .body(Body::from(v1.to_string()))
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(res.status(), StatusCode::CREATED);

        let v2_req = json!({
            "doctype": {
                "name": "TempSchema",
                "label": "Temp v2",
                "version": 1,
                "fields": [
                    {"name": "title", "label": "Title", "field_type": "text", "required": true},
                    {"name": "code", "label": "Code", "field_type": "text", "required": false}
                ]
            },
            "change_note": "Add code field"
        });
        let res = app
            .clone()
            .oneshot(
                Request::builder()
                    .method(Method::PUT)
                    .uri("/api/custom-doctypes/TempSchema")
                    .header(header::AUTHORIZATION, format!("Bearer {admin_token}"))
                    .header(header::CONTENT_TYPE, "application/json")
                    .body(Body::from(v2_req.to_string()))
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(res.status(), StatusCode::OK);
        let updated = json_body(res).await;
        assert_eq!(updated["version"], 2);

        let stale = app
            .clone()
            .oneshot(
                Request::builder()
                    .method(Method::PUT)
                    .uri("/api/custom-doctypes/TempSchema")
                    .header(header::AUTHORIZATION, format!("Bearer {admin_token}"))
                    .header(header::CONTENT_TYPE, "application/json")
                    .body(Body::from(v2_req.to_string()))
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(stale.status(), StatusCode::CONFLICT);

        let res = app
            .clone()
            .oneshot(
                Request::get("/api/custom-doctypes/TempSchema/history")
                    .header(header::AUTHORIZATION, format!("Bearer {admin_token}"))
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(res.status(), StatusCode::OK);
        assert_eq!(json_body(res).await.as_array().unwrap().len(), 2);

        let unversioned_delete = app
            .clone()
            .oneshot(
                Request::delete("/api/custom-doctypes/TempSchema")
                    .header(header::AUTHORIZATION, format!("Bearer {admin_token}"))
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(unversioned_delete.status(), StatusCode::BAD_REQUEST);

        let stale_delete = app
            .clone()
            .oneshot(
                Request::delete("/api/custom-doctypes/TempSchema?expected_version=1")
                    .header(header::AUTHORIZATION, format!("Bearer {admin_token}"))
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(stale_delete.status(), StatusCode::CONFLICT);

        let res = app
            .oneshot(
                Request::builder()
                    .method(Method::DELETE)
                    .uri("/api/custom-doctypes/TempSchema?expected_version=2")
                    .header(header::AUTHORIZATION, format!("Bearer {admin_token}"))
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(res.status(), StatusCode::NO_CONTENT);
    }

    #[tokio::test]
    async fn production_config_guard_and_rate_limiter_enforced() {
        // P0-05: Production guardrails
        assert!(ovf_server::validate_production_config(
            "production",
            "oidc_jwks",
            "postgres",
            "s3",
            false
        )
        .is_ok());
        assert!(ovf_server::validate_production_config(
            "production",
            "oidc_jwks",
            "memory",
            "memory",
            false
        )
        .is_err());
        assert!(ovf_server::validate_production_config(
            "production",
            "hs256_dev",
            "postgres",
            "s3",
            false
        )
        .is_err());
        assert!(ovf_server::validate_production_config(
            "production",
            "hs256_dev",
            "postgres",
            "s3",
            true
        )
        .is_ok());
        assert!(ovf_server::validate_production_config(
            "production",
            "oidc_jwks",
            "postgres",
            "memory",
            false
        )
        .is_err());
        assert!(ovf_server::validate_production_config(
            "development",
            "hs256_dev",
            "memory",
            "memory",
            false
        )
        .is_ok());

        // P1-12: Sliding-window rate limiter returns 429 after quota exceeded, while /api/health bypasses
        let limited_app = ovf_server::build_router_with_rate_limit(
            AppState {
                platform: "OpenVietFramework",
                registry: Arc::new(build_demo_registry().unwrap()),
                plugins: Arc::new(build_plugin_runtime().unwrap()),
                documents: None,
            },
            2,
        );
        for _ in 0..2 {
            let res = limited_app
                .clone()
                .oneshot(Request::get("/api/apps").body(Body::empty()).unwrap())
                .await
                .unwrap();
            assert_eq!(res.status(), StatusCode::OK);
        }
        let blocked = limited_app
            .clone()
            .oneshot(Request::get("/api/apps").body(Body::empty()).unwrap())
            .await
            .unwrap();
        assert_eq!(blocked.status(), StatusCode::TOO_MANY_REQUESTS);
        assert_eq!(blocked.headers().get(header::RETRY_AFTER).unwrap(), "60");
        // Health check bypasses rate limit
        let health_res = limited_app
            .oneshot(Request::get("/api/health").body(Body::empty()).unwrap())
            .await
            .unwrap();
        assert_eq!(health_res.status(), StatusCode::OK);

        // P1-09 & P1-10: Auth discovery config and admin blob reconciliation endpoints
        let (authed_app, verifier) = authenticated_app();
        let tenant = Uuid::new_v4();
        let admin_token = verifier
            .issue_token(
                &Principal::from_verified(tenant, "admin".into(), [Role::Admin]).unwrap(),
                300,
            )
            .unwrap();
        let cfg_res = authed_app
            .clone()
            .oneshot(
                Request::get("/api/auth/config")
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(cfg_res.status(), StatusCode::OK);
        let cfg_body = json_body(cfg_res).await;
        assert_eq!(cfg_body["auth_mode"], "hs256_dev");

        let gc_res = authed_app
            .oneshot(
                Request::builder()
                    .method(Method::POST)
                    .uri("/api/admin/blobs/reconcile")
                    .header(header::AUTHORIZATION, format!("Bearer {admin_token}"))
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(gc_res.status(), StatusCode::OK);
        let gc_body = json_body(gc_res).await;
        assert_eq!(gc_body["deleted_orphans"], 0);
    }

    #[tokio::test]
    async fn v11_reports_notifications_and_jobs_http_endpoints() {
        let (app, verifier) = authenticated_app();
        let tenant = Uuid::new_v4();
        let admin_token = verifier
            .issue_token(
                &Principal::from_verified(tenant, "admin".into(), [Role::Admin]).unwrap(),
                300,
            )
            .unwrap();

        // Seed 1 Category
        let res = app
            .clone()
            .oneshot(
                Request::builder()
                    .method(Method::POST)
                    .uri("/api/docs/demo/Category")
                    .header(header::AUTHORIZATION, format!("Bearer {admin_token}"))
                    .header(header::CONTENT_TYPE, "application/json")
                    .body(Body::from(
                        json!({"data": {"category_code": "RPT", "category_name": "Reports", "active": true}})
                            .to_string(),
                    ))
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(res.status(), StatusCode::CREATED);

        // Run report & export CSV
        let res = app
            .clone()
            .oneshot(
                Request::builder()
                    .method(Method::POST)
                    .uri("/api/reports/run")
                    .header(header::AUTHORIZATION, format!("Bearer {admin_token}"))
                    .header(header::CONTENT_TYPE, "application/json")
                    .body(Body::from(
                        json!({"app": "demo", "doctype": "Category"}).to_string(),
                    ))
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(res.status(), StatusCode::OK);
        assert_eq!(json_body(res).await["total_records"], 1);

        let csv_res = app
            .clone()
            .oneshot(
                Request::builder()
                    .method(Method::POST)
                    .uri("/api/reports/export.csv")
                    .header(header::AUTHORIZATION, format!("Bearer {admin_token}"))
                    .header(header::CONTENT_TYPE, "application/json")
                    .body(Body::from(
                        json!({"app": "demo", "doctype": "Category", "columns": ["category_code"]})
                            .to_string(),
                    ))
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(csv_res.status(), StatusCode::OK);
        assert_eq!(
            csv_res.headers()[header::CONTENT_TYPE],
            "text/csv; charset=utf-8"
        );
        assert!(csv_res.headers()[header::CONTENT_DISPOSITION]
            .to_str()
            .unwrap()
            .starts_with("attachment; filename="));
        assert_eq!(csv_res.headers()[header::X_CONTENT_TYPE_OPTIONS], "nosniff");
        let csv_bytes = csv_res.into_body().collect().await.unwrap().to_bytes();
        let csv_text = String::from_utf8(csv_bytes.to_vec()).unwrap();
        assert!(csv_text.contains("RPT"));

        // Create notification + mark all read
        let res = app
            .clone()
            .oneshot(
                Request::builder()
                    .method(Method::POST)
                    .uri("/api/notifications")
                    .header(header::AUTHORIZATION, format!("Bearer {admin_token}"))
                    .header(header::CONTENT_TYPE, "application/json")
                    .body(Body::from(
                        json!({"recipient_user_id": "admin", "title": "Hello", "body": "World"})
                            .to_string(),
                    ))
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(res.status(), StatusCode::CREATED);

        let res = app
            .clone()
            .oneshot(
                Request::builder()
                    .method(Method::POST)
                    .uri("/api/notifications/read-all")
                    .header(header::AUTHORIZATION, format!("Bearer {admin_token}"))
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(res.status(), StatusCode::OK);
        assert_eq!(json_body(res).await["marked_read"], 1);

        // Enqueue & run background job
        let res = app
            .clone()
            .oneshot(
                Request::builder()
                    .method(Method::POST)
                    .uri("/api/jobs")
                    .header(header::AUTHORIZATION, format!("Bearer {admin_token}"))
                    .header(header::CONTENT_TYPE, "application/json")
                    .body(Body::from(
                        json!({"job_type": "blobs.reconcile", "payload": {}}).to_string(),
                    ))
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(res.status(), StatusCode::CREATED);

        let res = app
            .oneshot(
                Request::builder()
                    .method(Method::POST)
                    .uri("/api/jobs/run")
                    .header(header::AUTHORIZATION, format!("Bearer {admin_token}"))
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(res.status(), StatusCode::OK);
        assert_eq!(json_body(res).await["jobs_completed"], 1);
    }

    #[tokio::test]
    async fn v12_identity_apps_and_backup_http_endpoints() {
        let (app, verifier) = authenticated_app();
        let tenant = Uuid::new_v4();
        let admin_token = verifier
            .issue_token(
                &Principal::from_verified(tenant, "admin".into(), [Role::Admin]).unwrap(),
                300,
            )
            .unwrap();

        // Upsert tenant user
        let res = app
            .clone()
            .oneshot(
                Request::builder()
                    .method(Method::PUT)
                    .uri("/api/admin/users")
                    .header(header::AUTHORIZATION, format!("Bearer {admin_token}"))
                    .header(header::CONTENT_TYPE, "application/json")
                    .body(Body::from(
                        json!({
                            "user_id": "bob",
                            "display_name": "Bob Tran",
                            "email": "bob@example.com",
                            "roles": ["editor"],
                            "status": "active"
                        })
                        .to_string(),
                    ))
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(res.status(), StatusCode::OK);
        assert_eq!(json_body(res).await["user_id"], "bob");

        // Install app
        let res = app
            .clone()
            .oneshot(
                Request::builder()
                    .method(Method::POST)
                    .uri("/api/admin/apps")
                    .header(header::AUTHORIZATION, format!("Bearer {admin_token}"))
                    .header(header::CONTENT_TYPE, "application/json")
                    .body(Body::from(
                        json!({"app_id": "demo", "enabled": true, "settings": {"env": "prod"}})
                            .to_string(),
                    ))
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(res.status(), StatusCode::OK);
        assert_eq!(json_body(res).await["app_id"], "demo");

        // Create backup snapshot -> restore -> delete
        let res = app
            .clone()
            .oneshot(
                Request::builder()
                    .method(Method::POST)
                    .uri("/api/admin/backups")
                    .header(header::AUTHORIZATION, format!("Bearer {admin_token}"))
                    .header(header::CONTENT_TYPE, "application/json")
                    .body(Body::from(json!({"label": "HTTP Test Backup"}).to_string()))
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(res.status(), StatusCode::CREATED);
        let snap = json_body(res).await;
        let snap_id = snap["id"].as_str().unwrap().to_string();

        let res = app
            .clone()
            .oneshot(
                Request::builder()
                    .method(Method::POST)
                    .uri(format!("/api/admin/backups/{snap_id}/restore"))
                    .header(header::AUTHORIZATION, format!("Bearer {admin_token}"))
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(res.status(), StatusCode::OK);
        let restored = json_body(res).await;
        assert_eq!(restored["checksum_verified"], true);
        assert_eq!(restored["tenant_users_restored"], 1);

        let res = app
            .oneshot(
                Request::builder()
                    .method(Method::DELETE)
                    .uri(format!("/api/admin/backups/{snap_id}"))
                    .header(header::AUTHORIZATION, format!("Bearer {admin_token}"))
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(res.status(), StatusCode::NO_CONTENT);
    }

    #[tokio::test]
    async fn v121_cors_desktop_preflight_and_saved_report_rbac() {
        let (app, verifier) = authenticated_app();
        let tenant = Uuid::new_v4();
        let admin_token = verifier
            .issue_token(
                &Principal::from_verified(tenant, "admin".into(), [Role::Admin]).unwrap(),
                300,
            )
            .unwrap();
        let editor_token = verifier
            .issue_token(
                &Principal::from_verified(tenant, "editor".into(), [Role::Editor]).unwrap(),
                300,
            )
            .unwrap();

        // 1. Windows Tauri 2 Desktop origin preflight succeeds with exact CORS headers
        let res = app
            .clone()
            .oneshot(
                Request::builder()
                    .method(Method::OPTIONS)
                    .uri("/api/docs/demo/Category")
                    .header(header::ORIGIN, "http://tauri.localhost")
                    .header(header::ACCESS_CONTROL_REQUEST_METHOD, "POST")
                    .header(
                        header::ACCESS_CONTROL_REQUEST_HEADERS,
                        "authorization,content-type",
                    )
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(res.status(), StatusCode::NO_CONTENT);
        assert_eq!(
            res.headers()
                .get(header::ACCESS_CONTROL_ALLOW_ORIGIN)
                .and_then(|v| v.to_str().ok()),
            Some("http://tauri.localhost")
        );

        // 2. Unlisted external origin preflight is rejected with 403 and zero wildcard CORS
        let res = app
            .clone()
            .oneshot(
                Request::builder()
                    .method(Method::OPTIONS)
                    .uri("/api/docs/demo/Category")
                    .header(header::ORIGIN, "https://evil.example")
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(res.status(), StatusCode::FORBIDDEN);
        assert!(res
            .headers()
            .get(header::ACCESS_CONTROL_ALLOW_ORIGIN)
            .is_none());

        // 3. macOS/Linux Tauri origin GET /api/health echoes CORS header
        let res = app
            .clone()
            .oneshot(
                Request::get("/api/health")
                    .header(header::ORIGIN, "tauri://localhost")
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(res.status(), StatusCode::OK);
        assert_eq!(
            res.headers()
                .get(header::ACCESS_CONTROL_ALLOW_ORIGIN)
                .and_then(|v| v.to_str().ok()),
            Some("tauri://localhost")
        );

        // 4. Hide `amount` on demo.ApprovalRequest from editor -> editor cannot save report aggregating `amount`
        let res = app
            .clone()
            .oneshot(
                Request::builder()
                    .method(Method::PUT)
                    .uri("/api/permissions")
                    .header(header::AUTHORIZATION, format!("Bearer {admin_token}"))
                    .header(header::CONTENT_TYPE, "application/json")
                    .body(Body::from(
                        json!({
                            "app": "demo",
                            "doctype": "ApprovalRequest",
                            "role": "editor",
                            "allow_read": true,
                            "allow_create": true,
                            "allow_update": true,
                            "allow_submit": false,
                            "allow_cancel": false,
                            "hidden_fields": ["amount"],
                            "readonly_fields": []
                        })
                        .to_string(),
                    ))
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(res.status(), StatusCode::OK);

        let res = app
            .oneshot(
                Request::builder()
                    .method(Method::PUT)
                    .uri("/api/reports")
                    .header(header::AUTHORIZATION, format!("Bearer {editor_token}"))
                    .header(header::CONTENT_TYPE, "application/json")
                    .body(Body::from(
                        json!({
                            "name": "leaked_amount_report",
                            "label": "Should Be Denied",
                            "app": "demo",
                            "doctype": "ApprovalRequest",
                            "group_by": "category",
                            "aggregate_field": "amount",
                            "aggregate_op": "sum",
                            "chart_type": "bar"
                        })
                        .to_string(),
                    ))
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(res.status(), StatusCode::FORBIDDEN);
    }
}
