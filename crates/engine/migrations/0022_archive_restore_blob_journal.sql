CREATE TABLE ovf.backup_archive_restore_blob (
    tenant_id uuid NOT NULL,
    archive_id uuid NOT NULL,
    lease_token uuid NOT NULL,
    chunk_index bigint NOT NULL,
    PRIMARY KEY (tenant_id, archive_id, lease_token, chunk_index),
    FOREIGN KEY (tenant_id, archive_id, chunk_index)
        REFERENCES ovf.backup_archive_chunk(tenant_id, archive_id, chunk_index) ON DELETE CASCADE
);

ALTER TABLE ovf.backup_archive_restore_blob ENABLE ROW LEVEL SECURITY;
ALTER TABLE ovf.backup_archive_restore_blob FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON ovf.backup_archive_restore_blob
    USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
    WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);

CREATE INDEX ovf_backup_archive_restore_blob_chunk
    ON ovf.backup_archive_restore_blob (tenant_id, archive_id, chunk_index);
CREATE INDEX ovf_attachment_storage_key ON ovf.attachment (tenant_id, storage_key);
