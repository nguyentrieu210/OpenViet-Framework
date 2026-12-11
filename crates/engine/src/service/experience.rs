use super::DocumentService;
use crate::{
    auth::Principal,
    error::{EngineError, Result},
    experience::*,
    website::{safe_public_url, valid_content_key, PageBlock, PublicContent},
};
use chrono::Utc;
use ovf_core::FieldType;
use serde_json::{json, Value};
use std::collections::BTreeSet;
use uuid::Uuid;

fn bad(message: &str) -> EngineError {
    EngineError::BadRequest(message.into())
}
fn text(value: &str, max: usize) -> Result<()> {
    if value.trim().is_empty() || value.len() > max {
        Err(bad("invalid content text length"))
    } else {
        Ok(())
    }
}
fn color(value: &str) -> bool {
    value.len() == 7 && value.starts_with('#') && value[1..].bytes().all(|b| b.is_ascii_hexdigit())
}
fn decode<T: serde::de::DeserializeOwned>(value: Value) -> Result<T> {
    serde_json::from_value(value).map_err(|e| bad(&e.to_string()))
}
pub(super) fn validate_blocks(blocks: &[PageBlock]) -> Result<()> {
    fn walk(blocks: &[PageBlock], depth: usize, count: &mut usize) -> Result<()> {
        if depth > 3 {
            return Err(bad("page sections may nest at most three levels"));
        }
        for block in blocks {
            *count += 1;
            if *count > 100 {
                return Err(bad("at most 100 page blocks"));
            }
            match block {
                PageBlock::Heading { text: value } => text(value, 300)?,
                PageBlock::Paragraph { text: value } => text(value, 10_000)?,
                PageBlock::Image { url, alt } => {
                    if !safe_public_url(url) {
                        return Err(bad("unsafe image URL"));
                    }
                    text(alt, 300)?;
                }
                PageBlock::Link { url, label } => {
                    if !safe_public_url(url) {
                        return Err(bad("unsafe link URL"));
                    }
                    text(label, 300)?;
                }
                PageBlock::Form { slug } => {
                    if !valid_content_key(slug) {
                        return Err(bad("invalid form slug"));
                    }
                }
                PageBlock::Hero {
                    heading,
                    text: value,
                    image_url,
                    action_label,
                    action_url,
                } => {
                    text(heading, 300)?;
                    if value.len() > 4000 || action_label.len() > 200 {
                        return Err(bad("hero text too long"));
                    }
                    if !image_url.is_empty() && !safe_public_url(image_url) {
                        return Err(bad("unsafe hero image URL"));
                    }
                    if !action_url.is_empty()
                        && (!safe_public_url(action_url) || action_label.trim().is_empty())
                    {
                        return Err(bad("invalid hero action"));
                    }
                }
                PageBlock::Section {
                    columns,
                    tone,
                    spacing,
                } => {
                    if columns.is_empty()
                        || columns.len() > 3
                        || !matches!(tone.as_str(), "plain" | "muted" | "accent")
                        || !matches!(spacing.as_str(), "compact" | "normal" | "wide")
                    {
                        return Err(bad("invalid page section layout"));
                    }
                    for column in columns {
                        walk(column, depth + 1, count)?;
                    }
                }
                PageBlock::Quote {
                    text: value,
                    attribution,
                } => {
                    text(value, 4000)?;
                    if attribution.len() > 200 {
                        return Err(bad("quote attribution too long"));
                    }
                }
                PageBlock::Divider => {}
                PageBlock::Spacer { size } => {
                    if !matches!(size.as_str(), "small" | "medium" | "large") {
                        return Err(bad("invalid spacer size"));
                    }
                }
            }
        }
        Ok(())
    }
    walk(blocks, 0, &mut 0)
}
impl DocumentService {
    pub(super) async fn validate_experience_content(
        &self,
        actor: &Principal,
        kind: &str,
        value: Value,
    ) -> Result<()> {
        match kind {
            "theme" => {
                let theme: SiteTheme = decode(value)?;
                text(&theme.title, 200)?;
                text(&theme.brand_name, 100)?;
                if !color(&theme.primary_color)
                    || !color(&theme.background_color)
                    || !color(&theme.text_color)
                    || !matches!(theme.font.as_str(), "sans" | "serif" | "mono")
                    || !matches!(theme.max_width.as_str(), "normal" | "wide")
                    || theme.footer_text.len() > 2000
                    || (!theme.logo_url.is_empty() && !safe_public_url(&theme.logo_url))
                    || (!theme.home_slug.is_empty() && !valid_content_key(&theme.home_slug))
                {
                    return Err(bad("invalid website theme"));
                }
            }
            "menu" => {
                let menu: SiteMenu = decode(value)?;
                text(&menu.title, 200)?;
                fn walk(items: &[MenuItem], depth: usize, count: &mut usize) -> Result<()> {
                    if depth > 1 {
                        return Err(bad("menu supports two levels"));
                    }
                    for item in items {
                        *count += 1;
                        text(&item.label, 100)?;
                        if *count > 50 || !safe_public_url(&item.url) {
                            return Err(bad("invalid menu URL or item count"));
                        }
                        if !item.children.is_empty() {
                            walk(&item.children, depth + 1, count)?;
                        }
                    }
                    Ok(())
                }
                walk(&menu.items, 0, &mut 0)?;
            }
            "blog_post" => {
                let post: BlogPost = decode(value)?;
                text(&post.title, 200)?;
                text(&post.author, 120)?;
                if post.description.len() > 1000
                    || post.tags.len() > 20
                    || post
                        .tags
                        .iter()
                        .any(|tag| tag.trim().is_empty() || tag.len() > 60)
                    || (!post.cover_url.is_empty() && !safe_public_url(&post.cover_url))
                {
                    return Err(bad("invalid blog metadata"));
                }
                validate_blocks(&post.blocks)?;
            }
            "doctype_view" => {
                let view: DocTypeView = decode(value)?;
                text(&view.title, 200)?;
                // Explicit timezone choices keep the contract identical in Rust and browsers.
                if !matches!(
                    view.timezone.as_str(),
                    "UTC"
                        | "Asia/Ho_Chi_Minh"
                        | "Asia/Singapore"
                        | "Asia/Tokyo"
                        | "America/New_York"
                        | "Europe/London"
                ) {
                    return Err(bad("unsupported view timezone"));
                }
                let (_, doc) = self
                    .resolve_standalone_doctype(actor.tenant_id(), &view.app, &view.doctype)
                    .await?;
                let field =
                    |name: &str| doc.metadata.fields.iter().find(|field| field.name == name);
                let title =
                    field(&view.title_field).ok_or_else(|| bad("unknown view title field"))?;
                if matches!(
                    title.field_type,
                    FieldType::Table
                        | FieldType::Json
                        | FieldType::Geolocation
                        | FieldType::Attach
                        | FieldType::Image
                ) {
                    return Err(bad("view title must be a scalar display field"));
                }
                match view.view.as_str() {
                    "calendar" | "gantt" => {
                        let start =
                            field(&view.start_field).ok_or_else(|| bad("start field required"))?;
                        if !matches!(start.field_type, FieldType::Date | FieldType::Datetime) {
                            return Err(bad("view start must be date/datetime"));
                        }
                        if view.view == "gantt" && view.end_field.is_empty() {
                            return Err(bad("Gantt end field required"));
                        }
                        if !view.end_field.is_empty()
                            && !field(&view.end_field)
                                .is_some_and(|end| end.field_type == start.field_type)
                        {
                            return Err(bad("start and end fields must have the same date type"));
                        }
                        if !view.progress_field.is_empty()
                            && !field(&view.progress_field).is_some_and(|f| {
                                matches!(f.field_type, FieldType::Integer | FieldType::Decimal)
                            })
                        {
                            return Err(bad("progress must be integer/decimal"));
                        }
                    }
                    "kanban" => {
                        if !field(&view.status_field).is_some_and(|f| {
                            f.field_type == FieldType::Select && !f.options.is_empty()
                        }) {
                            return Err(bad("Kanban column field must be a select with options"));
                        }
                    }
                    "tree" => {
                        let parent = field(&view.parent_field)
                            .ok_or_else(|| bad("tree parent field required"))?;
                        let target = parent.target_doctype.as_deref().unwrap_or("");
                        if parent.field_type != FieldType::Link
                            || !(target == view.doctype
                                || target == format!("{}.{}", view.app, view.doctype))
                        {
                            return Err(bad("tree parent must link to the same DocType"));
                        }
                        if !view.identity_field.is_empty()
                            && !field(&view.identity_field).is_some_and(|f| f.unique)
                        {
                            return Err(bad("tree identity must be a declared unique field"));
                        }
                    }
                    _ => return Err(bad("unknown document view")),
                }
            }
            _ => return Err(bad("unsupported extended content kind")),
        }
        Ok(())
    }

    pub async fn public_site_context(&self, tenant: Uuid) -> Result<Value> {
        let mut context = json!({"theme":null,"menu":null});
        for kind in ["theme", "menu"] {
            match self.store.read_site_content(tenant, kind, "main").await {
                Ok(content) => {
                    if let (Some(version), Some(payload)) =
                        (content.published_version, content.published_payload)
                    {
                        context[kind] = json!(PublicContent {
                            kind: kind.into(),
                            key: "main".into(),
                            version,
                            payload
                        });
                    }
                }
                Err(EngineError::NotFound) => {}
                Err(error) => return Err(error),
            }
        }
        Ok(context)
    }
    pub async fn public_blog_post(&self, tenant: Uuid, key: &str) -> Result<PublicContent> {
        if !valid_content_key(key) {
            return Err(EngineError::NotFound);
        }
        let content = self
            .store
            .read_site_content(tenant, "blog_post", key)
            .await?;
        let payload = content.published_payload.ok_or(EngineError::NotFound)?;
        let post: BlogPost = decode(payload.clone())?;
        if post.published_at > Utc::now() {
            return Err(EngineError::NotFound);
        }
        Ok(PublicContent {
            kind: content.kind,
            key: content.key,
            version: content.published_version.ok_or(EngineError::NotFound)?,
            payload,
        })
    }
    pub async fn public_blog_posts(
        &self,
        tenant: Uuid,
        tag: Option<&str>,
        q: Option<&str>,
        offset: usize,
        limit: usize,
    ) -> Result<Value> {
        if q.unwrap_or("").len() > 200 || tag.unwrap_or("").len() > 60 {
            return Err(bad("blog filter too long"));
        }
        let q = q.unwrap_or("").trim().to_lowercase();
        let mut posts = Vec::new();
        for content in self.store.list_site_content(tenant, "blog_post").await? {
            let (Some(version), Some(mut payload)) =
                (content.published_version, content.published_payload)
            else {
                continue;
            };
            let post: BlogPost = decode(payload.clone())?;
            if post.published_at > Utc::now()
                || tag
                    .filter(|s| !s.is_empty())
                    .is_some_and(|tag| !post.tags.iter().any(|t| t == tag))
                || (!q.is_empty()
                    && !format!("{} {}", post.title, post.description)
                        .to_lowercase()
                        .contains(&q))
            {
                continue;
            }
            // Index responses carry summaries, never full block trees.
            if let Some(object) = payload.as_object_mut() {
                object.remove("blocks");
            }
            posts.push((
                post.published_at,
                PublicContent {
                    kind: content.kind,
                    key: content.key,
                    version,
                    payload,
                },
            ));
        }
        posts.sort_by(|a, b| b.0.cmp(&a.0).then_with(|| a.1.key.cmp(&b.1.key)));
        let total = posts.len();
        let limit = limit.clamp(1, 50);
        Ok(
            json!({"items":posts.into_iter().skip(offset).take(limit).map(|p|p.1).collect::<Vec<_>>(),"total":total,"offset":offset,"limit":limit}),
        )
    }

    pub async fn prepare_document_print(
        &self,
        actor: &Principal,
        app: &str,
        doctype: &str,
        id: Uuid,
        input: PrintRequest,
    ) -> Result<PreparedPrint> {
        // read applies tenant, row, ownership, data scopes and recursive field masks.
        let record = self.read_print_source(actor, app, doctype, id).await?;
        if input
            .expected_version
            .is_some_and(|version| version != record.version)
        {
            return Err(EngineError::Conflict(
                "document changed; reload before printing".into(),
            ));
        }
        let (_, doc) = self
            .resolve_standalone_doctype(actor.tenant_id(), app, doctype)
            .await?;
        let mut format = if let Some(key) = input.format_key.as_ref() {
            if !valid_content_key(key) {
                return Err(bad("invalid print format key"));
            }
            let content = self
                .store
                .read_site_content(actor.tenant_id(), "print_format", key)
                .await?;
            let format: PrintFormat =
                decode(content.published_payload.ok_or(EngineError::NotFound)?)?;
            if format.app != app || format.doctype != doctype {
                return Err(bad("print format belongs to another DocType"));
            }
            format
        } else {
            PrintFormat {
                title: doc.metadata.label.clone(),
                app: app.into(),
                doctype: doctype.into(),
                fields: doc
                    .metadata
                    .fields
                    .iter()
                    .filter(|field| record.data.get(&field.name).is_some())
                    .map(|f| f.name.clone())
                    .collect(),
                page_size: "A4".into(),
                landscape: false,
                letterhead: String::new(),
                footer: String::new(),
            }
        };
        // Options are typed layout values, never an executable template.
        if let Some(value) = input.fields {
            format.fields = value;
        }
        if let Some(value) = input.title {
            format.title = value;
        }
        if let Some(value) = input.page_size {
            format.page_size = value;
        }
        if let Some(value) = input.landscape {
            format.landscape = value;
        }
        if let Some(value) = input.letterhead {
            format.letterhead = value;
        }
        if let Some(value) = input.footer {
            format.footer = value;
        }
        text(&format.title, 200)?;
        if !matches!(format.page_size.as_str(), "A4" | "A5" | "Letter")
            || format.letterhead.len() > 2000
            || format.footer.len() > 2000
            || format.fields.is_empty()
            || format.fields.len() > 200
        {
            return Err(bad("invalid print layout or field count"));
        }
        let mut fields = Vec::new();
        let mut seen = BTreeSet::new();
        for name in &format.fields {
            if !seen.insert(name) {
                return Err(bad("duplicate print field"));
            }
            let field = doc
                .metadata
                .fields
                .iter()
                .find(|f| &f.name == name)
                .ok_or_else(|| bad("unknown print field"))?;
            // Omission includes hidden fields. Never re-read unmasked source data.
            if let Some(value) = record.data.get(name) {
                fields.push(PrintField {
                    label: field.label.clone(),
                    value: value.clone(),
                });
            }
        }
        if fields.is_empty() {
            return Err(bad("no readable fields selected for printing"));
        }
        Ok(PreparedPrint {
            title: format.title,
            reference: record.doc_no.unwrap_or_else(|| record.id.to_string()),
            version: record.version,
            state: format!("{:?}", record.status).to_lowercase(),
            updated_at: record.updated_at.to_rfc3339(),
            page_size: format.page_size,
            landscape: format.landscape,
            letterhead: format.letterhead,
            footer: format.footer,
            fields,
        })
    }
}
