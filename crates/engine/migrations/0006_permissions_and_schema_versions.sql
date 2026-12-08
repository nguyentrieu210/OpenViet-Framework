CREATE TABLE ovf.custom_doctype_history (
    tenant_id uuid NOT NULL,
    name text NOT NULL CHECK (length(name) BETWEEN 1 AND 100),
    version integer NOT NULL CHECK (version > 0),
    definition jsonb NOT NULL CHECK (jsonb_typeof(definition) = 'object'),
    actor_id text NOT NULL CHECK (length(actor_id) BETWEEN 1 AND 200),
    change_note text CHECK (change_note IS NULL OR length(change_note) <= 500),
    created_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (tenant_id, name, version)
);

CREATE TABLE ovf.doctype_permission (
    tenant_id uuid NOT NULL,
    id uuid NOT NULL,
    app text NOT NULL CHECK (length(app) BETWEEN 1 AND 100),
    doctype text NOT NULL CHECK (length(doctype) BETWEEN 1 AND 100),
    role text NOT NULL CHECK (role IN ('viewer', 'editor', 'approver', 'admin')),
    allow_read boolean NOT NULL DEFAULT true,
    allow_create boolean NOT NULL DEFAULT false,
    allow_update boolean NOT NULL DEFAULT false,
    allow_submit boolean NOT NULL DEFAULT false,
    allow_cancel boolean NOT NULL DEFAULT false,
    hidden_fields text[] NOT NULL DEFAULT '{}',
    readonly_fields text[] NOT NULL DEFAULT '{}',
    created_by text NOT NULL CHECK (length(created_by) BETWEEN 1 AND 200),
    updated_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (tenant_id, id),
    UNIQUE (tenant_id, app, doctype, role)
);

ALTER TABLE ovf.custom_doctype_history ENABLE ROW LEVEL SECURITY;
ALTER TABLE ovf.custom_doctype_history FORCE ROW LEVEL SECURITY;
ALTER TABLE ovf.doctype_permission ENABLE ROW LEVEL SECURITY;
ALTER TABLE ovf.doctype_permission FORCE ROW LEVEL SECURITY;

CREATE POLICY tenant_custom_doctype_history ON ovf.custom_doctype_history
    USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
    WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);

CREATE POLICY tenant_doctype_permissions ON ovf.doctype_permission
    USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
    WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);
