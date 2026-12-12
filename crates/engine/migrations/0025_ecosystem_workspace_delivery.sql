CREATE TABLE ovf.ecosystem_delivery (
    tenant_id uuid NOT NULL,
    binding text NOT NULL,
    source_tenant_id uuid NOT NULL,
    event_id uuid NOT NULL,
    destination_digest text NOT NULL,
    status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','sending','delivered','failed')),
    attempts integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
    next_attempt_at timestamptz NOT NULL DEFAULT now(),
    lease_token uuid,
    lease_until timestamptz,
    http_status integer,
    error_code text,
    updated_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (tenant_id, binding, event_id),
    CHECK ((status = 'sending') = (lease_token IS NOT NULL AND lease_until IS NOT NULL))
);

CREATE INDEX ovf_ecosystem_delivery_ready
    ON ovf.ecosystem_delivery (tenant_id, binding, source_tenant_id, destination_digest, next_attempt_at)
    WHERE status IN ('pending','sending');

CREATE TABLE ovf.ecosystem_workspace (
    tenant_id uuid NOT NULL,
    binding text NOT NULL,
    source_tenant_id uuid NOT NULL,
    resource_id uuid NOT NULL,
    assignee_user_id text,
    revision bigint NOT NULL DEFAULT 1 CHECK (revision >= 1),
    updated_by text NOT NULL,
    updated_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (tenant_id, binding, source_tenant_id, resource_id)
);

CREATE INDEX ovf_ecosystem_workspace_assignee
    ON ovf.ecosystem_workspace (tenant_id, assignee_user_id, binding)
    WHERE assignee_user_id IS NOT NULL;

ALTER TABLE ovf.ecosystem_delivery ENABLE ROW LEVEL SECURITY;
ALTER TABLE ovf.ecosystem_delivery FORCE ROW LEVEL SECURITY;
ALTER TABLE ovf.ecosystem_workspace ENABLE ROW LEVEL SECURITY;
ALTER TABLE ovf.ecosystem_workspace FORCE ROW LEVEL SECURITY;

CREATE POLICY ecosystem_delivery_tenant ON ovf.ecosystem_delivery
    USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
    WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);

CREATE POLICY ecosystem_workspace_tenant ON ovf.ecosystem_workspace
    USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
    WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);
