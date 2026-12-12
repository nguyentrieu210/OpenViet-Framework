use super::*;
use axum::{body::Body, http::Request as HttpRequest};
use calamine::{Reader, Xlsx};
use http_body_util::BodyExt;
use ovf_engine::{
    CedarAuthorizer, DocumentService, Hs256JwtVerifier, MemoryDocumentStore, Principal, Role,
    DEFAULT_AUDIENCE, DEFAULT_ISSUER,
};
use std::sync::Arc;
use tower::ServiceExt;

fn sample() -> serde_json::Value {
    json!({"app":"demo","doctype":"ApprovalRequest","table":"items","column":"description","first_row":7,
        "title":"Tổng hợp chi phí","column_label":"Nội dung","format":"xlsx",
        "cells":["Phân bón & vật tư","=1+1","Nước tưới <A>","Thu hoạch","Vận chuyển","Kiểm tra","Cây giống","Phí kho","Đối chiếu"]})
}
fn snapshot() -> Snapshot {
    Snapshot::from_request(serde_json::from_value(sample()).unwrap(), FieldType::Text)
        .ok()
        .unwrap()
}
#[test]
fn all_formats_readable() {
    let data = snapshot();
    let bytes = data.render(Format::Zip).ok().unwrap();
    let mut z = zip::ZipArchive::new(Cursor::new(bytes)).unwrap();
    assert_eq!(z.len(), 5);
    use std::io::Read;
    for fmt in [
        Format::Xlsx,
        Format::Docx,
        Format::Pptx,
        Format::Csv,
        Format::Pdf,
    ] {
        let path = format!("openviet.{}", fmt.info().0);
        let mut result = Vec::new();
        z.by_name(&path).unwrap().read_to_end(&mut result).unwrap();
        if let Ok(dir) = std::env::var("OVF_ARTIFACT_TEST_DIR") {
            std::fs::write(std::path::Path::new(&dir).join(&path), &result).unwrap();
        }
        match fmt {
            Format::Xlsx => {
                let mut book = Xlsx::new(Cursor::new(result)).unwrap();
                let sheet = book.worksheet_range("Dữ liệu").unwrap();
                assert_eq!(sheet[(3, 1)].to_string(), "Phân bón & vật tư");
                assert_eq!(sheet[(4, 1)].to_string(), "=1+1");
                assert_eq!(sheet[(11, 0)].to_string(), "15");
                assert!(book.worksheet_formula("Dữ liệu").unwrap().is_empty());
            }
            Format::Csv => assert!(String::from_utf8(result).unwrap().contains("8,'=1+1\r\n")),
            Format::Pdf => assert!(result.starts_with(b"%PDF-")),
            _ => {
                let mut archive = zip::ZipArchive::new(Cursor::new(result)).unwrap();
                let entry = match fmt {
                    Format::Docx => "word/document.xml",
                    _ => "ppt/slides/slide1.xml",
                };
                let mut xml = String::new();
                archive
                    .by_name(entry)
                    .unwrap()
                    .read_to_string(&mut xml)
                    .unwrap();
                assert!(xml.contains("Phân bón &amp; vật tư"));
                assert!(xml.contains("Nước tưới &lt;A&gt;"));
                if matches!(fmt, Format::Pptx) {
                    assert!(archive.by_name("ppt/slides/slide2.xml").is_ok());
                }
            }
        }
    }
}

#[test]
fn recipes_limits_and_precision() {
    let mut body = sample();
    body["cells"] = json!([
        "   Chào   bạn ",
        "  @SUM(1)",
        "-123.45",
        "1234567890123456789"
    ]);
    body["steps"] = json!(["normalize_spaces", "upper"]);
    let data = Snapshot::from_request(
        serde_json::from_value(body.clone()).unwrap(),
        FieldType::Decimal,
    )
    .ok()
    .unwrap();
    assert_eq!(data.cells[0], "CHÀO BẠN");
    let csv = String::from_utf8(data.csv().ok().unwrap()).unwrap();
    assert!(csv.contains("8,'@SUM(1)\r\n9,-123.45"));
    let mut book = Xlsx::new(Cursor::new(data.xlsx().ok().unwrap())).unwrap();
    let sheet = book.worksheet_range("Dữ liệu").unwrap();
    assert_eq!(sheet[(5, 1)], calamine::Data::Float(-123.45));
    assert_eq!(sheet[(6, 1)].to_string(), "1234567890123456789");
    for (k, v) in [
        ("steps", json!(["shell"])),
        ("path", json!("foo")),
        ("images", json!([])),
        ("format", json!("exe")),
    ] {
        let mut bad = body.clone();
        bad[k] = v;
        assert!(serde_json::from_value::<Request>(bad).is_err());
    }
    for v in [
        json!([]),
        json!(vec![""; 101]),
        json!(["a".repeat(1025)]),
        json!(vec!["a".repeat(1000); 17]),
    ] {
        body["cells"] = v;
        assert!(serde_json::from_value::<Request>(body.clone())
            .unwrap()
            .validate()
            .is_err());
    }
}

#[tokio::test]
async fn authenticated_export_only() {
    let registry = Arc::new(crate::build_demo_registry().unwrap());
    let verifier = Hs256JwtVerifier::new(
        b"0123456789abcdef0123456789abcdef",
        DEFAULT_ISSUER,
        DEFAULT_AUDIENCE,
    )
    .unwrap();
    let router = crate::build_router(AppState {
        platform: "OpenVietFramework",
        registry: registry.clone(),
        plugins: Arc::new(crate::build_plugin_runtime().unwrap()),
        documents: Some(crate::DocumentRuntime {
            service: Arc::new(DocumentService::new(
                registry,
                Arc::new(CedarAuthorizer::new().unwrap()),
                Arc::new(MemoryDocumentStore::new()),
            )),
            verifier: Arc::new(verifier.clone()),
            backend: "memory",
            auth_mode: "hs256_dev",
        }),
    });
    let token = verifier
        .issue_token(
            &Principal::from_verified(Uuid::new_v4(), "test".into(), [Role::Admin]).unwrap(),
            300,
        )
        .unwrap();
    let call = |body: serde_json::Value, auth: bool| {
        let mut builder =
            HttpRequest::post("/api/ai/artifacts").header("Content-Type", "application/json");
        if auth {
            builder = builder.header(header::AUTHORIZATION, format!("Bearer {token}"));
        }
        router
            .clone()
            .oneshot(builder.body(Body::from(body.to_string())).unwrap())
    };
    assert_eq!(
        call(sample(), false).await.unwrap().status(),
        StatusCode::UNAUTHORIZED
    );
    let mut denied = sample();
    denied["column"] = json!("private");
    assert_eq!(
        call(denied, true).await.unwrap().status(),
        StatusCode::FORBIDDEN
    );
    let mut secret = sample();
    secret["api_key"] = json!("fake");
    assert_eq!(
        call(secret, true).await.unwrap().status(),
        StatusCode::BAD_REQUEST
    );
    let res = call(sample(), true).await.unwrap();
    assert_eq!(res.status(), StatusCode::OK);
    assert_eq!(res.headers()[header::CACHE_CONTROL], "private, no-store");
    assert_eq!(res.headers()[header::CONTENT_TYPE], Format::Xlsx.info().1);
    assert!(res
        .into_body()
        .collect()
        .await
        .unwrap()
        .to_bytes()
        .starts_with(b"PK"));
}
