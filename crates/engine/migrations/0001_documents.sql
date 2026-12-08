CREATE SCHEMA IF NOT EXISTS ovf;

CREATE TABLE ovf.document (
    tenant_id uuid NOT NULL,
    id uuid NOT NULL,
    app text NOT NULL CHECK (length(app) BETWEEN 1 AND 100),
    doctype text NOT NULL CHECK (length(doctype) BETWEEN 1 AND 100),
    doctype_version integer NOT NULL CHECK (doctype_version > 0),
    data jsonb NOT NULL CHECK (jsonb_typeof(data) = 'object'),
    status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'submitted', 'cancelled')),
    version bigint NOT NULL DEFAULT 1 CHECK (version > 0),
    idempotency_key text CHECK (idempotency_key IS NULL OR length(idempotency_key) BETWEEN 1 AND 200),
    created_by text NOT NULL CHECK (length(created_by) BETWEEN 1 AND 200),
    updated_by text NOT NULL CHECK (length(updated_by) BETWEEN 1 AND 200),
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    submitted_at timestamptz,
    cancelled_at timestamptz,
    PRIMARY KEY (tenant_id, id),
    CHECK (
        (status = 'draft' AND submitted_at IS NULL AND cancelled_at IS NULL)
        OR (status = 'submitted' AND submitted_at IS NOT NULL AND cancelled_at IS NULL)
        OR (status = 'cancelled' AND submitted_at IS NOT NULL AND cancelled_at IS NOT NULL)
    )
);

CREATE UNIQUE INDEX ovf_document_idempotency
    ON ovf.document (tenant_id, app, doctype, idempotency_key)
    WHERE idempotency_key IS NOT NULL;

CREATE INDEX ovf_document_list
    ON ovf.document (tenant_id, app, doctype, updated_at DESC, id DESC);

CREATE TABLE ovf.document_audit (
    tenant_id uuid NOT NULL,
    document_id uuid NOT NULL,
    version bigint NOT NULL CHECK (version > 0),
    actor_id text NOT NULL CHECK (length(actor_id) BETWEEN 1 AND 200),
    action text NOT NULL CHECK (action IN ('create', 'update', 'submit', 'cancel')),
    data_snapshot jsonb NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (tenant_id, document_id, version),
    FOREIGN KEY (tenant_id, document_id) REFERENCES ovf.document(tenant_id, id)
);

CREATE TABLE ovf.document_outbox (
    tenant_id uuid NOT NULL,
    id uuid NOT NULL,
    document_id uuid NOT NULL,
    app text NOT NULL CHECK (length(app) BETWEEN 1 AND 100),
    doctype text NOT NULL CHECK (length(doctype) BETWEEN 1 AND 100),
    version bigint NOT NULL CHECK (version > 0),
    event_type text NOT NULL CHECK (event_type IN ('document.created', 'document.updated', 'document.submitted', 'document.cancelled')),
    payload jsonb NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    dispatched_at timestamptz,
    PRIMARY KEY (tenant_id, id),
    FOREIGN KEY (tenant_id, document_id) REFERENCES ovf.document(tenant_id, id)
);

CREATE INDEX ovf_document_outbox_pending
    ON ovf.document_outbox (tenant_id, created_at)
    WHERE dispatched_at IS NULL;

ALTER TABLE ovf.document ENABLE ROW LEVEL SECURITY;
ALTER TABLE ovf.document FORCE ROW LEVEL SECURITY;
ALTER TABLE ovf.document_audit ENABLE ROW LEVEL SECURITY;
ALTER TABLE ovf.document_audit FORCE ROW LEVEL SECURITY;
ALTER TABLE ovf.document_outbox ENABLE ROW LEVEL SECURITY;
ALTER TABLE ovf.document_outbox FORCE ROW LEVEL SECURITY;

CREATE POLICY tenant_documents ON ovf.document
    USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
    WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);

CREATE POLICY tenant_document_audit ON ovf.document_audit
    USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
    WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);

CREATE POLICY tenant_document_outbox ON ovf.document_outbox
    USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
    WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);
