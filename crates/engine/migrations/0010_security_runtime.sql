ALTER TABLE ovf.tenant_user ADD COLUMN user_type text NOT NULL DEFAULT 'system' CHECK (user_type IN ('system','website'));
ALTER TABLE ovf.doctype_permission ADD COLUMN owner_only boolean NOT NULL DEFAULT false;
ALTER TABLE ovf.doctype_permission DROP CONSTRAINT IF EXISTS doctype_permission_role_check;
ALTER TABLE ovf.background_job ADD COLUMN lease_token uuid;
ALTER TABLE ovf.background_job ADD COLUMN lease_until timestamptz;
ALTER TABLE ovf.background_job ADD COLUMN next_attempt_at timestamptz NOT NULL DEFAULT now();
CREATE INDEX ovf_job_recovery ON ovf.background_job (tenant_id, status, next_attempt_at, lease_until);

CREATE TABLE ovf.platform_record (
    tenant_id uuid NOT NULL,
    kind text NOT NULL CHECK (kind IN ('role','schedule','activity','security_audit')),
    key text NOT NULL CHECK (length(key) BETWEEN 1 AND 200),
    scope text NOT NULL DEFAULT '',
    revision bigint NOT NULL CHECK (revision > 0),
    payload jsonb NOT NULL CHECK (jsonb_typeof(payload) = 'object'),
    updated_by text NOT NULL,
    updated_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (tenant_id, kind, key)
);
CREATE INDEX ovf_platform_scope ON ovf.platform_record (tenant_id, kind, scope, updated_at);
ALTER TABLE ovf.platform_record ENABLE ROW LEVEL SECURITY;
ALTER TABLE ovf.platform_record FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_platform_record_isolation ON ovf.platform_record
 USING (tenant_id = nullif(current_setting('app.tenant_id',true),'')::uuid)
 WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id',true),'')::uuid);

-- Comments and security change history remain append-only even via direct SQL.
CREATE FUNCTION ovf.forbid_platform_history_mutation() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF OLD.kind IN ('activity','security_audit') THEN
        RAISE EXCEPTION 'platform activity and security audit records are immutable';
    END IF;
    IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
    RETURN NEW;
END;
$$;
CREATE TRIGGER trg_platform_history_immutable BEFORE UPDATE OR DELETE ON ovf.platform_record
    FOR EACH ROW EXECUTE FUNCTION ovf.forbid_platform_history_mutation();
