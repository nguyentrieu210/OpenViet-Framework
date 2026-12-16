//! Dynamic OpenAPI 3.1.0 document generated from `ovf_core::AppRegistry`.
//! Built programmatically with `serde_json::Map` (grouped by domain) to stay modular
//! and never hit `json!` macro recursion limits.
use ovf_core::{AppRegistry, DocType, FieldType};
use serde_json::{json, Map, Value};

fn field_schema(field: &ovf_core::Field) -> Value {
    let mut schema = Map::new();
    schema.insert("title".into(), Value::String(field.label.clone()));
    if let Some(desc) = &field.description {
        schema.insert("description".into(), Value::String(desc.clone()));
    }
    match field.field_type {
        FieldType::Text
        | FieldType::Textarea
        | FieldType::Link
        | FieldType::RichText
        | FieldType::Email
        | FieldType::Url
        | FieldType::Phone
        | FieldType::Color
        | FieldType::Attach
        | FieldType::Image
        | FieldType::Time
        | FieldType::Datetime => {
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
        FieldType::Json => {
            schema.insert("type".into(), json!(["object", "array"]));
        }
        FieldType::Geolocation => {
            schema.insert("type".into(), json!("object"));
            schema.insert("properties".into(), json!({"lat":{"type":"number","minimum":-90,"maximum":90},"lon":{"type":"number","minimum":-180,"maximum":180}}));
            schema.insert("required".into(), json!(["lat", "lon"]));
            schema.insert("additionalProperties".into(), json!(false));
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

fn op(summary: &str, secured: bool, status: &str, desc: &str) -> Value {
    let mut m = Map::new();
    m.insert("summary".into(), Value::String(summary.into()));
    if secured {
        m.insert("security".into(), json!([{ "bearerAuth": [] }]));
    }
    let mut resp = Map::new();
    resp.insert(status.into(), json!({ "description": desc }));
    m.insert("responses".into(), Value::Object(resp));
    Value::Object(m)
}

fn add_metadata_paths(paths: &mut Map<String, Value>) {
    paths.insert(
        "/api/health".into(),
        json!({ "get": op("Service health & capabilities", false, "200", "OK") }),
    );
    let mut ready = op("Document store readiness", false, "200", "Ready");
    ready["responses"]["503"] = json!({"description":"Storage unavailable or read-only"});
    paths.insert("/api/ready".into(), json!({"get":ready}));
    paths.insert(
        "/api/apps".into(),
        json!({ "get": op("List registered AppManifests", false, "200", "OK") }),
    );
    paths.insert(
        "/api/doctypes".into(),
        json!({ "get": op("List registered DocTypes", false, "200", "OK") }),
    );
    paths.insert(
        "/api/doctypes/{app}/{name}".into(),
        json!({ "get": op("Get single DocType metadata", false, "200", "OK") }),
    );
    paths.insert(
        "/api/doctypes/{app}/{name}/validate".into(),
        json!({ "post": op("Validate payload against DocType schema", false, "200", "Valid") }),
    );
    paths.insert(
        "/api/auth/me".into(),
        json!({ "get": {
            "summary": "Inspect verified JWT Principal",
            "security": [{ "bearerAuth": [] }],
            "responses": {
                "200": { "description": "Verified tenant and user roles" },
                "401": { "description": "Missing, invalid or expired access token" },
                "403": { "description": "Verified OIDC identity without assigned workspace access; error=identity_access_pending" }
            }
        } }),
    );
}

fn add_schema_and_rbac_paths(paths: &mut Map<String, Value>) {
    paths.insert(
        "/api/custom-doctypes".into(),
        json!({
            "get": op("List tenant-scoped dynamic custom DocTypes", true, "200", "OK"),
            "post": op("Register a new tenant-scoped custom DocType (Admin only)", true, "201", "Created")
        }),
    );
    paths.insert(
        "/api/custom-doctypes/{name}".into(),
        json!({
            "parameters": [
                { "name": "name", "in": "path", "required": true, "schema": { "type": "string" } }
            ],
            "put": {
                "summary": "Publish a compatible revision of a custom DocType",
                "security": [{ "bearerAuth": [] }],
                "requestBody": {
                    "required": true,
                    "content": { "application/json": { "schema": {
                        "type": "object", "required": ["doctype"], "properties": {
                            "doctype": { "type": "object", "required": ["version"], "description": "Complete DocType. The legacy revision is doctype.version." },
                            "expected_version": { "type": "integer", "minimum": 1, "description": "Revision originally read by the editor. Defaults to doctype.version for existing clients." },
                            "change_note": { "type": "string", "maxLength": 500 }
                        }
                    } } }
                },
                "responses": {
                    "200": { "description": "Published" },
                    "409": { "description": "Stale revision or incompatible change" }
                }
            },
            "delete": {
                "summary": "Delete an unused, unreferenced custom DocType",
                "security": [{ "bearerAuth": [] }],
                "parameters": [{
                    "name": "expected_version", "in": "query", "required": true,
                    "schema": { "type": "integer", "minimum": 1 }
                }],
                "responses": {
                    "204": { "description": "Deleted" },
                    "409": { "description": "Stale revision, existing documents or field references" }
                }
            }
        }),
    );
    paths.insert(
        "/api/custom-doctypes/{name}/history".into(),
        json!({ "get": op("List immutable schema version history", true, "200", "OK") }),
    );
    paths.insert(
        "/api/permissions".into(),
        json!({
            "get": op("List tenant DocType & field-level permission rules", true, "200", "OK"),
            "put": op("Upsert per-role DocType & field-level permission rule (Admin only)", true, "200", "Saved")
        }),
    );
    paths.insert(
        "/api/permissions/{id}".into(),
        json!({ "delete": op("Delete permission rule (Admin only)", true, "204", "Deleted") }),
    );
    paths.insert(
        "/api/admin/permissions/read-diagnosis".into(),
        json!({ "post": op("Diagnose the current Read decision for one tenant member and document (Admin only, audited)", true, "200", "Decision, reason and audit ID") }),
    );
    paths.insert(
        "/api/import/frappe".into(),
        json!({ "post": op("SPEC 018 Frappe DocType JSON importer (dry-run default)", true, "200", "Report") }),
    );
    paths.insert(
        "/api/docs/{app}/{doctype}/import/update".into(),
        json!({ "post": op("Validate spreadsheet updates to existing drafts at explicit id/version; apply=true commits valid rows", true, "200", "Report") }),
    );
}

fn add_document_and_workflow_paths(paths: &mut Map<String, Value>) {
    paths.insert(
        "/api/docs/{app}/{doctype}".into(),
        json!({
            "get": op("List tenant documents", true, "200", "OK"),
            "post": op("Create draft document", true, "201", "Created")
        }),
    );
    paths.insert(
        "/api/docs/{app}/{doctype}/lookup".into(),
        json!({ "get": op("Search link options", true, "200", "OK") }),
    );
    paths.insert(
        "/api/docs/{app}/{doctype}/{id}".into(),
        json!({
            "get": op("Read document by ID", true, "200", "OK"),
            "patch": op("Update draft document with optimistic concurrency", true, "200", "OK"),
            "delete": {
                "summary": "Soft delete an editable native draft (admin, no attachments or incoming Link definitions)",
                "parameters": [{"name":"expected_version","in":"query","required":true,"schema":{"type":"integer","minimum":1}}],
                "security": [{"bearerAuth":[]}],
                "responses": {"204":{"description":"Deleted"},"409":{"description":"Draft changed or protected"}}
            }
        }),
    );
    paths.insert(
        "/api/docs/{app}/{doctype}/{id}/masked-values".into(),
        json!({ "get": op("Read authorized display-only suffixes and document version", true, "200", "OK") }),
    );
    paths.insert(
        "/api/docs/{app}/{doctype}/migrate-drafts".into(),
        json!({ "post": op("Atomically migrate 1–100 drafts with source_version, target_version and versioned rows", true, "200", "OK") }),
    );
    paths.insert(
        "/api/docs/{app}/{doctype}/trash".into(),
        json!({ "get": op("List deleted drafts (admin, optional after UUID cursor)", true, "200", "OK") }),
    );
    paths.insert(
        "/api/docs/{app}/{doctype}/{id}/restore".into(),
        json!({ "post": op("Restore an authorized deleted draft with expected_version", true, "200", "OK") }),
    );
    paths.insert(
        "/api/docs/{app}/{doctype}/{id}/submit".into(),
        json!({ "post": op("Submit submittable document", true, "200", "OK") }),
    );
    paths.insert(
        "/api/docs/{app}/{doctype}/{id}/cancel".into(),
        json!({ "post": op("Cancel submitted document", true, "200", "OK") }),
    );
    paths.insert(
        "/api/docs/{app}/{doctype}/{id}/actions".into(),
        json!({ "get": op("List available workflow actions for actor", true, "200", "OK") }),
    );
    paths.insert(
        "/api/docs/{app}/{doctype}/{id}/workflow".into(),
        json!({ "post": op("Execute workflow transition", true, "200", "OK") }),
    );
    paths.insert(
        "/api/docs/{app}/{doctype}/{id}/timeline".into(),
        json!({ "get": op("List document activity and permitted audit actions in time order", true, "200", "OK") }),
    );
    paths.insert(
        "/api/docs/{app}/{doctype}/{id}/audit".into(),
        json!({ "get": op("Read immutable document audit trail", true, "200", "OK") }),
    );
    paths.insert(
        "/api/docs/{app}/{doctype}/{id}/attachments".into(),
        json!({
            "get": op("List tenant-scoped attachments for document", true, "200", "OK"),
            "post": op("Upload attachment bytes (header x-filename or percent-encoded x-filename-utf8, max 5 MiB)", true, "201", "Created")
        }),
    );
    paths.insert(
        "/api/attachments/{id}/download".into(),
        json!({ "get": op("Download attachment safely (nosniff)", true, "200", "OK") }),
    );
    paths.insert(
        "/api/attachments/{id}".into(),
        json!({ "delete": op("Delete attachment", true, "200", "OK") }),
    );
}

fn add_platform_runtime_paths(paths: &mut Map<String, Value>) {
    paths.insert(
        "/api/auth/config".into(),
        json!({ "get": op("Discover public OIDC PKCE configuration and identity self-service capabilities", false, "200", "OK") }),
    );
    paths.insert(
        "/api/admin/blobs/reconcile".into(),
        json!({ "post": op("Scan tenant BlobStore and purge unreferenced orphan blobs (Admin only)", true, "200", "OK") }),
    );
    paths.insert(
        "/api/reports".into(),
        json!({
            "get": op("List saved tenant reports and dashboard widgets", true, "200", "OK"),
            "put": op("Create or update a saved tenant report", true, "200", "OK")
        }),
    );
    paths.insert(
        "/api/reports/{id}".into(),
        json!({ "delete": op("Delete a saved report", true, "204", "Deleted") }),
    );
    paths.insert(
        "/api/reports/run".into(),
        json!({ "post": op("Execute dynamic permission-aware report query with exact Decimal aggregation", true, "200", "OK") }),
    );
    paths.insert(
        "/api/reports/export.csv".into(),
        json!({ "post": op("Export CSV under Export permission and Report permission for aggregates", true, "200", "text/csv") }),
    );
    paths.insert(
        "/api/docs/{app}/{doctype}/export/page".into(),
        json!({ "post": op("Read an Export-authorized page by 1–100 ordered document UUIDs", true, "200", "Document records") }),
    );
    paths.insert(
        "/api/docs/{app}/{doctype}/{id}/print-source".into(),
        json!({ "get": op("Read a print preview's Print-authorized record", true, "200", "Document record") }),
    );
    paths.insert(
        "/api/form-layouts/{app}/{doctype}".into(),
        json!({
            "get": op("Read the current tenant form labels and sections with field masking", true, "200", "OK"),
            "put": op("Save versioned tenant form display settings (administrators only)", true, "200", "OK")
        }),
    );
    paths.insert(
        "/api/ecosystem/sources/{source}/events".into(),
        json!({ "post": op("Receive an HMAC-signed ERP outbox or typed GIS delivery for a configured binding", false, "201", "Recorded") }),
    );
    paths.insert(
        "/api/admin/ecosystem/sources".into(),
        json!({ "get": op("List the source IDs and app types assigned to the current administrator tenant", true, "200", "OK") }),
    );
    paths.insert(
        "/api/admin/ecosystem/sources/{source}/receipts".into(),
        json!({ "get": op("List opaque delivery receipts for a binding in the current administrator tenant", true, "200", "OK") }),
    );
    paths.insert("/api/cloud/providers".into(), json!({"get":op("List storage destinations enabled for this tenant",true,"200","OK")}));
    paths["/api/docs/{app}/{doctype}/{id}/attachments"]["post"]["parameters"] =
        json!([{"name":"x-cloud-provider","in":"header","schema":{"type":"string","maxLength":32}}]);
    let mut cloud = op("Search up to 40 readable document files, newest first", true, "200", "OK");
    cloud["parameters"] = json!([
        {"name":"q","in":"query","schema":{"type":"string","maxLength":200}},
        {"name":"before","in":"query","schema":{"type":"string","format":"uuid"}}
    ]);
    paths.insert("/api/cloud/files".into(), json!({"get": cloud}));
    let mut queue = op(
        "List up to 50 recent assignments with current document state",
        true,
        "200",
        "OK",
    );
    queue["parameters"] = json!([{"name":"sent","in":"query","description":"Show assignments created by the current user","schema":{"type":"boolean","default":false}}]);
    paths.insert("/api/work-queue".into(), json!({"get": queue}));

    paths.insert(
        "/api/admin/ecosystem/sources/{source}/deliveries".into(),
        json!({ "get": op("Inspect tenant-scoped survey completion delivery attempts", true, "200", "Delivery states") }),
    );
    paths.insert(
        "/api/admin/ecosystem/sources/{source}/deliveries/{event_id}/retry".into(),
        json!({ "post": op("Requeue a failed survey completion on its configured route", true, "202", "Queued") }),
    );
    paths.insert(
        "/api/admin/ecosystem/sources/{source}/workspace/{resource_id}".into(),
        json!({ "put": op("Assign or remove a GIS workspace task for one active tenant user with revision checking", true, "200", "Workspace link") }),
    );
    paths.insert(
        "/api/work/ecosystem".into(),
        json!({ "get": op("List the most recent receipt for each GIS task assigned to the current tenant user", true, "200", "Personal tasks") }),
    );
    paths.insert(
        "/api/work/ecosystem/{source}/{resource_id}/timeline".into(),
        json!({ "get": op("List immutable GIS receipts by revision for the current assignee", true, "200", "Task timeline") }),
    );

    paths.insert(
        "/api/work-inbox".into(),
        json!({ "get": op("List recent assignments for the current user with live document authorization", true, "200", "OK") }),
    );
    paths.insert(
        "/api/notifications".into(),
        json!({
            "get": op("List in-app notifications for the current user", true, "200", "OK"),
            "post": op("Create an in-app notification within the tenant", true, "201", "Created")
        }),
    );
    paths.insert(
        "/api/notifications/{id}/read".into(),
        json!({ "post": op("Mark a single notification as read", true, "204", "Updated") }),
    );
    paths.insert(
        "/api/notifications/read-all".into(),
        json!({ "post": op("Mark all unread notifications for the current user as read", true, "200", "OK") }),
    );
    paths.insert(
        "/api/jobs".into(),
        json!({
            "get": op("List tenant background jobs (Admin only)", true, "200", "OK"),
            "post": op("Enqueue a durable background job (Admin only)", true, "201", "Created")
        }),
    );
    paths.insert(
        "/api/jobs/run".into(),
        json!({ "post": op("Claim and execute queued tenant background jobs (Admin only)", true, "200", "OK") }),
    );
    paths.insert(
        "/api/admin/users".into(),
        json!({
            "get": op("List tenant identity directory users and role assignments (Admin only)", true, "200", "OK"),
            "put": op("Create or update a tenant user profile and RBAC roles (Admin only)", true, "200", "OK")
        }),
    );
    paths.insert(
        "/api/admin/users/{user_id}".into(),
        json!({ "delete": op("Remove a user from the tenant directory (Admin only)", true, "204", "Deleted") }),
    );
    paths.insert(
        "/api/admin/apps".into(),
        json!({
            "get": op("List application catalog with per-tenant installation and upgrade status", true, "200", "OK"),
            "post": op("Install, upgrade, or update settings for a registered application (Admin only)", true, "200", "OK")
        }),
    );
    paths.insert(
        "/api/admin/apps/{app_id}".into(),
        json!({ "delete": op("Uninstall an application from the current tenant (Admin only)", true, "204", "Deleted") }),
    );
    paths.insert(
        "/api/marketplace/service-apps".into(),
        json!({ "get": op("List provisioned workspaces in the current organization", true, "200", "Activation state, readiness and available launch destinations") }),
    );
    paths.insert(
        "/api/marketplace/service-apps/gis-setup".into(),
        json!({ "post": op("Authorize the initial GIS organization owner confirmation (Admin only)", true, "200", "Short-lived setup URL for this installation") }),
    );
    paths.insert(
        "/api/marketplace/install/preview".into(),
        json!({ "post": op("Preview tenant Marketplace installation or upgrade for a reviewed version and digest (Admin only)", true, "200", "Readiness, verified release chain and resolved dependencies") }),
    );
    paths.insert(
        "/api/marketplace/rollout/plan".into(),
        json!({ "post": op("Plan a signed module upgrade or forward recovery (Admin only)", true, "200", "Tenant, source, target, capabilities and installation revisions") }),
    );
    paths.insert(
        "/api/marketplace/rollout/apply".into(),
        json!({ "post": op("Apply a reviewed signed module plan and explicit capability consent (Admin only)", true, "200", "Committed tenant activation receipt") }),
    );
    paths.insert(
        "/api/admin/backups".into(),
        json!({
            "get": op("List tenant logical backup snapshots (Admin only)", true, "200", "OK"),
            "post": op("Capture a SHA-256 verified logical tenant backup snapshot (Admin only)", true, "201", "Created")
        }),
    );
    paths.insert(
        "/api/admin/backups/{id}".into(),
        json!({
            "get": op("Download full JSON payload of a tenant backup snapshot (Admin only)", true, "200", "OK"),
            "delete": op("Delete a tenant backup snapshot (Admin only)", true, "204", "Deleted")
        }),
    );
    paths.insert(
        "/api/admin/backups/{id}/restore".into(),
        json!({ "post": op("Verify SHA-256 checksum and restore tenant metadata, roles, reports, and apps from snapshot (Admin only)", true, "200", "OK") }),
    );
    paths.insert(
        "/api/outbox".into(),
        json!({ "get": op("Inspect tenant transactional outbox events (Admin only)", true, "200", "OK") }),
    );
    paths.insert(
        "/api/outbox/dispatch".into(),
        json!({ "post": op("Lease and dispatch pending tenant outbox events (Admin only)", true, "200", "OK") }),
    );
    paths.insert(
        "/api/outbox/deliveries".into(),
        json!({ "get": op("List recent webhook delivery logs (Admin only)", true, "200", "OK") }),
    );
    paths.insert(
        "/api/webhooks".into(),
        json!({
            "get": op("List tenant webhook subscriptions (Admin only)", true, "200", "OK"),
            "post": op("Create HMAC-SHA256 webhook subscription (Admin only)", true, "201", "Created")
        }),
    );
    paths.insert(
        "/api/webhooks/{id}".into(),
        json!({ "delete": op("Delete webhook subscription (Admin only)", true, "204", "Deleted") }),
    );
    paths.insert(
        "/api/events".into(),
        json!({ "get": op("Realtime document events for an active session with current record Read access", true, "200", "text/event-stream") }),
    );
    paths.insert(
        "/api/ai/artifacts".into(),
        json!({ "post": op("Render a bounded, authorized draft column as XLSX, DOCX, PPTX, CSV, PDF or ZIP", true, "200", "Binary file") }),
    );
    paths.insert(
        "/api/mcp".into(),
        json!({ "post": op("Authenticated MCP JSON-RPC 2.0 gateway (SPEC 020)", true, "200", "JSON-RPC") }),
    );
    paths.insert(
        "/api/plugins".into(),
        json!({ "get": op("List registered Wasmtime plugins", false, "200", "OK") }),
    );
    paths.insert(
        "/api/plugins/{id}/validate".into(),
        json!({ "post": op("Invoke sandboxed Wasmtime plugin validate hook", true, "200", "OK") }),
    );
}

fn add_organization_paths(paths: &mut Map<String, Value>) {
    for (path,method,summary,status) in [
        ("/api/identity","get","Read verified issuer/subject profile and allowed organization memberships","200"),
        ("/api/identity/appearance","post","Set the signed-in account theme and palette across organizations","200"),
        ("/api/identity/name","post","Set the signed-in account display name across organizations","200"),
        ("/api/identity/avatar","post","Upload square JPEG pixels with expected revision in the query","200"),
        ("/api/identity/avatar","put","Update or remove the verified account's private avatar","200"),
        ("/api/organizations","get","List active and suspended memberships of the verified identity","200"),
        ("/api/organizations","post","Create a new tenant and owner membership with identity-scoped idempotency","201"),
        ("/api/organizations/{tenant}/session","post","Issue an expiring opaque session after authoritative membership resolution","200"),
        ("/api/organization/invitations","get","List invitations without invitation credentials (admin)","200"),
        ("/api/organization/invitations","post","Create an email-verified or subject-bound invitation; credential returned once (admin)","201"),
        ("/api/organization/invitations/{id}","delete","Revoke an unused invitation (admin)","204"),
        ("/api/invitations/accept","post","Accept an addressed one-use invitation transactionally","200"),
        ("/api/document-batches","post","Atomically create 1–32 drafts with required Idempotency-Key","200"),
        ("/api/organization/structure","get","Get the current unit tree and role scopes (admin)","200"),
        ("/api/organization/structure","put","Replace the versioned tree and role scopes (admin)","200"),
        ("/api/organization/members","get","List authoritative tenant members (admin)","200"),
        ("/api/organization/members","put","Update roles/status/type of an existing member (admin)","200"),
        ("/api/organization/members/{user}","delete","Revoke membership and active organization sessions (admin)","204"),
        ("/api/auth/session/logout","post","Revoke the supplied opaque organization session","204"),
    ] {
        let entry=paths.entry(path.to_string()).or_insert_with(||json!({}));
        entry.as_object_mut().expect("path is an object").insert(method.into(),op(summary,true,status,"Organization identity response"));
    }
}

pub fn generate_openapi(platform: &str, registry: &AppRegistry) -> Value {
    let mut schemas = Map::new();
    for registered in registry.doctypes() {
        let key = format!("{}_{}", registered.app, registered.metadata.name);
        schemas.insert(key, doctype_schema(&registered.metadata));
    }

    let mut paths = Map::new();
    add_metadata_paths(&mut paths);
    add_schema_and_rbac_paths(&mut paths);
    add_document_and_workflow_paths(&mut paths);
    add_platform_runtime_paths(&mut paths);
    add_organization_paths(&mut paths);

    json!({
        "openapi": "3.1.0",
        "info": {
            "title": format!("{platform} API"),
            "version": env!("CARGO_PKG_VERSION"),
            "description": "Metadata-driven Document Engine, Workflow, Custom DocType Schema, RBAC, Attachments, Webhooks, MCP, and Wasmtime Plugin API."
        },
        "components": {
            "securitySchemes": {
                "bearerAuth": {
                    "type": "http",
                    "scheme": "bearer",
                    "bearerFormat": "OIDC access JWT or server-issued opaque organization session"
                }
            },
            "schemas": Value::Object(schemas)
        },
        "paths": Value::Object(paths)
    })
}
