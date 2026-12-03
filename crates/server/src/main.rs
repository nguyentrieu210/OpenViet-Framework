use axum::{routing::get, Json, Router};
use ov_erp_framework::{employee_metadata, DocType};
use serde_json::{json, Value};

async fn health() -> Json<Value> {
    Json(json!({"status":"ok","mode":"development"}))
}
async fn metadata() -> Json<Vec<DocType>> {
    Json(vec![employee_metadata()])
}

#[tokio::main]
async fn main() -> Result<(), Box<dyn std::error::Error>> {
    let app = Router::new()
        .route("/api/health", get(health))
        .route("/api/doctypes", get(metadata));
    let listener = tokio::net::TcpListener::bind("127.0.0.1:8080").await?;
    println!("OpenVietERP dev API: http://127.0.0.1:8080");
    axum::serve(listener, app).await?;
    Ok(())
}
