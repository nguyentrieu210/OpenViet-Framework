//! Multi-tenant concurrency, optimistic locking contention, and throughput verification (P2-08).
use axum::{
    body::Body,
    http::{header, Method, Request, StatusCode},
};
use http_body_util::BodyExt;
use ovf_engine::{
    CedarAuthorizer, DocumentService, Hs256JwtVerifier, MemoryDocumentStore, Principal, Role,
    DEFAULT_AUDIENCE, DEFAULT_ISSUER,
};
use ovf_server::{
    build_demo_registry, build_plugin_runtime, build_router_with_rate_limit, AppState,
    DocumentRuntime,
};
use serde_json::{json, Value};
use std::{sync::Arc, time::Instant};
use tower::ServiceExt;
use uuid::Uuid;

const LOAD_SECRET: &[u8] = b"load-test-secret-0123456789abcdef";

#[tokio::test]
async fn multi_tenant_concurrent_load_and_optimistic_lock_contention() {
    let registry = Arc::new(build_demo_registry().unwrap());
    let plugins = Arc::new(build_plugin_runtime().unwrap());
    let verifier = Hs256JwtVerifier::new(LOAD_SECRET, DEFAULT_ISSUER, DEFAULT_AUDIENCE).unwrap();
    let app = build_router_with_rate_limit(
        AppState {
            platform: "OpenVietFramework",
            registry: registry.clone(),
            plugins,
            documents: Some(DocumentRuntime {
                service: Arc::new(DocumentService::new(
                    registry,
                    Arc::new(CedarAuthorizer::new().unwrap()),
                    Arc::new(MemoryDocumentStore::new()),
                )),
                verifier: Arc::new(verifier.clone()),
                backend: "memory",
                auth_mode: "hs256_dev",
            }),
        },
        0,
    );

    // Phase 1: 5 tenants x 25 concurrent POST writes = 125 parallel document creations
    let tenant_count = 5usize;
    let docs_per_tenant = 25usize;
    let tenants: Vec<(Uuid, String)> = (0..tenant_count)
        .map(|i| {
            let tid = Uuid::new_v4();
            let token = verifier
                .issue_token(
                    &Principal::from_verified(tid, format!("user_{i}"), [Role::Editor]).unwrap(),
                    300,
                )
                .unwrap();
            (tid, token)
        })
        .collect();

    let started = Instant::now();
    let mut handles = Vec::with_capacity(tenant_count * docs_per_tenant);
    for (t_idx, (_, token)) in tenants.iter().enumerate() {
        for d_idx in 0..docs_per_tenant {
            let router = app.clone();
            let bearer = format!("Bearer {token}");
            handles.push(tokio::spawn(async move {
                let req_start = Instant::now();
                let res = router
                    .oneshot(
                        Request::builder()
                            .method(Method::POST)
                            .uri("/api/docs/demo/Category")
                            .header(header::AUTHORIZATION, bearer)
                            .header(header::CONTENT_TYPE, "application/json")
                            .body(Body::from(
                                json!({
                                    "data": {
                                        "category_code": format!("T{t_idx}-C{d_idx:03}"),
                                        "category_name": format!("Category {t_idx}-{d_idx}"),
                                        "active": true
                                    }
                                })
                                .to_string(),
                            ))
                            .unwrap(),
                    )
                    .await
                    .unwrap();
                let status = res.status();
                let body_bytes = res.into_body().collect().await.unwrap().to_bytes();
                let body: Value = serde_json::from_slice(&body_bytes).unwrap();
                (status, body, req_start.elapsed().as_micros())
            }));
        }
    }

    let mut latencies_us = Vec::with_capacity(handles.len());
    let mut first_doc_id: Option<String> = None;
    for handle in handles {
        let (status, body, us) = handle.await.unwrap();
        assert_eq!(status, StatusCode::CREATED);
        if first_doc_id.is_none() && body["data"]["category_code"] == "T0-C000" {
            first_doc_id = body["id"].as_str().map(str::to_string);
        }
        latencies_us.push(us);
    }
    let write_elapsed = started.elapsed();
    latencies_us.sort_unstable();
    let p95_us = latencies_us[(latencies_us.len() * 95) / 100];
    println!(
        "Load Phase 1: {} parallel writes in {:?} (p95 = {:.2} ms)",
        latencies_us.len(),
        write_elapsed,
        p95_us as f64 / 1000.0
    );

    // Phase 2: 12 concurrent PATCH updates racing on the exact same document at expected_version=1
    let target_id = first_doc_id.expect("T0-C000 id captured");
    let t0_token = tenants[0].1.clone();
    let mut race_handles = Vec::new();
    for attempt in 0..12 {
        let router = app.clone();
        let bearer = format!("Bearer {t0_token}");
        let uri = format!("/api/docs/demo/Category/{target_id}");
        race_handles.push(tokio::spawn(async move {
            let res = router
                .oneshot(
                    Request::builder()
                        .method(Method::PATCH)
                        .uri(uri)
                        .header(header::AUTHORIZATION, bearer)
                        .header(header::CONTENT_TYPE, "application/json")
                        .body(Body::from(
                            json!({
                                "expected_version": 1,
                                "data": {
                                    "category_code": "T0-C000",
                                    "category_name": format!("Contender {attempt}"),
                                    "active": true
                                }
                            })
                            .to_string(),
                        ))
                        .unwrap(),
                )
                .await
                .unwrap();
            res.status()
        }));
    }
    let mut ok_count = 0usize;
    let mut conflict_count = 0usize;
    for h in race_handles {
        match h.await.unwrap() {
            StatusCode::OK => ok_count += 1,
            StatusCode::CONFLICT => conflict_count += 1,
            other => panic!("unexpected status under optimistic lock contention: {other}"),
        }
    }
    assert_eq!(ok_count, 1, "exactly one contender must win version 1 -> 2");
    assert_eq!(
        conflict_count, 11,
        "all 11 losing contenders must get 409 Conflict"
    );

    // Phase 3: Concurrent multi-tenant read verification (zero cross-tenant bleed)
    let mut read_handles = Vec::new();
    for (t_idx, (tid, token)) in tenants.iter().enumerate() {
        for _ in 0..10 {
            let router = app.clone();
            let bearer = format!("Bearer {token}");
            let expected_tid = tid.to_string();
            let expected_prefix = format!("T{t_idx}-");
            read_handles.push(tokio::spawn(async move {
                let res = router
                    .oneshot(
                        Request::get("/api/docs/demo/Category?limit=100")
                            .header(header::AUTHORIZATION, bearer)
                            .body(Body::empty())
                            .unwrap(),
                    )
                    .await
                    .unwrap();
                assert_eq!(res.status(), StatusCode::OK);
                let bytes = res.into_body().collect().await.unwrap().to_bytes();
                let body: Value = serde_json::from_slice(&bytes).unwrap();
                assert_eq!(body["total"], docs_per_tenant);
                for item in body["items"].as_array().unwrap() {
                    assert_eq!(item["tenant_id"], expected_tid);
                    assert!(item["data"]["category_code"]
                        .as_str()
                        .unwrap()
                        .starts_with(&expected_prefix));
                }
            }));
        }
    }
    for h in read_handles {
        h.await.unwrap();
    }
}
