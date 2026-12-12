use crate::{DocumentState, FieldCondition};
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, BTreeSet};

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct WorkflowStateSpec {
    pub name: String,
    pub label: String,
    pub doc_status: DocumentState,
    #[serde(default)]
    pub is_initial: bool,
    #[serde(default)]
    pub is_terminal: bool,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum WorkflowAfterAction {
    NotifyCreator,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct WorkflowTransitionSpec {
    pub action: String,
    pub label: String,
    pub from_state: String,
    pub to_state: String,
    pub allowed_roles: Vec<String>,
    #[serde(default)]
    pub forbid_creator: bool,
    #[serde(default)]
    pub enforce_required_role: bool,
    #[serde(default)]
    pub require_comment: bool,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub conditions: Vec<FieldCondition>,
    /// An omitted list retains the notification behavior of existing workflows.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub after_actions: Option<Vec<WorkflowAfterAction>>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct WorkflowSpec {
    pub version: u32,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub routing_rule: Option<String>,
    pub states: Vec<WorkflowStateSpec>,
    pub transitions: Vec<WorkflowTransitionSpec>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub routing_rules: Vec<WorkflowRoutingRule>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct WorkflowRoutingRule {
    #[serde(default)]
    pub conditions: Vec<FieldCondition>,
    pub required_role: String,
}

fn valid_ident(value: &str) -> bool {
    !value.is_empty()
        && value.len() <= 64
        && value.as_bytes()[0].is_ascii_alphabetic()
        && value
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'_')
}

impl WorkflowSpec {
    pub fn validate(&self, is_submittable: bool) -> Result<(), String> {
        if self.version == 0 {
            return Err("workflow version must be > 0".into());
        }
        if self.states.is_empty() || self.transitions.is_empty() {
            return Err("workflow requires non-empty states and transitions".into());
        }
        if let Some(rule) = &self.routing_rule {
            if rule.trim().is_empty() || rule.len() > 100 {
                return Err("invalid workflow routing_rule".into());
            }
        }
        if self.routing_rule.is_some() && !self.routing_rules.is_empty() {
            return Err("choose either a registered routing_rule or typed routing_rules".into());
        }
        if self.routing_rules.len() > 50 {
            return Err("at most 50 routing rules are allowed".into());
        }
        for (index, rule) in self.routing_rules.iter().enumerate() {
            if rule.required_role.is_empty()
                || rule.required_role.len() > 64
                || !rule
                    .required_role
                    .bytes()
                    .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'_' || b == b'-')
            {
                return Err("invalid routing required_role".into());
            }
            if rule.conditions.is_empty() && index + 1 != self.routing_rules.len() {
                return Err("unconditional routing fallback must be the last rule".into());
            }
        }

        let mut state_map: BTreeMap<&str, &WorkflowStateSpec> = BTreeMap::new();
        let mut initial_count = 0usize;
        for st in &self.states {
            if !valid_ident(&st.name) || st.label.trim().is_empty() {
                return Err(format!("invalid workflow state: {}", st.name));
            }
            if state_map.insert(st.name.as_str(), st).is_some() {
                return Err(format!("duplicate workflow state: {}", st.name));
            }
            if st.doc_status != DocumentState::Draft && !is_submittable {
                return Err(format!(
                    "non-submittable DocType cannot declare {:?} workflow state: {}",
                    st.doc_status, st.name
                ));
            }
            if st.is_initial {
                if st.doc_status != DocumentState::Draft || st.is_terminal {
                    return Err(format!(
                        "initial workflow state {} must be non-terminal draft",
                        st.name
                    ));
                }
                initial_count += 1;
            }
        }
        if initial_count != 1 {
            return Err("workflow must declare exactly one initial state".into());
        }

        let mut seen_edges: BTreeSet<(&str, &str)> = BTreeSet::new();
        for tr in &self.transitions {
            if !valid_ident(&tr.action) || tr.label.trim().is_empty() {
                return Err(format!("invalid workflow action: {}", tr.action));
            }
            if tr
                .after_actions
                .as_ref()
                .is_some_and(|actions| actions.len() > 1)
            {
                return Err(format!("duplicate workflow after action: {}", tr.action));
            }
            if tr.from_state == tr.to_state {
                return Err(format!(
                    "workflow transition {} cannot target its own state",
                    tr.action
                ));
            }
            let Some(from) = state_map.get(tr.from_state.as_str()) else {
                return Err(format!("unknown workflow from_state: {}", tr.from_state));
            };
            let Some(to) = state_map.get(tr.to_state.as_str()) else {
                return Err(format!("unknown workflow to_state: {}", tr.to_state));
            };
            if from.is_terminal {
                return Err(format!(
                    "terminal state {} cannot have outgoing transition {}",
                    from.name, tr.action
                ));
            }
            if from.doc_status != to.doc_status && !from.doc_status.can_transition_to(to.doc_status)
            {
                return Err(format!(
                    "workflow transition {} violates DocumentState invariant ({:?} -> {:?})",
                    tr.action, from.doc_status, to.doc_status
                ));
            }
            if !seen_edges.insert((tr.from_state.as_str(), tr.action.as_str())) {
                return Err(format!(
                    "duplicate workflow transition ({}, {})",
                    tr.from_state, tr.action
                ));
            }
            if tr.allowed_roles.is_empty() {
                return Err(format!(
                    "workflow transition {} requires at least one allowed role",
                    tr.action
                ));
            }
            for role in &tr.allowed_roles {
                if role.is_empty()
                    || role.len() > 64
                    || !role.bytes().all(|b| {
                        b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'_' || b == b'-'
                    })
                {
                    return Err(format!(
                        "unknown role '{role}' in workflow transition {}",
                        tr.action
                    ));
                }
            }
        }

        Ok(())
    }

    pub fn initial_state(&self) -> Option<&WorkflowStateSpec> {
        self.states.iter().find(|s| s.is_initial)
    }

    pub fn state(&self, name: &str) -> Option<&WorkflowStateSpec> {
        self.states.iter().find(|s| s.name == name)
    }

    pub fn find_transition(
        &self,
        from_state: &str,
        action: &str,
    ) -> Option<&WorkflowTransitionSpec> {
        self.transitions
            .iter()
            .find(|t| t.from_state == from_state && t.action == action)
    }

    pub fn transitions_from(&self, from_state: &str) -> Vec<&WorkflowTransitionSpec> {
        self.transitions
            .iter()
            .filter(|t| t.from_state == from_state)
            .collect()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn after_actions_are_typed_and_preserve_omission_in_existing_workflows() {
        let metadata = json!({
            "version": 1,
            "states": [
                { "name": "draft", "label": "Draft", "doc_status": "draft", "is_initial": true },
                { "name": "review", "label": "Review", "doc_status": "draft", "is_terminal": true }
            ],
            "transitions": [
                { "action": "submit", "label": "Submit", "from_state": "draft", "to_state": "review", "allowed_roles": ["editor"] }
            ]
        });
        let legacy: WorkflowSpec = serde_json::from_value(metadata.clone()).unwrap();
        assert!(legacy.transitions[0].after_actions.is_none());
        let round_trip = serde_json::to_value(legacy).unwrap();
        assert!(round_trip["transitions"][0].get("after_actions").is_none());

        let mut typed = metadata;
        typed["transitions"][0]["after_actions"] = json!(["notify_creator"]);
        assert!(serde_json::from_value::<WorkflowSpec>(typed.clone())
            .unwrap()
            .validate(false)
            .is_ok());
        typed["transitions"][0]["after_actions"] = json!(["notify_creator", "notify_creator"]);
        assert!(serde_json::from_value::<WorkflowSpec>(typed.clone())
            .unwrap()
            .validate(false)
            .is_err());
        typed["transitions"][0]["after_actions"] = json!(["mail_recipient"]);
        assert!(serde_json::from_value::<WorkflowSpec>(typed).is_err());
    }

    #[test]
    fn reject_invalid_workflow_transitions() {
        // Submitted -> Draft is forbidden
        let bad: WorkflowSpec = serde_json::from_value(json!({
            "version": 1,
            "states": [
                {"name": "draft", "label": "Draft", "doc_status": "draft", "is_initial": true},
                {"name": "approved", "label": "Approved", "doc_status": "submitted"}
            ],
            "transitions": [
                {"action": "approve", "label": "Approve", "from_state": "draft", "to_state": "approved", "allowed_roles": ["approver"]},
                {"action": "unapprove", "label": "Revert", "from_state": "approved", "to_state": "draft", "allowed_roles": ["admin"]}
            ]
        }))
        .unwrap();
        assert!(bad.validate(true).is_err());

        // Non-submittable DocType cannot have submitted state
        let valid_sub: WorkflowSpec = serde_json::from_value(json!({
            "version": 1,
            "states": [
                {"name": "draft", "label": "Draft", "doc_status": "draft", "is_initial": true},
                {"name": "approved", "label": "Approved", "doc_status": "submitted", "is_terminal": true}
            ],
            "transitions": [
                {"action": "approve", "label": "Approve", "from_state": "draft", "to_state": "approved", "allowed_roles": ["approver"]}
            ]
        }))
        .unwrap();
        assert!(valid_sub.validate(false).is_err());
        assert!(valid_sub.validate(true).is_ok());
    }
}
