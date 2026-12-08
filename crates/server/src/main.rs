use axum::{
    extract::{DefaultBodyLimit, Path, State},
    http::StatusCode,
    routing::{get, post},
    Json, Router,
};
use ovf_core::{AppManifest, AppRegistry, RegisteredDocType};
use serde_json::{json, Value};
use std::sync::Arc;

type Registry = Arc<AppRegistry>;

async fn health(State(registry): State<Registry>) -> Json<Value> {
    Json(json!({
        "status": "ok",
        "mode": "development",
        "platform": "OpenVietFramework",
        "apps": registry.applications().len(),
        "doctypes": registry.doctypes().len()
    }))
}

async fn apps(State(registry): State<Registry>) -> Json<Vec<AppManifest>> {
    Json(registry.applications())
}

async fn metadata(State(registry): State<Registry>) -> Json<Vec<RegisteredDocType>> {
    Json(registry.doctypes())
}

async fn doctype(
    State(registry): State<Registry>,
    Path((app, name)): Path<(String, String)>,
) -> Result<Json<RegisteredDocType>, StatusCode> {
    registry
        .doctype(&app, &name)
        .map(Json)
        .ok_or(StatusCode::NOT_FOUND)
}

async fn validate_document(
    State(registry): State<Registry>,
    Path((app, name)): Path<(String, String)>,
    Json(payload): Json<Value>,
) -> (StatusCode, Json<Value>) {
    let Some(doc) = registry.doctype(&app, &name) else {
        return (
            StatusCode::NOT_FOUND,
            Json(json!({
                "valid": false,
                "error": "doctype_not_found",
                "app": app,
                "doctype": name
            })),
        );
    };

    match doc.metadata.validate(&payload) {
        Ok(()) => (
            StatusCode::OK,
            Json(json!({
                "valid": true,
                "app": doc.app,
                "doctype": doc.metadata.name,
                "version": doc.metadata.version,
                "errors": []
            })),
        ),
        Err(errors) => (
            StatusCode::UNPROCESSABLE_ENTITY,
            Json(json!({
                "valid": false,
                "app": doc.app,
                "doctype": doc.metadata.name,
                "version": doc.metadata.version,
                "errors": errors
            })),
        ),
    }
}

pub fn build_registry() -> Result<AppRegistry, Box<dyn std::error::Error>> {
    let mut registry = AppRegistry::default();
    // Trusted bundled example; app install/upload and per-site persistence are not exposed yet.
    let manifest: AppManifest =
        serde_json::from_str(include_str!("../../../examples/demo-app/app.json"))?;
    registry.register(manifest).map_err(std::io::Error::other)?;
    Ok(registry)
}

pub fn build_router(registry: Registry) -> Router {
    Router::new()
        .route("/api/health", get(health))
        .route("/api/apps", get(apps))
        .route("/api/doctypes", get(metadata))
        .route("/api/doctypes/{app}/{name}", get(doctype))
        .route(
            "/api/doctypes/{app}/{name}/validate",
            post(validate_document).layer(DefaultBodyLimit::max(64 * 1024)),
        )
        .with_state(registry)
}

#[tokio::main]
async fn main() -> Result<(), Box<dyn std::error::Error>> {
    let registry = Arc::new(build_registry()?);
    let app = build_router(registry);
    let listener = tokio::net::TcpListener::bind("127.0.0.1:8080").await?;
    println!("OpenVietFramework dev API: http://127.0.0.1:8080");
    axum::serve(listener, app).await?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use axum::{
        body::Body,
        http::{header, Method, Request},
    };
    use http_body_util::BodyExt;
    use tower::ServiceExt;

    fn test_app() -> Router {
        build_router(Arc::new(build_registry().unwrap()))
    }

    async fn json_body(response: axum::response::Response) -> Value {
        let bytes = response.into_body().collect().await.unwrap().to_bytes();
        serde_json::from_slice(&bytes).unwrap()
    }

    #[tokio::test]
    async fn health_apps_and_doctypes_endpoints() {
        let app = test_app();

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

        let res = app
            .clone()
            .oneshot(Request::get("/api/apps").body(Body::empty()).unwrap())
            .await
            .unwrap();
        assert_eq!(res.status(), StatusCode::OK);
        let body = json_body(res).await;
        assert_eq!(body.as_array().unwrap().len(), 1);
        assert_eq!(body[0]["id"], "demo");

        let res = app
            .clone()
            .oneshot(
                Request::get("/api/doctypes/demo/ExpenseClaim")
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(res.status(), StatusCode::OK);
        let body = json_body(res).await;
        assert_eq!(body["app"], "demo");
        assert_eq!(body["name"], "ExpenseClaim");
        assert_eq!(body["is_submittable"], true);

        let res = app
            .oneshot(
                Request::get("/api/doctypes/demo/Missing")
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(res.status(), StatusCode::NOT_FOUND);
    }

    #[tokio::test]
    async fn validate_endpoint_accepts_valid_and_rejects_invalid_payloads() {
        let app = test_app();

        let valid_req = Request::builder()
            .method(Method::POST)
            .uri("/api/doctypes/demo/ExpenseClaim/validate")
            .header(header::CONTENT_TYPE, "application/json")
            .body(Body::from(
                json!({
                    "requester": "EMP-001",
                    "claim_date": "2026-12-08",
                    "category": "travel",
                    "amount_vnd": "2500000",
                    "currency": "VND",
                    "justification": "Đi công tác khách hàng"
                })
                .to_string(),
            ))
            .unwrap();
        let res = app.clone().oneshot(valid_req).await.unwrap();
        assert_eq!(res.status(), StatusCode::OK);
        let body = json_body(res).await;
        assert_eq!(body["valid"], true);
        assert_eq!(body["errors"].as_array().unwrap().len(), 0);

        let invalid_req = Request::builder()
            .method(Method::POST)
            .uri("/api/doctypes/demo/ExpenseClaim/validate")
            .header(header::CONTENT_TYPE, "application/json")
            .body(Body::from(
                json!({
                    "requester": "EMP-001",
                    "claim_date": "2026-02-30",
                    "category": "invalid",
                    "amount_vnd": 2500000,
                    "currency": "VND",
                    "justification": " ",
                    "extra": true
                })
                .to_string(),
            ))
            .unwrap();
        let res = app.clone().oneshot(invalid_req).await.unwrap();
        assert_eq!(res.status(), StatusCode::UNPROCESSABLE_ENTITY);
        let body = json_body(res).await;
        assert_eq!(body["valid"], false);
        assert_eq!(body["errors"].as_array().unwrap().len(), 5);

        let missing_req = Request::builder()
            .method(Method::POST)
            .uri("/api/doctypes/demo/DoesNotExist/validate")
            .header(header::CONTENT_TYPE, "application/json")
            .body(Body::from("{}"))
            .unwrap();
        let res = app.oneshot(missing_req).await.unwrap();
        assert_eq!(res.status(), StatusCode::NOT_FOUND);
    }
}
