//! Optional product rules. The server freezes the matching reviewers on submission.
use crate::{EngineError, Result};
use bigdecimal::BigDecimal;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::BTreeSet;
use std::str::FromStr;

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ApprovalLevel {
    pub minimum: String,
    pub reviewer: String,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ApprovalRule {
    pub app: String,
    pub doctype: String,
    pub amount_field: String,
    pub version: i64,
    pub levels: Vec<ApprovalLevel>,
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
pub struct ApprovalChain {
    pub version: i64,
    pub reviewers: Vec<String>,
    /// Number of approvals committed by this submission.
    pub completed: usize,
}

impl ApprovalChain {
    pub(crate) fn can_review(&self, user: &str) -> bool {
        self.reviewers
            .get(self.completed)
            .is_some_and(|id| id == user)
    }

    pub(crate) fn more_after_this(&self) -> bool {
        self.completed + 1 < self.reviewers.len()
    }
}

impl ApprovalRule {
    pub fn validate(levels: &[ApprovalLevel]) -> Result<()> {
        let mut previous = None;
        let mut seen = BTreeSet::new();
        if levels.len() > 5 {
            return Err(EngineError::BadRequest("Tối đa 5 cấp duyệt.".into()));
        }
        for level in levels {
            let invalid = || {
                EngineError::BadRequest(
                    "Ngưỡng phải là số nguyên VND tăng dần, người duyệt không được trùng.".into(),
                )
            };
            if level.minimum.len() > 24
                || !level.minimum.bytes().all(|b| b.is_ascii_digit())
                || level.reviewer.trim().is_empty()
                || !seen.insert(&level.reviewer)
            {
                return Err(invalid());
            }
            let amount = level.minimum.parse::<u128>().map_err(|_| invalid())?;
            if previous.is_some_and(|p| amount <= p) {
                return Err(invalid());
            }
            previous = Some(amount);
        }
        Ok(())
    }

    fn amount(&self, data: &Value) -> Result<BigDecimal> {
        let invalid = || {
            EngineError::BadRequest(
                "Không xác định được giá trị chứng từ để phân cấp duyệt.".into(),
            )
        };
        let value = data.get(&self.amount_field).ok_or_else(invalid)?;
        let amount = match value {
            Value::String(s) => BigDecimal::from_str(s).map_err(|_| invalid())?,
            Value::Number(n) if n.is_i64() || n.is_u64() => {
                BigDecimal::from_str(&n.to_string()).map_err(|_| invalid())?
            }
            _ => return Err(invalid()),
        }
        .abs();
        Ok(amount)
    }

    /// Only product workflows that explicitly declare a direct transition use this.
    /// An empty reviewer list on a server-issued rule means review is off.
    pub(crate) fn allows_direct(&self, data: &Value) -> Result<bool> {
        Self::validate(&self.levels)?;
        let Some(first) = self.levels.first() else { return Ok(true) };
        let minimum = BigDecimal::from_str(&first.minimum).map_err(|_| EngineError::Denied)?;
        Ok(self.amount(data)? < minimum)
    }

    pub(crate) fn route(
        &self,
        data: &Value,
        owner: &str,
        sender: &str,
    ) -> Result<Option<ApprovalChain>> {
        Self::validate(&self.levels)?;
        if self.levels.is_empty() { return Ok(None); }
        let amount = self.amount(data)?;
        let invalid = || EngineError::BadRequest("Ngưỡng duyệt không hợp lệ.".into());
        let mut reviewers = vec![];
        for level in &self.levels {
            if amount < BigDecimal::from_str(&level.minimum).map_err(|_| invalid())? {
                break;
            }
            if level.reviewer == owner || level.reviewer == sender {
                return Err(EngineError::BadRequest(
                    "Người lập hoặc gửi phiếu không thể nằm trong danh sách duyệt.".into(),
                ));
            }
            reviewers.push(level.reviewer.clone());
        }
        Ok((!reviewers.is_empty()).then_some(ApprovalChain {
            version: self.version,
            reviewers,
            completed: 0,
        }))
    }
}
