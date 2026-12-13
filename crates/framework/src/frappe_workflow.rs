//! Opt-in conversion of a reviewed subset of Workflow metadata. No script evaluation.
use super::normalize_field_name;
use crate::{DocumentState, WorkflowSpec, WorkflowStateSpec, WorkflowTransitionSpec};
use serde::Deserialize;
use serde_json::Value;
use std::collections::{BTreeMap, BTreeSet};

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct ReviewedWorkflow {
    document_type: String,
    initial_state: String,
    role_map: BTreeMap<String, String>,
    states: Vec<State>,
    transitions: Vec<Transition>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct State {
    state: String,
    doc_status: Value,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Transition {
    state: String,
    action: String,
    next_state: String,
    allowed: String,
    allow_self_approval: Value,
    #[serde(default)]
    condition: Option<String>,
}

pub(super) fn convert(raw: &Value, name: &str, submittable: bool) -> Result<WorkflowSpec, String> {
    let source: ReviewedWorkflow = serde_json::from_value(raw.clone()).map_err(|_| {
        "workflow requires reviewed states, transitions and role_map without unsupported properties"
    })?;
    if source.document_type != name || source.states.len() > 100 || source.transitions.len() > 250 {
        return Err("workflow document_type mismatch or too many states/transitions".into());
    }
    let mut known = BTreeSet::new();
    let mut states = Vec::new();
    for state in &source.states {
        if state.state.trim().is_empty() || !known.insert(&state.state) {
            return Err("empty or duplicate workflow state".into());
        }
        let doc_status = match &state.doc_status {
            v if v == 0 || v == "0" => DocumentState::Draft,
            v if v == 1 || v == "1" => DocumentState::Submitted,
            v if v == 2 || v == "2" => DocumentState::Cancelled,
            _ => return Err("workflow doc_status must be 0, 1 or 2".into()),
        };
        states.push(WorkflowStateSpec {
            name: normalize_field_name(&state.state),
            label: state.state.clone(),
            doc_status,
            is_initial: state.state == source.initial_state,
            is_terminal: !source.transitions.iter().any(|t| t.state == state.state),
        });
    }
    let mut transitions = Vec::new();
    for t in &source.transitions {
        if !known.contains(&t.state) || !known.contains(&t.next_state) {
            return Err("unknown workflow state reference".into());
        }
        if t.condition.as_deref().is_some_and(|s| !s.trim().is_empty()) {
            return Err("workflow condition requires explicit native rules".into());
        }
        let role = source
            .role_map
            .get(&t.allowed)
            .filter(|_| !t.allowed.trim().is_empty())
            .ok_or("every workflow transition requires an explicit role mapping")?;
        let forbid_creator = match &t.allow_self_approval {
            v if v == 0 || v == "0" || v == false => true,
            v if v == 1 || v == "1" || v == true => false,
            _ => return Err("invalid workflow self-approval flag".into()),
        };
        transitions.push(WorkflowTransitionSpec {
            action: normalize_field_name(&t.action),
            label: t.action.clone(),
            from_state: normalize_field_name(&t.state),
            to_state: normalize_field_name(&t.next_state),
            allowed_roles: vec![role.clone()],
            forbid_creator,
            enforce_required_role: false,
            require_comment: false,
            conditions: vec![],
            after_actions: Some(vec![]),
        });
    }
    let workflow = WorkflowSpec {
        version: 1,
        routing_rule: None,
        states,
        transitions,
        routing_rules: vec![],
    };
    workflow.validate(submittable)?;
    let mut reachable = BTreeSet::from([normalize_field_name(&source.initial_state)]);
    loop {
        let before = reachable.len();
        for transition in &workflow.transitions {
            if reachable.contains(&transition.from_state) {
                reachable.insert(transition.to_state.clone());
            }
        }
        if reachable.len() == before {
            break;
        }
    }
    if reachable.len() != workflow.states.len() {
        return Err("workflow contains unreachable states".into());
    }
    Ok(workflow)
}
