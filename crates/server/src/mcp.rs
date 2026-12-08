//! SPEC 020 — Authenticated Model Context Protocol (MCP) JSON-RPC 2.0 endpoint.
//! Every tool call executes through `DocumentService` under the caller's verified JWT `Principal`,
//! Cedar RBAC, PostgreSQL RLS, and immutable Audit Trail.
use crate::{authenticate, require_runtime, ApiError, AppState};
use axum::{extract::State, http::HeaderMap, Json};
use ovf_core::DocumentState;
use ovf_engine::{ListQuery, Principal};
use serde::Deserialize;
use serde_json::{json, Value};
use uuid::Uuid;

#[derive(Debug, Deserialize)]
pub struct JsonRpcRequest {
    pub jsonrpc: String,
    #[serde(default)]
    pub id: Option<Value>,
    pub method: String,
    #[serde(default)]
    pub params: Option<Value>,
}

fn rpc_ok(id: Option<Value>, result: Value) -> Json<Value> {
    Json(json!({
        "jsonrpc": "2.0",
        "id": id.unwrap_or(Value::Null),
        "result": result
    }))
}

fn rpc_err(id: Option<Value>, code: i32, message: impl Into<String>) -> Json<Value> {
    Json(json!({
        "jsonrpc": "2.0",
        "id": id.unwrap_or(Value::Null),
        "error": {
            "code": code,
            "message": message.into()
        }
    }))
}

fn tool_ok(payload: Value) -> Value {
    let text = serde_json::to_string_pretty(&payload).unwrap_or_else(|_| payload.to_string());
    json!({
        "content": [{ "type": "text", "text": text }],
        "isError": false
    })
}

fn tool_err(message: impl Into<String>) -> Value {
    json!({
        "content": [{ "type": "text", "text": message.into() }],
        "isError": true
    })
}

fn tool_catalog() -> Value {
    json!({
        "tools": [
            {
                "name": "list_doctypes",
                "description": "List available base and tenant-scoped custom DocTypes with their fields.",
                "inputSchema": {
                    "type": "object",
                    "properties": {},
                    "additionalProperties": false
                }
            },
            {
                "name": "list_documents",
                "description": "List tenant-scoped documents for a DocType (enforces Cedar RBAC and PostgreSQL RLS).",
                "inputSchema": {
                    "type": "object",
                    "properties": {
                        "app": { "type": "string" },
                        "doctype": { "type": "string" },
                        "status": { "type": "string", "enum": ["draft", "submitted", "cancelled"] },
                        "limit": { "type": "integer", "minimum": 1, "maximum": 100 },
                        "offset": { "type": "integer", "minimum": 0 }
                    },
                    "required": ["app", "doctype"],
                    "additionalProperties": false
                }
            },
            {
                "name": "get_document",
                "description": "Read a single tenant-scoped document by UUID.",
                "inputSchema": {
                    "type": "object",
                    "properties": {
                        "app": { "type": "string" },
                        "doctype": { "type": "string" },
                        "id": { "type": "string", "format": "uuid" }
                    },
                    "required": ["app", "doctype", "id"],
                    "additionalProperties": false
                }
            },
            {
                "name": "create_document",
                "description": "Validate and create a new draft document (records audit and outbox atomically).",
                "inputSchema": {
                    "type": "object",
                    "properties": {
                        "app": { "type": "string" },
                        "doctype": { "type": "string" },
                        "data": { "type": "object" },
                        "idempotency_key": { "type": "string" }
                    },
                    "required": ["app", "doctype", "data"],
                    "additionalProperties": false
                }
            },
            {
                "name": "execute_workflow",
                "description": "Execute a workflow transition on a document (enforces Cedar, SoD, and GoRules ZEN routing).",
                "inputSchema": {
                    "type": "object",
                    "properties": {
                        "app": { "type": "string" },
                        "doctype": { "type": "string" },
                        "id": { "type": "string", "format": "uuid" },
                        "expected_version": { "type": "integer", "minimum": 1 },
                        "action": { "type": "string" },
                        "comment": { "type": "string" }
                    },
                    "required": ["app", "doctype", "id", "expected_version", "action"],
                    "additionalProperties": false
                }
            }
        ]
    })
}

async fn execute_tool(
    state: &AppState,
    actor: &Principal,
    name: &str,
    args: &Value,
) -> Value {
    let Some(runtime) = &state.documents else {
        return tool_err("document engine unavailable");
    };
    match name {
        "list_doctypes" => {
            let mut all = state.registry.doctypes();
            if let Ok(custom) = runtime.service.list_custom_doctypes(actor).await {
                all.extend(custom);
            }
            tool_ok(json!({ "doctypes": all }))
        }
        "list_documents" => {
            let Some(app) = args.get("app").and_then(|v| v.as_str()) else {
                return tool_err("missing required string parameter: app");
            };
            let Some(doctype) = args.get("doctype").and_then(|v| v.as_str()) else {
                return tool_err("missing required string parameter: doctype");
            };
            let status = match args.get("status").and_then(|v| v.as_str()) {
                None => None,
                Some("draft") => Some(DocumentState::Draft),
                Some("submitted") => Some(DocumentState::Submitted),
                Some("cancelled") => Some(DocumentState::Cancelled),
                Some(other) => return tool_err(format!("invalid status: {other}")),
            };
            let limit = args
                .get("limit")
                .and_then(|v| v.as_u64())
                .and_then(|n| u32::try_from(n).ok());
            let offset = args
                .get("offset")
                .and_then(|v| v.as_u64())
                .and_then(|n| u32::try_from(n).ok());
            let query = ListQuery::bounded(status, limit, offset);
            match runtime.service.list(actor, app, doctype, query).await {
                Ok(res) => tool_ok(serde_json::to_value(res).unwrap_or(Value::Null)),
                Err(err) => tool_err(err.to_string()),
            }
        }
        "get_document" => {
            let Some(app) = args.get("app").and_then(|v| v.as_str()) else {
                return tool_err("missing required string parameter: app");
            };
            let Some(doctype) = args.get("doctype").and_then(|v| v.as_str()) else {
                return tool_err("missing required string parameter: doctype");
            };
            let Some(id_raw) = args.get("id").and_then(|v| v.as_str()) else {
                return tool_err("missing required uuid parameter: id");
            };
            let Ok(id) = Uuid::parse_str(id_raw) else {
                return tool_err("invalid uuid parameter: id");
            };
            match runtime.service.read(actor, app, doctype, id).await {
                Ok(rec) => tool_ok(serde_json::to_value(rec).unwrap_or(Value::Null)),
                Err(err) => tool_err(err.to_string()),
            }
        }
        "create_document" => {
            let Some(app) = args.get("app").and_then(|v| v.as_str()) else {
                return tool_err("missing required string parameter: app");
            };
            let Some(doctype) = args.get("doctype").and_then(|v| v.as_str()) else {
                return tool_err("missing required string parameter: doctype");
            };
            let Some(data) = args.get("data").cloned() else {
                return tool_err("missing required object parameter: data");
            };
            let idem = args
                .get("idempotency_key")
                .and_then(|v| v.as_str())
                .map(str::to_string);
            match runtime
                .service
                .create(actor, app, doctype, data, idem)
                .await
            {
                Ok(rec) => tool_ok(serde_json::to_value(rec).unwrap_or(Value::Null)),
                Err(err) => tool_err(err.to_string()),
            }
        }
        "execute_workflow" => {
            let Some(app) = args.get("app").and_then(|v| v.as_str()) else {
                return tool_err("missing required string parameter: app");
            };
            let Some(doctype) = args.get("doctype").and_then(|v| v.as_str()) else {
                return tool_err("missing required string parameter: doctype");
            };
            let Some(id_raw) = args.get("id").and_then(|v| v.as_str()) else {
                return tool_err("missing required uuid parameter: id");
            };
            let Ok(id) = Uuid::parse_str(id_raw) else {
                return tool_err("invalid uuid parameter: id");
            };
            let Some(expected_version) = args.get("expected_version").and_then(|v| v.as_i64())
            else {
                return tool_err("missing required integer parameter: expected_version");
            };
            let Some(action) = args.get("action").and_then(|v| v.as_str()) else {
                return tool_err("missing required string parameter: action");
            };
            let comment = args
                .get("comment")
                .and_then(|v| v.as_str())
                .map(str::to_string);
            match runtime
                .service
                .execute_workflow(actor, app, doctype, id, expected_version, action, comment)
                .await
            {
                Ok(rec) => tool_ok(serde_json::to_value(rec).unwrap_or(Value::Null)),
                Err(err) => tool_err(err.to_string()),
            }
        }
        other => tool_err(format!("unknown MCP tool: {other}")),
    }
}

pub async fn handle_mcp(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(req): Json<JsonRpcRequest>,
) -> Result<Json<Value>, ApiError> {
    let runtime = require_runtime(&state)?;
    let actor = authenticate(runtime, &headers).await?;

    if req.jsonrpc != "2.0" {
        return Ok(rpc_err(req.id, -32600, "jsonrpc must be '2.0'"));
    }

    match req.method.as_str() {
        "initialize" => Ok(rpc_ok(
            req.id,
            json!({
                "protocolVersion": "2025-03-26",
                "capabilities": {
                    "tools": {}
                },
                "serverInfo": {
                    "name": state.platform,
                    "version": env!("CARGO_PKG_VERSION")
                }
            }),
        )),
        "notifications/initialized" => Ok(rpc_ok(req.id, json!({}))),
        "tools/list" => Ok(rpc_ok(req.id, tool_catalog())),
        "tools/call" => {
            let params = req.params.unwrap_or_else(|| json!({}));
            let Some(name) = params.get("name").and_then(|v| v.as_str()) else {
                return Ok(rpc_err(req.id, -32602, "tools/call requires params.name"));
            };
            let empty_args = json!({});
            let args = params.get("arguments").unwrap_or(&empty_args);
            let result = execute_tool(&state, &actor, name, args).await;
            Ok(rpc_ok(req.id, result))
        }
        other => Ok(rpc_err(
            req.id,
            -32601,
            format!("method not found: {other}"),
        )),
    }
}
