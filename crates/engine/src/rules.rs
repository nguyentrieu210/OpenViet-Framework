//! Versioned GoRules ZEN decision evaluation using exact decimal parsing.
use crate::error::{EngineError, Result};
use rust_decimal::{prelude::ToPrimitive, Decimal};
use serde_json::{json, Value};
use std::{str::FromStr, sync::Arc};
use zen_engine::{model::DecisionContent, DecisionEngine};

const THRESHOLD_APPROVAL_V1: &str = include_str!("../rules/threshold-approval-v1.json");

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RoutingDecision {
    pub required_role: String,
    pub rule_version: i32,
}

fn parse_positive_whole_amount(raw: &str) -> Result<i64> {
    let val = Decimal::from_str(raw)
        .map_err(|_| EngineError::BadRequest("invalid exact decimal amount".into()))?;
    if val.fract() != Decimal::ZERO
        || val <= Decimal::ZERO
        || val > Decimal::from(1_000_000_000_000_i64)
    {
        return Err(EngineError::BadRequest(
            "amount must be a positive whole number <= 1,000,000,000,000".into(),
        ));
    }
    val.to_i64()
        .ok_or_else(|| EngineError::BadRequest("amount out of range".into()))
}

pub async fn evaluate_routing_rule(rule_id: &str, data: &Value) -> Result<RoutingDecision> {
    match rule_id {
        "threshold-approval-v1" | "expense-approval-v1" => {
            let raw_amount = data
                .get("amount")
                .or_else(|| data.get("amount_vnd"))
                .and_then(|v| v.as_str())
                .ok_or_else(|| {
                    EngineError::BadRequest(
                        "routing rule requires decimal string field 'amount' (or 'amount_vnd')"
                            .into(),
                    )
                })?;
            let amount = parse_positive_whole_amount(raw_amount)?;
            // Run zen-engine inside spawn_blocking so Axum handlers remain Send and non-blocking.
            tokio::task::spawn_blocking(move || {
                let rt = tokio::runtime::Builder::new_current_thread()
                    .enable_all()
                    .build()
                    .map_err(|e| EngineError::Internal(e.to_string()))?;
                rt.block_on(async move {
                    let content: DecisionContent = serde_json::from_str(THRESHOLD_APPROVAL_V1)
                        .map_err(|e| EngineError::Internal(e.to_string()))?;
                    let engine = DecisionEngine::default();
                    let decision = engine
                        .create_decision(Arc::new(content))
                        .map_err(|e| EngineError::Internal(e.to_string()))?;
                    let evaluated = decision
                        .evaluate(json!({ "amount": amount }).into())
                        .await
                        .map_err(|e| EngineError::Internal(e.to_string()))?;
                    let result_val = serde_json::to_value(&evaluated.result)
                        .map_err(|e| EngineError::Internal(e.to_string()))?;
                    match result_val.get("required_role").and_then(|v| v.as_str()) {
                        Some("approver") => Ok(RoutingDecision {
                            required_role: "approver".into(),
                            rule_version: 1,
                        }),
                        Some("admin") => Ok(RoutingDecision {
                            required_role: "admin".into(),
                            rule_version: 1,
                        }),
                        _ => Err(EngineError::Internal(
                            "routing rule returned invalid required_role".into(),
                        )),
                    }
                })
            })
            .await
            .map_err(|e| EngineError::Internal(e.to_string()))?
        }
        other => Err(EngineError::Internal(format!(
            "unknown workflow routing_rule: {other}"
        ))),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn threshold_approval_v1_routes_by_exact_threshold() {
        let low = evaluate_routing_rule("threshold-approval-v1", &json!({"amount": "9999999"}))
            .await
            .unwrap();
        assert_eq!(low.required_role, "approver");
        assert_eq!(low.rule_version, 1);

        let high = evaluate_routing_rule("threshold-approval-v1", &json!({"amount": "10000000"}))
            .await
            .unwrap();
        assert_eq!(high.required_role, "admin");
        assert_eq!(high.rule_version, 1);

        let alias =
            evaluate_routing_rule("expense-approval-v1", &json!({"amount_vnd": "10000000"}))
                .await
                .unwrap();
        assert_eq!(alias.required_role, "admin");

        assert!(
            evaluate_routing_rule("threshold-approval-v1", &json!({"amount": "0"}))
                .await
                .is_err()
        );
        assert!(evaluate_routing_rule("unknown-rule", &json!({}))
            .await
            .is_err());
    }
}
