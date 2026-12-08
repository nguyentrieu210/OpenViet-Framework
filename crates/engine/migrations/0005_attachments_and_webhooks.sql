CREATE TABLE ovf.attachment (
    tenant_id uuid NOT NULL,
    id uuid NOT NULL,
    app text NOT NULL CHECK (length(app) BETWEEN 1 AND 100),
    doctype text NOT NULL CHECK (length(doctype) BETWEEN 1 AND 100),
    document_id uuid NOT NULL,
    filename text NOT NULL CHECK (length(filename) BETWEEN 1 AND 255),
    content_type text NOT NULL CHECK (length(content_type) BETWEEN 1 AND 150),
    size_bytes bigint NOT NULL CHECK (size_bytes >= 0 AND size_bytes <= 5242880),
    sha256_hex text NOT NULL CHECK (length(sha256_hex) = 64),
    storage_key text NOT NULL CHECK (length(storage_key) BETWEEN 1 AND 255),
    created_by text NOT NULL CHECK (length(created_by) BETWEEN 1 AND 200),
    created_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (tenant_id, id),
    FOREIGN KEY (tenant_id, document_id) REFERENCES ovf.document(tenant_id, id)
);

CREATE INDEX ovf_attachment_doc
    ON ovf.attachment (tenant_id, app, doctype, document_id, created_at DESC);

CREATE TABLE ovf.webhook_subscription (
    tenant_id uuid NOT NULL,
    id uuid NOT NULL,
    name text NOT NULL CHECK (length(name) BETWEEN 1 AND 120),
    target_url text NOT NULL CHECK (length(target_url) BETWEEN 8 AND 1000),
    event_types text[] NOT NULL CHECK (cardinality(event_types) > 0),
    signing_secret text NOT NULL CHECK (length(signing_secret) BETWEEN 16 AND 256),
    is_active boolean NOT NULL DEFAULT true,
    created_by text NOT NULL CHECK (length(created_by) BETWEEN 1 AND 200),
    created_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (tenant_id, id)
);

CREATE TABLE ovf.outbox_delivery (
    tenant_id uuid NOT NULL,
    id uuid NOT NULL,
    outbox_id uuid NOT NULL,
    subscription_id uuid NOT NULL,
    status text NOT NULL CHECK (status IN ('delivered', 'failed')),
    http_status integer,
    last_error text,
    delivered_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (tenant_id, id),
    FOREIGN KEY (tenant_id, outbox_id) REFERENCES ovf.document_outbox(tenant_id, id),
    FOREIGN KEY (tenant_id, subscription_id) REFERENCES ovf.webhook_subscription(tenant_id, id) ON DELETE CASCADE
);

CREATE INDEX ovf_outbox_delivery_recent
    ON ovf.outbox_delivery (tenant_id, delivered_at DESC);

ALTER TABLE ovf.attachment ENABLE ROW LEVEL SECURITY;
ALTER TABLE ovf.attachment FORCE ROW LEVEL SECURITY;
ALTER TABLE ovf.webhook_subscription ENABLE ROW LEVEL SECURITY;
ALTER TABLE ovf.webhook_subscription FORCE ROW LEVEL SECURITY;
ALTER TABLE ovf.outbox_delivery ENABLE ROW LEVEL SECURITY;
ALTER TABLE ovf.outbox_delivery FORCE ROW LEVEL SECURITY;

CREATE POLICY tenant_attachments ON ovf.attachment
    USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
    WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);

CREATE POLICY tenant_webhooks ON ovf.webhook_subscription
    USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
    WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);

CREATE POLICY tenant_outbox_deliveries ON ovf.outbox_delivery
    USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
    WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);
