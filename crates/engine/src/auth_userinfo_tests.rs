use super::*;
use std::io::{Read, Write};
use std::net::TcpListener;
use std::thread;

fn fixture(status: &str, body: String, extra: &str) -> (String, thread::JoinHandle<()>) {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let origin = format!("http://{}", listener.local_addr().unwrap());
    let response=format!("HTTP/1.1 {status}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n{extra}\r\n{body}",body.len());
    let handle = thread::spawn(move || {
        let (mut stream, _) = listener.accept().unwrap();
        stream
            .set_read_timeout(Some(Duration::from_secs(5)))
            .unwrap();
        let mut request = [0u8; 4096];
        let size = stream.read(&mut request).unwrap();
        let request = String::from_utf8_lossy(&request[..size]).to_ascii_lowercase();
        assert!(request.starts_with("get /userinfo http/1.1"));
        assert!(request.contains("authorization: bearer profile-fixture-token"));
        let _ = stream.write_all(response.as_bytes());
    });
    (origin, handle)
}
fn identity(issuer: &str) -> VerifiedIdentity {
    VerifiedIdentity::from_verified(
        issuer.into(),
        "verified-sub".into(),
        None,
        false,
        None,
        Utc::now() + chrono::Duration::minutes(5),
        None,
    )
    .unwrap()
}
fn verifier(issuer: &str) -> OidcJwksVerifier {
    OidcJwksVerifier::from_jwks_json(r#"{"keys":[]}"#, issuer, "ovf-test").unwrap()
}
#[tokio::test]
async fn userinfo_checks_subject_boolean_and_missing_email() {
    for (body, expected) in [
        (
            r#"{"sub":"verified-sub","email":"person@example.test","email_verified":true}"#,
            Some(true),
        ),
        (
            r#"{"sub":"verified-sub","email":"person@example.test","email_verified":false}"#,
            Some(false),
        ),
        (
            r#"{"sub":"verified-sub","email_verified":true}"#,
            Some(false),
        ),
        (
            r#"{"sub":"verified-sub","email":"person@example.test","email_verified":"true"}"#,
            None,
        ),
        (
            r#"{"sub":"other-sub","email":"person@example.test","email_verified":true}"#,
            None,
        ),
    ] {
        let (origin, server) = fixture("200 OK", body.into(), "");
        let verifier = verifier(&origin)
            .with_userinfo_endpoint(format!("{origin}/userinfo"), true)
            .unwrap();
        let result = verifier
            .load_userinfo(identity(&origin), "profile-fixture-token")
            .await;
        server.join().unwrap();
        match expected {
            Some(expected) => assert_eq!(result.unwrap().email_verified(), expected),
            None => assert!(result.is_err()),
        }
    }
}
#[tokio::test]
async fn userinfo_does_not_follow_redirects_or_accept_oversize_profiles() {
    let (origin, server) = fixture(
        "302 Found",
        "".into(),
        "Location: http://127.0.0.1:1/steal\r\n",
    );
    let verifier = verifier(&origin)
        .with_userinfo_endpoint(format!("{origin}/userinfo"), true)
        .unwrap();
    assert!(verifier
        .load_userinfo(identity(&origin), "profile-fixture-token")
        .await
        .is_err());
    server.join().unwrap();
    let (origin, server) = fixture("200 OK", "x".repeat(65_537), "");
    let verifier = super::userinfo_tests::verifier(&origin)
        .with_userinfo_endpoint(format!("{origin}/userinfo"), true)
        .unwrap();
    assert!(verifier
        .load_userinfo(identity(&origin), "profile-fixture-token")
        .await
        .is_err());
    server.join().unwrap();
}
#[test]
fn userinfo_endpoint_requires_same_secure_origin() {
    for endpoint in [
        "https://another.example.test/userinfo",
        "https://user:password@id.example.test/userinfo",
        "https://id.example.test/userinfo?token=bad",
        "https://id.example.test/userinfo#fragment",
        "http://id.example.test/userinfo",
    ] {
        assert!(verifier("https://id.example.test")
            .with_userinfo_endpoint(endpoint.into(), false)
            .is_err());
    }
    assert!(verifier("http://127.0.0.1:8001")
        .with_userinfo_endpoint("http://127.0.0.1:8001/userinfo".into(), false)
        .is_err());
    assert!(verifier("http://localhost.evil.test")
        .with_userinfo_endpoint("http://localhost.evil.test/userinfo".into(), true)
        .is_err());
    assert!(verifier("https://id.example.test")
        .with_userinfo_endpoint("https://id.example.test/userinfo".into(), false)
        .is_ok());
}
