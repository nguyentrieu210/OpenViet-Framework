-- OpenViet-Framework v1.2.0 Platform Administration Tables:
-- Identity & User/Role Directory, Application Installer/Upgrade Manager, Backup & Restore Snapshots.
-- All tables enforce strict tenant isolation via PostgreSQL FORCE ROW LEVEL SECURITY.

CREATE TABLE ovf.tenant_user (
    tenant_id uuid NOT NULL,
    user_id text NOT NULL CHECK (length(user_id) BETWEEN 1 AND 200),
    display_name text NOT NULL CHECK (length(display_name) BETWEEN 1 AND 200),
    email text CHECK (email IS NULL OR length(email) <= 320),
    roles text[] NOT NULL DEFAULT ARRAY['viewer']::text[],
    status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'suspended')),
    updated_by text NOT NULL CHECK (length(updated_by) BETWEEN 1 AND 200),
    updated_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (tenant_id, user_id)
);

CREATE TABLE ovf.installed_app (
    tenant_id uuid NOT NULL,
    app_id text NOT NULL CHECK (length(app_id) BETWEEN 1 AND 100),
    installed_version text NOT NULL CHECK (length(installed_version) BETWEEN 1 AND 50),
    enabled boolean NOT NULL DEFAULT true,
    settings jsonb NOT NULL DEFAULT '{}'::jsonb,
    installed_by text NOT NULL CHECK (length(installed_by) BETWEEN 1 AND 200),
    installed_at timestamptz NOT NULL DEFAULT now(),
    upgraded_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (tenant_id, app_id)
);

CREATE TABLE ovf.backup_snapshot (
    tenant_id uuid NOT NULL,
    id uuid NOT NULL,
    label text NOT NULL CHECK (length(label) BETWEEN 1 AND 200),
    status text NOT NULL DEFAULT 'completed' CHECK (status IN ('completed', 'restored', 'failed')),
    checksum_sha256 text NOT NULL CHECK (length(checksum_sha256) = 64),
    document_count integer NOT NULL DEFAULT 0 CHECK (document_count >= 0),
    custom_doctype_count integer NOT NULL DEFAULT 0 CHECK (custom_doctype_count >= 0),
    payload jsonb NOT NULL,
    created_by text NOT NULL CHECK (length(created_by) BETWEEN 1 AND 200),
    created_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (tenant_id, id)
);

CREATE INDEX ovf_backup_snapshot_recent
    ON ovf.backup_snapshot (tenant_id, created_at DESC);

ALTER TABLE ovf.tenant_user ENABLE ROW LEVEL SECURITY;
ALTER TABLE ovf.tenant_user FORCE ROW LEVEL SECURITY;
ALTER TABLE ovf.installed_app ENABLE ROW LEVEL SECURITY;
ALTER TABLE ovf.installed_app FORCE ROW LEVEL SECURITY;
ALTER TABLE ovf.backup_snapshot ENABLE ROW LEVEL SECURITY;
ALTER TABLE ovf.backup_snapshot FORCE ROW LEVEL SECURITY;

CREATE POLICY tenant_users_isolation ON ovf.tenant_user
    USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
    WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);

CREATE POLICY tenant_installed_apps_isolation ON ovf.installed_app
    USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
    WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);

CREATE POLICY tenant_backup_snapshots_isolation ON ovf.backup_snapshot
    USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
    WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);
