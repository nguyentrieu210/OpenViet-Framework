-- Commerce security state is intentionally excluded from logical tenant backups.
CREATE TABLE ovf.marketplace_entitlement (
    tenant_id uuid NOT NULL,
    app_id text NOT NULL,
    payload jsonb NOT NULL CHECK (jsonb_typeof(payload) = 'object'),
    PRIMARY KEY (tenant_id, app_id)
);
CREATE TABLE ovf.marketplace_billing_event (
    tenant_id uuid NOT NULL,
    event_id text NOT NULL,
    payload_sha256 text NOT NULL CHECK (length(payload_sha256) = 64),
    received_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (tenant_id, event_id)
);
ALTER TABLE ovf.marketplace_entitlement ENABLE ROW LEVEL SECURITY;
ALTER TABLE ovf.marketplace_entitlement FORCE ROW LEVEL SECURITY;
ALTER TABLE ovf.marketplace_billing_event ENABLE ROW LEVEL SECURITY;
ALTER TABLE ovf.marketplace_billing_event FORCE ROW LEVEL SECURITY;
CREATE POLICY marketplace_entitlement_tenant ON ovf.marketplace_entitlement
    USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
    WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
CREATE POLICY marketplace_billing_event_tenant ON ovf.marketplace_billing_event
    USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
    WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
