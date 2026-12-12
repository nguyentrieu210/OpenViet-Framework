//! Optional Stripe adapter. Prices/return URLs are operator-controlled; redirects never grant access.
use crate::{
    blob::sha256_hex,
    marketplace::{BillingEvent, Entitlement},
    EngineError, Result,
};
use chrono::DateTime;
use hmac::{Hmac, Mac};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use sha2::Sha256;
use std::{collections::BTreeMap, time::Duration};
use uuid::Uuid;

#[derive(Clone)]
pub struct StripeBilling {
    api_key: String,
    webhook_secret: String,
    api_base: String,
    return_url: String,
    pub prices: BTreeMap<String, String>,
    live_mode: bool,
    client: reqwest::Client,
}
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct CheckoutInput {
    pub app_id: String,
    pub request_id: Uuid,
}
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct HostedSession {
    pub id: String,
    pub url: String,
}
fn bad(message: impl Into<String>) -> EngineError {
    EngineError::BadRequest(message.into())
}
impl StripeBilling {
    pub fn from_env() -> Result<Option<Self>> {
        let Ok(api_key) = std::env::var("OVF_STRIPE_API_KEY") else {
            return Ok(None);
        };
        if api_key.trim().is_empty() {
            return Ok(None);
        }
        let webhook_secret = std::env::var("OVF_STRIPE_WEBHOOK_SECRET")
            .map_err(|_| bad("Stripe webhook secret required"))?;
        let return_url = std::env::var("OVF_MARKETPLACE_RETURN_URL")
            .map_err(|_| bad("marketplace return URL required"))?;
        let parsed =
            url::Url::parse(&return_url).map_err(|_| bad("invalid marketplace return URL"))?;
        if parsed.scheme() != "https"
            || parsed.host_str().is_none()
            || !parsed.username().is_empty()
            || parsed.password().is_some()
            || webhook_secret.len() < 16
        {
            return Err(bad(
                "billing requires verified HTTPS return URL and webhook secret",
            ));
        }
        let prices: BTreeMap<String, String> = serde_json::from_str(
            &std::env::var("OVF_STRIPE_PRICE_MAP")
                .map_err(|_| bad("Stripe server price map required"))?,
        )
        .map_err(|_| bad("invalid Stripe price map"))?;
        if prices.len() > 100
            || prices.iter().any(|(app, price)| {
                app.is_empty() || !price.starts_with("price_") || price.len() > 100
            })
        {
            return Err(bad("invalid server price mapping"));
        }
        let live_mode = api_key.starts_with("sk_live_");
        if !live_mode && !api_key.starts_with("sk_test_") {
            return Err(bad("Stripe key must explicitly identify test or live mode"));
        }
        Ok(Some(Self {
            api_key,
            webhook_secret,
            api_base: "https://api.stripe.com".into(),
            return_url,
            prices,
            live_mode,
            client: reqwest::Client::builder()
                .timeout(Duration::from_secs(12))
                .redirect(reqwest::redirect::Policy::none())
                .build()
                .map_err(|e| bad(e.to_string()))?,
        }))
    }
    async fn post(
        &self,
        path: &str,
        fields: &[(String, String)],
        key: Option<String>,
        allowed_host: &str,
    ) -> Result<HostedSession> {
        let mut request = self
            .client
            .post(format!("{}{path}", self.api_base))
            .basic_auth(&self.api_key, Some(""))
            .header("Stripe-Version", "2025-03-31.basil")
            .form(fields);
        if let Some(key) = key {
            request = request.header("Idempotency-Key", key);
        }
        let mut response = request
            .send()
            .await
            .map_err(|_| bad("payment provider is unavailable"))?;
        if !response.status().is_success() {
            return Err(bad(
                "payment provider rejected the request; check server billing configuration",
            ));
        }
        if response.content_length().is_some_and(|n| n > 1024 * 1024) {
            return Err(bad("provider response too large"));
        }
        let mut body = Vec::new();
        while let Some(chunk) = response
            .chunk()
            .await
            .map_err(|_| bad("invalid payment provider response"))?
        {
            if body.len() + chunk.len() > 1024 * 1024 {
                return Err(bad("provider response too large"));
            }
            body.extend_from_slice(&chunk);
        }
        let value: Value =
            serde_json::from_slice(&body).map_err(|_| bad("invalid payment provider response"))?;
        let session: HostedSession =
            serde_json::from_value(value).map_err(|_| bad("provider session is incomplete"))?;
        let url = url::Url::parse(&session.url).map_err(|_| bad("invalid provider redirect"))?;
        if url.scheme() != "https"
            || url.host_str() != Some(allowed_host)
            || !url.username().is_empty()
            || url.password().is_some()
        {
            return Err(bad("unexpected payment provider redirect"));
        }
        Ok(session)
    }
    pub async fn checkout(&self, tenant: Uuid, input: &CheckoutInput) -> Result<HostedSession> {
        let price = self
            .prices
            .get(&input.app_id)
            .ok_or_else(|| bad("application has no configured price"))?;
        let fields = vec![
            ("mode".into(), "subscription".into()),
            ("line_items[0][price]".into(), price.clone()),
            ("line_items[0][quantity]".into(), "1".into()),
            ("client_reference_id".into(), tenant.to_string()),
            ("success_url".into(), self.return_url.clone()),
            ("cancel_url".into(), self.return_url.clone()),
            ("metadata[tenant_id]".into(), tenant.to_string()),
            ("metadata[app_id]".into(), input.app_id.clone()),
            (
                "subscription_data[metadata][tenant_id]".into(),
                tenant.to_string(),
            ),
            (
                "subscription_data[metadata][app_id]".into(),
                input.app_id.clone(),
            ),
        ];
        self.post(
            "/v1/checkout/sessions",
            &fields,
            Some(format!(
                "ovf:{tenant}:{}:{}",
                input.app_id, input.request_id
            )),
            "checkout.stripe.com",
        )
        .await
    }
    pub async fn customer_portal(&self, customer: &str) -> Result<HostedSession> {
        if !customer.starts_with("cus_") || customer.len() > 100 {
            return Err(bad("invalid billing customer"));
        }
        self.post(
            "/v1/billing_portal/sessions",
            &[
                ("customer".into(), customer.into()),
                ("return_url".into(), self.return_url.clone()),
            ],
            None,
            "billing.stripe.com",
        )
        .await
    }
    pub fn verify_event(
        &self,
        header: &str,
        body: &[u8],
        now: i64,
    ) -> Result<Option<BillingEvent>> {
        if header.len() > 4096 || body.len() > 512 * 1024 {
            return Err(bad("billing webhook exceeds limits"));
        }
        let timestamps = header
            .split(',')
            .filter_map(|part| part.trim().strip_prefix("t="))
            .collect::<Vec<_>>();
        if timestamps.len() != 1 {
            return Err(bad("invalid Stripe signature timestamp"));
        }
        let timestamp = timestamps[0]
            .parse::<i64>()
            .map_err(|_| bad("invalid Stripe timestamp"))?;
        if now.abs_diff(timestamp) > 300 {
            return Err(bad("Stripe signature timestamp expired"));
        }
        let mut signed = timestamp.to_string().into_bytes();
        signed.push(b'.');
        signed.extend_from_slice(body);
        let valid = header
            .split(',')
            .filter_map(|part| part.trim().strip_prefix("v1="))
            .take(5)
            .any(|hex| {
                if !hex.is_ascii() || hex.len() != 64 {
                    return false;
                }
                let bytes = (0..32)
                    .map(|i| u8::from_str_radix(&hex[i * 2..i * 2 + 2], 16))
                    .collect::<std::result::Result<Vec<_>, _>>();
                let Ok(bytes) = bytes else {
                    return false;
                };
                let Ok(mut mac) = Hmac::<Sha256>::new_from_slice(self.webhook_secret.as_bytes())
                else {
                    return false;
                };
                mac.update(&signed);
                mac.verify_slice(&bytes).is_ok()
            });
        if !valid {
            return Err(bad("Stripe signature verification failed"));
        }
        let event: Value =
            serde_json::from_slice(body).map_err(|_| bad("invalid Stripe event JSON"))?;
        if event["livemode"].as_bool() != Some(self.live_mode) {
            return Err(bad("billing event mode mismatch"));
        }
        let kind = event["type"].as_str().unwrap_or("");
        if !matches!(
            kind,
            "customer.subscription.created"
                | "customer.subscription.updated"
                | "customer.subscription.deleted"
        ) {
            return Ok(None);
        }
        let object = &event["data"]["object"];
        let app = object["metadata"]["app_id"]
            .as_str()
            .ok_or_else(|| bad("subscription app metadata required"))?;
        let tenant = object["metadata"]["tenant_id"]
            .as_str()
            .and_then(|s| Uuid::parse_str(s).ok())
            .ok_or_else(|| bad("subscription tenant metadata required"))?;
        let expected_price = self
            .prices
            .get(app)
            .ok_or_else(|| bad("subscription price not configured"))?;
        let items = object["items"]["data"]
            .as_array()
            .ok_or_else(|| bad("subscription price items required"))?;
        let matching = items
            .iter()
            .filter(|item| item["price"]["id"].as_str() == Some(expected_price.as_str()))
            .collect::<Vec<_>>();
        if matching.len() != 1 || matching[0]["quantity"].as_u64() != Some(1) {
            return Err(bad("subscription price/quantity mismatch"));
        }
        let expires = matching[0]["current_period_end"]
            .as_i64()
            .and_then(|value| DateTime::from_timestamp(value, 0))
            .ok_or_else(|| bad("subscription item period end required"))?;
        let status = if kind.ends_with(".deleted") {
            "canceled"
        } else {
            object["status"]
                .as_str()
                .ok_or_else(|| bad("subscription status missing"))?
        };
        if !matches!(
            status,
            "active"
                | "trialing"
                | "past_due"
                | "canceled"
                | "unpaid"
                | "incomplete"
                | "incomplete_expired"
                | "paused"
        ) {
            return Err(bad("unrecognized subscription status"));
        }
        let event_id = event["id"]
            .as_str()
            .filter(|v| v.starts_with("evt_") && v.len() <= 100)
            .ok_or_else(|| bad("invalid billing event id"))?;
        let subscription = object["id"]
            .as_str()
            .filter(|v| v.starts_with("sub_") && v.len() <= 100)
            .ok_or_else(|| bad("invalid subscription id"))?;
        let customer = object["customer"]
            .as_str()
            .filter(|v| v.starts_with("cus_") && v.len() <= 100)
            .ok_or_else(|| bad("invalid customer id"))?;
        let created = event["created"]
            .as_i64()
            .filter(|n| *n > 0 && *n <= now + 300)
            .ok_or_else(|| bad("invalid event creation time"))?;
        let subscription_created = object["created"]
            .as_i64()
            .filter(|n| *n > 0 && *n <= created)
            .ok_or_else(|| bad("invalid subscription creation time"))?;
        Ok(Some(BillingEvent {
            event_id: event_id.into(),
            payload_sha256: sha256_hex(body),
            entitlement: Entitlement {
                tenant_id: tenant,
                app_id: app.into(),
                subscription_id: subscription.into(),
                customer_id: customer.into(),
                subscription_created,
                status: status.into(),
                expires_at: expires,
                event_created: created,
                event_id: event_id.into(),
            },
        }))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    fn provider() -> StripeBilling {
        StripeBilling {
            api_key: "sk_test_local_fake_only".into(),
            webhook_secret: "whsec_local_fixture_not_a_credential".into(),
            api_base: "https://api.stripe.com".into(),
            return_url: "https://example.test/marketplace".into(),
            prices: BTreeMap::from([("market_app".into(), "price_configured".into())]),
            live_mode: false,
            client: reqwest::Client::builder()
                .timeout(Duration::from_secs(5))
                .redirect(reqwest::redirect::Policy::none())
                .build()
                .unwrap(),
        }
    }
    fn body(tenant: Uuid, now: i64) -> Value {
        json!({"id":"evt_test","type":"customer.subscription.updated","created":now,"livemode":false,"data":{"object":{
            "id":"sub_test","customer":"cus_test","created":now-100,"status":"active","metadata":{"tenant_id":tenant,"app_id":"market_app"},
            "items":{"data":[{"price":{"id":"price_configured"},"quantity":1,"current_period_end":now+86400}]}
        }}})
    }
    fn sign(provider: &StripeBilling, body: &[u8], now: i64) -> String {
        let mut mac = Hmac::<Sha256>::new_from_slice(provider.webhook_secret.as_bytes()).unwrap();
        mac.update(format!("{now}.").as_bytes());
        mac.update(body);
        format!(
            "t={now},v1={}",
            mac.finalize()
                .into_bytes()
                .iter()
                .map(|b| format!("{b:02x}"))
                .collect::<String>()
        )
    }
    #[test]
    fn raw_signed_subscription_maps_exact_price_and_rejects_tamper_replay_and_wrong_mode() {
        let p = provider();
        let now = 1_800_000_000;
        let tenant = Uuid::new_v4();
        let value = body(tenant, now);
        let bytes = serde_json::to_vec(&value).unwrap();
        let signature = sign(&p, &bytes, now);
        let event = p.verify_event(&signature, &bytes, now).unwrap().unwrap();
        assert_eq!(event.entitlement.tenant_id, tenant);
        assert_eq!(event.entitlement.status, "active");
        assert!(p.verify_event(&signature, &bytes, now + 301).is_err());
        let mut changed = bytes.clone();
        changed.push(b' ');
        assert!(p.verify_event(&signature, &changed, now).is_err());
        assert!(p
            .verify_event(&format!("t={now},v1={}", "é".repeat(32)), &bytes, now)
            .is_err());
        let mut wrong = value.clone();
        wrong["data"]["object"]["items"]["data"][0]["price"]["id"] = json!("price_unmapped");
        let bytes = serde_json::to_vec(&wrong).unwrap();
        assert!(p.verify_event(&sign(&p, &bytes, now), &bytes, now).is_err());
        let mut mode = value.clone();
        mode["livemode"] = json!(true);
        let bytes = serde_json::to_vec(&mode).unwrap();
        assert!(p.verify_event(&sign(&p, &bytes, now), &bytes, now).is_err());
        let mut redirect = value;
        redirect["type"] = json!("checkout.session.completed");
        let bytes = serde_json::to_vec(&redirect).unwrap();
        assert!(
            p.verify_event(&sign(&p, &bytes, now), &bytes, now)
                .unwrap()
                .is_none(),
            "checkout redirects/completion do not grant subscriptions"
        );
        assert!(serde_json::from_value::<CheckoutInput>(
            json!({"app_id":"market_app","request_id":Uuid::new_v4(),"price":"price_attacker"})
        )
        .is_err());
    }
    #[tokio::test]
    async fn checkout_calls_local_fake_provider_with_fixed_price_and_idempotency() {
        use std::io::{Read, Write};
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let address = listener.local_addr().unwrap();
        let tenant = Uuid::new_v4();
        let server = std::thread::spawn(move || {
            let (mut stream, _) = listener.accept().unwrap();
            stream
                .set_read_timeout(Some(Duration::from_secs(5)))
                .unwrap();
            let mut bytes = Vec::new();
            let mut buffer = [0u8; 2048];
            loop {
                let n = stream.read(&mut buffer).unwrap();
                if n == 0 {
                    break;
                }
                bytes.extend_from_slice(&buffer[..n]);
                if let Some(split) = bytes.windows(4).position(|w| w == b"\r\n\r\n") {
                    let head = String::from_utf8_lossy(&bytes[..split]).to_lowercase();
                    let length = head
                        .lines()
                        .find_map(|line| {
                            line.strip_prefix("content-length:")
                                .and_then(|v| v.trim().parse::<usize>().ok())
                        })
                        .unwrap_or(0);
                    if bytes.len() >= split + 4 + length {
                        break;
                    }
                }
            }
            let request = String::from_utf8(bytes).unwrap();
            assert!(request.starts_with("POST /v1/checkout/sessions"));
            assert!(request.to_lowercase().contains("idempotency-key: ovf:"));
            assert!(request.contains("line_items%5B0%5D%5Bprice%5D=price_configured"));
            assert!(request.contains(&format!(
                "subscription_data%5Bmetadata%5D%5Btenant_id%5D={tenant}"
            )));
            let body = r#"{"id":"cs_test_local","url":"https://checkout.stripe.com/c/pay/local"}"#;
            write!(stream,"HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",body.len()).unwrap();
        });
        let mut p = provider();
        p.api_base = format!("http://{address}");
        let session = p
            .checkout(
                tenant,
                &CheckoutInput {
                    app_id: "market_app".into(),
                    request_id: Uuid::new_v4(),
                },
            )
            .await
            .unwrap();
        assert_eq!(session.id, "cs_test_local");
        server.join().unwrap();
    }
}
