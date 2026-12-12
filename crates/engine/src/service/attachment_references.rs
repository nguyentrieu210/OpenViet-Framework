use super::DocumentService;
use crate::auth::Principal;
use crate::error::{EngineError, Result};
use ovf_core::{AppRegistry, DocType, FieldType, ValidationError};
use serde_json::Value;
use std::collections::BTreeMap;
use uuid::Uuid;

struct AttachmentReference {
    path: String,
    id: Uuid,
    image: bool,
}

fn unavailable(path: &str) -> ValidationError {
    ValidationError {
        field: Some(path.into()),
        code: "invalid_attachment".into(),
        message: "attachment is unavailable or not permitted for this field".into(),
    }
}

fn collect_references(
    registry: &AppRegistry,
    app: &str,
    doc: &DocType,
    data: &Value,
    prefix: &str,
    depth: usize,
    references: &mut Vec<AttachmentReference>,
) -> Result<()> {
    if depth > 16 {
        return Err(EngineError::BadRequest(
            "attachment reference nesting exceeds 16 levels".into(),
        ));
    }
    let Some(object) = data.as_object() else {
        return Ok(());
    };
    for field in &doc.fields {
        let Some(value) = object.get(&field.name).filter(|value| !value.is_null()) else {
            continue;
        };
        let path = if prefix.is_empty() {
            field.name.clone()
        } else {
            format!("{prefix}.{}", field.name)
        };
        match field.field_type {
            FieldType::Attach | FieldType::Image => {
                let id = value
                    .as_str()
                    .and_then(|value| Uuid::parse_str(value).ok())
                    .filter(|id| !id.is_nil())
                    .ok_or_else(|| EngineError::Validation(vec![unavailable(&path)]))?;
                if references.len() >= 1000 {
                    return Err(EngineError::BadRequest(
                        "a document supports at most 1000 attachment references".into(),
                    ));
                }
                references.push(AttachmentReference {
                    path,
                    id,
                    image: field.field_type == FieldType::Image,
                });
            }
            FieldType::Table => {
                let Some(child_ref) = field.child_doctype.as_deref() else {
                    continue;
                };
                let Some(rows) = value.as_array() else {
                    continue;
                };
                let (child_app, child_name) = child_ref.split_once('.').unwrap_or((app, child_ref));
                let child = registry.doctype(child_app, child_name).ok_or_else(|| {
                    EngineError::BadRequest("child metadata is unavailable".into())
                })?;
                for (index, row) in rows.iter().enumerate() {
                    collect_references(
                        registry,
                        &child.app,
                        &child.metadata,
                        row,
                        &format!("{path}[{index}]"),
                        depth + 1,
                        references,
                    )?;
                }
            }
            _ => {}
        }
    }
    Ok(())
}

fn inaccessible(error: &EngineError) -> bool {
    matches!(
        error,
        EngineError::NotFound
            | EngineError::Denied
            | EngineError::Unauthorized(_)
            | EngineError::DocTypeNotFound { .. }
            | EngineError::IdentityAccessPending
    )
}

impl DocumentService {
    /// Attachment UUIDs are capabilities only after checking the tenant-scoped metadata
    /// and the current caller's normal Read permission on the attachment's parent record.
    /// It does not invoke any write validation recursively or retrieve whole blob contents.
    pub(super) async fn verify_attachment_references(
        &self,
        actor: &Principal,
        registry: &AppRegistry,
        app: &str,
        doc: &DocType,
        data: &Value,
    ) -> Result<()> {
        let mut references = Vec::new();
        collect_references(registry, app, doc, data, "", 0, &mut references)?;
        let mut checked: BTreeMap<Uuid, (bool, bool)> = BTreeMap::new();
        let mut parents: BTreeMap<(String, String, Uuid), bool> = BTreeMap::new();
        let mut errors = Vec::new();
        for reference in references {
            let (available, image) = if let Some(result) = checked.get(&reference.id) {
                *result
            } else {
                let attachment = match self
                    .store
                    .read_attachment(actor.tenant_id(), reference.id)
                    .await
                {
                    Ok(attachment) if attachment.tenant_id == actor.tenant_id() => Some(attachment),
                    Ok(_) => None,
                    Err(error) if inaccessible(&error) => None,
                    Err(error) => return Err(error),
                };
                let result = if let Some(attachment) = attachment {
                    let key = (
                        attachment.app.clone(),
                        attachment.doctype.clone(),
                        attachment.document_id,
                    );
                    let readable = if let Some(readable) = parents.get(&key) {
                        *readable
                    } else {
                        let readable = match self
                            .read(
                                actor,
                                &attachment.app,
                                &attachment.doctype,
                                attachment.document_id,
                            )
                            .await
                        {
                            Ok(_) => true,
                            Err(error) if inaccessible(&error) => false,
                            Err(error) => return Err(error),
                        };
                        parents.insert(key, readable);
                        readable
                    };
                    let content_type = attachment.content_type.to_ascii_lowercase();
                    (
                        readable,
                        content_type.starts_with("image/") && content_type.len() > 6,
                    )
                } else {
                    (false, false)
                };
                checked.insert(reference.id, result);
                result
            };
            if !available || (reference.image && !image) {
                errors.push(unavailable(&reference.path));
            }
        }
        if errors.is_empty() {
            Ok(())
        } else {
            Err(EngineError::Validation(errors))
        }
    }
}
