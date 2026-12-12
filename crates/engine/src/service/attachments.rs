use super::permissions::{
    enforce_action_and_field_write_rules, enforce_record_access, hidden_fields_for_actor,
};
use super::DocumentService;
use crate::auth::Principal;
use crate::authz::Action;
use crate::blob::{sanitize_content_type, sanitize_filename, sha256_hex, MAX_ATTACHMENT_BYTES};
use crate::error::{EngineError, Result};
use crate::model::{AttachmentRecord, BlobReconcileReport};
use crate::store::CreateAttachmentParams;
use uuid::Uuid;

impl DocumentService {
    pub async fn list_attachments(
        &self,
        actor: &Principal,
        app: &str,
        doctype: &str,
        document_id: Uuid,
    ) -> Result<Vec<AttachmentRecord>> {
        let (_custom_reg, registered) = self
            .resolve_standalone_doctype(actor.tenant_id(), app, doctype)
            .await?;
        self.authorizer.authorize(
            actor,
            actor.tenant_id(),
            &registered.app,
            &registered.metadata.name,
            Some(document_id),
            Action::Read,
        )?;
        let perm_rules = self
            .store
            .list_permissions_for_doctype(
                actor.tenant_id(),
                &registered.app,
                &registered.metadata.name,
            )
            .await?;
        let _ = hidden_fields_for_actor(actor, &perm_rules)?;
        let document = self
            .store
            .read(actor.tenant_id(), app, doctype, document_id)
            .await?;
        enforce_record_access(actor, &perm_rules, &document, Action::Read)?;
        self.store
            .list_attachments(
                actor.tenant_id(),
                &registered.app,
                &registered.metadata.name,
                document_id,
            )
            .await
    }

    #[allow(clippy::too_many_arguments)]
    pub async fn upload_attachment(
        &self,
        actor: &Principal,
        app: &str,
        doctype: &str,
        document_id: Uuid,
        filename: &str,
        content_type: Option<&str>,
        bytes: Vec<u8>,
    ) -> Result<AttachmentRecord> {
        self.upload_to_provider(actor,app,doctype,document_id,filename,content_type,bytes,None).await
    }

    pub fn cloud_providers(&self, actor: &Principal) -> Vec<crate::providers::Provider> {
        self.blobs.providers(actor.tenant_id())
    }

    #[allow(clippy::too_many_arguments)]
    pub async fn upload_to_provider(
        &self,
        actor: &Principal,
        app: &str,
        doctype: &str,
        document_id: Uuid,
        filename: &str,
        content_type: Option<&str>,
        bytes: Vec<u8>,
        provider: Option<&str>,
    ) -> Result<AttachmentRecord> {
        let (_custom_reg, registered) = self
            .resolve_standalone_doctype(actor.tenant_id(), app, doctype)
            .await?;
        self.authorizer.authorize(
            actor,
            actor.tenant_id(),
            &registered.app,
            &registered.metadata.name,
            Some(document_id),
            Action::Update,
        )?;
        let perm_rules = self
            .store
            .list_permissions_for_doctype(
                actor.tenant_id(),
                &registered.app,
                &registered.metadata.name,
            )
            .await?;
        enforce_action_and_field_write_rules(actor, &perm_rules, Action::Update, None, None)?;
        if bytes.len() > MAX_ATTACHMENT_BYTES {
            return Err(EngineError::BadRequest(format!(
                "attachment exceeds maximum size of {MAX_ATTACHMENT_BYTES} bytes"
            )));
        }
        let clean_name = sanitize_filename(filename)?;
        let clean_ct = sanitize_content_type(content_type);
        let size_bytes = i64::try_from(bytes.len())
            .map_err(|_| EngineError::BadRequest("attachment too large".into()))?;
        let digest = sha256_hex(&bytes);
        let id = Uuid::new_v4();
        let storage_key = self.blobs.upload_key(actor.tenant_id(), app, provider, &format!("{id}_{digest}"))?;

        // Authorize the target row before persisting blob bytes.
        let document = self
            .store
            .read(
                actor.tenant_id(),
                &registered.app,
                &registered.metadata.name,
                document_id,
            )
            .await?;
        enforce_record_access(actor, &perm_rules, &document, Action::Update)?;
        let _blob_guard = self.store.lock_blob_operations(actor.tenant_id()).await?;
        self.blobs
            .put(actor.tenant_id(), &storage_key, bytes)
            .await?;
        match self
            .store
            .create_attachment(CreateAttachmentParams {
                tenant_id: actor.tenant_id(),
                id,
                app: registered.app,
                doctype: registered.metadata.name,
                document_id,
                filename: clean_name,
                content_type: clean_ct,
                size_bytes,
                sha256_hex: digest,
                storage_key: storage_key.clone(),
                actor_id: actor.user_id().to_string(),
            })
            .await
        {
            Ok(rec) => Ok(rec),
            Err(err) => {
                let _ = self.blobs.delete(actor.tenant_id(), &storage_key).await;
                Err(err)
            }
        }
    }

    async fn check_attachment_read(&self, actor: &Principal, rec: &AttachmentRecord) -> Result<()> {
        if !self
            .application_is_enabled(actor.tenant_id(), &rec.app)
            .await?
        {
            return Err(EngineError::Denied);
        }
        self.authorizer.authorize(
            actor,
            rec.tenant_id,
            &rec.app,
            &rec.doctype,
            Some(rec.document_id),
            Action::Read,
        )?;
        let perm_rules = self
            .store
            .list_permissions_for_doctype(actor.tenant_id(), &rec.app, &rec.doctype)
            .await?;
        let _ = hidden_fields_for_actor(actor, &perm_rules)?;
        let document = self
            .store
            .read(actor.tenant_id(), &rec.app, &rec.doctype, rec.document_id)
            .await?;
        enforce_record_access(actor, &perm_rules, &document, Action::Read)?;
        Ok(())
    }

    /// Apply the same permissions as download before counting rows towards the page.
    pub async fn cloud_files(
        &self,
        actor: &Principal,
        query: &str,
        before: Option<Uuid>,
    ) -> Result<(Vec<AttachmentRecord>, Option<Uuid>)> {
        const PAGE: usize = 40;
        const BATCH: usize = 64;
        if query.chars().count() > 200 {
            return Err(EngineError::BadRequest(
                "file search exceeds 200 characters".into(),
            ));
        }
        let needle = query.trim().to_lowercase();
        let tenant = actor.tenant_id();
        let mut cursor = if let Some(id) = before {
            let file = self.store.read_attachment(tenant, id).await?;
            self.check_attachment_read(actor, &file)
                .await
                .map_err(|err| match err {
                    EngineError::Denied => EngineError::NotFound,
                    other => other,
                })?;
            Some((file.created_at, file.id))
        } else {
            None
        };
        let mut files: Vec<AttachmentRecord> = Vec::new();
        loop {
            let batch = self
                .store
                .cloud_candidates(tenant, &needle, cursor, BATCH)
                .await?;
            let exhausted = batch.len() < BATCH;
            let mut access = std::collections::HashMap::new();
            for file in batch {
                cursor = Some((file.created_at, file.id));
                let key = (file.app.clone(), file.doctype.clone(), file.document_id);
                let visible = if let Some(allowed) = access.get(&key) {
                    *allowed
                } else {
                    let allowed = match self.check_attachment_read(actor, &file).await {
                        Ok(()) => true,
                        Err(
                            EngineError::Denied
                            | EngineError::NotFound
                            | EngineError::DocTypeNotFound { .. },
                        ) => false,
                        Err(err) => return Err(err),
                    };
                    access.insert(key, allowed);
                    allowed
                };
                if visible {
                    if files.len() == PAGE {
                        let next = files.last().map(|row| row.id);
                        return Ok((files, next));
                    }
                    files.push(file);
                }
            }
            if exhausted {
                return Ok((files, None));
            }
        }
    }

    pub async fn download_attachment(
        &self,
        actor: &Principal,
        attachment_id: Uuid,
    ) -> Result<(AttachmentRecord, Vec<u8>)> {
        let rec = self
            .store
            .read_attachment(actor.tenant_id(), attachment_id)
            .await?;
        self.check_attachment_read(actor, &rec).await?;
        let bytes = self.blobs.get(actor.tenant_id(), &rec.storage_key).await?;
        Ok((rec, bytes))
    }

    pub async fn delete_attachment(
        &self,
        actor: &Principal,
        attachment_id: Uuid,
    ) -> Result<AttachmentRecord> {
        let existing = self
            .store
            .read_attachment(actor.tenant_id(), attachment_id)
            .await?;
        if !self
            .application_is_enabled(actor.tenant_id(), &existing.app)
            .await?
        {
            return Err(EngineError::Denied);
        }
        self.authorizer.authorize(
            actor,
            existing.tenant_id,
            &existing.app,
            &existing.doctype,
            Some(existing.document_id),
            Action::Update,
        )?;
        let perm_rules = self
            .store
            .list_permissions_for_doctype(actor.tenant_id(), &existing.app, &existing.doctype)
            .await?;
        enforce_action_and_field_write_rules(actor, &perm_rules, Action::Update, None, None)?;
        let document = self
            .store
            .read(
                actor.tenant_id(),
                &existing.app,
                &existing.doctype,
                existing.document_id,
            )
            .await?;
        enforce_record_access(actor, &perm_rules, &document, Action::Update)?;
        let _blob_guard = self.store.lock_blob_operations(actor.tenant_id()).await?;
        let deleted = self
            .store
            .delete_attachment(actor.tenant_id(), attachment_id)
            .await?;
        let _ = self
            .blobs
            .delete(actor.tenant_id(), &deleted.storage_key)
            .await;
        Ok(deleted)
    }

    /// P1-10: Scan the tenant's BlobStore partition and delete unreferenced orphan blobs left
    /// behind by interrupted uploads or transient storage failures.
    pub async fn reconcile_orphan_blobs(&self, actor: &Principal) -> Result<BlobReconcileReport> {
        self.authorizer.authorize(
            actor,
            actor.tenant_id(),
            "_system",
            "blobs",
            None,
            Action::ManageSchema,
        )?;
        let _blob_guard = self.store.lock_blob_operations(actor.tenant_id()).await?;
        let keys = self.blobs.list_keys(actor.tenant_id()).await?;
        let referenced = self
            .store
            .list_all_attachment_keys(actor.tenant_id())
            .await?;
        let mut deleted_orphans = 0usize;
        let mut failed_deletes = 0usize;
        for key in &keys {
            if !referenced.contains(key) {
                match self.blobs.delete(actor.tenant_id(), key).await {
                    Ok(()) => deleted_orphans += 1,
                    Err(_) => failed_deletes += 1,
                }
            }
        }
        Ok(BlobReconcileReport {
            scanned_blobs: keys.len(),
            referenced_blobs: referenced.len(),
            deleted_orphans,
            failed_deletes,
        })
    }
}
