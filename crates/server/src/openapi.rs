//! Dynamic OpenAPI 3.1.0 document generated from `ovf_core::AppRegistry`.
use ovf_core::{AppRegistry, DocType, FieldType};
use serde_json::{json, Map, Value};

fn field_schema(field: &ovf_core::Field) -> Value {
    let mut schema = Map::new();
    schema.insert("title".into(), Value::String(field.label.clone()));
    if let Some(desc) = &field.description {
        schema.insert("description".into(), Value::String(desc.clone()));
    }
    match field.field_type {
        FieldType::Text | FieldType::Textarea | FieldType::Link => {
            schema.insert("type".into(), Value::String("string".into()));
        }
        FieldType::Integer => {
            schema.insert("type".into(), Value::String("integer".into()));
            schema.insert("format".into(), Value::String("int64".into()));
        }
        FieldType::Decimal => {
            schema.insert("type".into(), Value::String("string".into()));
            schema.insert("format".into(), Value::String("decimal".into()));
        }
        FieldType::Boolean => {
            schema.insert("type".into(), Value::String("boolean".into()));
        }
        FieldType::Date => {
            schema.insert("type".into(), Value::String("string".into()));
            schema.insert("format".into(), Value::String("date".into()));
        }
        FieldType::Select => {
            schema.insert("type".into(), Value::String("string".into()));
            schema.insert(
                "enum".into(),
                Value::Array(field.options.iter().cloned().map(Value::String).collect()),
            );
        }
        FieldType::Table => {
            schema.insert("type".into(), Value::String("array".into()));
            schema.insert("items".into(), json!({ "type": "object" }));
        }
    }
    Value::Object(schema)
}

fn doctype_schema(doc: &DocType) -> Value {
    let mut properties = Map::new();
    let mut required = Vec::new();
    for field in &doc.fields {
        properties.insert(field.name.clone(), field_schema(field));
        if field.required {
            required.push(Value::String(field.name.clone()));
        }
    }
    let mut obj = Map::new();
    obj.insert("type".into(), Value::String("object".into()));
    obj.insert("title".into(), Value::String(doc.label.clone()));
    if let Some(desc) = &doc.description {
        obj.insert("description".into(), Value::String(desc.clone()));
    }
    obj.insert("additionalProperties".into(), Value::Bool(false));
    obj.insert("properties".into(), Value::Object(properties));
    if !required.is_empty() {
        obj.insert("required".into(), Value::Array(required));
    }
    Value::Object(obj)
}

pub fn generate_openapi(platform: &str, registry: &AppRegistry) -> Value {
    let mut schemas = Map::new();
    for registered in registry.doctypes() {
        let key = format!("{}_{}", registered.app, registered.metadata.name);
        schemas.insert(key, doctype_schema(&registered.metadata));
    }

    json!({
        "openapi": "3.1.0",
        "info": {
            "title": format!("{platform} API"),
            "version": env!("CARGO_PKG_VERSION"),
            "description": "Metadata-driven Document Engine, Workflow, Custom DocType Schema, and Wasmtime Plugin API."
        },
        "components": {
            "securitySchemes": {
                "bearerAuth": {
                    "type": "http",
                    "scheme": "bearer",
                    "bearerFormat": "JWT"
                }
            },
            "schemas": Value::Object(schemas)
        },
        "paths": {
            "/api/health": { "get": { "summary": "Service health & capabilities", "responses": { "200": { "description": "OK" } } } },
            "/api/apps": { "get": { "summary": "List registered AppManifests", "responses": { "200": { "description": "OK" } } } },
            "/api/doctypes": { "get": { "summary": "List registered DocTypes", "responses": { "200": { "description": "OK" } } } },
            "/api/doctypes/{app}/{name}": { "get": { "summary": "Get single DocType metadata", "responses": { "200": { "description": "OK" }, "404": { "description": "Not Found" } } } },
            "/api/doctypes/{app}/{name}/validate": { "post": { "summary": "Validate document payload against DocType schema", "responses": { "200": { "description": "Valid" }, "422": { "description": "Validation failed" } } } },
            "/api/custom-doctypes": {
                "get": { "summary": "List tenant-scoped dynamic custom DocTypes", "security": [{ "bearerAuth": [] }], "responses": { "200": { "description": "OK" } } },
                "post": { "summary": "Register a new tenant-scoped custom DocType (Admin only)", "security": [{ "bearerAuth": [] }], "responses": { "201": { "description": "Created" }, "403": { "description": "Forbidden" }, "409": { "description": "Conflict" } } }
            },
            "/api/custom-doctypes/{name}": {
                "put": { "summary": "Update custom DocType schema, bump version, and archive history (Admin only)", "security": [{ "bearerAuth": [] }], "responses": { "200": { "description": "Updated" } } },
                "delete": { "summary": "Delete custom DocType when no documents exist (Admin only)", "security": [{ "bearerAuth": [] }], "responses": { "204": { "description": "Deleted" }, "409": { "description": "Documents exist" } } }
            },
            "/api/custom-doctypes/{name}/history": { "get": { "summary": "List immutable schema version history for custom DocType", "security": [{ "bearerAuth": [] }], "responses": { "200": { "description": "OK" } } } },
            "/api/permissions": {
                "get": { "summary": "List tenant DocType & field-level permission rules", "security": [{ "bearerAuth": [] }], "responses": { "200": { "description": "OK" } } },
                "put": { "summary": "Upsert per-role DocType & field-level permission rule (Admin only)", "security": [{ "bearerAuth": [] }], "responses": { "200": { "description": "Saved" } } }
            },
            "/api/permissions/{id}": { "delete": { "summary": "Delete permission rule (Admin only)", "security": [{ "bearerAuth": [] }], "responses": { "204": { "description": "Deleted" } } } },
            "/api/auth/me": { "get": { "summary": "Inspect verified JWT Principal", "security": [{ "bearerAuth": [] }], "responses": { "200": { "description": "OK" } } } },
            "/api/docs/{app}/{doctype}": {
                "get": { "summary": "List tenant documents", "security": [{ "bearerAuth": [] }], "responses": { "200": { "description": "OK" } } },
                "post": { "summary": "Create draft document", "security": [{ "bearerAuth": [] }], "responses": { "201": { "description": "Created" } } }
            },
            "/api/docs/{app}/{doctype}/lookup": { "get": { "summary": "Search link options", "security": [{ "bearerAuth": [] }], "responses": { "200": { "description": "OK" } } } },
            "/api/docs/{app}/{doctype}/{id}": {
                "get": { "summary": "Read document by ID", "security": [{ "bearerAuth": [] }], "responses": { "200": { "description": "OK" } } },
                "patch": { "summary": "Update draft document with optimistic concurrency", "security": [{ "bearerAuth": [] }], "responses": { "200": { "description": "OK" } } }
            },
            "/api/docs/{app}/{doctype}/{id}/submit": { "post": { "summary": "Submit submittable document", "security": [{ "bearerAuth": [] }], "responses": { "200": { "description": "OK" } } } },
            "/api/docs/{app}/{doctype}/{id}/cancel": { "post": { "summary": "Cancel submitted document", "security": [{ "bearerAuth": [] }], "responses": { "200": { "description": "OK" } } } },
            "/api/docs/{app}/{doctype}/{id}/actions": { "get": { "summary": "List available workflow actions for actor", "security": [{ "bearerAuth": [] }], "responses": { "200": { "description": "OK" } } } },
            "/api/docs/{app}/{doctype}/{id}/workflow": { "post": { "summary": "Execute workflow transition", "security": [{ "bearerAuth": [] }], "responses": { "200": { "description": "OK" } } } },
            "/api/docs/{app}/{doctype}/{id}/audit": { "get": { "summary": "Read immutable document audit trail", "security": [{ "bearerAuth": [] }], "responses": { "200": { "description": "OK" } } } },
            "/api/docs/{app}/{doctype}/{id}/attachments": {
                "get": { "summary": "List tenant-scoped attachments for a document", "security": [{ "bearerAuth": [] }], "responses": { "200": { "description": "OK" } } },
                "post": { "summary": "Upload attachment bytes (header x-filename, max 5 MiB)", "security": [{ "bearerAuth": [] }], "responses": { "201": { "description": "Created" } } }
            },
            "/api/attachments/{id}/download": { "get": { "summary": "Download attachment safely (nosniff)", "security": [{ "bearerAuth": [] }], "responses": { "200": { "description": "OK" } } } },
            "/api/attachments/{id}": { "delete": { "summary": "Delete attachment", "security": [{ "bearerAuth": [] }], "responses": { "200": { "description": "OK" } } } },
            "/api/outbox": { "get": { "summary": "Inspect tenant transactional outbox events (Admin only)", "security": [{ "bearerAuth": [] }], "responses": { "200": { "description": "OK" } } } },
            "/api/outbox/dispatch": { "post": { "summary": "Claim and dispatch pending tenant outbox events to subscribed webhooks (Admin only)", "security": [{ "bearerAuth": [] }], "responses": { "200": { "description": "OK" } } } },
            "/api/outbox/deliveries": { "get": { "summary": "List recent webhook delivery logs (Admin only)", "security": [{ "bearerAuth": [] }], "responses": { "200": { "description": "OK" } } } },
            "/api/webhooks": {
                "get": { "summary": "List tenant webhook subscriptions (Admin only)", "security": [{ "bearerAuth": [] }], "responses": { "200": { "description": "OK" } } },
                "post": { "summary": "Create HMAC-SHA256 webhook subscription (Admin only)", "security": [{ "bearerAuth": [] }], "responses": { "201": { "description": "Created" } } }
            },
            "/api/webhooks/{id}": { "delete": { "summary": "Delete webhook subscription (Admin only)", "security": [{ "bearerAuth": [] }], "responses": { "204": { "description": "No Content" } } } },
            "/api/import/frappe": { "post": { "summary": "SPEC 018 Frappe DocType JSON importer (dry-run by default; apply=true requires Admin)", "security": [{ "bearerAuth": [] }], "responses": { "200": { "description": "Dry-run report" }, "201": { "description": "Imported & registered" }, "422": { "description": "Conflicts reported" } } } },
            "/api/events": { "get": { "summary": "Tenant-scoped realtime Server-Sent Events (SSE) stream", "security": [{ "bearerAuth": [] }], "responses": { "200": { "description": "text/event-stream" } } } },
            "/api/mcp": { "post": { "summary": "Authenticated MCP JSON-RPC 2.0 gateway (SPEC 020)", "security": [{ "bearerAuth": [] }], "responses": { "200": { "description": "JSON-RPC response" } } } },
            "/api/plugins": { "get": { "summary": "List registered Wasmtime plugins", "responses": { "200": { "description": "OK" } } } },
            "/api/plugins/{id}/validate": { "post": { "summary": "Invoke sandboxed Wasmtime plugin validate hook", "security": [{ "bearerAuth": [] }], "responses": { "200": { "description": "OK" } } } }
        }
    })
}
