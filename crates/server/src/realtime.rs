use crate::{authenticate, require_runtime, ApiError, AppState, DocumentRuntime};
use axum::{
    extract::State,
    http::{header, HeaderMap},
    response::sse::{Event, KeepAlive, Sse},
};
use futures_util::stream::{self, Stream};
use ovf_engine::RealtimeEvent;
use std::{convert::Infallible, time::Duration};
use tokio::{
    sync::broadcast::{error::RecvError, Receiver},
    time::{self, Instant, Interval, MissedTickBehavior},
};
use uuid::Uuid;

const RECHECK_INTERVAL: Duration = Duration::from_secs(15);

struct Subscription {
    runtime: DocumentRuntime,
    credentials: HeaderMap,
    tenant_id: Uuid,
    user_id: String,
    events: Receiver<RealtimeEvent>,
    recheck: Interval,
}

pub(crate) async fn events(
    State(state): State<AppState>,
    mut headers: HeaderMap,
) -> Result<Sse<impl Stream<Item = Result<Event, Infallible>>>, ApiError> {
    let runtime = require_runtime(&state)?.clone();
    let actor = authenticate(&runtime, &headers).await?;
    let mut credentials = HeaderMap::new();
    if let Some(bearer) = headers.remove(header::AUTHORIZATION) {
        credentials.insert(header::AUTHORIZATION, bearer);
    }
    let mut recheck = time::interval_at(Instant::now() + RECHECK_INTERVAL, RECHECK_INTERVAL);
    recheck.set_missed_tick_behavior(MissedTickBehavior::Skip);

    let subscription = Subscription {
        events: runtime.service.subscribe_events(),
        tenant_id: actor.tenant_id(),
        user_id: actor.user_id().into(),
        runtime,
        credentials,
        recheck,
    };
    // Poll the event and authorization together without a queue of frames that
    // passed authorization earlier and could outlive the subscriber's access.
    Ok(
        Sse::new(stream::unfold(subscription, next_event)).keep_alive(
            KeepAlive::new()
                .interval(RECHECK_INTERVAL)
                .text("keep-alive"),
        ),
    )
}

async fn next_event(
    mut subscription: Subscription,
) -> Option<(Result<Event, Infallible>, Subscription)> {
    loop {
        let candidate = tokio::select! {
            biased;
            _ = subscription.recheck.tick() => None,
            received = subscription.events.recv() => match received {
                Ok(event) if event.tenant_id == subscription.tenant_id => Some(event),
                Ok(_) | Err(RecvError::Lagged(_)) => continue,
                Err(RecvError::Closed) => return None,
            },
        };
        let current = authenticate(&subscription.runtime, &subscription.credentials)
            .await
            .ok()?;
        if current.tenant_id() != subscription.tenant_id
            || current.user_id() != subscription.user_id.as_str()
        {
            return None;
        }
        let Some(event) = candidate else { continue };
        // Use the same Read path as GET /api/docs, including current app
        // installation, DocType permissions, record scope, and explicit shares.
        if subscription
            .runtime
            .service
            .read(&current, &event.app, &event.doctype, event.document_id)
            .await
            .is_err()
        {
            continue;
        }
        if let Ok(frame) = Event::default()
            .event(event.event_type.as_str())
            .json_data(&event)
        {
            return Some((Ok(frame), subscription));
        }
    }
}
