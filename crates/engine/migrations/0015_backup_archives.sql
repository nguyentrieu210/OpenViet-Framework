CREATE TABLE ovf.backup_archive (
    tenant_id uuid NOT NULL,
    id uuid NOT NULL,
    data jsonb NOT NULL,
    revision bigint NOT NULL CHECK (revision > 0),
    PRIMARY KEY (tenant_id, id),
    CHECK (data->>'tenant_id' = tenant_id::text AND data->>'id' = id::text)
);
CREATE TABLE ovf.backup_archive_chunk (
    tenant_id uuid NOT NULL,
    archive_id uuid NOT NULL,
    chunk_index bigint NOT NULL CHECK (chunk_index >= 0),
    info jsonb NOT NULL,
    payload bytea NOT NULL CHECK (octet_length(payload) <= 8388608),
    PRIMARY KEY (tenant_id, archive_id, chunk_index),
    FOREIGN KEY (tenant_id, archive_id) REFERENCES ovf.backup_archive(tenant_id,id) ON DELETE CASCADE
);
ALTER TABLE ovf.backup_archive ENABLE ROW LEVEL SECURITY;
CREATE INDEX backup_archive_chunk_name ON ovf.backup_archive_chunk(tenant_id,archive_id,(info->>'kind'),(info->>'name'));
ALTER TABLE ovf.backup_archive FORCE ROW LEVEL SECURITY;
ALTER TABLE ovf.backup_archive_chunk ENABLE ROW LEVEL SECURITY;
ALTER TABLE ovf.backup_archive_chunk FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON ovf.backup_archive USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);
CREATE POLICY tenant_isolation ON ovf.backup_archive_chunk USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);
