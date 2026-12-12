CREATE TABLE ovf.site_content (
    tenant_id uuid NOT NULL,
    kind text NOT NULL CHECK(kind IN ('page','form','portal','external_app','print_format','dashboard')),
    key text NOT NULL CHECK(length(key) BETWEEN 1 AND 80),
    version bigint NOT NULL CHECK(version > 0),
    payload jsonb NOT NULL,
    published_payload jsonb,
    published_version bigint,
    updated_by text NOT NULL,
    updated_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY(tenant_id,kind,key),
    CHECK ((published_payload IS NULL) = (published_version IS NULL))
);
ALTER TABLE ovf.site_content ENABLE ROW LEVEL SECURITY;
ALTER TABLE ovf.site_content FORCE ROW LEVEL SECURITY;
CREATE POLICY site_content_tenant ON ovf.site_content
    USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
    WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);
CREATE TABLE ovf.site_content_history (
    tenant_id uuid NOT NULL,kind text NOT NULL,key text NOT NULL,version bigint NOT NULL,
    payload jsonb NOT NULL,publish boolean,actor_id text NOT NULL,created_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY(tenant_id,kind,key,version)
);
ALTER TABLE ovf.site_content_history ENABLE ROW LEVEL SECURITY;
ALTER TABLE ovf.site_content_history FORCE ROW LEVEL SECURITY;
CREATE POLICY site_content_history_tenant ON ovf.site_content_history
    USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
    WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);
CREATE FUNCTION ovf.site_history_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'site content history is immutable'; END; $$;
CREATE TRIGGER site_history_no_changes BEFORE UPDATE OR DELETE ON ovf.site_content_history
    FOR EACH ROW EXECUTE FUNCTION ovf.site_history_immutable();
