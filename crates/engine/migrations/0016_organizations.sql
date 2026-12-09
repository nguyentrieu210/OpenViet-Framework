-- Global identity authority is excluded from tenant logical backup/restore.
-- Context values below are server-derived after signature or high-entropy credential
-- verification. No HTTP endpoint accepts an identity_key or grants by tenant header.
CREATE TABLE ovf.identity_membership (
    identity_key text NOT NULL CHECK (identity_key ~ '^[0-9a-f]{64}$'),
    tenant_id uuid NOT NULL,
    issuer text NOT NULL,
    subject text NOT NULL,
    user_id text NOT NULL CHECK (length(user_id) BETWEEN 1 AND 200),
    origin text NOT NULL CHECK (origin IN ('owner','legacy','invitation')),
    status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','revoked')),
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (identity_key,tenant_id),
    UNIQUE (tenant_id,user_id)
);
ALTER TABLE ovf.identity_membership ENABLE ROW LEVEL SECURITY;
ALTER TABLE ovf.identity_membership FORCE ROW LEVEL SECURITY;
CREATE POLICY membership_read ON ovf.identity_membership FOR SELECT
 USING (identity_key = nullif(current_setting('app.identity_key',true),'')
     OR tenant_id = nullif(current_setting('app.tenant_id',true),'')::uuid);
CREATE POLICY membership_insert ON ovf.identity_membership FOR INSERT
 WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id',true),'')::uuid
     AND identity_key = nullif(current_setting('app.identity_key',true),''));
CREATE POLICY membership_update ON ovf.identity_membership FOR UPDATE
 USING (tenant_id = nullif(current_setting('app.tenant_id',true),'')::uuid)
 WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id',true),'')::uuid);

CREATE TABLE ovf.organization_creation (
    identity_key text NOT NULL CHECK (identity_key ~ '^[0-9a-f]{64}$'),
    idempotency_key text NOT NULL CHECK (length(idempotency_key) BETWEEN 16 AND 128),
    request_hash text NOT NULL CHECK (request_hash ~ '^[0-9a-f]{64}$'),
    tenant_id uuid NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (identity_key,idempotency_key),
    UNIQUE (tenant_id),
    FOREIGN KEY(identity_key,tenant_id) REFERENCES ovf.identity_membership(identity_key,tenant_id)
);
ALTER TABLE ovf.organization_creation ENABLE ROW LEVEL SECURITY;
ALTER TABLE ovf.organization_creation FORCE ROW LEVEL SECURITY;
CREATE POLICY creation_identity_isolation ON ovf.organization_creation
 USING (identity_key = nullif(current_setting('app.identity_key',true),''))
 WITH CHECK (identity_key = nullif(current_setting('app.identity_key',true),''));

CREATE TABLE ovf.organization_invitation (
    tenant_id uuid NOT NULL,
    id uuid NOT NULL,
    token_hash text NOT NULL UNIQUE CHECK (token_hash ~ '^[0-9a-f]{64}$'),
    issuer text NOT NULL,
    recipient_email text,
    recipient_subject text,
    display_name text,
    roles text[] NOT NULL CHECK (cardinality(roles) BETWEEN 1 AND 64),
    user_type text NOT NULL CHECK (user_type IN ('system','website')),
    status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','accepted','revoked')),
    created_by text NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    expires_at timestamptz NOT NULL,
    accepted_by text,
    accepted_at timestamptz,
    PRIMARY KEY (tenant_id,id),
    CHECK (recipient_email IS NOT NULL OR recipient_subject IS NOT NULL),
    CHECK ((status = 'accepted') = (accepted_by IS NOT NULL AND accepted_at IS NOT NULL))
);
CREATE INDEX organization_invitation_pending ON ovf.organization_invitation(tenant_id,status,created_at DESC);
ALTER TABLE ovf.organization_invitation ENABLE ROW LEVEL SECURITY;
ALTER TABLE ovf.organization_invitation FORCE ROW LEVEL SECURITY;
CREATE POLICY invitation_read ON ovf.organization_invitation FOR SELECT
 USING (tenant_id = nullif(current_setting('app.tenant_id',true),'')::uuid
     OR token_hash = nullif(current_setting('app.credential_hash',true),''));
CREATE POLICY invitation_insert ON ovf.organization_invitation FOR INSERT
 WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id',true),'')::uuid);
CREATE POLICY invitation_update ON ovf.organization_invitation FOR UPDATE
 USING (tenant_id = nullif(current_setting('app.tenant_id',true),'')::uuid)
 WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id',true),'')::uuid);

CREATE TABLE ovf.organization_session (
    token_hash text PRIMARY KEY CHECK (token_hash ~ '^[0-9a-f]{64}$'),
    tenant_id uuid NOT NULL,
    identity_key text NOT NULL CHECK (identity_key ~ '^[0-9a-f]{64}$'),
    user_id text NOT NULL,
    issuer text NOT NULL,
    subject text NOT NULL,
    email text,
    display_name text,
    email_verified boolean NOT NULL DEFAULT false,
    source_expires_at timestamptz NOT NULL,
    expires_at timestamptz NOT NULL,
    revoked_at timestamptz,
    created_at timestamptz NOT NULL DEFAULT now(),
    CHECK (expires_at <= source_expires_at),
    FOREIGN KEY(identity_key,tenant_id) REFERENCES ovf.identity_membership(identity_key,tenant_id)
);
CREATE INDEX organization_session_expiry ON ovf.organization_session(expires_at);
CREATE INDEX organization_session_membership ON ovf.organization_session(tenant_id,user_id);
ALTER TABLE ovf.organization_session ENABLE ROW LEVEL SECURITY;
ALTER TABLE ovf.organization_session FORCE ROW LEVEL SECURITY;
CREATE POLICY session_read ON ovf.organization_session FOR SELECT
 USING (token_hash = nullif(current_setting('app.credential_hash',true),'')
     OR (identity_key = nullif(current_setting('app.identity_key',true),'')
         AND tenant_id = nullif(current_setting('app.tenant_id',true),'')::uuid));
CREATE POLICY session_insert ON ovf.organization_session FOR INSERT
 WITH CHECK (identity_key = nullif(current_setting('app.identity_key',true),'')
         AND tenant_id = nullif(current_setting('app.tenant_id',true),'')::uuid);
CREATE POLICY session_update ON ovf.organization_session FOR UPDATE
 USING (token_hash = nullif(current_setting('app.credential_hash',true),'')
         OR tenant_id = nullif(current_setting('app.tenant_id',true),'')::uuid)
 WITH CHECK (token_hash = nullif(current_setting('app.credential_hash',true),'')
         OR tenant_id = nullif(current_setting('app.tenant_id',true),'')::uuid);

ALTER TABLE ovf.platform_record DROP CONSTRAINT platform_record_kind_check;
ALTER TABLE ovf.platform_record ADD CONSTRAINT platform_record_kind_check
 CHECK (kind IN ('role','schedule','activity','security_audit','share','data_scope','organization_profile'));
CREATE POLICY session_delete ON ovf.organization_session FOR DELETE
 USING (identity_key = nullif(current_setting('app.identity_key',true),'')
     AND tenant_id = nullif(current_setting('app.tenant_id',true),'')::uuid
     AND expires_at <= now());
