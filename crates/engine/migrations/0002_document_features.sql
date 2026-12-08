ALTER TABLE ovf.document ADD COLUMN doc_no text;

CREATE UNIQUE INDEX ovf_document_doc_no
    ON ovf.document (tenant_id, app, doctype, doc_no)
    WHERE doc_no IS NOT NULL;

CREATE TABLE ovf.naming_counter (
    tenant_id uuid NOT NULL,
    series_key text NOT NULL CHECK (length(series_key) BETWEEN 1 AND 100),
    current_value bigint NOT NULL DEFAULT 0 CHECK (current_value >= 0),
    PRIMARY KEY (tenant_id, series_key)
);

CREATE TABLE ovf.document_unique (
    tenant_id uuid NOT NULL,
    app text NOT NULL CHECK (length(app) BETWEEN 1 AND 100),
    doctype text NOT NULL CHECK (length(doctype) BETWEEN 1 AND 100),
    field_name text NOT NULL CHECK (length(field_name) BETWEEN 1 AND 100),
    field_value text NOT NULL CHECK (length(field_value) BETWEEN 1 AND 200),
    document_id uuid NOT NULL,
    PRIMARY KEY (tenant_id, app, doctype, field_name, field_value),
    FOREIGN KEY (tenant_id, document_id) REFERENCES ovf.document(tenant_id, id) ON DELETE CASCADE
);

CREATE INDEX ovf_document_unique_by_doc
    ON ovf.document_unique (tenant_id, document_id);

ALTER TABLE ovf.naming_counter ENABLE ROW LEVEL SECURITY;
ALTER TABLE ovf.naming_counter FORCE ROW LEVEL SECURITY;
ALTER TABLE ovf.document_unique ENABLE ROW LEVEL SECURITY;
ALTER TABLE ovf.document_unique FORCE ROW LEVEL SECURITY;

CREATE POLICY tenant_naming_counter ON ovf.naming_counter
    USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
    WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);

CREATE POLICY tenant_document_unique ON ovf.document_unique
    USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
    WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);
