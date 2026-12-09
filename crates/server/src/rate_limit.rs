//! Sliding-window per-client/token rate limiter middleware (P1-12).
use axum::{
    extract::{Request, State},
    http::{header, HeaderValue, StatusCode},
    middleware::Next,
    response::{IntoResponse, Response},
    Json,
};
use serde_json::json;
use std::{
    collections::{hash_map::DefaultHasher, HashMap, VecDeque},
    env,
    hash::{Hash, Hasher},
    sync::{Arc, Mutex},
    time::{Duration, Instant},
};

const WINDOW: Duration = Duration::from_secs(60);
const MAX_TRACKED_KEYS: usize = 4096;

#[derive(Clone)]
pub struct RateLimiter {
    max_per_minute: u32,
    buckets: Arc<Mutex<HashMap<u64, VecDeque<Instant>>>>,
}

impl RateLimiter {
    pub fn new(max_per_minute: u32) -> Self {
        Self {
            max_per_minute,
            buckets: Arc::new(Mutex::new(HashMap::new())),
        }
    }

    pub fn from_env() -> Self {
        let max_per_minute = env::var("OVF_RATE_LIMIT_PER_MIN")
            .ok()
            .and_then(|v| v.trim().parse::<u32>().ok())
            .unwrap_or(300);
        Self::new(max_per_minute)
    }

    fn check(&self, key: u64) -> bool {
        if self.max_per_minute == 0 {
            return true;
        }
        let now = Instant::now();
        let Ok(mut map) = self.buckets.lock() else {
            return true;
        };
        if map.len() > MAX_TRACKED_KEYS {
            map.retain(|_, q| {
                while q.front().is_some_and(|t| now.duration_since(*t) >= WINDOW) {
                    q.pop_front();
                }
                !q.is_empty()
            });
        }
        let queue = map.entry(key).or_default();
        while queue
            .front()
            .is_some_and(|t| now.duration_since(*t) >= WINDOW)
        {
            queue.pop_front();
        }
        if queue.len() >= usize::try_from(self.max_per_minute).unwrap_or(usize::MAX) {
            return false;
        }
        queue.push_back(now);
        true
    }
}

fn bucket_key(req: &Request) -> u64 {
    let mut hasher = DefaultHasher::new();
    if let Some(auth) = req
        .headers()
        .get(header::AUTHORIZATION)
        .and_then(|v| v.to_str().ok())
    {
        "auth".hash(&mut hasher);
        auth.hash(&mut hasher);
    } else if let Some(xff) = req
        .headers()
        .get("x-forwarded-for")
        .and_then(|v| v.to_str().ok())
    {
        "xff".hash(&mut hasher);
        xff.split(',')
            .next()
            .unwrap_or(xff)
            .trim()
            .hash(&mut hasher);
    } else {
        "anon".hash(&mut hasher);
    }
    hasher.finish()
}

pub async fn rate_limit_middleware(
    State(limiter): State<RateLimiter>,
    req: Request,
    next: Next,
) -> Response {
    if limiter.max_per_minute == 0
        || req.uri().path() == "/api/health"
        || req.method() == axum::http::Method::OPTIONS
    {
        return next.run(req).await;
    }
    if !limiter.check(bucket_key(&req)) {
        let mut resp = (
            StatusCode::TOO_MANY_REQUESTS,
            Json(json!({
                "error": "rate_limit_exceeded",
                "message": "rate limit exceeded; retry after 60 seconds"
            })),
        )
            .into_response();
        resp.headers_mut()
            .insert(header::RETRY_AFTER, HeaderValue::from_static("60"));
        return resp;
    }
    next.run(req).await
}
