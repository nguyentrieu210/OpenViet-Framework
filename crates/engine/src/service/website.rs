use super::DocumentService;
use crate::{
    auth::{Principal, Role},
    authz::Action,
    error::{EngineError, Result},
    platform::valid_key,
    model::DataAction,
    query::DocumentQuery,
    website::*,
};
use ovf_core::FieldType;
use serde_json::{json, Value};
use std::collections::{btree_map::Entry, BTreeMap, BTreeSet};
use uuid::Uuid;

fn content_kind(kind: &str) -> Result<()> {
    if matches!(
        kind,
        "page"
            | "form"
            | "portal"
            | "external_app"
            | "role_workspace"
            | "print_format"
            | "dashboard"
            | "theme"
            | "menu"
            | "blog_post"
            | "doctype_view"
    ) {
        Ok(())
    } else {
        Err(EngineError::BadRequest(
            "unknown website content kind".into(),
        ))
    }
}
fn decode<T: serde::de::DeserializeOwned>(value: Value) -> Result<T> {
    serde_json::from_value(value).map_err(|e| EngineError::BadRequest(e.to_string()))
}
fn text(value: &str, max: usize) -> Result<()> {
    if value.trim().is_empty() || value.len() > max {
        Err(EngineError::BadRequest(format!(
            "text must be nonempty and at most {max} bytes"
        )))
    } else {
        Ok(())
    }
}

impl DocumentService {
    fn authorize_site_admin(&self, actor: &Principal) -> Result<()> {
        self.authorizer.authorize(
            actor,
            actor.tenant_id(),
            "_system",
            "website",
            None,
            Action::ManageSchema,
        )
    }
    pub async fn list_site_content(
        &self,
        actor: &Principal,
        kind: &str,
    ) -> Result<Vec<SiteContent>> {
        self.authorize_site_admin(actor)?;
        content_kind(kind)?;
        self.store.list_site_content(actor.tenant_id(), kind).await
    }
    pub async fn save_site_content(
        &self,
        actor: &Principal,
        kind: &str,
        key: &str,
        mut input: SiteContentInput,
    ) -> Result<SiteContent> {
        self.authorize_site_admin(actor)?;
        content_kind(kind)?;
        if !valid_content_key(key) {
            return Err(EngineError::BadRequest(
                "slug must contain lowercase letters, digits, '-' or '_'".into(),
            ));
        }
        if serde_json::to_vec(&input.payload)
            .map_err(|e| EngineError::BadRequest(e.to_string()))?
            .len()
            > 128 * 1024
        {
            return Err(EngineError::BadRequest("content exceeds 128 KiB".into()));
        }
        match kind {
            "page" => {
                let page: WebPage = decode(input.payload.clone())?;
                text(&page.title, 200)?;
                if page.description.len() > 1000 || page.blocks.len() > 100 {
                    return Err(EngineError::BadRequest(
                        "page description or blocks exceed limits".into(),
                    ));
                }
                super::experience::validate_blocks(&page.blocks)?;
            }
            "theme" | "menu" | "blog_post" | "doctype_view" => {
                self.validate_experience_content(actor, kind, input.payload.clone())
                    .await?;
            }

            "form" => {
                let form: WebForm = decode(input.payload.clone())?;
                text(&form.title, 200)?;
                if form.description.len() > 2000
                    || form.success_message.len() > 1000
                    || form.fields.is_empty()
                    || form.fields.len() > 100
                {
                    return Err(EngineError::BadRequest(
                        "invalid form fields or text length".into(),
                    ));
                }
                let (_, registered) = self
                    .resolve_standalone_doctype(actor.tenant_id(), &form.app, &form.doctype)
                    .await?;
                let fixed = form.fixed_values.as_object().ok_or_else(|| {
                    EngineError::BadRequest("fixed_values must be an object".into())
                })?;
                let mut seen = BTreeSet::new();
                for name in &form.fields {
                    if !seen.insert(name) || fixed.contains_key(name) {
                        return Err(EngineError::BadRequest(
                            "form fields must be unique and distinct from fixed values".into(),
                        ));
                    }
                    let field = registered
                        .metadata
                        .fields
                        .iter()
                        .find(|f| &f.name == name)
                        .ok_or_else(|| {
                            EngineError::BadRequest(format!("unknown form field: {name}"))
                        })?;
                    if field.read_only
                        || matches!(
                            field.field_type,
                            FieldType::Attach | FieldType::Image | FieldType::Table
                        )
                    {
                        return Err(EngineError::BadRequest(format!("field {name} requires authenticated document editing and is not a public-form control")));
                    }
                }
                for (name, value) in fixed {
                    let field = registered
                        .metadata
                        .fields
                        .iter()
                        .find(|f| &f.name == name)
                        .ok_or_else(|| {
                            EngineError::BadRequest(format!("unknown fixed field: {name}"))
                        })?;
                    if field.read_only {
                        return Err(EngineError::BadRequest(
                            "fixed values cannot override read-only fields".into(),
                        ));
                    }
                    field
                        .validate_value(value)
                        .map_err(|e| EngineError::Validation(vec![e]))?;
                }
                for field in &registered.metadata.fields {
                    if field.required
                        && field.default.is_none()
                        && !form.fields.contains(&field.name)
                        && !fixed.contains_key(&field.name)
                    {
                        return Err(EngineError::BadRequest(format!(
                            "required field {} is not supplied by this form",
                            field.name
                        )));
                    }
                }
                input.payload["schema_version"] = json!(registered.metadata.version);
            }
            "portal" => {
                let config: PortalCollection = decode(input.payload.clone())?;
                text(&config.title, 200)?;
                self.resolve_standalone_doctype(actor.tenant_id(), &config.app, &config.doctype)
                    .await?;
            }
            "external_app" => {
                let config: ExternalApplication = decode(input.payload.clone())?;
                text(&config.title, 200)?;
                if !safe_public_url(&config.url)
                    || config.roles.len() > 100
                    || config.roles.iter().any(|r| r.is_empty() || r.len() > 64)
                {
                    return Err(EngineError::BadRequest(
                        "invalid application URL or roles".into(),
                    ));
                }
            }
            "role_workspace" => {
                let config: RoleWorkspace = decode(input.payload.clone())?;
                self.validate_role_workspace(actor, &config, input.publish != Some(false))
                    .await?;
            }
            "dashboard" => {
                let obj = input
                    .payload
                    .as_object()
                    .ok_or_else(|| EngineError::BadRequest("dashboard must be an object".into()))?;
                text(obj.get("title").and_then(Value::as_str).unwrap_or(""), 200)?;
                let widgets = obj
                    .get("widgets")
                    .and_then(Value::as_array)
                    .ok_or_else(|| EngineError::BadRequest("widgets required".into()))?;
                if widgets.len() > 24 {
                    return Err(EngineError::BadRequest(
                        "at most 24 dashboard widgets".into(),
                    ));
                }
                let reports = self.store.list_saved_reports(actor.tenant_id()).await?;
                for widget in widgets {
                    let id = widget
                        .get("report_id")
                        .and_then(Value::as_str)
                        .and_then(|s| Uuid::parse_str(s).ok())
                        .ok_or_else(|| {
                            EngineError::BadRequest("invalid widget report_id".into())
                        })?;
                    if !reports.iter().any(|r| r.id == id)
                        || !matches!(
                            widget.get("width").and_then(Value::as_str),
                            Some("half" | "full")
                        )
                    {
                        return Err(EngineError::BadRequest(
                            "widget must reference an existing tenant report and valid width"
                                .into(),
                        ));
                    }
                }
            }
            "print_format" => {
                let obj = input.payload.as_object().ok_or_else(|| {
                    EngineError::BadRequest("print format must be an object".into())
                })?;
                text(obj.get("title").and_then(Value::as_str).unwrap_or(""), 200)?;
                let app = obj.get("app").and_then(Value::as_str).unwrap_or("");
                let dt = obj.get("doctype").and_then(Value::as_str).unwrap_or("");
                let (_, reg) = self
                    .resolve_standalone_doctype(actor.tenant_id(), app, dt)
                    .await?;
                let names = obj.get("fields").and_then(Value::as_array).ok_or_else(|| {
                    EngineError::BadRequest("print format fields required".into())
                })?;
                if names.is_empty()
                    || names.iter().any(|v| {
                        !reg.metadata
                            .fields
                            .iter()
                            .any(|f| Some(f.name.as_str()) == v.as_str())
                    })
                {
                    return Err(EngineError::BadRequest(
                        "invalid print format fields".into(),
                    ));
                }
            }
            _ => unreachable!(),
        }
        self.track_tenant(actor.tenant_id()).await;
        self.store
            .save_site_content(actor.tenant_id(), kind, key, input, actor.user_id())
            .await
    }
    pub async fn public_site_page(&self, tenant_id: Uuid, key: &str) -> Result<PublicContent> {
        if !valid_content_key(key) {
            return Err(EngineError::NotFound);
        }
        let content = self.store.read_site_content(tenant_id, "page", key).await?;
        Ok(PublicContent {
            kind: content.kind,
            key: content.key,
            version: content.published_version.ok_or(EngineError::NotFound)?,
            payload: content.published_payload.ok_or(EngineError::NotFound)?,
        })
    }
    async fn published_form(
        &self,
        tenant_id: Uuid,
        key: &str,
        actor: Option<&Principal>,
    ) -> Result<WebForm> {
        if !valid_content_key(key) {
            return Err(EngineError::NotFound);
        }
        let content = self.store.read_site_content(tenant_id, "form", key).await?;
        let form: WebForm = decode(content.published_payload.ok_or(EngineError::NotFound)?)?;
        if let Some(actor) = actor {
            if actor.tenant_id() != tenant_id {
                return Err(EngineError::Denied);
            }
        } else if !form.allow_anonymous {
            return Err(EngineError::Unauthorized(
                "login required for this form".into(),
            ));
        }
        let (_, registered) = self
            .resolve_standalone_doctype(tenant_id, &form.app, &form.doctype)
            .await?;
        if form.schema_version != Some(registered.metadata.version) {
            return Err(EngineError::Conflict(
                "form schema changed; an administrator must review and republish the form".into(),
            ));
        }
        Ok(form)
    }
    pub async fn public_web_form(
        &self,
        tenant_id: Uuid,
        key: &str,
        actor: Option<&Principal>,
    ) -> Result<Value> {
        let form = self.published_form(tenant_id, key, actor).await?;
        let (_, registered) = self
            .resolve_standalone_doctype(tenant_id, &form.app, &form.doctype)
            .await?;
        // Recheck the exact schema used for rendering, even if metadata changed
        // after the publication check's await point.
        if form.schema_version != Some(registered.metadata.version) {
            return Err(EngineError::Conflict(
                "form schema changed; an administrator must review and republish the form".into(),
            ));
        }
        let fields: Vec<_> = registered
            .metadata
            .fields
            .into_iter()
            .filter(|f| form.fields.contains(&f.name))
            .map(|mut field| {
                for conditions in [
                    &mut field.visible_when,
                    &mut field.required_when,
                    &mut field.read_only_when,
                ] {
                    if conditions.iter().any(|c| !form.fields.contains(&c.field)) {
                        conditions.clear();
                    }
                }
                field
            })
            .collect();
        Ok(
            json!({"title":form.title,"description":form.description,"fields":fields,"allow_anonymous":form.allow_anonymous}),
        )
    }
    pub async fn submit_web_form(
        &self,
        tenant_id: Uuid,
        key: &str,
        actor: Option<&Principal>,
        submission: WebSubmission,
    ) -> Result<WebSubmissionResult> {
        let form = self.published_form(tenant_id, key, actor).await?;
        if !submission.website.is_empty() || submission.submission_id.is_nil() {
            return Err(EngineError::BadRequest("invalid form submission".into()));
        }
        let incoming = submission
            .data
            .as_object()
            .ok_or_else(|| EngineError::BadRequest("form data must be an object".into()))?;
        if incoming.keys().any(|name| !form.fields.contains(name)) {
            return Err(EngineError::Denied);
        }
        let mut data = form
            .fixed_values
            .as_object()
            .cloned()
            .ok_or_else(|| EngineError::Internal("invalid published form".into()))?;
        data.extend(incoming.clone());
        // This trusted adapter has one fixed target, a fixed field allowlist and never reads private data.
        let anonymous =
            Principal::from_verified(tenant_id, format!("webform:{key}"), [Role::Editor])?;
        let actor = actor.unwrap_or(&anonymous);
        let record = self
            .create(
                actor,
                &form.app,
                &form.doctype,
                Value::Object(data),
                Some(format!("webform:{key}:{}", submission.submission_id)),
            )
            .await?;
        Ok(WebSubmissionResult {
            document_id: record.id,
            message: if form.success_message.trim().is_empty() {
                "Đã tiếp nhận thông tin.".into()
            } else {
                form.success_message
            },
        })
    }
    pub async fn published_member_content(
        &self,
        actor: &Principal,
        kind: &str,
    ) -> Result<Vec<PublicContent>> {
        if kind == "role_workspace" {
            return self.published_role_workspaces(actor).await;
        }
        if !matches!(
            kind,
            "portal" | "external_app" | "print_format" | "dashboard" | "doctype_view"
        ) {
            return Err(EngineError::Denied);
        }
        let mut result = Vec::new();
        for content in self
            .store
            .list_site_content(actor.tenant_id(), kind)
            .await?
        {
            let Some(payload) = content.published_payload else {
                continue;
            };
            if kind == "external_app" {
                let config: ExternalApplication = decode(payload.clone())?;
                if !config.roles.is_empty()
                    && !config
                        .roles
                        .iter()
                        .any(|r| actor.role_names().contains(&r.as_str()))
                {
                    continue;
                }
            } else if kind != "dashboard" {
                let app = payload.get("app").and_then(Value::as_str).unwrap_or("");
                let dt = payload.get("doctype").and_then(Value::as_str).unwrap_or("");
                let allowed = if kind == "print_format" {
                    self.prepare_document_list_with_operations(
                        actor, app, dt, DocumentQuery::default(), &[DataAction::Print],
                    ).await.is_ok()
                } else {
                    self.list(actor, app, dt, crate::ListQuery::bounded(None, Some(1), None)).await.is_ok()
                };
                if !allowed {
                    continue;
                }
            }
            result.push(PublicContent {
                kind: kind.into(),
                key: content.key,
                version: content.published_version.unwrap_or(1),
                payload,
            });
        }
        Ok(result)
    }

    async fn validate_role_workspace(
        &self,
        actor: &Principal,
        config: &RoleWorkspace,
        check_targets: bool,
    ) -> Result<()> {
        text(&config.title, 200)?;
        if config.description.len() > 1000
            || config.roles.is_empty()
            || config.roles.len() > 24
            || config.roles.iter().any(|role| !valid_key(role))
            || config.roles.iter().collect::<BTreeSet<_>>().len() != config.roles.len()
            || config.shortcuts.is_empty()
            || config.shortcuts.len() > 16
            || config.shortcuts.iter().collect::<BTreeSet<_>>().len() != config.shortcuts.len()
        {
            return Err(EngineError::BadRequest("invalid workspace roles or shortcuts".into()));
        }
        // An administrator must be able to withdraw a workspace after an app or role is disabled.
        if check_targets {
            for role in &config.roles {
                if !self.role_is_assignable(actor.tenant_id(), role).await? {
                    return Err(EngineError::BadRequest("workspace role is unavailable".into()));
                }
            }
        }
        for shortcut in &config.shortcuts {
            for identifier in [&shortcut.app, &shortcut.doctype] {
                if identifier.len() > 100
                    || !identifier.as_bytes().first().is_some_and(u8::is_ascii_alphabetic)
                    || !identifier.bytes().all(|byte| byte.is_ascii_alphanumeric() || byte == b'_')
                {
                    return Err(EngineError::BadRequest("invalid workspace target".into()));
                }
            }
            if check_targets {
                self.resolve_standalone_doctype(actor.tenant_id(), &shortcut.app, &shortcut.doctype)
                    .await?;
            }
        }
        Ok(())
    }

    async fn published_role_workspaces(&self, actor: &Principal) -> Result<Vec<PublicContent>> {
        if !actor.can_access_workbench() {
            return Ok(Vec::new());
        }
        let roles = actor.role_names();
        let mut labels = BTreeMap::new();
        let mut result = Vec::new();
        for content in self.store.list_site_content(actor.tenant_id(), "role_workspace").await? {
            let (Some(payload), Some(version)) = (content.published_payload, content.published_version) else {
                continue;
            };
            let config: RoleWorkspace = decode(payload)?;
            if !config.roles.iter().any(|role| roles.contains(&role.as_str())) {
                continue;
            }
            let mut shortcuts = Vec::new();
            for shortcut in config.shortcuts {
                if let Entry::Vacant(entry) = labels.entry(shortcut.clone()) {
                    let label = match self.prepare_document_list(
                        actor, &shortcut.app, &shortcut.doctype, DocumentQuery::default(),
                    ).await {
                        Ok((registered, _, _)) => Some(registered.metadata.label),
                        Err(EngineError::Denied | EngineError::DocTypeNotFound { .. } | EngineError::BadRequest(_)) => None,
                        Err(error) => return Err(error),
                    };
                    entry.insert(label);
                }
                if let Some(Some(label)) = labels.get(&shortcut) {
                    shortcuts.push(json!({"app": shortcut.app, "doctype": shortcut.doctype, "label": label}));
                }
            }
            if !shortcuts.is_empty() {
                result.push(PublicContent {
                    kind: "role_workspace".into(),
                    key: content.key,
                    version,
                    payload: json!({"title": config.title, "description": config.description, "shortcuts": shortcuts}),
                });
            }
        }
        Ok(result)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{CedarAuthorizer, MemoryDocumentStore};
    use ovf_core::{AppManifest, AppRegistry};
    use std::sync::Arc;
    fn service() -> DocumentService {
        let mut registry = AppRegistry::default();
        registry.register(serde_json::from_value::<AppManifest>(json!({"id":"site","label":"Site","version":1,"doctypes":[{"name":"Lead","label":"Lead","version":1,"fields":[{"name":"name","label":"Name","field_type":"text","required":true},{"name":"secret","label":"Secret","field_type":"text"}]}]})).unwrap()).unwrap();
        DocumentService::new(
            Arc::new(registry),
            Arc::new(CedarAuthorizer::new().unwrap()),
            Arc::new(MemoryDocumentStore::new()),
        )
    }
    #[tokio::test]
    async fn drafts_are_private_publication_is_explicit_and_versioned() {
        let svc = service();
        let tid = Uuid::new_v4();
        let admin = Principal::from_verified(tid, "admin".into(), [Role::Admin]).unwrap();
        let input = SiteContentInput {
            expected_version: None,
            publish: None,
            payload: json!({"title":"First","blocks":[{"type":"paragraph","text":"Private draft"}]}),
        };
        svc.save_site_content(&admin, "page", "home", input.clone())
            .await
            .unwrap();
        assert!(svc.public_site_page(tid, "home").await.is_err());
        svc.save_site_content(
            &admin,
            "page",
            "home",
            SiteContentInput {
                expected_version: Some(1),
                publish: Some(true),
                ..input.clone()
            },
        )
        .await
        .unwrap();
        svc.save_site_content(
            &admin,
            "page",
            "home",
            SiteContentInput {
                expected_version: Some(2),
                publish: None,
                payload: json!({"title":"New draft","blocks":[]}),
            },
        )
        .await
        .unwrap();
        assert_eq!(
            svc.public_site_page(tid, "home").await.unwrap().payload["title"],
            "First"
        );
        assert!(svc
            .save_site_content(&admin, "page", "home", input)
            .await
            .is_err());
        assert!(svc.public_site_page(Uuid::new_v4(), "home").await.is_err());
    }
    #[tokio::test]
    async fn published_forms_allow_only_declared_fields_and_idempotent_create() {
        let svc = service();
        let tid = Uuid::new_v4();
        let admin = Principal::from_verified(tid, "admin".into(), [Role::Admin]).unwrap();
        svc.save_site_content(&admin,"form","contact",SiteContentInput{expected_version:None,publish:Some(true),payload:json!({"title":"Contact","app":"site","doctype":"Lead","fields":["name"],"allow_anonymous":true})}).await.unwrap();
        let sub = WebSubmission {
            submission_id: Uuid::new_v4(),
            data: json!({"name":"Customer"}),
            website: String::new(),
        };
        let first = svc
            .submit_web_form(tid, "contact", None, sub.clone())
            .await
            .unwrap();
        assert_eq!(
            first.document_id,
            svc.submit_web_form(tid, "contact", None, sub.clone())
                .await
                .unwrap()
                .document_id
        );
        assert!(svc
            .submit_web_form(
                tid,
                "contact",
                None,
                WebSubmission {
                    data: json!({"name":"x","secret":"injected"}),
                    ..sub
                }
            )
            .await
            .is_err());
        let schema = svc.public_web_form(tid, "contact", None).await.unwrap();
        assert_eq!(schema["fields"].as_array().unwrap().len(), 1);
        assert!(schema.get("fixed_values").is_none());
        let outsider =
            Principal::from_verified(Uuid::new_v4(), "other".into(), [Role::Admin]).unwrap();
        assert!(svc
            .public_web_form(tid, "contact", Some(&outsider))
            .await
            .is_err());
    }
    #[tokio::test]
    async fn published_forms_fail_closed_on_schema_drift_until_explicit_republication() {
        let svc = service();
        let tenant = Uuid::new_v4();
        let admin = Principal::from_verified(tenant, "admin".into(), [Role::Admin]).unwrap();
        let mut schema: ovf_core::DocType = serde_json::from_value(json!({
            "name":"ContactLead","label":"Contact lead","version":1,
            "fields":[{"name":"name","label":"Name","field_type":"text","required":true}]
        }))
        .unwrap();
        svc.create_custom_doctype(&admin, schema.clone())
            .await
            .unwrap();
        let payload = json!({"title":"Contact","app":"custom","doctype":"ContactLead","fields":["name"],"allow_anonymous":true,"schema_version":999});
        let saved = svc
            .save_site_content(
                &admin,
                "form",
                "versioned",
                SiteContentInput {
                    expected_version: None,
                    publish: Some(true),
                    payload: payload.clone(),
                },
            )
            .await
            .unwrap();
        assert_eq!(saved.payload["schema_version"], 1);
        assert!(svc.public_web_form(tenant, "versioned", None).await.is_ok());
        schema.fields[0].default = Some(json!("new default requires publication review"));
        svc.update_custom_doctype(&admin, "ContactLead", schema, None)
            .await
            .unwrap();
        assert!(matches!(
            svc.public_web_form(tenant, "versioned", None).await,
            Err(EngineError::Conflict(_))
        ));
        let submission = WebSubmission {
            submission_id: Uuid::new_v4(),
            data: json!({"name":"Customer"}),
            website: String::new(),
        };
        assert!(matches!(
            svc.submit_web_form(tenant, "versioned", None, submission.clone())
                .await,
            Err(EngineError::Conflict(_))
        ));
        // Saving a reviewed draft does not replace the previously published version.
        svc.save_site_content(
            &admin,
            "form",
            "versioned",
            SiteContentInput {
                expected_version: Some(1),
                publish: None,
                payload: payload.clone(),
            },
        )
        .await
        .unwrap();
        assert!(matches!(
            svc.public_web_form(tenant, "versioned", None).await,
            Err(EngineError::Conflict(_))
        ));
        let republished = svc
            .save_site_content(
                &admin,
                "form",
                "versioned",
                SiteContentInput {
                    expected_version: Some(2),
                    publish: Some(true),
                    payload,
                },
            )
            .await
            .unwrap();
        assert_eq!(republished.payload["schema_version"], 2);
        assert!(svc.public_web_form(tenant, "versioned", None).await.is_ok());
        assert!(svc
            .submit_web_form(tenant, "versioned", None, submission)
            .await
            .is_ok());
    }
}
