//! The external key authorizes only the metered text gateway, never a normal API session.
use super::{error, unavailable, Account, Result, Vault};
use crate::{organizations::bearer, require_runtime, AppState};
use axum::{
    extract::State,
    http::{HeaderMap, StatusCode},
    Json,
};
use ovf_engine::blob::sha256_hex;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use uuid::Uuid;

#[derive(Serialize, Deserialize)]
struct Binding {
    tenant: Uuid,
    member: String,
    account: String,
}

fn unauthorized() -> crate::ApiError {
    error(StatusCode::UNAUTHORIZED, "Invalid AI key")
}
fn current(account: &str) -> String {
    format!("ai/current/{account}")
}
fn record(digest: &str) -> String {
    format!("ai/key/{digest}")
}
async fn binding(state: &AppState, headers: &HeaderMap) -> Result<Binding> {
    let actor = Account::from(state, headers).await?.actor;
    if !actor.can_access_workbench() {
        return Err(unauthorized());
    }
    let identity = crate::organizations::identity(require_runtime(state)?, headers).await?;
    Ok(Binding {
        tenant: actor.tenant_id(),
        member: actor.user_id().to_owned(),
        account: identity.identity_key().to_owned(),
    })
}
pub(super) async fn status(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> Result<Json<Value>> {
    let token = bearer(&headers)?;
    let vault = Vault::configured().ok_or_else(unavailable)?;
    let external = token.starts_with("ovai_");
    let account = if external {
        if token.len() != 69 {
            return Err(unauthorized());
        }
        let hash = sha256_hex(token.as_bytes());
        let data = vault.read(&record(&hash)).map_err(|_| unauthorized())?;
        let b: Binding = serde_json::from_str(&data).map_err(|_| unauthorized())?;
        if vault
            .read(&current(&b.account))
            .map_err(|_| unauthorized())?
            .as_str()
            != hash
        {
            return Err(unauthorized());
        }
        let rt = require_runtime(&state)?;
        rt.service
            .check_gateway_member(
                b.tenant,
                &b.member,
                &b.account,
                rt.verifier.expected_issuer(),
            )
            .await?;
        b.account
    } else {
        binding(&state, &headers).await?.account
    };
    Ok(Json(
        json!({"account":sha256_hex(format!("gateway/v1/{account}").as_bytes()),"external":external,"issued":vault.path(&current(&account)).is_file()}),
    ))
}
pub(super) async fn issue(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> Result<Json<Value>> {
    let b = binding(&state, &headers).await?;
    let rt = require_runtime(&state)?;
    rt.service
        .check_gateway_member(
            b.tenant,
            &b.member,
            &b.account,
            rt.verifier.expected_issuer(),
        )
        .await?;
    let vault = Vault::configured().ok_or_else(unavailable)?;
    let key = format!(
        "ovai_{}{}",
        Uuid::new_v4().simple(),
        Uuid::new_v4().simple()
    );
    let hash = sha256_hex(key.as_bytes());
    let slot = current(&b.account);
    let old = vault.read(&slot).ok();
    vault.save(
        &record(&hash),
        &serde_json::to_string(&b).map_err(|_| unavailable())?,
    )?;
    vault.save(&slot, &hash)?;
    if let Some(old) = old {
        let _ = vault.remove(&record(&old));
    }
    Ok(Json(json!({"key":key})))
}
pub(super) async fn revoke(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> Result<Json<Value>> {
    let b = binding(&state, &headers).await?;
    let vault = Vault::configured().ok_or_else(unavailable)?;
    let slot = current(&b.account);
    let old = vault.read(&slot).ok();
    vault.remove(&slot)?;
    if let Some(old) = old {
        let _ = vault.remove(&record(&old));
    }
    Ok(Json(json!({"issued":false})))
}
